//! Public application facade for catalog, branch, scale, and synchronization workflows.
//!
//! Methods in [`OpenScaleApp`] combine repository operations with scale-driver calls so UI and
//! API layers can use the same application behavior.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{
    AuditLog, BarcodeFormat, Branch, BranchOperator, BranchPluPrice, Department,
    KeyboardDeployPayload, KeyboardDeployReport, KeyboardDeployTarget, KeyboardScaleDeployResult,
    LabelFormat, MoneyCents, Plu, PluKey, SalesSnapshot, Scale, ScaleFamily, ScaleOperatorRecord,
    ScalePluSyncState, ScaleSalesReport, StoredText, SyncMetadata, Tare, TaxRate,
};
use openscale_driver::{DiscoveredScale, ScaleDriverFactory};
use openscale_storage::repos::{
    AuditRepository, BranchRepository, MasterTablesRepository, OperatorRepository, PluRepository,
    SalesSnapshotRepository, ScaleConfigProfile, ScaleRepository, SettingsRepository,
    SyncJobItemRecord, SyncJobRecord, SyncJobRepository,
};
use openscale_storage::{DEFAULT_LOCAL_STORE_ID, Database};
use serde::{Deserialize, Serialize};
use tokio::task::JoinSet;
use uuid::Uuid;

use crate::audit_engine::{ScalePluAuditReport, audit_scale_plus as audit_scale_plus_impl};
use crate::error::AppError;
use crate::health_monitor::{
    ScaleHealthCheckResult, check_all_scales_health as check_all_scales_health_impl,
    check_scale_health as check_scale_health_impl,
    start_health_monitor as start_health_monitor_impl,
};
use crate::identity::{DiscoveredScaleMatch, classify_discovered_scales};
use crate::import_engine::{
    ImportSelection, ScaleImportApplyRequest, ScaleImportPreview, ScaleImportResult,
    apply_scale_import as apply_scale_import_impl,
    preview_import_from_scale as preview_import_from_scale_impl,
};
use crate::scale_manager::ScaleManager;
use crate::service_port::ServicePortPool;
use crate::sync_engine::{
    DeltaSyncPreview, SyncEngine, SyncErrorKind, SyncItemFailure, SyncMode, SyncReport,
    ZeroDeptPolicy, classify_sync_error, is_transient_network_error,
};

/// A PLU's new prices; omitted secondary prices remain unchanged.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PriceChangeItem {
    pub key: PluKey,
    pub price_1: MoneyCents,
    #[serde(default)]
    pub price_2: Option<MoneyCents>,
    #[serde(default)]
    pub price_3: Option<MoneyCents>,
}

/// Result of applying a price update to one scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PriceChangeScaleResult {
    pub scale_id: Uuid,
    pub updated: usize,
    pub failed: usize,
    pub error: Option<String>,
    #[serde(default)]
    pub aborted_offline: bool,
    #[serde(default)]
    pub failures: Vec<SyncItemFailure>,
}

/// Catalog update summary and optional per-scale fast price writes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PriceChangeReport {
    pub updated_catalog: usize,
    pub scale_results: Vec<PriceChangeScaleResult>,
}

/// Summary of operators read from and imported from a scale into a branch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OperatorImportResult {
    pub scale_id: Uuid,
    pub branch_id: Uuid,
    pub total_read: usize,
    pub imported: usize,
    pub skipped_default: usize,
}

/// Per-scale result when synchronizing branch operators.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OperatorScaleSyncResult {
    pub scale_id: Uuid,
    pub scale_name: String,
    pub updated: usize,
    pub failed: usize,
    #[serde(default)]
    pub keys_updated: usize,
    #[serde(default)]
    pub keys_failed: usize,
    pub error: Option<String>,
    #[serde(default)]
    pub aborted_offline: bool,
}

/// Summary of a branch-operator synchronization across the selected scales.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OperatorSyncReport {
    pub branch_id: Uuid,
    pub scale_results: Vec<OperatorScaleSyncResult>,
}

/// Result of writing a barcode format and optionally selecting it as a scale default.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BarcodeScaleDeployResult {
    pub scale_id: Uuid,
    pub scale_name: String,
    pub format_written: bool,
    pub default_bid_updated: bool,
    pub error: Option<String>,
}

/// Aggregate results from deploying a barcode format to multiple scales.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BarcodeDeployReport {
    pub bid: u16,
    pub total_scales: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub results: Vec<BarcodeScaleDeployResult>,
}

/// High-level application facade shared by Phase 1 Tauri IPC and Phase 2 Axum API.
#[derive(Clone)]
pub struct OpenScaleApp {
    pub store_id: Uuid,
    pub db: Database,
    pub scales: ScaleManager,
    pub sync: SyncEngine,
    pub(crate) service_port: ServicePortPool,
}

impl OpenScaleApp {
    /// Builds the app facade with the default, unconfigured driver factory.
    ///
    /// Use [`Self::with_driver_factory`] when the application must communicate with devices.
    pub fn new(db: Database) -> Self {
        let scales = ScaleManager::new();
        let sync = SyncEngine::new(db.clone(), scales.clone());
        let service_port = ServicePortPool::new(scales.driver_factory_arc());
        Self {
            store_id: DEFAULT_LOCAL_STORE_ID,
            db,
            scales,
            sync,
            service_port,
        }
    }

    /// Builds the app facade with the provided scale-driver factory.
    pub fn with_driver_factory(db: Database, driver_factory: Arc<dyn ScaleDriverFactory>) -> Self {
        let scales = ScaleManager::with_driver_factory(driver_factory.clone());
        let sync = SyncEngine::new(db.clone(), scales.clone());
        let service_port = ServicePortPool::new(driver_factory);
        Self {
            store_id: DEFAULT_LOCAL_STORE_ID,
            db,
            scales,
            sync,
            service_port,
        }
    }

    pub fn scale_repo(&self) -> ScaleRepository {
        ScaleRepository::new(self.db.pool().clone())
    }

    pub fn branch_repo(&self) -> BranchRepository {
        BranchRepository::new(self.db.pool().clone())
    }

    pub fn plu_repo(&self) -> PluRepository {
        PluRepository::new(self.db.pool().clone())
    }

    pub fn master_tables_repo(&self) -> MasterTablesRepository {
        MasterTablesRepository::new(self.db.pool().clone())
    }

    pub fn operator_repo(&self) -> OperatorRepository {
        OperatorRepository::new(self.db.pool().clone())
    }

    pub fn sales_repo(&self) -> SalesSnapshotRepository {
        SalesSnapshotRepository::new(self.db.pool().clone())
    }

    pub fn audit_repo(&self) -> AuditRepository {
        AuditRepository::new(self.db.pool().clone())
    }

    pub fn settings_repo(&self) -> SettingsRepository {
        SettingsRepository::new(self.db.pool().clone())
    }

    pub fn sync_job_repo(&self) -> SyncJobRepository {
        SyncJobRepository::new(self.db.pool().clone())
    }

    /// Reads an application setting by key.
    pub async fn get_app_setting(&self, key: &str) -> Result<Option<String>, AppError> {
        Ok(self.settings_repo().get_app_setting(key).await?)
    }

    /// Saves the JSON-encoded value for an application setting.
    pub async fn set_app_setting(&self, key: &str, value_json: &str) -> Result<(), AppError> {
        Ok(self
            .settings_repo()
            .set_app_setting(key, value_json)
            .await?)
    }

