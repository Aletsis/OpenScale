//! Builds scale-specific catalogs, calculates deltas, and coordinates durable synchronization.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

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
use crate::move_delivery::{MoveDeliveryReport, accepts_did};
use crate::persistence_issues::PersistenceIssues;
use crate::scale_manager::ScaleManager;

/// Selects whether synchronization sends only changed PLUs or the entire effective catalog.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncMode {
    Delta,
    Full,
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
    pub sent_departments: usize,
    #[serde(default)]
    pub deleted_departments: usize,
    #[serde(default)]
    pub job_id: Option<Uuid>,
    #[serde(default)]
    pub aborted_offline: bool,
    #[serde(default)]
    pub failures: Vec<SyncItemFailure>,
    /// PLUs left out because the scale's family does not accept their department number.
    #[serde(default)]
    pub excluded_plus: usize,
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
    /// Departments whose PLUs are not sent because the scale's family does not accept them.
    #[serde(default)]
    pub excluded_departments: Vec<ExcludedDepartment>,
    /// PLUs left out of the counts above because a department move is still pending on the scale.
    #[serde(default)]
    pub moving_plus: usize,
}

/// A department a scale cannot hold, with the PLUs that therefore do not reach it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExcludedDepartment {
    pub did: u32,
    pub plus: usize,
    /// The user chose to leave it out, so it is not reported as a problem.
    pub acknowledged: bool,
}

/// Catalog of a scale: what it must hold and what its family leaves out.
pub(crate) struct ScaleCatalog {
    pub plus: Vec<Plu>,
    excluded: Vec<Plu>,
    pub excluded_departments: Vec<ExcludedDepartment>,
}

impl ScaleCatalog {
    /// Copies on the scale that no longer belong to the catalog.
    ///
    /// Leaving a department out does not delete it. That includes the copies older versions sent
    /// to XTi scales from department 0 under another number: they stay until the user moves it.
    fn orphans<V>(&self, held: &HashMap<PluKey, V>) -> Vec<PluKey> {
        let active: HashSet<PluKey> = self.plus.iter().map(|p| p.key).collect();
        let excluded: HashSet<PluKey> = self.excluded.iter().map(|p| p.key).collect();
        let from_zero: HashSet<u64> = excluded
            .iter()
            .filter(|k| k.did == 0)
            .map(|k| k.plu)
            .collect();
        let mut orphans: Vec<PluKey> = held
            .keys()
            .copied()
            .filter(|k| !active.contains(k) && !excluded.contains(k) && !from_zero.contains(&k.plu))
            .collect();
        orphans.sort();
        orphans
    }

    /// One warning per department the user has not decided about yet.
    fn warnings(&self) -> impl Iterator<Item = String> + '_ {
        self.excluded_departments
            .iter()
            .filter(|d| !d.acknowledged)
            .map(|d| {
                format!(
                    "El departamento {} no cabe en esta báscula: {} producto(s) no se enviaron",
                    d.did, d.plus
                )
            })
    }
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
    /// One lock per scale, so a sync, a retry and a department move never overlap on it.
    locks: Arc<std::sync::Mutex<HashMap<Uuid, Arc<tokio::sync::Mutex<()>>>>>,
}

impl SyncEngine {
    /// Creates a sync coordinator using the shared database and scale actor manager.
    pub fn new(db: Database, scales: ScaleManager) -> Self {
        Self {
            db,
            scales,
            locks: Arc::default(),
        }
    }

    pub(crate) fn db(&self) -> &Database {
        &self.db
    }

    pub(crate) fn scales(&self) -> &ScaleManager {
        &self.scales
    }

    /// Waits until nothing else is synchronizing this scale. Not reentrant.
    pub(crate) async fn lock_scale(&self, scale_id: Uuid) -> tokio::sync::OwnedMutexGuard<()> {
        let lock = Arc::clone(
            self.locks
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .entry(scale_id)
                .or_default(),
        );
        lock.lock_owned().await
    }

    pub fn job_repo(&self) -> SyncJobRepository {
        SyncJobRepository::new(self.db.pool().clone())
    }

