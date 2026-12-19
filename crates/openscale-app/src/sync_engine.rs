//! Builds scale-specific catalogs, calculates deltas, and coordinates durable synchronization.

use std::collections::{HashMap, HashSet};

use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{
    BranchCatalogMode, BranchPluPrice, MoneyCents, Plu, PluKey, Scale, ScaleFamily,
    ScalePluSyncState,
};
use openscale_storage::Database;
use openscale_storage::repos::{
    BranchRepository, MasterTablesRepository, PluRepository, ScaleRepository,
    ScaleSyncStateRepository, SyncJobItemRecord, SyncJobRecord, SyncJobRepository,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::AppError;
use crate::import_engine::merge_imported_plu;
use crate::persistence_issues::PersistenceIssues;
use crate::scale_manager::ScaleManager;

/// Selects whether synchronization sends only changed PLUs or the entire effective catalog.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncMode {
    Delta,
    Full,
}

/// Controls how `SyncEngine` handles catalog PLUs with `DID = 0` (valid on XS, unsupported on XTi)
/// when synchronizing to an Avery Berkel XTi scale.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum ZeroDeptPolicy {
    /// Skip PLUs with `DID = 0` and record warnings (safe default; avoids key collisions).
    #[default]
    Skip,
    /// Remap `DID = 0` to `target_did` (`>= 1`) in flight for XTi, warning on every remap and collision.
    Remap { target_did: u32 },
}

impl ZeroDeptPolicy {
    /// Key a catalog PLU occupies on the scale, or `None` when this policy skips it.
    ///
    /// The sync and its preview must both use this, so the preview announces what will be sent.
    fn scale_key(self, is_xti: bool, key: PluKey) -> Result<Option<PluKey>, AppError> {
        if !is_xti || key.did != 0 {
            return Ok(Some(key));
        }
        match self {
            Self::Skip => Ok(None),
            Self::Remap { target_did } => Ok(Some(PluKey::new(target_did.max(1), key.plu)?)),
        }
    }
}

/// Classification used to decide whether a failed sync item can be retried automatically.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncErrorKind {
    Network,
    Protocol,
    Other,
}

impl SyncErrorKind {
    /// Returns the stable lowercase value persisted in sync-job records.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Network => "network",
            Self::Protocol => "protocol",
            Self::Other => "other",
        }
    }
}

/// Details of one failed or rejected entity operation in a sync job.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncItemFailure {
    pub entity_type: String,
    pub entity_key: String,
    pub action: String,
    pub error: String,
    pub error_kind: SyncErrorKind,
    pub retryable: bool,
}

/// Counts, warnings, and item-level failures from synchronizing one scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncReport {
    pub scale_id: Uuid,
    pub mode: SyncMode,
    pub total_catalog_plus: usize,
    pub sent_plus: usize,
    pub skipped_unchanged: usize,
    pub failed_plus: usize,
    #[serde(default)]
    pub deleted_plus: usize,
    #[serde(default)]
    pub job_id: Option<Uuid>,
    #[serde(default)]
    pub aborted_offline: bool,
    #[serde(default)]
    pub failures: Vec<SyncItemFailure>,
    #[serde(default)]
    pub skipped_zero_dept: usize,
    #[serde(default)]
    pub remapped_zero_dept: usize,
    #[serde(default)]
    pub warnings: Vec<String>,
}

/// Planned PLU changes for a delta sync, without sending any writes to the scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeltaSyncPreview {
    pub scale_id: Uuid,
    pub new_plus: Vec<Plu>,
    pub modified_plus: Vec<Plu>,
    pub deleted_keys: Vec<PluKey>,
    pub unchanged_count: usize,
    /// PLUs with `DID = 0` detected when previewing sync for an XTi scale (`DID >= 1` required).
    /// Under [`ZeroDeptPolicy::Remap`] they are also classified above, with their remapped key.
    #[serde(default)]
    pub zero_dept_plus: Vec<Plu>,
}

/// Classifies an `AppError` into `(error_kind, retryable_on_reconnect)`.
///
/// Only connectivity/transient transport errors are auto-retryable when a scale reconnects;
/// protocol rejections (e.g., NACK, invalid field, out-of-range) require manual review.
pub fn classify_sync_error(err: &AppError) -> (SyncErrorKind, bool) {
    match err {
        AppError::Driver(
            openscale_driver::DriverError::NotConnected
            | openscale_driver::DriverError::Io(_)
            | openscale_driver::DriverError::Timeout
            | openscale_driver::DriverError::ConnectionFailed(_),
        )
        | AppError::ActorUnavailable => (SyncErrorKind::Network, true),
        AppError::Driver(
            openscale_driver::DriverError::Protocol { .. }
            | openscale_driver::DriverError::Domain(_)
            | openscale_driver::DriverError::Unsupported(_)
            | openscale_driver::DriverError::AuthenticationRequired
            | openscale_driver::DriverError::NotFound,
        ) => (SyncErrorKind::Protocol, false),
        _ => (SyncErrorKind::Other, false),
    }
}

pub fn is_transient_network_error(err: &AppError) -> bool {
    classify_sync_error(err).1
}

/// Orchestrates catalog imports from physical scales and delta/full synchronization to scales.
#[derive(Clone)]
pub struct SyncEngine {
    db: Database,
    scales: ScaleManager,
}

impl SyncEngine {
    /// Creates a sync coordinator using the shared database and scale actor manager.
    pub fn new(db: Database, scales: ScaleManager) -> Self {
        Self { db, scales }
    }

    pub fn job_repo(&self) -> SyncJobRepository {
        SyncJobRepository::new(self.db.pool().clone())
    }