    /// Retrieves a scale configuration profile by its scope, target, and family.
    pub async fn get_scale_config_profile(
        &self,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<Option<ScaleConfigProfile>, AppError> {
        Ok(self
            .settings_repo()
            .get_profile(self.store_id, scope, target_id, family)
            .await?)
    }

    /// Lists saved profiles, optionally restricted to one scale family.
    pub async fn list_scale_config_profiles(
        &self,
        family: Option<&str>,
    ) -> Result<Vec<ScaleConfigProfile>, AppError> {
        Ok(self
            .settings_repo()
            .list_profiles(self.store_id, family)
            .await?)
    }

    /// Saves a profile under this app's store ID, overriding any store ID on the input.
    pub async fn save_scale_config_profile(
        &self,
        mut profile: ScaleConfigProfile,
    ) -> Result<ScaleConfigProfile, AppError> {
        profile.store_id = self.store_id;
        self.settings_repo().upsert_profile(&profile).await?;
        Ok(profile)
    }

    /// Deletes the profile identified by its scope, target, and family.
    pub async fn delete_scale_config_profile(
        &self,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<bool, AppError> {
        Ok(self
            .settings_repo()
            .delete_profile(self.store_id, scope, target_id, family)
            .await?)
    }

    /// Discovers network-visible scales without comparing them to the registered inventory.
    pub async fn discover_scales(
        &self,
        timeout: Duration,
    ) -> Result<Vec<DiscoveredScale>, AppError> {
        Ok(self
            .scales
            .driver_factory()
            .discover_scales(timeout, &[], &[])
            .await?)
    }

    /// Discovers network-visible scales and classifies each against the registered inventory.
    pub async fn discover_scales_with_identity(
        &self,
        timeout: Duration,
    ) -> Result<Vec<DiscoveredScaleMatch>, AppError> {
        let found = self
            .scales
            .driver_factory()
            .discover_scales(timeout, &[], &[])
            .await?;
        let registered = self.list_scales().await?;
        Ok(classify_discovered_scales(&found, &registered))
    }

    /// Updates a scale's IP address (e.g. after DHCP change) while preserving its ID,
    /// history, and `scale_plu_checksums`, and restarts its TCP actor.
    pub async fn reassign_scale_ip(
        &self,
        scale_id: Uuid,
        new_ip: String,
    ) -> Result<Scale, AppError> {
        let mut scale = self
            .scale_repo()
            .get_by_id(self.store_id, scale_id)
            .await?
            .ok_or(AppError::ScaleNotRegistered(scale_id))?;
        scale.ip_address = new_ip.trim().to_string();
        scale.meta.updated_at = Utc::now();
        self.scale_repo().upsert(&scale).await?;
        self.scales.register_scale(&scale).await;
        Ok(scale)
    }

    /// Swaps two registered scales' IP addresses and restarts both scale actors.
    pub async fn swap_scale_ips(
        &self,
        scale_a_id: Uuid,
        scale_b_id: Uuid,
    ) -> Result<(Scale, Scale), AppError> {
        let mut a = self
            .scale_repo()
            .get_by_id(self.store_id, scale_a_id)
            .await?
            .ok_or(AppError::ScaleNotRegistered(scale_a_id))?;
        let mut b = self
            .scale_repo()
            .get_by_id(self.store_id, scale_b_id)
            .await?
            .ok_or(AppError::ScaleNotRegistered(scale_b_id))?;

        std::mem::swap(&mut a.ip_address, &mut b.ip_address);
        let now = Utc::now();
        a.meta.updated_at = now;
        b.meta.updated_at = now;

        self.scale_repo().upsert(&a).await?;
        self.scale_repo().upsert(&b).await?;
        self.scales.register_scale(&a).await;
        self.scales.register_scale(&b).await;
        Ok((a, b))
    }

    /// Lists active branches belonging to this app's store.
    pub async fn list_branches(&self) -> Result<Vec<Branch>, AppError> {
        Ok(self.branch_repo().list_active(self.store_id).await?)
    }

    /// Creates or updates a branch in the local catalog.
    pub async fn upsert_branch(&self, branch: Branch) -> Result<Branch, AppError> {
        self.branch_repo().upsert(&branch).await?;
        Ok(branch)
    }

    /// Soft-deletes a branch from the local catalog.
    pub async fn delete_branch(&self, branch_id: Uuid) -> Result<bool, AppError> {
        Ok(self
            .branch_repo()
            .soft_delete(self.store_id, branch_id)
            .await?)
    }

    /// Lists the PLU keys selected for a branch-specific catalog.
    pub async fn list_branch_plu_keys(&self, branch_id: Uuid) -> Result<Vec<PluKey>, AppError> {
        Ok(self.branch_repo().list_plu_keys(branch_id).await?)
    }

    /// Associates the provided PLU keys with a branch, replacing its current key selection.
    pub async fn set_branch_plu_keys(
        &self,
        branch_id: Uuid,
        keys: Vec<PluKey>,
    ) -> Result<usize, AppError> {
        Ok(self.branch_repo().set_plu_keys(branch_id, &keys).await?)
    }

    /// Lists branch-specific price overrides, or all overrides when no branch is specified.
    pub async fn list_branch_plu_prices(
        &self,
        branch_id: Option<Uuid>,
    ) -> Result<Vec<BranchPluPrice>, AppError> {
        let repo = self.branch_repo();
        match branch_id {
            Some(bid) => Ok(repo.list_plu_prices(bid).await?),
            None => Ok(repo.list_all_plu_prices(self.store_id).await?),
        }
    }

    /// Adds or updates the branch-specific prices used when building that branch's scale catalog.
    pub async fn set_branch_plu_price(
        &self,
        branch_id: Uuid,
        key: PluKey,
        price_1: MoneyCents,
        price_2: MoneyCents,
        price_3: MoneyCents,
    ) -> Result<BranchPluPrice, AppError> {
        let record = BranchPluPrice {
            branch_id,
            key,
            price_1,
            price_2,
            price_3,
            updated_at: Utc::now(),
        };
        self.branch_repo().upsert_plu_price(&record).await?;
        Ok(record)
    }

    /// Removes an override so the branch uses the PLU's global catalog prices again.
    pub async fn delete_branch_plu_price(
        &self,
        branch_id: Uuid,
        key: PluKey,
    ) -> Result<bool, AppError> {
        Ok(self.branch_repo().delete_plu_price(branch_id, key).await?)
    }

    /// Lists the persisted sync hashes and last-synced prices for active scales.
    pub async fn list_scale_plu_sync_states(&self) -> Result<Vec<ScalePluSyncState>, AppError> {
        self.sync.list_scale_plu_sync_states(self.store_id).await
    }

    /// Lists active scales for this app's store.
    pub async fn list_scales(&self) -> Result<Vec<Scale>, AppError> {
        Ok(self.scale_repo().list_active(self.store_id).await?)
    }

    /// Persists a scale and registers or refreshes its serialized driver actor.
    pub async fn upsert_scale(&self, scale: Scale) -> Result<Scale, AppError> {
        self.scale_repo().upsert(&scale).await?;
        self.scales.register_scale(&scale).await;
        Ok(scale)
    }

    /// Soft-deletes a scale and unregisters its actor when deletion succeeds.
    pub async fn delete_scale(&self, scale_id: Uuid) -> Result<bool, AppError> {
        let deleted = self
            .scale_repo()
            .soft_delete(self.store_id, scale_id)
            .await?;
        if deleted {
            self.scales.unregister(scale_id).await;
        }
        Ok(deleted)
    }

    /// Checks and persists connectivity and physical identity for one scale.
    pub async fn check_scale_health(
        &self,
        scale_id: Uuid,
    ) -> Result<ScaleHealthCheckResult, AppError> {
        check_scale_health_impl(self, scale_id).await
    }

    /// Checks the health of every active registered scale concurrently.
    pub async fn check_all_scales_health(&self) -> Result<Vec<ScaleHealthCheckResult>, AppError> {
        check_all_scales_health_impl(self).await
    }

    /// Starts a periodic background task that checks connectivity for every registered scale.
    pub fn start_health_monitor(&self, interval: Duration) -> tokio::task::JoinHandle<()> {
        start_health_monitor_impl(self.clone(), interval)
    }

    /// Lists active PLUs in the local master catalog.
    pub async fn list_plus(&self) -> Result<Vec<Plu>, AppError> {
        Ok(self.plu_repo().list_active(self.store_id).await?)
    }

    /// Fetches a PLU by its department and PLU number.
    pub async fn get_plu(&self, key: PluKey) -> Result<Option<Plu>, AppError> {
        Ok(self.plu_repo().get_by_key(self.store_id, key).await?)
    }

    /// Stores the PLU and recalculates its hash used by delta synchronization.
    pub async fn upsert_plu(&self, mut plu: Plu) -> Result<Plu, AppError> {
        plu.delta_hash = plu.compute_delta_hash();
        self.plu_repo().upsert(&plu).await?;
        Ok(plu)
    }

    /// Soft-deletes a PLU from the local master catalog.
    pub async fn delete_plu(&self, key: PluKey) -> Result<bool, AppError> {
        Ok(self.plu_repo().soft_delete(self.store_id, key).await?)
    }

    /// Synchronizes one scale using the selected delta or full mode.
    pub async fn sync_scale(&self, scale_id: Uuid, mode: SyncMode) -> Result<SyncReport, AppError> {
        self.sync.sync_to_scale(self.store_id, scale_id, mode).await
    }

    /// Returns the pending PLU changes without writing to the target scale.
    pub async fn preview_delta_sync(&self, scale_id: Uuid) -> Result<DeltaSyncPreview, AppError> {
        self.sync.preview_delta_sync(self.store_id, scale_id).await
    }

    /// Synchronizes one scale with the default safe policy for zero-department PLUs.
    pub async fn sync_scale_with_options(
        &self,
        scale_id: Uuid,
        mode: SyncMode,
        include_deletes: bool,
    ) -> Result<SyncReport, AppError> {
        self.sync_scale_with_policy(scale_id, mode, include_deletes, ZeroDeptPolicy::Skip)
            .await
    }

    /// Synchronizes one scale with an explicit policy for XTi PLUs whose department ID is zero.
    pub async fn sync_scale_with_policy(
        &self,
        scale_id: Uuid,
        mode: SyncMode,
        include_deletes: bool,
        zero_dept_policy: ZeroDeptPolicy,
    ) -> Result<SyncReport, AppError> {
        self.sync
            .sync_to_scale_with_policy(
                self.store_id,
                scale_id,
                mode,
                include_deletes,
                zero_dept_policy,
            )
            .await
    }

    /// Synchronizes multiple scales concurrently, isolating failures per scale so an offline or
    /// misconfigured scale never blocks or aborts the remaining scales.
    /// Uses the default safe policy for zero-department PLUs and preserves the input order.
    pub async fn sync_scales_batch(
        &self,
        scale_ids: Vec<Uuid>,
        mode: SyncMode,
        include_deletes: bool,
    ) -> Result<Vec<SyncReport>, AppError> {
        self.sync_scales_batch_with_policy(scale_ids, mode, include_deletes, ZeroDeptPolicy::Skip)
            .await
    }

    /// Synchronizes multiple scales concurrently while preserving the input order in the result.
    ///
    /// A scale-level error is returned as a failure in that scale's report; it does not cancel
    /// synchronization for other targets.
    pub async fn sync_scales_batch_with_policy(
        &self,
        scale_ids: Vec<Uuid>,
        mode: SyncMode,
        include_deletes: bool,
        zero_dept_policy: ZeroDeptPolicy,
    ) -> Result<Vec<SyncReport>, AppError> {
        let mut join_set = JoinSet::new();
        for (idx, scale_id) in scale_ids.into_iter().enumerate() {
            let sync = self.sync.clone();
            let store_id = self.store_id;
            join_set.spawn(async move {
                let report = match sync
                    .sync_to_scale_with_policy(
                        store_id,
                        scale_id,
                        mode,
                        include_deletes,
                        zero_dept_policy,
                    )
                    .await
                {
                    Ok(report) => report,
                    Err(err) => {
                        let (error_kind, retryable) = classify_sync_error(&err);
                        SyncReport {
                            scale_id,
                            mode,
                            total_catalog_plus: 0,
                            sent_plus: 0,
                            skipped_unchanged: 0,
                            failed_plus: 1,
                            deleted_plus: 0,
                            job_id: None,
                            aborted_offline: retryable,
                            failures: vec![SyncItemFailure {
                                entity_type: "scale".to_string(),
                                entity_key: scale_id.to_string(),
                                action: "sync".to_string(),
                                error: err.to_string(),
                                error_kind,
                                retryable,
                            }],
                            skipped_zero_dept: 0,
                            remapped_zero_dept: 0,
                            warnings: Vec::new(),
                        }
                    }
                };
                (idx, report)
            });
        }

        let mut indexed = Vec::new();
        while let Some(joined) = join_set.join_next().await {
            if let Ok(pair) = joined {
                indexed.push(pair);
            }
        }
        indexed.sort_by_key(|(idx, _)| *idx);
        Ok(indexed.into_iter().map(|(_, r)| r).collect())
    }

    /// Lists recent synchronization jobs for this store.
    pub async fn list_sync_jobs(&self, limit: i64) -> Result<Vec<SyncJobRecord>, AppError> {
        Ok(self
            .sync_job_repo()
            .list_recent_jobs(self.store_id, limit)
            .await?)
    }

    /// Lists pending outbox items, optionally limited to a specific scale.
    pub async fn list_pending_sync_items(
        &self,
        scale_id: Option<Uuid>,
    ) -> Result<Vec<SyncJobItemRecord>, AppError> {
        Ok(self
            .sync_job_repo()
            .list_pending_items(self.store_id, scale_id)
            .await?)
    }

    /// Retries eligible outbox items; rejected protocol operations are included only when requested.
    pub async fn retry_scale_pending_sync(
        &self,
        scale_id: Uuid,
        include_rejected: bool,
    ) -> Result<SyncReport, AppError> {
        self.sync
            .retry_pending_for_scale(self.store_id, scale_id, include_rejected)
            .await
    }

    /// Marks an unresolved sync item as dismissed so it is no longer pending.
    pub async fn dismiss_sync_item(&self, item_id: Uuid) -> Result<bool, AppError> {
        Ok(self.sync_job_repo().dismiss_item(item_id).await?)
    }

    /// Updates global Master Catalog prices (when `branch_id` is `None`) or per-branch price
    /// overrides (when `branch_id` is `Some`), records an audit entry, and optionally pushes fast
    /// `CHANGE_PRICE` (`CMD 5` on XS / `READONE+WRITE` on XTi) directly to each selected scale
    /// whose branch includes that PLU.
    ///
    /// When immediate writes are enabled, targets are processed concurrently and individual
    /// driver failures are retained in the returned report.
    pub async fn apply_price_changes(
        &self,
        items: Vec<PriceChangeItem>,
        target_scale_ids: Vec<Uuid>,
        send_immediately: bool,
        branch_id: Option<Uuid>,
    ) -> Result<PriceChangeReport, AppError> {
        let plu_repo = self.plu_repo();
        let branch_repo = self.branch_repo();
        let now = Utc::now();
        let mut updated_records: Vec<(Plu, String)> = Vec::new();

        let existing_branch_overrides: HashMap<PluKey, BranchPluPrice> = match branch_id {
            Some(bid) => branch_repo
                .list_plu_prices(bid)
                .await?
                .into_iter()
                .map(|p| (p.key, p))
                .collect(),
            None => HashMap::new(),
        };

        for item in &items {
            let Some(mut plu) = plu_repo.get_by_key(self.store_id, item.key).await? else {
                continue;
            };

            if let Some(bid) = branch_id {
                let mut prev_effective = plu.clone();
                if let Some(ov) = existing_branch_overrides.get(&item.key) {
                    prev_effective.price_1 = ov.price_1;
                    prev_effective.price_2 = ov.price_2;
                    prev_effective.price_3 = ov.price_3;
                    prev_effective.delta_hash = prev_effective.compute_delta_hash();
                }
                let prev_hash = prev_effective.delta_hash.clone();
                let prev_p1 = prev_effective.price_1.0;

                let new_p1 = item.price_1;
                let new_p2 = item.price_2.unwrap_or(prev_effective.price_2);
                let new_p3 = item.price_3.unwrap_or(prev_effective.price_3);

                branch_repo
                    .upsert_plu_price(&BranchPluPrice {
                        branch_id: bid,
                        key: item.key,
                        price_1: new_p1,
                        price_2: new_p2,
                        price_3: new_p3,
                        updated_at: now,
                    })
                    .await?;

                plu.price_1 = new_p1;
                plu.price_2 = new_p2;
                plu.price_3 = new_p3;
                plu.delta_hash = plu.compute_delta_hash();

                let _ = self
                    .audit_repo()
                    .record(&AuditLog {
                        id: new_id(),
                        store_id: self.store_id,
                        actor_id: None,
                        actor_name: "local".to_string(),
                        action: "price_change".to_string(),
                        target_type: "branch_plu".to_string(),
                        target_id: Some(format!("{}:{}:{}", bid, plu.key.did, plu.key.plu)),
                        details_json: Some(
                            serde_json::json!({
                                "scope": "branch",
                                "branch_id": bid.to_string(),
                                "previous_price_1": prev_p1,
                                "new_price_1": plu.price_1.0,
                                "new_price_2": plu.price_2.0,
                                "new_price_3": plu.price_3.0,
                            })
                            .to_string(),
                        ),
                        created_at: now,
                    })
                    .await;

                updated_records.push((plu, prev_hash));
            } else {
                let prev_hash = plu.delta_hash.clone();
                let prev_p1 = plu.price_1.0;

                plu.price_1 = item.price_1;
                if let Some(p2) = item.price_2 {
                    plu.price_2 = p2;
                }
                if let Some(p3) = item.price_3 {
                    plu.price_3 = p3;
                }
                plu.delta_hash = plu.compute_delta_hash();
                plu.meta.sync_version += 1;
                plu.meta.updated_at = now;
                plu_repo.upsert(&plu).await?;

                let _ = self
                    .audit_repo()
                    .record(&AuditLog {
                        id: new_id(),
                        store_id: self.store_id,
                        actor_id: None,
                        actor_name: "local".to_string(),
                        action: "price_change".to_string(),
                        target_type: "plu".to_string(),
                        target_id: Some(format!("{}:{}", plu.key.did, plu.key.plu)),
                        details_json: Some(
                            serde_json::json!({
                                "scope": "global",
                                "previous_price_1": prev_p1,
                                "new_price_1": plu.price_1.0,
                                "new_price_2": plu.price_2.0,
                                "new_price_3": plu.price_3.0,
                            })
                            .to_string(),
                        ),
                        created_at: now,
                    })
                    .await;

                updated_records.push((plu, prev_hash));
            }
        }

        let mut scale_results = Vec::new();
        if send_immediately && !updated_records.is_empty() && !target_scale_ids.is_empty() {
            let job_id = new_id();
            let job_repo = self.sync_job_repo();
            let started_str = now.to_rfc3339();
            let _ = job_repo
                .create_job(&SyncJobRecord {
                    id: job_id,
                    store_id: self.store_id,
                    mode: "price_change".to_string(),
                    status: "running".to_string(),
                    total_items: 0,
                    processed_items: 0,
                    failed_items: 0,
                    started_at: Some(started_str.clone()),
                    finished_at: None,
                    created_at: started_str,
                })
                .await;

            let shared_records = std::sync::Arc::new(updated_records.clone());
            let mut join_set = JoinSet::new();

            for (idx, scale_id) in target_scale_ids.into_iter().enumerate() {
                let app = self.clone();
                let records = std::sync::Arc::clone(&shared_records);
                join_set.spawn(async move {
                    let job_repo = app.sync_job_repo();
                    let effective_map: HashMap<PluKey, Plu> = app
                        .sync
                        .effective_catalog_for_scale(app.store_id, scale_id)
                        .await
                        .unwrap_or_default()
                        .into_iter()
                        .map(|p| (p.key, p))
                        .collect();

                    let handle = match app.scales.get(scale_id).await {
                        Ok(h) => h,
                        Err(err) => {
                            let err_msg = err.to_string();
                            let (error_kind, retryable) = classify_sync_error(&err);
                            let mut failures = Vec::new();
                            for (plu, _) in records.iter() {
                                if !effective_map.contains_key(&plu.key) {
                                    continue;
                                }
                                let entity_key = format!("{}:{}", plu.key.did, plu.key.plu);
                                let status = if retryable {
                                    "failed_retryable"
                                } else {
                                    "rejected"
                                };
                                let _ = job_repo
                                    .record_item(&SyncJobItemRecord {
                                        id: new_id(),
                                        job_id,
                                        scale_id,
                                        entity_type: "plu".to_string(),
                                        entity_key: entity_key.clone(),
                                        action: "price_change".to_string(),
                                        status: status.to_string(),
                                        error_message: Some(err_msg.clone()),
                                        error_kind: Some(error_kind.as_str().to_string()),
                                        retryable,
                                        retry_count: 0,
                                        updated_at: Utc::now().to_rfc3339(),
                                    })
                                    .await;
                                failures.push(SyncItemFailure {
                                    entity_type: "plu".to_string(),
                                    entity_key,
                                    action: "price_change".to_string(),
                                    error: err_msg.clone(),
                                    error_kind,
                                    retryable,
                                });
                            }
                            let failed = failures.len();
                            return (
                                idx,
                                PriceChangeScaleResult {
                                    scale_id,
                                    updated: 0,
                                    failed,
                                    error: Some(err_msg),
                                    aborted_offline: retryable,
                                    failures,
                                },
                            );
                        }
                    };

                    let mut updated = 0usize;
                    let mut failed = 0usize;
                    let mut last_err = None;
                    let mut failures = Vec::new();
                    let mut scale_unreachable_reason: Option<String> = None;

                    for (plu, prev_hash) in records.iter() {
                        let Some(eff_plu) = effective_map.get(&plu.key) else {
                            continue;
                        };
                        let entity_key = format!("{}:{}", eff_plu.key.did, eff_plu.key.plu);

                        if let Some(ref offline_reason) = scale_unreachable_reason {
                            let _ = job_repo
                                .record_item(&SyncJobItemRecord {
                                    id: new_id(),
                                    job_id,
                                    scale_id,
                                    entity_type: "plu".to_string(),
                                    entity_key: entity_key.clone(),
                                    action: "price_change".to_string(),
                                    status: "failed_retryable".to_string(),
                                    error_message: Some(offline_reason.clone()),
                                    error_kind: Some(SyncErrorKind::Network.as_str().to_string()),
                                    retryable: true,
                                    retry_count: 0,
                                    updated_at: Utc::now().to_rfc3339(),
                                })
                                .await;
                            failures.push(SyncItemFailure {
                                entity_type: "plu".to_string(),
                                entity_key,
                                action: "price_change".to_string(),
                                error: offline_reason.clone(),
                                error_kind: SyncErrorKind::Network,
                                retryable: true,
                            });
                            last_err = Some(offline_reason.clone());
                            failed += 1;
                            continue;
                        }

                        let res = match handle
                            .change_price(
                                eff_plu.key,
                                eff_plu.price_1,
                                Some(eff_plu.price_2),
                                Some(eff_plu.price_3),
                            )
                            .await
                        {
                            Ok(()) => Ok(()),
                            Err(e) if is_transient_network_error(&e) => {
                                if let Err(connect_err) = handle.connect().await {
                                    Err(connect_err)
                                } else {
                                    handle
                                        .change_price(
                                            eff_plu.key,
                                            eff_plu.price_1,
                                            Some(eff_plu.price_2),
                                            Some(eff_plu.price_3),
                                        )
                                        .await
                                }
                            }
                            Err(e) => Err(e),
                        };

                        match res {
                            Ok(()) => {
                                let _ = app
                                    .sync
                                    .record_plu_checksum_if_synced(
                                        scale_id,
                                        eff_plu.key,
                                        prev_hash,
                                        &eff_plu.delta_hash,
                                        (eff_plu.price_1, eff_plu.price_2, eff_plu.price_3),
                                    )
                                    .await;
                                let _ = job_repo
                                    .mark_scale_entity_resolved(scale_id, "plu", &entity_key)
                                    .await;
                                updated += 1;
                            }
                            Err(e) => {
                                let (error_kind, retryable) = classify_sync_error(&e);
                                let err_msg = e.to_string();
                                if retryable {
                                    scale_unreachable_reason = Some(err_msg.clone());
                                }
                                let status = if retryable {
                                    "failed_retryable"
                                } else {
                                    "rejected"
                                };
                                let _ = job_repo
                                    .record_item(&SyncJobItemRecord {
                                        id: new_id(),
                                        job_id,
                                        scale_id,
                                        entity_type: "plu".to_string(),
                                        entity_key: entity_key.clone(),
                                        action: "price_change".to_string(),
                                        status: status.to_string(),
                                        error_message: Some(err_msg.clone()),
                                        error_kind: Some(error_kind.as_str().to_string()),
                                        retryable,
                                        retry_count: 0,
                                        updated_at: Utc::now().to_rfc3339(),
                                    })
                                    .await;
                                failures.push(SyncItemFailure {
                                    entity_type: "plu".to_string(),
                                    entity_key,
                                    action: "price_change".to_string(),
                                    error: err_msg.clone(),
                                    error_kind,
                                    retryable,
                                });
                                last_err = Some(err_msg);
                                failed += 1;
                            }
                        }
                    }

                    (
                        idx,
                        PriceChangeScaleResult {
                            scale_id,
                            updated,
                            failed,
                            error: last_err,
                            aborted_offline: scale_unreachable_reason.is_some(),
                            failures,
                        },
                    )
                });
            }

            let mut indexed = Vec::new();
            while let Some(joined) = join_set.join_next().await {
                if let Ok(pair) = joined {
                    indexed.push(pair);
                }
            }
            indexed.sort_by_key(|(idx, _)| *idx);
            scale_results = indexed.into_iter().map(|(_, r)| r).collect();

            let total_ok: usize = scale_results.iter().map(|r| r.updated).sum();
            let total_fail: usize = scale_results.iter().map(|r| r.failed).sum();
            let final_status = if total_fail == 0 {
                "completed"
            } else if total_ok > 0 {
                "partial"
            } else {
                "failed"
            };
            let _ = job_repo
                .finish_job(
                    job_id,
                    final_status,
                    (total_ok + total_fail) as i64,
                    total_ok as i64,
                    total_fail as i64,
                )
                .await;
        }

        Ok(PriceChangeReport {
            updated_catalog: updated_records.len(),
            scale_results,
        })
    }

    // --- Master Tables (v0.2) ---

    pub async fn list_departments(&self) -> Result<Vec<Department>, AppError> {
        Ok(self
            .master_tables_repo()
            .list_departments(self.store_id)
            .await?)
    }

    pub async fn upsert_department(&self, dept: Department) -> Result<Department, AppError> {
        self.master_tables_repo().upsert_department(&dept).await?;
        Ok(dept)
    }

    pub async fn list_tares(&self) -> Result<Vec<Tare>, AppError> {
        Ok(self.master_tables_repo().list_tares(self.store_id).await?)
    }

    pub async fn upsert_tare(&self, tare: Tare) -> Result<Tare, AppError> {
        self.master_tables_repo().upsert_tare(&tare).await?;
        Ok(tare)
    }

    pub async fn list_tax_rates(&self) -> Result<Vec<TaxRate>, AppError> {
        Ok(self
            .master_tables_repo()
            .list_tax_rates(self.store_id)
            .await?)
    }

    pub async fn upsert_tax_rate(&self, tax: TaxRate) -> Result<TaxRate, AppError> {
        self.master_tables_repo().upsert_tax_rate(&tax).await?;
        Ok(tax)
    }

    pub async fn list_stored_texts(&self) -> Result<Vec<StoredText>, AppError> {
        Ok(self
            .master_tables_repo()
            .list_stored_texts(self.store_id)
            .await?)
    }

    pub async fn upsert_stored_text(&self, text: StoredText) -> Result<StoredText, AppError> {
        self.master_tables_repo().upsert_stored_text(&text).await?;
        Ok(text)
    }

    pub async fn list_barcode_formats(&self) -> Result<Vec<BarcodeFormat>, AppError> {
        self.list_barcode_formats_by_family(None).await
    }

    /// Lists local barcode formats, optionally filtered by compatible scale family.
    pub async fn list_barcode_formats_by_family(
        &self,
        family: Option<ScaleFamily>,
    ) -> Result<Vec<BarcodeFormat>, AppError> {
        Ok(self
            .master_tables_repo()
            .list_barcode_formats_by_family(self.store_id, family)
            .await?)
    }

    /// Saves a barcode format in the local catalog.
    pub async fn upsert_barcode_format(
        &self,
        fmt: BarcodeFormat,
    ) -> Result<BarcodeFormat, AppError> {
        self.master_tables_repo()
            .upsert_barcode_format(&fmt)
            .await?;
        Ok(fmt)
    }

    /// Reads barcode formats from a registered scale, connecting when necessary.
    pub async fn list_scale_barcode_formats(
        &self,
        scale_id: Uuid,
    ) -> Result<Vec<BarcodeFormat>, AppError> {
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        handle.list_barcode_formats().await
    }

    /// Writes a barcode format to the device and updates the local catalog.
    pub async fn write_scale_barcode_format(
        &self,
        scale_id: Uuid,
        fmt: BarcodeFormat,
    ) -> Result<BarcodeFormat, AppError> {
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        handle.upsert_barcode_format(fmt.clone()).await?;
        self.master_tables_repo()
            .upsert_barcode_format(&fmt)
            .await?;
        Ok(fmt)
    }

    /// Saves a barcode format locally and deploys it to one or more XS scales,
    /// optionally updating `BIDLD` (default label barcode format in `MACHINE_PARAMETERS`).
    /// Device writes run concurrently and each target reports its own failure.
    pub async fn deploy_barcode_format(
        &self,
        fmt: BarcodeFormat,
        scale_ids: Vec<Uuid>,
        set_as_default: bool,
    ) -> Result<BarcodeDeployReport, AppError> {
        self.master_tables_repo()
            .upsert_barcode_format(&fmt)
            .await?;

        let all_scales = self.list_scales().await?;
        let target_scales: Vec<Scale> = all_scales
            .into_iter()
            .filter(|s| scale_ids.contains(&s.id))
            .collect();

        let mut join_set = JoinSet::new();
        for (idx, scale) in target_scales.into_iter().enumerate() {
            let scales = self.scales.clone();
            let fmt = fmt.clone();
            join_set.spawn(async move {
                if scale.family != ScaleFamily::AveryBerkelXs {
                    return (
                        idx,
                        BarcodeScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            format_written: false,
                            default_bid_updated: false,
                            error: Some(
                                "Solo básculas serie XS soportan configuración remota de códigos de barras (BID)"
                                    .to_string(),
                            ),
                        },
                    );
                }

                let handle = match scales.get(scale.id).await {
                    Ok(h) => h,
                    Err(err) => {
                        return (
                            idx,
                            BarcodeScaleDeployResult {
                                scale_id: scale.id,
                                scale_name: scale.name,
                                format_written: false,
                                default_bid_updated: false,
                                error: Some(err.to_string()),
                            },
                        );
                    }
                };

                if handle.ping().await.is_err()
                    && let Err(err) = handle.connect().await
                {
                    return (
                        idx,
                        BarcodeScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            format_written: false,
                            default_bid_updated: false,
                            error: Some(err.to_string()),
                        },
                    );
                }

                if let Err(err) = handle.upsert_barcode_format(fmt.clone()).await {
                    return (
                        idx,
                        BarcodeScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            format_written: false,
                            default_bid_updated: false,
                            error: Some(err.to_string()),
                        },
                    );
                }

                let mut default_bid_updated = false;
                let mut default_err = None;
                if set_as_default {
                    match handle.set_default_barcode_format(fmt.bid).await {
                        Ok(()) => default_bid_updated = true,
                        Err(err) => default_err = Some(err.to_string()),
                    }
                }

                if let Some(err) = default_err {
                    (
                        idx,
                        BarcodeScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            format_written: true,
                            default_bid_updated: false,
                            error: Some(format!("BID escrito, pero falló actualizar BIDLD: {err}")),
                        },
                    )
                } else {
                    (
                        idx,
                        BarcodeScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            format_written: true,
                            default_bid_updated,
                            error: None,
                        },
                    )
                }
            });
        }

        let mut indexed = Vec::new();
        while let Some(joined) = join_set.join_next().await {
            if let Ok(pair) = joined {
                indexed.push(pair);
            }
        }
        indexed.sort_by_key(|(idx, _)| *idx);
        let results: Vec<BarcodeScaleDeployResult> = indexed.into_iter().map(|(_, r)| r).collect();
        let succeeded = results.iter().filter(|r| r.error.is_none()).count();
        let failed = results.len() - succeeded;

        Ok(BarcodeDeployReport {
            bid: fmt.bid,
            total_scales: results.len(),
            succeeded,
            failed,
            results,
        })
    }

    pub async fn list_label_formats(&self) -> Result<Vec<LabelFormat>, AppError> {
        self.list_label_formats_by_family(None).await
    }

    /// Lists local label formats, optionally filtered by compatible scale family.
    pub async fn list_label_formats_by_family(
        &self,
        family: Option<ScaleFamily>,
    ) -> Result<Vec<LabelFormat>, AppError> {
        Ok(self
            .master_tables_repo()
            .list_label_formats_by_family(self.store_id, family)
            .await?)
    }

    /// Saves a label format in the local catalog.
    pub async fn upsert_label_format(&self, fmt: LabelFormat) -> Result<LabelFormat, AppError> {
        self.master_tables_repo().upsert_label_format(&fmt).await?;
        Ok(fmt)
    }

    /// Reads all active/populated label formats directly from a registered scale's TCP actor.
    pub async fn list_scale_label_formats(
        &self,
        scale_id: Uuid,
    ) -> Result<Vec<LabelFormat>, AppError> {
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        handle.list_label_formats().await
    }

    /// Writes a label format to a registered scale and persists it to the local SQLite catalog.
    pub async fn write_scale_label_format(
        &self,
        scale_id: Uuid,
        fmt: LabelFormat,
    ) -> Result<LabelFormat, AppError> {
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        handle.upsert_label_format(fmt.clone()).await?;
        self.master_tables_repo().upsert_label_format(&fmt).await?;
        Ok(fmt)
    }

    /// Resolves which registered scales match a `KeyboardDeployTarget` scope
    /// (by Branch, Department, Branch + Department, or explicit Individual scale IDs).
    pub fn resolve_keyboard_target_scales(
        scales: &[Scale],
        target: &KeyboardDeployTarget,
    ) -> Vec<Scale> {
        match target {
            KeyboardDeployTarget::Branch { branch_id } => scales
                .iter()
                .filter(|s| s.branch_id == Some(*branch_id))
                .cloned()
                .collect(),
            KeyboardDeployTarget::Department { department_id } => scales
                .iter()
                .filter(|s| s.department_id == Some(*department_id))
                .cloned()
                .collect(),
            KeyboardDeployTarget::BranchDepartment {
                branch_id,
                department_id,
            } => scales
                .iter()
                .filter(|s| {
                    s.branch_id == Some(*branch_id) && s.department_id == Some(*department_id)
                })
                .cloned()
                .collect(),
            KeyboardDeployTarget::Individual { scale_ids } => {
                let mut seen = std::collections::HashSet::new();
                let mut out = Vec::new();
                for id in scale_ids {
                    if seen.insert(*id)
                        && let Some(scale) = scales.iter().find(|s| s.id == *id)
                    {
                        out.push(scale.clone());
                    }
                }
                out
            }
        }
    }

    /// Sends a keyboard design to all scales matching `target` (Branch, Department,
    /// Branch + Department, or Individual), running concurrently and isolating failures per scale.
    /// Results are returned in the same order as the resolved target list.
    pub async fn deploy_keyboard_design(
        &self,
        target: KeyboardDeployTarget,
        payload: KeyboardDeployPayload,
    ) -> Result<KeyboardDeployReport, AppError> {
        let all_scales = self.list_scales().await?;
        let target_scales = Self::resolve_keyboard_target_scales(&all_scales, &target);

        let total_keys = payload.keys.len().max(1);
        let mut join_set = JoinSet::new();
        for (idx, scale) in target_scales.into_iter().enumerate() {
            let scales_mgr = self.scales.clone();
            let payload_clone = payload.clone();
            join_set.spawn(async move {
                let res = async {
                    let handle = scales_mgr.get(scale.id).await?;
                    if handle.ping().await.is_err() {
                        handle.connect().await?;
                    }
                    handle.upload_keyboard_design(payload_clone).await
                }
                .await;

                let scale_result = match res {
                    Ok(keys_sent) => KeyboardScaleDeployResult {
                        scale_id: scale.id,
                        scale_name: scale.name,
                        scale_family: scale.family,
                        keys_sent,
                        keys_failed: 0,
                        success: true,
                        error: None,
                        aborted_offline: false,
                    },
                    Err(err) => {
                        let (_, retryable) = classify_sync_error(&err);
                        KeyboardScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            scale_family: scale.family,
                            keys_sent: 0,
                            keys_failed: total_keys,
                            success: false,
                            error: Some(err.to_string()),
                            aborted_offline: retryable,
                        }
                    }
                };
                (idx, scale_result)
            });
        }

        let mut indexed: Vec<(usize, KeyboardScaleDeployResult)> = Vec::new();
        while let Some(joined) = join_set.join_next().await {
            if let Ok(item) = joined {
                indexed.push(item);
            }
        }
        indexed.sort_by_key(|(idx, _)| *idx);
        let results: Vec<KeyboardScaleDeployResult> = indexed.into_iter().map(|(_, r)| r).collect();

        let total_scales = results.len();
        let succeeded_scales = results.iter().filter(|r| r.success).count();
        let failed_scales = total_scales.saturating_sub(succeeded_scales);

        let _ = self
            .audit_repo()
            .record(&AuditLog {
                id: new_id(),
                store_id: self.store_id,
                actor_id: None,
                actor_name: "local".to_string(),
                action: "keyboard_deploy".to_string(),
                target_type: "keyboard_design".to_string(),
                target_id: Some(payload.design_id.clone()),
                details_json: Some(
                    serde_json::json!({
                        "design_name": payload.design_name,
                        "menu_id": payload.menu_id,
                        "target": target,
                        "total_scales": total_scales,
                        "succeeded_scales": succeeded_scales,
                        "failed_scales": failed_scales,
                    })
                    .to_string(),
                ),
                created_at: Utc::now(),
            })
            .await;

        Ok(KeyboardDeployReport {
            design_id: payload.design_id,
            design_name: payload.design_name,
            target,
            total_scales,
            succeeded_scales,
            failed_scales,
            results,
        })
    }

    /// Compares the selected categories on a scale with the local catalog without importing them.
    pub async fn preview_import_from_scale(
        &self,
        scale_id: Uuid,
        selection: ImportSelection,
    ) -> Result<ScaleImportPreview, AppError> {
        preview_import_from_scale_impl(&self.db, &self.scales, self.store_id, scale_id, &selection)
            .await
    }

    /// Applies a previously reviewed import selection to the local catalog.
    pub async fn apply_scale_import(
        &self,
        request: ScaleImportApplyRequest,
    ) -> Result<ScaleImportResult, AppError> {
        apply_scale_import_impl(&self.db, request).await
    }

    /// Compares the local effective PLU catalog with the live contents of a scale.
    pub async fn audit_scale_plus(&self, scale_id: Uuid) -> Result<ScalePluAuditReport, AppError> {
        audit_scale_plus_impl(&self.db, &self.scales, &self.sync, self.store_id, scale_id).await
    }

    /// Pushes all active local master tables to a target scale.
    ///
    /// The returned count includes successful writes only.
    pub async fn sync_master_tables(&self, scale_id: Uuid) -> Result<usize, AppError> {
        let handle = self.scales.get(scale_id).await?;
        let _ = handle.connect().await;
        let mut sent = 0usize;

        for dept in self.list_departments().await? {
            if handle.upsert_department(dept).await.is_ok() {
                sent += 1;
            }
        }
        for tare in self.list_tares().await? {
            if handle.upsert_tare(tare).await.is_ok() {
                sent += 1;
            }
        }
        for tax in self.list_tax_rates().await? {
            if handle.upsert_tax_rate(tax).await.is_ok() {
                sent += 1;
            }
        }
        for text in self.list_stored_texts().await? {
            if handle.upsert_stored_text(text, 0).await.is_ok() {
                sent += 1;
            }
        }
        for fmt in self.list_barcode_formats().await? {
            if handle.upsert_barcode_format(fmt).await.is_ok() {
                sent += 1;
            }
        }

        Ok(sent)
    }

    // --- Sales & Snapshots (v0.2) ---

    /// Captures a sales report from a scale and persists the report as a local snapshot.
    pub async fn capture_sales_snapshot(
        &self,
        scale_id: Uuid,
        period: u8,
    ) -> Result<ScaleSalesReport, AppError> {
        let handle = self.scales.get(scale_id).await?;
        let report = handle.capture_sales_report(period).await?;
        let payload_json =
            serde_json::to_string(&report).map_err(openscale_storage::StorageError::Serde)?;

        let snapshot = SalesSnapshot {
            id: new_id(),
            scale_id,
            period,
            captured_at: Utc::now(),
            payload_json,
            meta: SyncMetadata::new(self.store_id),
        };
        self.sales_repo().insert(&snapshot).await?;
        Ok(report)
    }

    /// Lists recent stored sales snapshots, optionally filtered to one scale.
    pub async fn list_sales_snapshots(
        &self,
        scale_id: Option<Uuid>,
        limit: i64,
    ) -> Result<Vec<SalesSnapshot>, AppError> {
        Ok(self
            .sales_repo()
            .list_recent(self.store_id, scale_id, limit)
            .await?)
    }

    // --- Branch Operators (1..=99, XS) ---

    /// Lists operator records configured for a branch.
    pub async fn list_branch_operators(
        &self,
        branch_id: Uuid,
    ) -> Result<Vec<BranchOperator>, AppError> {
        Ok(self
            .operator_repo()
            .list_by_branch(self.store_id, branch_id)
            .await?)
    }

    fn validate_and_normalize_operator(op: &mut BranchOperator) -> Result<(), AppError> {
        if !(1..=99).contains(&op.operator_id) {
            return Err(AppError::Validation(format!(
                "operator_id {} must be between 1 and 99",
                op.operator_id
            )));
        }
        op.payroll_number = op.payroll_number.trim().to_string();
        op.name = op.name.trim().to_string();
        op.pin = op.pin.trim().to_string();
        if op.pin.len() > 7 || !op.pin.bytes().all(|b| b.is_ascii_digit()) {
            return Err(AppError::Validation(format!(
                "operator {} PIN must be 0..=7 numeric digits",
                op.operator_id
            )));
        }
        if op.security_level > 9 {
            return Err(AppError::Validation(format!(
                "operator {} security_level {} must be between 0 and 9",
                op.operator_id, op.security_level
            )));
        }
        match op.key_position {
            Some(pos) => {
                let kty = op.key_keyboard_type.unwrap_or(54);
                let max_pos = match kty {
                    54 => 58u16,
                    55 => 104u16,
                    other => {
                        return Err(AppError::Validation(format!(
                            "operator {} key_keyboard_type {} must be 54 (XS 58-key) or 55 (XS TK)",
                            op.operator_id, other
                        )));
                    }
                };
                if !(1..=max_pos).contains(&pos) {
                    return Err(AppError::Validation(format!(
                        "operator {} key_position {} must be between 1 and {} for keyboard type {}",
                        op.operator_id, pos, max_pos, kty
                    )));
                }
                op.key_keyboard_type = Some(kty);
            }
            None => {
                op.key_keyboard_type = None;
            }
        }
        Ok(())
    }

    /// Validates and saves one branch operator record.
    pub async fn upsert_branch_operator(
        &self,
        mut operator: BranchOperator,
    ) -> Result<BranchOperator, AppError> {
        Self::validate_and_normalize_operator(&mut operator)?;
        operator.meta.store_id = self.store_id;
        operator.meta.updated_at = Utc::now();
        self.operator_repo().upsert(&operator).await?;
        Ok(operator)
    }

    /// Validates and saves a set of branch operators in one repository operation.
    pub async fn upsert_branch_operators_batch(
        &self,
        branch_id: Uuid,
        mut operators: Vec<BranchOperator>,
    ) -> Result<usize, AppError> {
        let now = Utc::now();
        for op in &mut operators {
            Self::validate_and_normalize_operator(op)?;
            op.branch_id = branch_id;
            op.meta.store_id = self.store_id;
            op.meta.updated_at = now;
        }
        Ok(self.operator_repo().upsert_batch(&operators).await?)
    }

    /// Deletes an operator record from a branch.
    pub async fn delete_branch_operator(
        &self,
        branch_id: Uuid,
        operator_id: u8,
    ) -> Result<bool, AppError> {
        Ok(self
            .operator_repo()
            .delete(self.store_id, branch_id, operator_id)
            .await?)
    }

    /// Copies operator records from one branch to another.
    pub async fn copy_branch_operators(
        &self,
        from_branch_id: Uuid,
        to_branch_id: Uuid,
    ) -> Result<usize, AppError> {
        Ok(self
            .operator_repo()
            .copy_between_branches(self.store_id, from_branch_id, to_branch_id)
            .await?)
    }

    /// Reads operators (1..=99) from an XS scale and imports their scale names as
    /// `payroll_number` into `branch_id`, preserving any existing administrative `name`.
    pub async fn import_operators_from_scale(
        &self,
        scale_id: Uuid,
        branch_id: Uuid,
    ) -> Result<OperatorImportResult, AppError> {
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        let scale_ops = handle.list_operators().await?;
        let total_read = scale_ops.len();

        let existing: HashMap<u8, BranchOperator> = self
            .list_branch_operators(branch_id)
            .await?
            .into_iter()
            .map(|op| (op.operator_id, op))
            .collect();

        let now = Utc::now();
        let mut to_upsert = Vec::new();
        let mut skipped_default = 0usize;

        for rec in scale_ops {
            let trimmed = rec.scale_name.trim();
            let default_en = format!("Operator {}", rec.operator_id);
            let default_es = format!("Operador {}", rec.operator_id);
            let has_custom_name = !trimmed.is_empty()
                && !trimmed.eq_ignore_ascii_case(&default_en)
                && !trimmed.eq_ignore_ascii_case(&default_es);
            let pin = rec.pin.trim().to_string();
            let has_custom_settings =
                !pin.is_empty() || rec.security_level != 0 || rec.training_mode || !rec.logged_on;
            let is_default = !has_custom_name && !has_custom_settings;

            if let Some(prev) = existing.get(&rec.operator_id) {
                if is_default {
                    skipped_default += 1;
                    continue;
                }
                to_upsert.push(BranchOperator {
                    id: prev.id,
                    branch_id,
                    operator_id: rec.operator_id,
                    payroll_number: if has_custom_name {
                        trimmed.to_string()
                    } else {
                        prev.payroll_number.clone()
                    },
                    name: prev.name.clone(),
                    pin,
                    security_level: rec.security_level.min(9),
                    training_mode: rec.training_mode,
                    logged_on: rec.logged_on,
                    key_keyboard_type: prev.key_keyboard_type,
                    key_position: prev.key_position,
                    xti_role_id: prev.xti_role_id,
                    meta: SyncMetadata {
                        store_id: self.store_id,
                        sync_version: prev.meta.sync_version + 1,
                        updated_at: now,
                        deleted_at: None,
                    },
                });
            } else if is_default {
                skipped_default += 1;
            } else {
                to_upsert.push(BranchOperator {
                    id: new_id(),
                    branch_id,
                    operator_id: rec.operator_id,
                    payroll_number: if has_custom_name {
                        trimmed.to_string()
                    } else {
                        String::new()
                    },
                    name: String::new(),
                    pin,
                    security_level: rec.security_level.min(9),
                    training_mode: rec.training_mode,
                    logged_on: rec.logged_on,
                    key_keyboard_type: None,
                    key_position: None,
                    xti_role_id: None,
                    meta: SyncMetadata {
                        store_id: self.store_id,
                        sync_version: 1,
                        updated_at: now,
                        deleted_at: None,
                    },
                });
            }
        }

        let imported = self.operator_repo().upsert_batch(&to_upsert).await?;
        Ok(OperatorImportResult {
            scale_id,
            branch_id,
            total_read,
            imported,
            skipped_default,
        })
    }

    /// Syncs a branch's operators to all XS scales in that branch (or a specified subset of scales).
    ///
    /// For each operator slot (`1..=99` or the requested `operator_ids`), writes `payroll_number`
    /// as the scale's operator name, or resets empty slots to `"Operator N"`.
    pub async fn sync_branch_operators(
        &self,
        branch_id: Uuid,
        scale_ids: Option<Vec<Uuid>>,
        operator_ids: Option<Vec<u8>>,
        only_configured: bool,
        sync_keys: bool,
    ) -> Result<OperatorSyncReport, AppError> {
        let all_scales = self.list_scales().await?;
        let target_scales: Vec<Scale> = match scale_ids {
            Some(ids) => all_scales
                .into_iter()
                .filter(|s| ids.contains(&s.id))
                .collect(),
            None => all_scales
                .into_iter()
                .filter(|s| {
                    s.branch_id == Some(branch_id) && s.family == ScaleFamily::AveryBerkelXs
                })
                .collect(),
        };

        let branch_ops: HashMap<u8, BranchOperator> = self
            .list_branch_operators(branch_id)
            .await?
            .into_iter()
            .map(|op| (op.operator_id, op))
            .collect();

        let slots: Vec<u8> = match operator_ids {
            Some(ids) => {
                let mut valid: Vec<u8> =
                    ids.into_iter().filter(|id| (1..=99).contains(id)).collect();
                valid.sort_unstable();
                valid.dedup();
                valid
            }
            None if only_configured => {
                let mut ids: Vec<u8> = branch_ops
                    .values()
                    .filter(|op| {
                        !op.payroll_number.trim().is_empty()
                            || !op.pin.trim().is_empty()
                            || op.security_level != 0
                            || op.training_mode
                            || !op.logged_on
                            || op.key_position.is_some()
                    })
                    .map(|op| op.operator_id)
                    .collect();
                ids.sort_unstable();
                ids
            }
            None => (1u8..=99).collect(),
        };

        let key_programs: Vec<openscale_domain::KeyboardKeyProgram> = if sync_keys {
            slots
                .iter()
                .filter_map(|op_id| {
                    let op = branch_ops.get(op_id)?;
                    let kp = op.key_position?;
                    let kty = op.key_keyboard_type.unwrap_or(54);
                    Some(openscale_domain::KeyboardKeyProgram {
                        keyboard_id: 1,
                        keyboard_type: kty,
                        key_position: kp,
                        operation_id: 302,
                        xs_scale_code: None,
                        reference1: u32::from(*op_id),
                        reference2: 0,
                        active: true,
                    })
                })
                .collect()
        } else {
            Vec::new()
        };

        let records: Vec<ScaleOperatorRecord> = slots
            .into_iter()
            .map(|op_id| {
                if let Some(op) = branch_ops.get(&op_id) {
                    let trimmed = op.payroll_number.trim();
                    let scale_name = if trimmed.is_empty() {
                        format!("Operador {op_id}")
                    } else {
                        trimmed.to_string()
                    };
                    ScaleOperatorRecord {
                        operator_id: op_id,
                        scale_name,
                        pin: op.pin.trim().to_string(),
                        security_level: op.security_level.min(9),
                        training_mode: op.training_mode,
                        logged_on: op.logged_on,
                    }
                } else {
                    ScaleOperatorRecord {
                        operator_id: op_id,
                        scale_name: format!("Operador {op_id}"),
                        pin: String::new(),
                        security_level: 0,
                        training_mode: false,
                        logged_on: true,
                    }
                }
            })
            .collect();

        let shared_records = std::sync::Arc::new(records);
        let shared_keys = std::sync::Arc::new(key_programs);
        let mut join_set = JoinSet::new();
        for (idx, scale) in target_scales.into_iter().enumerate() {
            let scales = self.scales.clone();
            let records = std::sync::Arc::clone(&shared_records);
            let key_programs = std::sync::Arc::clone(&shared_keys);
            join_set.spawn(async move {
                if scale.family != ScaleFamily::AveryBerkelXs {
                    return (
                        idx,
                        OperatorScaleSyncResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            updated: 0,
                            failed: records.len(),
                            keys_updated: 0,
                            keys_failed: key_programs.len(),
                            error: Some(
                                "Solo básculas serie XS soportan operadores por ahora".to_string(),
                            ),
                            aborted_offline: false,
                        },
                    );
                }

                let handle = match scales.get(scale.id).await {
                    Ok(h) => h,
                    Err(err) => {
                        return (
                            idx,
                            OperatorScaleSyncResult {
                                scale_id: scale.id,
                                scale_name: scale.name,
                                updated: 0,
                                failed: records.len(),
                                keys_updated: 0,
                                keys_failed: key_programs.len(),
                                error: Some(err.to_string()),
                                aborted_offline: is_transient_network_error(&err),
                            },
                        );
                    }
                };

                if handle.ping().await.is_err()
                    && let Err(err) = handle.connect().await
                {
                    return (
                        idx,
                        OperatorScaleSyncResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            updated: 0,
                            failed: records.len(),
                            keys_updated: 0,
                            keys_failed: key_programs.len(),
                            error: Some(err.to_string()),
                            aborted_offline: true,
                        },
                    );
                }

                let mut updated = 0usize;
                let mut failed = 0usize;
                let mut keys_updated = 0usize;
                let mut keys_failed = 0usize;
                let mut last_error = None;
                let mut aborted_offline = false;

                for rec in records.iter() {
                    if aborted_offline {
                        failed += 1;
                        continue;
                    }

                    let res = match handle.upsert_operator(rec.clone()).await {
                        Ok(()) => Ok(()),
                        Err(err) if is_transient_network_error(&err) => {
                            match handle.connect().await {
                                Ok(_) => handle.upsert_operator(rec.clone()).await,
                                Err(connect_err) => Err(connect_err),
                            }
                        }
                        Err(err) => Err(err),
                    };

                    match res {
                        Ok(()) => updated += 1,
                        Err(err) => {
                            if is_transient_network_error(&err) {
                                aborted_offline = true;
                            }
                            failed += 1;
                            last_error = Some(err.to_string());
                        }
                    }
                }

                if !key_programs.is_empty() {
                    if aborted_offline {
                        keys_failed = key_programs.len();
                    } else {
                        let kty = key_programs[0].keyboard_type;
                        let payload = KeyboardDeployPayload {
                            design_id: format!("operators-{branch_id}"),
                            design_name: "Operator Keys".to_string(),
                            menu_id: 1,
                            keyboard_type: kty,
                            keys: (*key_programs).clone(),
                            xml: String::new(),
                        };
                        let key_res = match handle.upload_keyboard_design(payload.clone()).await {
                            Ok(count) => Ok(count),
                            Err(err) if is_transient_network_error(&err) => {
                                match handle.connect().await {
                                    Ok(_) => handle.upload_keyboard_design(payload).await,
                                    Err(connect_err) => Err(connect_err),
                                }
                            }
                            Err(err) => Err(err),
                        };
                        match key_res {
                            Ok(count) => keys_updated = count,
                            Err(err) => {
                                if is_transient_network_error(&err) {
                                    aborted_offline = true;
                                }
                                keys_failed = key_programs.len();
                                last_error = Some(err.to_string());
                            }
                        }
                    }
                }

                (
                    idx,
                    OperatorScaleSyncResult {
                        scale_id: scale.id,
                        scale_name: scale.name,
                        updated,
                        failed,
                        keys_updated,
                        keys_failed,
                        error: last_error,
                        aborted_offline,
                    },
                )
            });
        }

        let mut indexed = Vec::new();
        while let Some(joined) = join_set.join_next().await {
            if let Ok(pair) = joined {
                indexed.push(pair);
            }
        }
        indexed.sort_by_key(|(idx, _)| *idx);
        let scale_results = indexed.into_iter().map(|(_, r)| r).collect();

        Ok(OperatorSyncReport {
            branch_id,
            scale_results,
        })
    }
}