    /// Reads all PLUs from a physical scale and imports them into the local SQLite Master Catalog,
    /// non-destructively preserving family-specific fields on PLUs that already exist locally.
    pub async fn import_from_scale(&self, scale_id: Uuid) -> Result<usize, AppError> {
        if self.review_pending(scale_id).await? {
            return Err(AppError::Validation(
                "Falta revisar los departamentos de esta báscula antes de importar".to_string(),
            ));
        }
        self.ensure_no_unfinished_moves(scale_id).await?;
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
    /// the tare weights that XTi scales need. Departments its family does not accept are left out.
    pub async fn effective_catalog_for_scale(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
    ) -> Result<Vec<Plu>, AppError> {
        Ok(self.scale_catalog(store_id, scale_id).await?.plus)
    }

    pub(crate) async fn scale_catalog(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
    ) -> Result<ScaleCatalog, AppError> {
        let plus = PluRepository::new(self.db.pool().clone())
            .list_active(store_id)
            .await?;
        let Some(scale) = ScaleRepository::new(self.db.pool().clone())
            .get_by_id(store_id, scale_id)
            .await?
        else {
            return Ok(ScaleCatalog {
                plus,
                excluded: Vec::new(),
                excluded_departments: Vec::new(),
            });
        };
        let plus = self.resolve_plus_for_scale(&scale, plus).await?;
        let (plus, excluded): (Vec<Plu>, Vec<Plu>) = plus
            .into_iter()
            .partition(|p| accepts_did(scale.family, p.key.did));

        let mut counts: BTreeMap<u32, usize> = BTreeMap::new();
        for plu in &excluded {
            *counts.entry(plu.key.did).or_default() += 1;
        }
        let acknowledged: HashSet<u32> = if counts.is_empty() {
            HashSet::new()
        } else {
            MasterTablesRepository::new(self.db.pool().clone())
                .list_department_exclusions(store_id)
                .await?
                .into_iter()
                .filter(|(family, _)| *family == scale.family)
                .map(|(_, did)| did)
                .collect()
        };
        Ok(ScaleCatalog {
            plus,
            excluded,
            excluded_departments: counts
                .into_iter()
                .map(|(did, plus)| ExcludedDepartment {
                    did,
                    plus,
                    acknowledged: acknowledged.contains(&did),
                })
                .collect(),
        })
    }

    /// Applies the tares, assortment and prices that `scale` uses to catalog PLUs.
    async fn resolve_plus_for_scale(
        &self,
        scale: &Scale,
        mut plus: Vec<Plu>,
    ) -> Result<Vec<Plu>, AppError> {
        self.resolve_tares_for_scale(scale, &mut plus).await?;
        let Some(branch_id) = scale.branch_id else {
            return Ok(plus);
        };
        let branch_repo = BranchRepository::new(self.db.pool().clone());
        let Some(branch) = branch_repo
            .get_by_id(scale.meta.store_id, branch_id)
            .await?
        else {
            return Ok(plus);
        };

        if branch.catalog_mode != BranchCatalogMode::All {
            let allowed: HashSet<PluKey> = branch_repo
                .list_plu_keys(branch_id)
                .await?
                .into_iter()
                .collect();
            plus.retain(|plu| allowed.contains(&plu.key));
        }

        let price_overrides: HashMap<PluKey, BranchPluPrice> = branch_repo
            .list_plu_prices(branch_id)
            .await?
            .into_iter()
            .map(|p| (p.key, p))
            .collect();
        for plu in &mut plus {
            if let Some(ov) = price_overrides.get(&plu.key) {
                plu.price_1 = ov.price_1;
                plu.price_2 = ov.price_2;
                plu.price_3 = ov.price_3;
                plu.delta_hash = plu.compute_delta_hash();
            }
        }
        Ok(plus)
    }

    /// Resolves a single PLU as [`Self::effective_catalog_for_scale`] would send it to the scale,
    /// or `None` when the scale must not have it.
    pub async fn effective_plu_for_scale(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        key: PluKey,
    ) -> Result<Option<Plu>, AppError> {
        let plu_repo = PluRepository::new(self.db.pool().clone());
        let Some(plu) = plu_repo.get_by_key(store_id, key).await? else {
            return Ok(None);
        };
        let Some(scale) = ScaleRepository::new(self.db.pool().clone())
            .get_by_id(store_id, scale_id)
            .await?
        else {
            return Ok(Some(plu));
        };
        if !accepts_did(scale.family, key.did) {
            return Ok(None);
        }
        Ok(self.resolve_plus_for_scale(&scale, vec![plu]).await?.pop())
    }

    /// Returns all recorded per-scale PLU sync states (hash + last synced prices) for active scales.
    pub async fn list_scale_plu_sync_states(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<ScalePluSyncState>, AppError> {
        let repo = ScaleSyncStateRepository::new(self.db.pool().clone());
        Ok(repo.list_scale_plu_sync_states(store_id).await?)
    }

    /// Previews which PLUs are new, modified, or removed for a specific scale before sending.
    pub async fn preview_delta_sync(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
    ) -> Result<DeltaSyncPreview, AppError> {
        let catalog = self.scale_catalog(store_id, scale_id).await?;
        let existing_checksums = self.load_checksums(scale_id).await?;
        let moving = self.keys_being_moved(scale_id).await?;

        let mut deleted_keys = catalog.orphans(&existing_checksums);
        deleted_keys.retain(|k| !moving.contains(k));

        let mut new_plus = Vec::new();
        let mut modified_plus = Vec::new();
        let mut unchanged_count = 0usize;
        for plu in catalog.plus {
            if moving.contains(&plu.key) {
                continue;
            }
            match existing_checksums.get(&plu.key) {
                None => new_plus.push(plu),
                Some(hash) if hash != &plu.delta_hash => modified_plus.push(plu),
                Some(_) => unchanged_count += 1,
            }
        }

        Ok(DeltaSyncPreview {
            scale_id,
            new_plus,
            modified_plus,
            deleted_keys,
            unchanged_count,
            excluded_departments: catalog.excluded_departments,
            moving_plus: moving.len(),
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
        let _guard = self.lock_scale(scale_id).await;
        self.require_reviewed(store_id, scale_id).await?;
        // Pending department moves go first. What they could not finish is left alone below.
        let moves = self.deliver_moves_locked(store_id, scale_id, true).await?;
        let mut report = self
            .sync_catalog(
                store_id,
                scale_id,
                mode,
                include_deletes,
                moves.offline_reason.clone(),
            )
            .await?;
        add_move_results(&mut report, moves);
        Ok(report)
    }

    /// Sends the catalog. With `offline_reason`, the scale already failed to answer, so everything
    /// is queued without trying.
    async fn sync_catalog(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        mode: SyncMode,
        include_deletes: bool,
        offline_reason: Option<String>,
    ) -> Result<SyncReport, AppError> {
        let handle = self.scales.get(scale_id).await?;
        let scale_family = ScaleRepository::new(self.db.pool().clone())
            .get_by_id(store_id, scale_id)
            .await?
            .map(|s| s.family);
        let is_xti = scale_family == Some(ScaleFamily::AveryBerkelXti);
        let catalog = self.scale_catalog(store_id, scale_id).await?;
        let existing_checksums = self.load_checksums(scale_id).await?;
        let moving = self.keys_being_moved(scale_id).await?;
        let job_repo = self.job_repo();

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
        let mut failed_plus = 0usize;
        let mut deleted_plus = 0usize;
        let mut sent_departments = 0usize;
        let mut deleted_departments = 0usize;
        let mut failures: Vec<SyncItemFailure> = Vec::new();
        let mut warnings: Vec<String> = catalog.warnings().collect();
        let mut issues = PersistenceIssues::new(scale_id);
        let mut scale_unreachable_reason = offline_reason;

        if scale_unreachable_reason.is_none() {
            let active_plu_dids: HashSet<u32> = catalog.plus.iter().map(|p| p.key.did).collect();
            let (dept_sent, dept_deleted) = self
                .sync_departments_for_scale(
                    store_id,
                    scale_family,
                    &handle,
                    include_deletes,
                    &active_plu_dids,
                    &mut warnings,
                )
                .await?;
            sent_departments = dept_sent;
            deleted_departments = dept_deleted;
        }

        for outgoing in &catalog.plus {
            if moving.contains(&outgoing.key) {
                continue;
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
                        did = outgoing.key.did,
                        plu = outgoing.key.plu,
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
            let mut keys_to_delete = catalog.orphans(&existing_checksums);
            keys_to_delete.retain(|k| !moving.contains(k));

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
            total_catalog_plus: catalog.plus.len(),
            sent_plus,
            skipped_unchanged,
            failed_plus,
            deleted_plus,
            sent_departments,
            deleted_departments,
            job_id: Some(job_id),
            aborted_offline: scale_unreachable_reason.is_some(),
            failures,
            excluded_plus: catalog.excluded.len(),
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
        let _guard = self.lock_scale(scale_id).await;
        self.require_reviewed(store_id, scale_id).await?;
        let moves = self
            .deliver_moves_locked(store_id, scale_id, include_rejected)
            .await?;
        let mut report = self
            .retry_queue(
                store_id,
                scale_id,
                include_rejected,
                moves.offline_reason.clone(),
            )
            .await?;
        add_move_results(&mut report, moves);
        Ok(report)
    }

    /// Retries the queue, without trying anything if `offline_reason` says the scale is down.
    async fn retry_queue(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        include_rejected: bool,
        offline_reason: Option<String>,
    ) -> Result<SyncReport, AppError> {
        let job_repo = self.job_repo();
        let moving = self.keys_being_moved(scale_id).await?;
        let mut pending_items = job_repo
            .list_retryable_items_for_scale(scale_id, include_rejected)
            .await?;
        pending_items
            .retain(|i| !parse_plu_key(&i.entity_key).is_some_and(|k| moving.contains(&k)));

        if pending_items.is_empty() {
            return Ok(SyncReport {
                scale_id,
                mode: SyncMode::Delta,
                total_catalog_plus: 0,
                sent_plus: 0,
                skipped_unchanged: 0,
                failed_plus: 0,
                deleted_plus: 0,
                sent_departments: 0,
                deleted_departments: 0,
                job_id: None,
                aborted_offline: false,
                failures: Vec::new(),
                excluded_plus: 0,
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
        let mut scale_unreachable_reason = offline_reason;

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
            sent_departments: 0,
            deleted_departments: 0,
            job_id: Some(job_id),
            aborted_offline: scale_unreachable_reason.is_some(),
            failures,
            excluded_plus: 0,
            warnings,
        })
    }

    /// Sends compatible active departments (and deleted departments when `include_deletes` is
    /// enabled) to the target scale before PLUs are pushed.
    async fn sync_departments_for_scale(
        &self,
        store_id: Uuid,
        scale_family: Option<ScaleFamily>,
        handle: &crate::scale_manager::ScaleHandle,
        include_deletes: bool,
        active_plu_dids: &HashSet<u32>,
        warnings: &mut Vec<String>,
    ) -> Result<(usize, usize), AppError> {
        let master_repo = MasterTablesRepository::new(self.db.pool().clone());
        let active_depts = master_repo.list_departments(store_id).await?;
        let mut sent = 0usize;
        let mut deleted = 0usize;

        for dept in active_depts {
            if scale_family.is_some_and(|family| !accepts_did(family, dept.did)) {
                continue;
            }
            let did = dept.did;
            match handle.upsert_department(dept.clone()).await {
                Ok(()) => sent += 1,
                Err(AppError::Driver(openscale_driver::DriverError::Unsupported(_))) => {
                    return Ok((sent, deleted));
                }
                Err(err) if is_transient_network_error(&err) => {
                    if handle.connect().await.is_ok()
                        && handle.upsert_department(dept).await.is_ok()
                    {
                        sent += 1;
                    } else {
                        warnings.push(format!(
                            "No se pudo enviar el departamento {did} por desconexión: {err}"
                        ));
                        return Ok((sent, deleted));
                    }
                }
                Err(err) => {
                    warnings.push(format!(
                        "No se pudo sincronizar el departamento {did}: {err}"
                    ));
                }
            }
        }

        if include_deletes {
            let deleted_depts = master_repo.list_deleted_departments(store_id).await?;
            for dept in deleted_depts {
                if active_plu_dids.contains(&dept.did)
                    || scale_family.is_some_and(|family| !accepts_did(family, dept.did))
                {
                    continue;
                }
                let did = dept.did;
                match handle.delete_department(did).await {
                    Ok(()) => deleted += 1,
                    Err(AppError::Driver(openscale_driver::DriverError::Unsupported(_))) => {
                        warnings.push(format!(
                            "La báscula no soporta eliminar el departamento {did}."
                        ));
                    }
                    Err(err) if is_transient_network_error(&err) => {
                        if handle.connect().await.is_ok()
                            && handle.delete_department(did).await.is_ok()
                        {
                            deleted += 1;
                        } else {
                            warnings.push(format!(
                                "No se pudo eliminar el departamento {did} por desconexión: {err}"
                            ));
                            return Ok((sent, deleted));
                        }
                    }
                    Err(err) => {
                        warnings.push(format!("No se pudo eliminar el departamento {did}: {err}"));
                    }
                }
            }
        }

        Ok((sent, deleted))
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

    pub(crate) async fn delete_checksum(
        &self,
        scale_id: Uuid,
        key: PluKey,
    ) -> Result<(), AppError> {
        let repo = ScaleSyncStateRepository::new(self.db.pool().clone());
        Ok(repo.delete_plu_checksum(scale_id, key).await?)
    }

    pub(crate) async fn load_checksums(
        &self,
        scale_id: Uuid,
    ) -> Result<HashMap<PluKey, String>, AppError> {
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

/// Counts the work of the department moves in the report of the sync that ran them.
fn add_move_results(report: &mut SyncReport, moves: MoveDeliveryReport) {
    report.sent_plus += moves.written_plus;
    report.deleted_plus += moves.deleted_plus;
    report.failed_plus += moves.failures.len();
    report.aborted_offline |= moves.offline_reason.is_some();
    report.failures.splice(0..0, moves.failures);
    if moves.remaining > 0 {
        report.warnings.push(
            "Hay un movimiento de departamento pendiente; mientras tanto la báscula conserva el \
             número y el precio anteriores de esos productos"
                .to_string(),
        );
    }
    report.warnings.extend(moves.warnings);
}

pub(crate) fn parse_plu_key(entity_key: &str) -> Option<PluKey> {
    let (did_s, plu_s) = entity_key.split_once(':')?;
    let did = did_s.parse::<u32>().ok()?;
    let plu = plu_s.parse::<u64>().ok()?;
    PluKey::new(did, plu).ok()
}