    /// Reads all PLUs from a physical scale and imports them into the local SQLite Master Catalog,
    /// non-destructively preserving family-specific fields on PLUs that already exist locally.
    pub async fn import_from_scale(&self, scale_id: Uuid) -> Result<usize, AppError> {
        let handle = self.scales.get(scale_id).await?;
        let remote_plus = match handle.list_plus(None, None).await {
            Ok(list) => list,
            Err(err) if is_transient_network_error(&err) => {
                handle.connect().await?;
                handle.list_plus(None, None).await?
            }
            Err(err) => return Err(err),
        };

        let store_id = remote_plus.first().map(|p| p.meta.store_id);
        let scale_family = match store_id {
            Some(sid) => ScaleRepository::new(self.db.pool().clone())
                .get_by_id(sid, scale_id)
                .await?
                .map(|s| s.family),
            None => None,
        };
        let existing_plus: HashMap<PluKey, Plu> = match store_id {
            Some(sid) => PluRepository::new(self.db.pool().clone())
                .list_active(sid)
                .await?
                .into_iter()
                .map(|p| (p.key, p))
                .collect(),
            None => HashMap::new(),
        };

        let now = Utc::now().to_rfc3339();
        let mut imported = 0usize;

        let mut unit = self.db.begin_unit_of_work().await?;
        for plu in &remote_plus {
            let to_save = match (scale_family, existing_plus.get(&plu.key)) {
                (Some(family), Some(local)) => merge_imported_plu(local, plu, family),
                _ => plu.clone(),
            };
            unit.upsert_plu(&to_save).await?;
            unit.upsert_plu_checksum(
                scale_id,
                to_save.key,
                &to_save.delta_hash,
                Some((to_save.price_1, to_save.price_2, to_save.price_3)),
                &now,
            )
            .await?;
            imported += 1;
        }
        unit.commit().await?;

        Ok(imported)
    }

    /// Resolves tares bidirectionally for XS/XTi coexistence:
    /// - For XTi: fills `tare_grams` (`CTV`) from the store tare table when only `tare_id` (`CID`) is set.
    /// - For XS: fills `tare_id` (`CID` `1..=39`) from the store tare table when only `tare_grams` is set
    ///   and an exact weight match exists.
    async fn resolve_tares_for_scale(
        &self,
        scale: &Scale,
        plus: &mut [Plu],
    ) -> Result<(), AppError> {
        let tares = MasterTablesRepository::new(self.db.pool().clone())
            .list_tares(scale.meta.store_id)
            .await?;

        match scale.family {
            ScaleFamily::AveryBerkelXti => {
                let tare_weights: HashMap<u16, u32> =
                    tares.into_iter().map(|t| (t.cid, t.weight_grams)).collect();
                for plu in plus {
                    if plu.tare_grams.is_none()
                        && let Some(cid) = plu.tare_id
                        && let Some(&grams) = tare_weights.get(&cid)
                    {
                        plu.tare_grams = Some(grams);
                        // A new weight in the tare table must make the PLU count as modified.
                        plu.delta_hash = plu.compute_delta_hash();
                    }
                }
            }
            ScaleFamily::AveryBerkelXs => {
                // Prefer the lowest CID (1..=39) for deterministic resolution by weight.
                let mut weight_to_cid: HashMap<u32, u16> = HashMap::new();
                for t in tares {
                    if (1..=39).contains(&t.cid) && t.weight_grams > 0 {
                        weight_to_cid
                            .entry(t.weight_grams)
                            .and_modify(|cid| *cid = (*cid).min(t.cid))
                            .or_insert(t.cid);
                    }
                }
                for plu in plus {
                    if plu.tare_id.unwrap_or(0) == 0
                        && let Some(grams) = plu.tare_grams.filter(|&g| g > 0)
                        && let Some(&cid) = weight_to_cid.get(&grams)
                    {
                        plu.tare_id = Some(cid);
                        plu.delta_hash = plu.compute_delta_hash();
                    }
                }
            }
        }
        Ok(())
    }

    /// Resolves the effective PLU catalog for a scale, applying its branch's `catalog_mode`,
    /// any per-branch price overrides from `branch_plu_prices` (recomputing `delta_hash`), and
    /// the tare weights that XTi scales need.
    pub async fn effective_catalog_for_scale(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
    ) -> Result<Vec<Plu>, AppError> {
        let plu_repo = PluRepository::new(self.db.pool().clone());
        let mut all_plus = plu_repo.list_active(store_id).await?;

        let scale_repo = ScaleRepository::new(self.db.pool().clone());
        let Some(scale) = scale_repo.get_by_id(store_id, scale_id).await? else {
            return Ok(all_plus);
        };
        self.resolve_tares_for_scale(&scale, &mut all_plus).await?;
        let Some(branch_id) = scale.branch_id else {
            return Ok(all_plus);
        };

        let branch_repo = BranchRepository::new(self.db.pool().clone());
        let Some(branch) = branch_repo.get_by_id(store_id, branch_id).await? else {
            return Ok(all_plus);
        };

        let price_overrides: HashMap<PluKey, BranchPluPrice> = branch_repo
            .list_plu_prices(branch_id)
            .await?
            .into_iter()
            .map(|p| (p.key, p))
            .collect();

        let filtered: Vec<Plu> = if branch.catalog_mode == BranchCatalogMode::All {
            all_plus
        } else {
            let allowed: HashSet<PluKey> = branch_repo
                .list_plu_keys(branch_id)
                .await?
                .into_iter()
                .collect();
            all_plus
                .into_iter()
                .filter(|plu| allowed.contains(&plu.key))
                .collect()
        };

        if price_overrides.is_empty() {
            return Ok(filtered);
        }

        Ok(filtered
            .into_iter()
            .map(|mut plu| {
                if let Some(ov) = price_overrides.get(&plu.key) {
                    plu.price_1 = ov.price_1;
                    plu.price_2 = ov.price_2;
                    plu.price_3 = ov.price_3;
                    plu.delta_hash = plu.compute_delta_hash();
                }
                plu
            })
            .collect())
    }