#[cfg(test)]
mod keyboard_target_tests {
    use super::*;
    use openscale_domain::ScaleStatus;

    fn make_scale(name: &str, branch_id: Option<Uuid>, department_id: Option<Uuid>) -> Scale {
        Scale {
            id: new_id(),
            branch_id,
            department_id,
            group_id: None,
            name: name.to_string(),
            family: ScaleFamily::AveryBerkelXs,
            ip_address: "192.168.1.10".to_string(),
            data_port: 3001,
            service_port: Some(28822),
            serial_number: None,
            model: None,
            firmware_version: None,
            protocol_version: None,
            mac_address: None,
            status: ScaleStatus::Online,
            last_seen_at: None,
            meta: SyncMetadata::new(new_id()),
        }
    }

    #[test]
    fn resolves_all_four_keyboard_deploy_target_modes() {
        let b1 = new_id();
        let b2 = new_id();
        let d1 = new_id();
        let d2 = new_id();

        let s1 = make_scale("S1-B1-D1", Some(b1), Some(d1));
        let s2 = make_scale("S2-B1-D2", Some(b1), Some(d2));
        let s3 = make_scale("S3-B2-D1", Some(b2), Some(d1));
        let s4 = make_scale("S4-None", None, None);
        let all = vec![s1.clone(), s2.clone(), s3.clone(), s4.clone()];

        let by_branch = OpenScaleApp::resolve_keyboard_target_scales(
            &all,
            &KeyboardDeployTarget::Branch { branch_id: b1 },
        );
        assert_eq!(by_branch.len(), 2);
        assert_eq!(by_branch[0].id, s1.id);
        assert_eq!(by_branch[1].id, s2.id);

        let by_dept = OpenScaleApp::resolve_keyboard_target_scales(
            &all,
            &KeyboardDeployTarget::Department { department_id: d1 },
        );
        assert_eq!(by_dept.len(), 2);
        assert_eq!(by_dept[0].id, s1.id);
        assert_eq!(by_dept[1].id, s3.id);

        let by_both = OpenScaleApp::resolve_keyboard_target_scales(
            &all,
            &KeyboardDeployTarget::BranchDepartment {
                branch_id: b1,
                department_id: d1,
            },
        );
        assert_eq!(by_both.len(), 1);
        assert_eq!(by_both[0].id, s1.id);

        let by_individual = OpenScaleApp::resolve_keyboard_target_scales(
            &all,
            &KeyboardDeployTarget::Individual {
                scale_ids: vec![s4.id, s2.id, s4.id, new_id()],
            },
        );
        assert_eq!(by_individual.len(), 2);
        assert_eq!(by_individual[0].id, s4.id);
        assert_eq!(by_individual[1].id, s2.id);
    }
}