    /// Resolves a single PLU as [`Self::effective_catalog_for_scale`] would send it to the scale.
    pub async fn effective_plu_for_scale(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        key: PluKey,
    ) -> Result<Option<Plu>, AppError> {
        let plu_repo = PluRepository::new(self.db.pool().clone());
        let Some(mut plu) = plu_repo.get_by_key(store_id, key).await? else {
            return Ok(None);
        };

        let scale_repo = ScaleRepository::new(self.db.pool().clone());
        let Some(scale) = scale_repo.get_by_id(store_id, scale_id).await? else {
            return Ok(Some(plu));
        };
        self.resolve_tares_for_scale(&scale, std::slice::from_mut(&mut plu))
            .await?;
        if let Some(branch_id) = scale.branch_id {
            let branch_repo = BranchRepository::new(self.db.pool().clone());
            if let Some(ov) = branch_repo
                .list_plu_prices(branch_id)
                .await?
                .into_iter()
                .find(|p| p.key == key)
            {
                plu.price_1 = ov.price_1;
                plu.price_2 = ov.price_2;
                plu.price_3 = ov.price_3;
                plu.delta_hash = plu.compute_delta_hash();
            }
        }

        Ok(Some(plu))
    }

    /// Returns all recorded per-scale PLU sync states (hash + last synced prices) for active scales.
    pub async fn list_scale_plu_sync_states(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<ScalePluSyncState>, AppError> {
        let repo = ScaleSyncStateRepository::new(self.db.pool().clone());
        Ok(repo.list_scale_plu_sync_states(store_id).await?)
    }

    /// Previews which PLUs are new, modified, or removed for a specific scale before sending
    /// with the same [`ZeroDeptPolicy`].
    pub async fn preview_delta_sync(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        zero_dept_policy: ZeroDeptPolicy,
    ) -> Result<DeltaSyncPreview, AppError> {
        let catalog = self.effective_catalog_for_scale(store_id, scale_id).await?;
        let existing_checksums = self.load_checksums(scale_id).await?;
        let is_xti = ScaleRepository::new(self.db.pool().clone())
            .get_by_id(store_id, scale_id)
            .await?
            .is_some_and(|s| s.family == ScaleFamily::AveryBerkelXti);

        let mut new_plus = Vec::new();
        let mut modified_plus = Vec::new();
        let mut zero_dept_plus = Vec::new();
        let mut unchanged_count = 0usize;
        let mut active_keys = HashSet::with_capacity(catalog.len());

        for mut plu in catalog {
            if is_xti && plu.key.did == 0 {
                zero_dept_plus.push(plu.clone());
            }
            let Some(scale_key) = zero_dept_policy.scale_key(is_xti, plu.key)? else {
                continue;
            };
            plu.key = scale_key;
            active_keys.insert(plu.key);
            match existing_checksums.get(&plu.key) {
                None => new_plus.push(plu),
                Some(hash) if hash != &plu.delta_hash => modified_plus.push(plu),
                Some(_) => unchanged_count += 1,
            }
        }

        let mut deleted_keys: Vec<PluKey> = existing_checksums
            .keys()
            .copied()
            .filter(|k| !active_keys.contains(k))
            .collect();
        deleted_keys.sort();

        Ok(DeltaSyncPreview {
            scale_id,
            new_plus,
            modified_plus,
            deleted_keys,
            unchanged_count,
            zero_dept_plus,
        })
    }

    /// Synchronizes the local SQLite Master Catalog to a target scale using Delta or Full mode.
    pub async fn sync_to_scale(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        mode: SyncMode,
    ) -> Result<SyncReport, AppError> {
        self.sync_to_scale_with_options(store_id, scale_id, mode, false)
            .await
    }

    /// Synchronizes only new/modified PLUs (Delta) or all PLUs (Full), optionally propagating
    /// removals (`include_deletes`) for PLUs deleted from the catalog or removed from the branch.
    ///
    /// Includes:
    /// - Persistent outbox recording in `sync_jobs` / `sync_job_items`
    /// - Circuit breaker: on first unrecoverable network disconnection, stops hammering the
    ///   offline scale and immediately queues remaining pending PLUs as `failed_retryable`
    /// - Error classification: network errors are auto-retryable on reconnect; protocol
    ///   rejections are recorded as `rejected` for manual review without aborting other PLUs.
    pub async fn sync_to_scale_with_options(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        mode: SyncMode,
        include_deletes: bool,
    ) -> Result<SyncReport, AppError> {
        self.sync_to_scale_with_policy(
            store_id,
            scale_id,
            mode,
            include_deletes,
            ZeroDeptPolicy::Skip,
        )
        .await
    }

    /// Synchronizes PLUs with explicit [`ZeroDeptPolicy`] for XTi scales (`DID >= 1` requirement)
    /// and the tare weights resolved by [`Self::effective_catalog_for_scale`].
    pub async fn sync_to_scale_with_policy(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        mode: SyncMode,
        include_deletes: bool,
        zero_dept_policy: ZeroDeptPolicy,
    ) -> Result<SyncReport, AppError> {
        let handle = self.scales.get(scale_id).await?;
        let is_xti = ScaleRepository::new(self.db.pool().clone())
            .get_by_id(store_id, scale_id)
            .await?
            .is_some_and(|s| s.family == ScaleFamily::AveryBerkelXti);
        let catalog = self.effective_catalog_for_scale(store_id, scale_id).await?;
        let existing_checksums = self.load_checksums(scale_id).await?;
        let job_repo = self.job_repo();

        // Reject an invalid remap target before the job exists and anything reaches the scale.
        if let Some(plu) = catalog.iter().find(|p| p.key.did == 0) {
            zero_dept_policy.scale_key(is_xti, plu.key)?;
        }

        let job_id = new_id();
        let now = Utc::now().to_rfc3339();
        let mode_str = match mode {
            SyncMode::Delta => "delta",
            SyncMode::Full => "full",
        };
        job_repo
            .create_job(&SyncJobRecord {
                id: job_id,
                store_id,
                mode: mode_str.to_string(),
                status: "running".to_string(),
                total_items: 0,
                processed_items: 0,
                failed_items: 0,
                started_at: Some(now.clone()),
                finished_at: None,
                created_at: now.clone(),
            })
            .await?;

        let mut sent_plus = 0usize;
        let mut skipped_unchanged = 0usize;
        let mut skipped_zero_dept = 0usize;
        let mut remapped_zero_dept = 0usize;
        let mut failed_plus = 0usize;
        let mut deleted_plus = 0usize;
        let mut failures: Vec<SyncItemFailure> = Vec::new();
        let mut warnings: Vec<String> = Vec::new();
        let mut issues = PersistenceIssues::new(scale_id);
        let mut scale_unreachable_reason: Option<String> = None;

        let catalog_keys: HashSet<PluKey> = catalog.iter().map(|p| p.key).collect();
        // Keys the catalog occupies on the scale itself, after any in-flight DID remap. Deletions
        // must be computed from these, or a remapped PLU would look like an orphan and be removed.
        let mut active_keys = catalog_keys.clone();

        for plu in &catalog {
            let mut outgoing = plu.clone();

            if is_xti && outgoing.key.did == 0 {
                match zero_dept_policy.scale_key(is_xti, outgoing.key)? {
                    None => {
                        skipped_zero_dept += 1;
                        warnings.push(format!(
                            "PLU 0:{} ({}) omitido en XTi: DID=0 no soportado (requiere DID >= 1)",
                            outgoing.key.plu, outgoing.description
                        ));
                        continue;
                    }
                    Some(remapped_key) => {
                        let safe_did = remapped_key.did;
                        // Warn about collisions but preserve the explicitly requested remap;
                        // operators can inspect the resulting warning in the sync report.
                        if catalog_keys.contains(&remapped_key) {
                            warnings.push(format!(
                                "Colisión al remapear PLU 0:{} -> {}:{} en XTi: ya existe un PLU con esa llave en el catálogo",
                                outgoing.key.plu, safe_did, outgoing.key.plu
                            ));
                        } else {
                            warnings.push(format!(
                                "PLU 0:{} ({}) remapeado en vuelo a {}:{} para XTi",
                                outgoing.key.plu, outgoing.description, safe_did, outgoing.key.plu
                            ));
                        }
                        active_keys.insert(remapped_key);
                        outgoing.key = remapped_key;
                        remapped_zero_dept += 1;
                    }
                }
            }

            let needs_send = match mode {
                SyncMode::Full => true,
                SyncMode::Delta => existing_checksums
                    .get(&outgoing.key)
                    .is_none_or(|hash| hash != &outgoing.delta_hash),
            };

            if !needs_send {
                skipped_unchanged += 1;
                continue;
            }

            if !is_xti {
                if let Some(grams) = outgoing.tare_grams.filter(|&g| g > 0)
                    && outgoing.tare_id.unwrap_or(0) == 0
                {
                    warnings.push(format!(
                        "PLU {}:{} ({}) tiene tara directa de {}g sin tara equivalente en tabla CID para XS (se enviará sin tara)",
                        outgoing.key.did, outgoing.key.plu, outgoing.description, grams
                    ));
                }
                if outgoing.label_format_id > 99 && outgoing.extended.label_format_type_control == 0
                {
                    warnings.push(format!(
                        "PLU {}:{} ({}) usa PFID={} (>99); en XS se enviará PFID=0 (formato predeterminado)",
                        outgoing.key.did,
                        outgoing.key.plu,
                        outgoing.description,
                        outgoing.label_format_id
                    ));
                }
                if outgoing.group_id > 99 {
                    warnings.push(format!(
                        "PLU {}:{} ({}) usa grupo {} (>99); en XS se ajustará a 99",
                        outgoing.key.did, outgoing.key.plu, outgoing.description, outgoing.group_id
                    ));
                }
            }

            let entity_key = format!("{}:{}", outgoing.key.did, outgoing.key.plu);

            if let Some(ref offline_reason) = scale_unreachable_reason {
                failed_plus += 1;
                let failure = SyncItemFailure {
                    entity_type: "plu".to_string(),
                    entity_key: entity_key.clone(),
                    action: "upsert".to_string(),
                    error: offline_reason.clone(),
                    error_kind: SyncErrorKind::Network,
                    retryable: true,
                };
                issues.check_queued(
                    &entity_key,
                    job_repo
                        .record_item(&SyncJobItemRecord {
                            id: new_id(),
                            job_id,
                            scale_id,
                            entity_type: "plu".to_string(),
                            entity_key: entity_key.clone(),
                            action: "upsert".to_string(),
                            status: "failed_retryable".to_string(),
                            error_message: Some(offline_reason.clone()),
                            error_kind: Some(SyncErrorKind::Network.as_str().to_string()),
                            retryable: true,
                            retry_count: 0,
                            updated_at: Utc::now().to_rfc3339(),
                        })
                        .await,
                );
                failures.push(failure);
                continue;
            }

            let upsert_res = match handle.upsert_plu(outgoing.clone()).await {
                Ok(()) => Ok(()),
                Err(first_err) if is_transient_network_error(&first_err) => {
                    tracing::warn!(
                        scale_id = %scale_id,
                        did = outgoing.key.did,
                        plu = outgoing.key.plu,
                        error = %first_err,
                        "Transient driver error during PLU sync; reconnecting and retrying once"
                    );
                    match handle.connect().await {
                        Ok(_) => handle.upsert_plu(outgoing.clone()).await,
                        Err(connect_err) => Err(connect_err),
                    }
                }
                Err(err) => Err(err),
            };

            match upsert_res {
                Ok(()) => {
                    issues.check_recorded(
                        &entity_key,
                        self.record_checksum(
                            scale_id,
                            outgoing.key,
                            &outgoing.delta_hash,
                            Some((outgoing.price_1, outgoing.price_2, outgoing.price_3)),
                            &now,
                        )
                        .await,
                    );
                    issues.check_recorded(
                        &entity_key,
                        job_repo
                            .mark_scale_entity_resolved(scale_id, "plu", &entity_key)
                            .await,
                    );
                    sent_plus += 1;
                }
                Err(err) => {
                    let (error_kind, retryable) = classify_sync_error(&err);
                    let err_msg = err.to_string();
                    tracing::error!(
                        scale_id = %scale_id,
                        did = plu.key.did,
                        plu = plu.key.plu,
                        error = %err_msg,
                        error_kind = ?error_kind,
                        retryable = retryable,
                        "PLU sync failed"
                    );
                    if retryable {
                        scale_unreachable_reason = Some(err_msg.clone());
                    }
                    let status = if retryable {
                        "failed_retryable"
                    } else {
                        "rejected"
                    };
                    issues.check_queued(
                        &entity_key,
                        job_repo
                            .record_item(&SyncJobItemRecord {
                                id: new_id(),
                                job_id,
                                scale_id,
                                entity_type: "plu".to_string(),
                                entity_key: entity_key.clone(),
                                action: "upsert".to_string(),
                                status: status.to_string(),
                                error_message: Some(err_msg.clone()),
                                error_kind: Some(error_kind.as_str().to_string()),
                                retryable,
                                retry_count: 0,
                                updated_at: Utc::now().to_rfc3339(),
                            })
                            .await,
                    );
                    failures.push(SyncItemFailure {
                        entity_type: "plu".to_string(),
                        entity_key,
                        action: "upsert".to_string(),
                        error: err_msg,
                        error_kind,
                        retryable,
                    });
                    failed_plus += 1;
                }
            }
        }

        if include_deletes {
            let mut keys_to_delete: Vec<PluKey> = existing_checksums
                .keys()
                .copied()
                .filter(|k| !active_keys.contains(k))
                .collect();
            keys_to_delete.sort();

            for key in keys_to_delete {
                let entity_key = format!("{}:{}", key.did, key.plu);

                if let Some(ref offline_reason) = scale_unreachable_reason {
                    failed_plus += 1;
                    issues.check_queued(
                        &entity_key,
                        job_repo
                            .record_item(&SyncJobItemRecord {
                                id: new_id(),
                                job_id,
                                scale_id,
                                entity_type: "plu".to_string(),
                                entity_key: entity_key.clone(),
                                action: "delete".to_string(),
                                status: "failed_retryable".to_string(),
                                error_message: Some(offline_reason.clone()),
                                error_kind: Some(SyncErrorKind::Network.as_str().to_string()),
                                retryable: true,
                                retry_count: 0,
                                updated_at: Utc::now().to_rfc3339(),
                            })
                            .await,
                    );
                    failures.push(SyncItemFailure {
                        entity_type: "plu".to_string(),
                        entity_key,
                        action: "delete".to_string(),
                        error: offline_reason.clone(),
                        error_kind: SyncErrorKind::Network,
                        retryable: true,
                    });
                    continue;
                }

                let delete_res = match handle.delete_plu(key).await {
                    Ok(()) => Ok(()),
                    Err(first_err) if is_transient_network_error(&first_err) => {
                        tracing::warn!(
                            scale_id = %scale_id,
                            did = key.did,
                            plu = key.plu,
                            error = %first_err,
                            "Transient driver error during PLU delete; reconnecting and retrying once"
                        );
                        match handle.connect().await {
                            Ok(_) => handle.delete_plu(key).await,
                            Err(connect_err) => Err(connect_err),
                        }
                    }
                    Err(err) => Err(err),
                };

                match delete_res {
                    Ok(()) => {
                        issues
                            .check_recorded(&entity_key, self.delete_checksum(scale_id, key).await);
                        issues.check_recorded(
                            &entity_key,
                            job_repo
                                .mark_scale_entity_resolved(scale_id, "plu", &entity_key)
                                .await,
                        );
                        deleted_plus += 1;
                    }
                    Err(err) => {
                        let (error_kind, retryable) = classify_sync_error(&err);
                        let err_msg = err.to_string();
                        tracing::error!(
                            scale_id = %scale_id,
                            did = key.did,
                            plu = key.plu,
                            error = %err_msg,
                            error_kind = ?error_kind,
                            retryable = retryable,
                            "PLU delete failed"
                        );
                        if retryable {
                            scale_unreachable_reason = Some(err_msg.clone());
                        }
                        let status = if retryable {
                            "failed_retryable"
                        } else {
                            "rejected"
                        };
                        issues.check_queued(
                            &entity_key,
                            job_repo
                                .record_item(&SyncJobItemRecord {
                                    id: new_id(),
                                    job_id,
                                    scale_id,
                                    entity_type: "plu".to_string(),
                                    entity_key: entity_key.clone(),
                                    action: "delete".to_string(),
                                    status: status.to_string(),
                                    error_message: Some(err_msg.clone()),
                                    error_kind: Some(error_kind.as_str().to_string()),
                                    retryable,
                                    retry_count: 0,
                                    updated_at: Utc::now().to_rfc3339(),
                                })
                                .await,
                        );
                        failures.push(SyncItemFailure {
                            entity_type: "plu".to_string(),
                            entity_key,
                            action: "delete".to_string(),
                            error: err_msg,
                            error_kind,
                            retryable,
                        });
                        failed_plus += 1;
                    }
                }
            }
        }

        let attempted = sent_plus + deleted_plus + failed_plus;
        let final_status = if failed_plus == 0 {
            "completed"
        } else if sent_plus + deleted_plus > 0 {
            "partial"
        } else {
            "failed"
        };
        issues.check_recorded(
            "job",
            job_repo
                .finish_job(
                    job_id,
                    final_status,
                    attempted as i64,
                    (sent_plus + deleted_plus) as i64,
                    failed_plus as i64,
                )
                .await,
        );

        issues.report_into(&mut warnings);

        Ok(SyncReport {
            scale_id,
            mode,
            total_catalog_plus: catalog.len(),
            sent_plus,
            skipped_unchanged,
            failed_plus,
            deleted_plus,
            job_id: Some(job_id),
            aborted_offline: scale_unreachable_reason.is_some(),
            failures,
            skipped_zero_dept,
            remapped_zero_dept,
            warnings,
        })
    }

    /// Retries pending outbox items for a single scale.
    ///
    /// - When `include_rejected == false` (used by automatic reconnect retry), only items with
    ///   `status IN ('pending', 'failed_retryable') AND retryable = 1` are retried.
    /// - When `include_rejected == true` (manual user retry), protocol-rejected items are also retried.
    pub async fn retry_pending_for_scale(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        include_rejected: bool,
    ) -> Result<SyncReport, AppError> {
        let job_repo = self.job_repo();
        let pending_items = job_repo
            .list_retryable_items_for_scale(scale_id, include_rejected)
            .await?;

        if pending_items.is_empty() {
            return Ok(SyncReport {
                scale_id,
                mode: SyncMode::Delta,
                total_catalog_plus: 0,
                sent_plus: 0,
                skipped_unchanged: 0,
                failed_plus: 0,
                deleted_plus: 0,
                job_id: None,
                aborted_offline: false,
                failures: Vec::new(),
                skipped_zero_dept: 0,
                remapped_zero_dept: 0,
                warnings: Vec::new(),
            });
        }

        let handle = self.scales.get(scale_id).await?;
        let now = Utc::now().to_rfc3339();
        let job_id = new_id();

        job_repo
            .create_job(&SyncJobRecord {
                id: job_id,
                store_id,
                mode: "retry".to_string(),
                status: "running".to_string(),
                total_items: pending_items.len() as i64,
                processed_items: 0,
                failed_items: 0,
                started_at: Some(now.clone()),
                finished_at: None,
                created_at: now.clone(),
            })
            .await?;

        let mut sent_plus = 0usize;
        let mut deleted_plus = 0usize;
        let mut failed_plus = 0usize;
        let mut failures: Vec<SyncItemFailure> = Vec::new();
        let mut issues = PersistenceIssues::new(scale_id);
        let mut scale_unreachable_reason: Option<String> = None;

        for item in &pending_items {
            if item.entity_type != "plu" {
                continue;
            }

            let Some(key) = parse_plu_key(&item.entity_key) else {
                issues.check_recorded(&item.entity_key, job_repo.dismiss_item(item.id).await);
                continue;
            };

            if let Some(ref offline_reason) = scale_unreachable_reason {
                issues.check_recorded(
                    &item.entity_key,
                    job_repo
                        .update_item_retry_result(
                            item.id,
                            "failed_retryable",
                            Some(offline_reason),
                            Some(SyncErrorKind::Network.as_str()),
                            true,
                        )
                        .await,
                );
                failures.push(SyncItemFailure {
                    entity_type: item.entity_type.clone(),
                    entity_key: item.entity_key.clone(),
                    action: item.action.clone(),
                    error: offline_reason.clone(),
                    error_kind: SyncErrorKind::Network,
                    retryable: true,
                });
                failed_plus += 1;
                continue;
            }

            match item.action.as_str() {
                "delete" => {
                    // The key may belong to another PLU since this delete was queued.
                    match self.effective_plu_for_scale(store_id, scale_id, key).await {
                        Ok(None) => {}
                        Ok(Some(_)) => {
                            issues.check_recorded(
                                &item.entity_key,
                                job_repo.dismiss_item(item.id).await,
                            );
                            continue;
                        }
                        Err(err) => {
                            failures.push(SyncItemFailure {
                                entity_type: item.entity_type.clone(),
                                entity_key: item.entity_key.clone(),
                                action: item.action.clone(),
                                error: err.to_string(),
                                error_kind: SyncErrorKind::Other,
                                retryable: item.retryable,
                            });
                            failed_plus += 1;
                            continue;
                        }
                    }

                    let res = match handle.delete_plu(key).await {
                        Ok(()) => Ok(()),
                        Err(err) if is_transient_network_error(&err) => {
                            match handle.connect().await {
                                Ok(_) => handle.delete_plu(key).await,
                                Err(connect_err) => Err(connect_err),
                            }
                        }
                        Err(err) => Err(err),
                    };

                    match res {
                        Ok(()) => {
                            issues.check_recorded(
                                &item.entity_key,
                                self.delete_checksum(scale_id, key).await,
                            );
                            issues.check_recorded(
                                &item.entity_key,
                                job_repo
                                    .update_item_retry_result(item.id, "sent", None, None, false)
                                    .await,
                            );
                            deleted_plus += 1;
                        }
                        Err(err) => {
                            let (error_kind, retryable) = classify_sync_error(&err);
                            let err_msg = err.to_string();
                            if retryable {
                                scale_unreachable_reason = Some(err_msg.clone());
                            }
                            let status = if retryable {
                                "failed_retryable"
                            } else {
                                "rejected"
                            };
                            issues.check_recorded(
                                &item.entity_key,
                                job_repo
                                    .update_item_retry_result(
                                        item.id,
                                        status,
                                        Some(&err_msg),
                                        Some(error_kind.as_str()),
                                        retryable,
                                    )
                                    .await,
                            );
                            failures.push(SyncItemFailure {
                                entity_type: item.entity_type.clone(),
                                entity_key: item.entity_key.clone(),
                                action: item.action.clone(),
                                error: err_msg,
                                error_kind,
                                retryable,
                            });
                            failed_plus += 1;
                        }
                    }
                }
                "price_change" => {
                    let lookup = match self.effective_plu_for_scale(store_id, scale_id, key).await {
                        Ok(lookup) => lookup,
                        Err(err) => {
                            // The item stays queued; a failed read must not abort the whole retry.
                            failures.push(SyncItemFailure {
                                entity_type: item.entity_type.clone(),
                                entity_key: item.entity_key.clone(),
                                action: item.action.clone(),
                                error: err.to_string(),
                                error_kind: SyncErrorKind::Other,
                                retryable: item.retryable,
                            });
                            failed_plus += 1;
                            continue;
                        }
                    };
                    let Some(plu) = lookup else {
                        issues.check_recorded(
                            &item.entity_key,
                            job_repo
                                .update_item_retry_result(item.id, "sent", None, None, false)
                                .await,
                        );
                        continue;
                    };

                    let mut sent_whole_plu = false;
                    let res = match handle
                        .change_price(plu.key, plu.price_1, Some(plu.price_2), Some(plu.price_3))
                        .await
                    {
                        Ok(()) => Ok(()),
                        Err(err) if is_transient_network_error(&err) => {
                            match handle.connect().await {
                                Ok(_) => {
                                    handle
                                        .change_price(
                                            plu.key,
                                            plu.price_1,
                                            Some(plu.price_2),
                                            Some(plu.price_3),
                                        )
                                        .await
                                }
                                Err(connect_err) => Err(connect_err),
                            }
                        }
                        Err(AppError::Driver(
                            openscale_driver::DriverError::NotFound
                            | openscale_driver::DriverError::Unsupported(_),
                        )) => {
                            sent_whole_plu = true;
                            handle.upsert_plu(plu.clone()).await
                        }
                        Err(err) => Err(err),
                    };

                    match res {
                        Ok(()) => {
                            let recorded = if sent_whole_plu {
                                self.record_checksum(
                                    scale_id,
                                    plu.key,
                                    &plu.delta_hash,
                                    Some((plu.price_1, plu.price_2, plu.price_3)),
                                    &now,
                                )
                                .await
                            } else {
                                self.record_price_change(scale_id, &plu).await
                            };
                            issues.check_recorded(&item.entity_key, recorded);
                            issues.check_recorded(
                                &item.entity_key,
                                job_repo
                                    .update_item_retry_result(item.id, "sent", None, None, false)
                                    .await,
                            );
                            sent_plus += 1;
                        }
                        Err(err) => {
                            let (error_kind, retryable) = classify_sync_error(&err);
                            let err_msg = err.to_string();
                            if retryable {
                                scale_unreachable_reason = Some(err_msg.clone());
                            }
                            let status = if retryable {
                                "failed_retryable"
                            } else {
                                "rejected"
                            };
                            issues.check_recorded(
                                &item.entity_key,
                                job_repo
                                    .update_item_retry_result(
                                        item.id,
                                        status,
                                        Some(&err_msg),
                                        Some(error_kind.as_str()),
                                        retryable,
                                    )
                                    .await,
                            );
                            failures.push(SyncItemFailure {
                                entity_type: item.entity_type.clone(),
                                entity_key: item.entity_key.clone(),
                                action: item.action.clone(),
                                error: err_msg,
                                error_kind,
                                retryable,
                            });
                            failed_plus += 1;
                        }
                    }
                }
                _ => {
                    let lookup = match self.effective_plu_for_scale(store_id, scale_id, key).await {
                        Ok(lookup) => lookup,
                        Err(err) => {
                            // The item stays queued; a failed read must not abort the whole retry.
                            failures.push(SyncItemFailure {
                                entity_type: item.entity_type.clone(),
                                entity_key: item.entity_key.clone(),
                                action: item.action.clone(),
                                error: err.to_string(),
                                error_kind: SyncErrorKind::Other,
                                retryable: item.retryable,
                            });
                            failed_plus += 1;
                            continue;
                        }
                    };
                    let Some(plu) = lookup else {
                        issues.check_recorded(
                            &item.entity_key,
                            job_repo
                                .update_item_retry_result(item.id, "sent", None, None, false)
                                .await,
                        );
                        continue;
                    };

                    let res = match handle.upsert_plu(plu.clone()).await {
                        Ok(()) => Ok(()),
                        Err(err) if is_transient_network_error(&err) => {
                            match handle.connect().await {
                                Ok(_) => handle.upsert_plu(plu.clone()).await,
                                Err(connect_err) => Err(connect_err),
                            }
                        }
                        Err(err) => Err(err),
                    };

                    match res {
                        Ok(()) => {
                            issues.check_recorded(
                                &item.entity_key,
                                self.record_checksum(
                                    scale_id,
                                    plu.key,
                                    &plu.delta_hash,
                                    Some((plu.price_1, plu.price_2, plu.price_3)),
                                    &now,
                                )
                                .await,
                            );
                            issues.check_recorded(
                                &item.entity_key,
                                job_repo
                                    .update_item_retry_result(item.id, "sent", None, None, false)
                                    .await,
                            );
                            sent_plus += 1;
                        }
                        Err(err) => {
                            let (error_kind, retryable) = classify_sync_error(&err);
                            let err_msg = err.to_string();
                            if retryable {
                                scale_unreachable_reason = Some(err_msg.clone());
                            }
                            let status = if retryable {
                                "failed_retryable"
                            } else {
                                "rejected"
                            };
                            issues.check_recorded(
                                &item.entity_key,
                                job_repo
                                    .update_item_retry_result(
                                        item.id,
                                        status,
                                        Some(&err_msg),
                                        Some(error_kind.as_str()),
                                        retryable,
                                    )
                                    .await,
                            );
                            failures.push(SyncItemFailure {
                                entity_type: item.entity_type.clone(),
                                entity_key: item.entity_key.clone(),
                                action: item.action.clone(),
                                error: err_msg,
                                error_kind,
                                retryable,
                            });
                            failed_plus += 1;
                        }
                    }
                }
            }
        }

        let final_status = if failed_plus == 0 {
            "completed"
        } else if sent_plus + deleted_plus > 0 {
            "partial"
        } else {
            "failed"
        };
        issues.check_recorded(
            "job",
            job_repo
                .finish_job(
                    job_id,
                    final_status,
                    pending_items.len() as i64,
                    (sent_plus + deleted_plus) as i64,
                    failed_plus as i64,
                )
                .await,
        );

        let mut warnings = Vec::new();
        issues.report_into(&mut warnings);

        Ok(SyncReport {
            scale_id,
            mode: SyncMode::Delta,
            total_catalog_plus: pending_items.len(),
            sent_plus,
            skipped_unchanged: 0,
            failed_plus,
            deleted_plus,
            job_id: Some(job_id),
            aborted_offline: scale_unreachable_reason.is_some(),
            failures,
            skipped_zero_dept: 0,
            remapped_zero_dept: 0,
            warnings,
        })
    }

    /// Records that a scale received the full `plu` (e.g. fallback upsert during price change).
    pub async fn record_full_plu_sync(&self, scale_id: Uuid, plu: &Plu) -> Result<(), AppError> {
        let hash = if plu.delta_hash.is_empty() {
            plu.compute_delta_hash()
        } else {
            plu.delta_hash.clone()
        };
        self.record_checksum(
            scale_id,
            plu.key,
            &hash,
            Some((plu.price_1, plu.price_2, plu.price_3)),
            &Utc::now().to_rfc3339(),
        )
        .await
    }

    /// Records that a scale received only the prices of `plu`.
    ///
    /// The PLU counts as fully synced only if the scale already held everything else, that is, if
    /// `plu` at the previously synced prices matches the recorded hash. Otherwise that hash stays,
    /// so the next delta sync still sends the pending changes.
    pub async fn record_price_change(&self, scale_id: Uuid, plu: &Plu) -> Result<(), AppError> {
        let repo = ScaleSyncStateRepository::new(self.db.pool().clone());
        let hash = match repo.get_plu_checksum(scale_id, plu.key).await? {
            Some((recorded, Some((price_1, price_2, price_3)))) => {
                let before = Plu {
                    price_1,
                    price_2,
                    price_3,
                    ..plu.clone()
                };
                if before.compute_delta_hash() == recorded {
                    plu.compute_delta_hash()
                } else {
                    recorded
                }
            }
            Some((recorded, None)) => recorded,
            None => String::new(),
        };
        self.record_checksum(
            scale_id,
            plu.key,
            &hash,
            Some((plu.price_1, plu.price_2, plu.price_3)),
            &Utc::now().to_rfc3339(),
        )
        .await
    }

    async fn delete_checksum(&self, scale_id: Uuid, key: PluKey) -> Result<(), AppError> {
        let repo = ScaleSyncStateRepository::new(self.db.pool().clone());
        Ok(repo.delete_plu_checksum(scale_id, key).await?)
    }

    async fn load_checksums(&self, scale_id: Uuid) -> Result<HashMap<PluKey, String>, AppError> {
        let repo = ScaleSyncStateRepository::new(self.db.pool().clone());
        Ok(repo.load_plu_checksums(scale_id).await?)
    }

    async fn record_checksum(
        &self,
        scale_id: Uuid,
        key: PluKey,
        delta_hash: &str,
        synced_prices: Option<(MoneyCents, MoneyCents, MoneyCents)>,
        synced_at: &str,
    ) -> Result<(), AppError> {
        let repo = ScaleSyncStateRepository::new(self.db.pool().clone());
        Ok(repo
            .upsert_plu_checksum(scale_id, key, delta_hash, synced_prices, synced_at)
            .await?)
    }
}

fn parse_plu_key(entity_key: &str) -> Option<PluKey> {
    let (did_s, plu_s) = entity_key.split_once(':')?;
    let did = did_s.parse::<u32>().ok()?;
    let plu = plu_s.parse::<u64>().ok()?;
    PluKey::new(did, plu).ok()
}
