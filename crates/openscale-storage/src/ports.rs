//! Hexagonal persistence ports decoupling application services from SQLite/SQLx.
//!
//! Each repository in [`crate::repos`] implements its corresponding `*Port` trait,
//! and [`Database`] implements [`StoragePorts`] so future backends (e.g. PostgreSQL
//! or in-memory test doubles) can be plugged in behind `Arc<dyn StoragePorts>`.

use std::collections::HashMap;
use std::sync::Arc;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use openscale_domain::{
    AuditLog, BarcodeFormat, Branch, BranchOperator, BranchPluPrice, Department, LabelFormat,
    MoneyCents, Plu, PluKey, SalesSnapshot, Scale, ScaleFamily, ScalePluSyncState, ScaleStatus,
    StoredText, Tare, TaxRate,
};
use uuid::Uuid;

use crate::error::StorageError;
use crate::pool::Database;
use crate::repos::{
    AuditRepository, BranchRepository, MasterTablesRepository, OperatorRepository, PluRepository,
    SalesSnapshotRepository, ScaleConfigProfile, ScaleRepository, ScaleSyncStateRepository,
    SettingsRepository, SyncJobItemRecord, SyncJobRecord, SyncJobRepository,
};

#[async_trait]
pub trait AuditPort: Send + Sync {
    async fn record(&self, entry: &AuditLog) -> Result<(), StorageError>;
    async fn list_recent(&self, store_id: Uuid, limit: i64) -> Result<Vec<AuditLog>, StorageError>;
}

#[async_trait]
pub trait BranchPort: Send + Sync {
    async fn upsert(&self, branch: &Branch) -> Result<(), StorageError>;
    async fn list_active(&self, store_id: Uuid) -> Result<Vec<Branch>, StorageError>;
    async fn get_by_id(
        &self,
        store_id: Uuid,
        branch_id: Uuid,
    ) -> Result<Option<Branch>, StorageError>;
    async fn soft_delete(&self, store_id: Uuid, branch_id: Uuid) -> Result<bool, StorageError>;
    async fn list_plu_keys(&self, branch_id: Uuid) -> Result<Vec<PluKey>, StorageError>;
    async fn set_plu_keys(&self, branch_id: Uuid, keys: &[PluKey]) -> Result<usize, StorageError>;
    async fn list_plu_prices(&self, branch_id: Uuid) -> Result<Vec<BranchPluPrice>, StorageError>;
    async fn list_all_plu_prices(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<BranchPluPrice>, StorageError>;
    async fn upsert_plu_price(&self, price: &BranchPluPrice) -> Result<(), StorageError>;
    async fn delete_plu_price(&self, branch_id: Uuid, key: PluKey) -> Result<bool, StorageError>;
}

#[async_trait]
pub trait MasterTablesPort: Send + Sync {
    async fn upsert_department(&self, dept: &Department) -> Result<(), StorageError>;
    async fn list_departments(&self, store_id: Uuid) -> Result<Vec<Department>, StorageError>;
    async fn upsert_tare(&self, tare: &Tare) -> Result<(), StorageError>;
    async fn list_tares(&self, store_id: Uuid) -> Result<Vec<Tare>, StorageError>;
    async fn upsert_tax_rate(&self, tax: &TaxRate) -> Result<(), StorageError>;
    async fn list_tax_rates(&self, store_id: Uuid) -> Result<Vec<TaxRate>, StorageError>;
    async fn upsert_stored_text(&self, text: &StoredText) -> Result<(), StorageError>;
    async fn list_stored_texts(&self, store_id: Uuid) -> Result<Vec<StoredText>, StorageError>;
    async fn upsert_barcode_format(&self, fmt: &BarcodeFormat) -> Result<(), StorageError>;
    async fn list_barcode_formats(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<BarcodeFormat>, StorageError>;
    async fn list_barcode_formats_by_family(
        &self,
        store_id: Uuid,
        family: Option<ScaleFamily>,
    ) -> Result<Vec<BarcodeFormat>, StorageError>;
    async fn upsert_label_format(&self, fmt: &LabelFormat) -> Result<(), StorageError>;
    async fn list_label_formats(&self, store_id: Uuid) -> Result<Vec<LabelFormat>, StorageError>;
    async fn list_label_formats_by_family(
        &self,
        store_id: Uuid,
        family: Option<ScaleFamily>,
    ) -> Result<Vec<LabelFormat>, StorageError>;
}

#[async_trait]
pub trait OperatorPort: Send + Sync {
    async fn list_by_branch(
        &self,
        store_id: Uuid,
        branch_id: Uuid,
    ) -> Result<Vec<BranchOperator>, StorageError>;
    async fn upsert(&self, op: &BranchOperator) -> Result<(), StorageError>;
    async fn upsert_batch(&self, operators: &[BranchOperator]) -> Result<usize, StorageError>;
    async fn delete(
        &self,
        store_id: Uuid,
        branch_id: Uuid,
        operator_id: u8,
    ) -> Result<bool, StorageError>;
    async fn copy_between_branches(
        &self,
        store_id: Uuid,
        from_branch_id: Uuid,
        to_branch_id: Uuid,
    ) -> Result<usize, StorageError>;
}

#[async_trait]
pub trait PluPort: Send + Sync {
    async fn upsert(&self, plu: &Plu) -> Result<(), StorageError>;
    async fn get_by_key(&self, store_id: Uuid, key: PluKey) -> Result<Option<Plu>, StorageError>;
    async fn list_active(&self, store_id: Uuid) -> Result<Vec<Plu>, StorageError>;
    async fn soft_delete(&self, store_id: Uuid, key: PluKey) -> Result<bool, StorageError>;
}

#[async_trait]
pub trait SalesSnapshotPort: Send + Sync {
    async fn insert(&self, snapshot: &SalesSnapshot) -> Result<(), StorageError>;
    async fn list_recent(
        &self,
        store_id: Uuid,
        scale_id: Option<Uuid>,
        limit: i64,
    ) -> Result<Vec<SalesSnapshot>, StorageError>;
}

#[async_trait]
pub trait ScalePort: Send + Sync {
    async fn upsert(&self, scale: &Scale) -> Result<(), StorageError>;
    async fn list_active(&self, store_id: Uuid) -> Result<Vec<Scale>, StorageError>;
    async fn get_by_id(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
    ) -> Result<Option<Scale>, StorageError>;
    async fn update_status(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        status: ScaleStatus,
        last_seen_at: Option<DateTime<Utc>>,
    ) -> Result<bool, StorageError>;
    async fn soft_delete(&self, store_id: Uuid, scale_id: Uuid) -> Result<bool, StorageError>;
}

#[async_trait]
pub trait SettingsPort: Send + Sync {
    async fn get_app_setting(&self, key: &str) -> Result<Option<String>, StorageError>;
    async fn set_app_setting(&self, key: &str, value_json: &str) -> Result<(), StorageError>;
    async fn get_profile(
        &self,
        store_id: Uuid,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<Option<ScaleConfigProfile>, StorageError>;
    async fn list_profiles(
        &self,
        store_id: Uuid,
        family: Option<&str>,
    ) -> Result<Vec<ScaleConfigProfile>, StorageError>;
    async fn delete_profile(
        &self,
        store_id: Uuid,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<bool, StorageError>;
    async fn upsert_profile(&self, profile: &ScaleConfigProfile) -> Result<(), StorageError>;
}

#[async_trait]
pub trait SyncJobPort: Send + Sync {
    async fn create_job(&self, job: &SyncJobRecord) -> Result<(), StorageError>;
    async fn finish_job(
        &self,
        job_id: Uuid,
        status: &str,
        total_items: i64,
        processed_items: i64,
        failed_items: i64,
    ) -> Result<(), StorageError>;
    async fn record_item(&self, item: &SyncJobItemRecord) -> Result<(), StorageError>;
    async fn mark_scale_entity_resolved(
        &self,
        scale_id: Uuid,
        entity_type: &str,
        entity_key: &str,
    ) -> Result<u64, StorageError>;
    async fn update_item_retry_result(
        &self,
        item_id: Uuid,
        status: &str,
        error_message: Option<&str>,
        error_kind: Option<&str>,
        retryable: bool,
    ) -> Result<(), StorageError>;
    async fn dismiss_item(&self, item_id: Uuid) -> Result<bool, StorageError>;
    async fn list_recent_jobs(
        &self,
        store_id: Uuid,
        limit: i64,
    ) -> Result<Vec<SyncJobRecord>, StorageError>;
    async fn list_pending_items(
        &self,
        store_id: Uuid,
        scale_id: Option<Uuid>,
    ) -> Result<Vec<SyncJobItemRecord>, StorageError>;
    async fn list_retryable_items_for_scale(
        &self,
        scale_id: Uuid,
        include_rejected: bool,
    ) -> Result<Vec<SyncJobItemRecord>, StorageError>;
}

#[async_trait]
pub trait ScaleSyncStatePort: Send + Sync {
    async fn list_scale_plu_sync_states(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<ScalePluSyncState>, StorageError>;
    async fn load_plu_checksums(
        &self,
        scale_id: Uuid,
    ) -> Result<HashMap<PluKey, String>, StorageError>;
    async fn upsert_plu_checksum(
        &self,
        scale_id: Uuid,
        key: PluKey,
        delta_hash: &str,
        synced_prices: Option<(MoneyCents, MoneyCents, MoneyCents)>,
        synced_at: &str,
    ) -> Result<(), StorageError>;
    async fn delete_plu_checksum(&self, scale_id: Uuid, key: PluKey) -> Result<(), StorageError>;
}

/// Unified hexagonal storage facade implemented by concrete persistence backends
/// (SQLite [`Database`] today; PostgreSQL or in-memory backends in the future).
pub trait StoragePorts: Send + Sync {
    fn audit(&self) -> Arc<dyn AuditPort>;
    fn branches(&self) -> Arc<dyn BranchPort>;
    fn master_tables(&self) -> Arc<dyn MasterTablesPort>;
    fn operators(&self) -> Arc<dyn OperatorPort>;
    fn plus(&self) -> Arc<dyn PluPort>;
    fn sales(&self) -> Arc<dyn SalesSnapshotPort>;
    fn scales(&self) -> Arc<dyn ScalePort>;
    fn settings(&self) -> Arc<dyn SettingsPort>;
    fn sync_jobs(&self) -> Arc<dyn SyncJobPort>;
    fn sync_state(&self) -> Arc<dyn ScaleSyncStatePort>;
}

// --- SQLite adapter implementations ---

#[async_trait]
impl AuditPort for AuditRepository {
    async fn record(&self, entry: &AuditLog) -> Result<(), StorageError> {
        AuditRepository::record(self, entry).await
    }

    async fn list_recent(&self, store_id: Uuid, limit: i64) -> Result<Vec<AuditLog>, StorageError> {
        AuditRepository::list_recent(self, store_id, limit).await
    }
}

#[async_trait]
impl BranchPort for BranchRepository {
    async fn upsert(&self, branch: &Branch) -> Result<(), StorageError> {
        BranchRepository::upsert(self, branch).await
    }

    async fn list_active(&self, store_id: Uuid) -> Result<Vec<Branch>, StorageError> {
        BranchRepository::list_active(self, store_id).await
    }

    async fn get_by_id(
        &self,
        store_id: Uuid,
        branch_id: Uuid,
    ) -> Result<Option<Branch>, StorageError> {
        BranchRepository::get_by_id(self, store_id, branch_id).await
    }

    async fn soft_delete(&self, store_id: Uuid, branch_id: Uuid) -> Result<bool, StorageError> {
        BranchRepository::soft_delete(self, store_id, branch_id).await
    }

    async fn list_plu_keys(&self, branch_id: Uuid) -> Result<Vec<PluKey>, StorageError> {
        BranchRepository::list_plu_keys(self, branch_id).await
    }

    async fn set_plu_keys(&self, branch_id: Uuid, keys: &[PluKey]) -> Result<usize, StorageError> {
        BranchRepository::set_plu_keys(self, branch_id, keys).await
    }

    async fn list_plu_prices(&self, branch_id: Uuid) -> Result<Vec<BranchPluPrice>, StorageError> {
        BranchRepository::list_plu_prices(self, branch_id).await
    }

    async fn list_all_plu_prices(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<BranchPluPrice>, StorageError> {
        BranchRepository::list_all_plu_prices(self, store_id).await
    }

    async fn upsert_plu_price(&self, price: &BranchPluPrice) -> Result<(), StorageError> {
        BranchRepository::upsert_plu_price(self, price).await
    }

    async fn delete_plu_price(&self, branch_id: Uuid, key: PluKey) -> Result<bool, StorageError> {
        BranchRepository::delete_plu_price(self, branch_id, key).await
    }
}

#[async_trait]
impl MasterTablesPort for MasterTablesRepository {
    async fn upsert_department(&self, dept: &Department) -> Result<(), StorageError> {
        MasterTablesRepository::upsert_department(self, dept).await
    }

    async fn list_departments(&self, store_id: Uuid) -> Result<Vec<Department>, StorageError> {
        MasterTablesRepository::list_departments(self, store_id).await
    }

    async fn upsert_tare(&self, tare: &Tare) -> Result<(), StorageError> {
        MasterTablesRepository::upsert_tare(self, tare).await
    }

    async fn list_tares(&self, store_id: Uuid) -> Result<Vec<Tare>, StorageError> {
        MasterTablesRepository::list_tares(self, store_id).await
    }

    async fn upsert_tax_rate(&self, tax: &TaxRate) -> Result<(), StorageError> {
        MasterTablesRepository::upsert_tax_rate(self, tax).await
    }

    async fn list_tax_rates(&self, store_id: Uuid) -> Result<Vec<TaxRate>, StorageError> {
        MasterTablesRepository::list_tax_rates(self, store_id).await
    }

    async fn upsert_stored_text(&self, text: &StoredText) -> Result<(), StorageError> {
        MasterTablesRepository::upsert_stored_text(self, text).await
    }

    async fn list_stored_texts(&self, store_id: Uuid) -> Result<Vec<StoredText>, StorageError> {
        MasterTablesRepository::list_stored_texts(self, store_id).await
    }

    async fn upsert_barcode_format(&self, fmt: &BarcodeFormat) -> Result<(), StorageError> {
        MasterTablesRepository::upsert_barcode_format(self, fmt).await
    }

    async fn list_barcode_formats(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<BarcodeFormat>, StorageError> {
        MasterTablesRepository::list_barcode_formats(self, store_id).await
    }

    async fn list_barcode_formats_by_family(
        &self,
        store_id: Uuid,
        family: Option<ScaleFamily>,
    ) -> Result<Vec<BarcodeFormat>, StorageError> {
        MasterTablesRepository::list_barcode_formats_by_family(self, store_id, family).await
    }

    async fn upsert_label_format(&self, fmt: &LabelFormat) -> Result<(), StorageError> {
        MasterTablesRepository::upsert_label_format(self, fmt).await
    }

    async fn list_label_formats(&self, store_id: Uuid) -> Result<Vec<LabelFormat>, StorageError> {
        MasterTablesRepository::list_label_formats(self, store_id).await
    }

    async fn list_label_formats_by_family(
        &self,
        store_id: Uuid,
        family: Option<ScaleFamily>,
    ) -> Result<Vec<LabelFormat>, StorageError> {
        MasterTablesRepository::list_label_formats_by_family(self, store_id, family).await
    }
}

#[async_trait]
impl OperatorPort for OperatorRepository {
    async fn list_by_branch(
        &self,
        store_id: Uuid,
        branch_id: Uuid,
    ) -> Result<Vec<BranchOperator>, StorageError> {
        OperatorRepository::list_by_branch(self, store_id, branch_id).await
    }

    async fn upsert(&self, op: &BranchOperator) -> Result<(), StorageError> {
        OperatorRepository::upsert(self, op).await
    }

    async fn upsert_batch(&self, operators: &[BranchOperator]) -> Result<usize, StorageError> {
        OperatorRepository::upsert_batch(self, operators).await
    }

    async fn delete(
        &self,
        store_id: Uuid,
        branch_id: Uuid,
        operator_id: u8,
    ) -> Result<bool, StorageError> {
        OperatorRepository::delete(self, store_id, branch_id, operator_id).await
    }

    async fn copy_between_branches(
        &self,
        store_id: Uuid,
        from_branch_id: Uuid,
        to_branch_id: Uuid,
    ) -> Result<usize, StorageError> {
        OperatorRepository::copy_between_branches(self, store_id, from_branch_id, to_branch_id)
            .await
    }
}

#[async_trait]
impl PluPort for PluRepository {
    async fn upsert(&self, plu: &Plu) -> Result<(), StorageError> {
        PluRepository::upsert(self, plu).await
    }

    async fn get_by_key(&self, store_id: Uuid, key: PluKey) -> Result<Option<Plu>, StorageError> {
        PluRepository::get_by_key(self, store_id, key).await
    }

    async fn list_active(&self, store_id: Uuid) -> Result<Vec<Plu>, StorageError> {
        PluRepository::list_active(self, store_id).await
    }

    async fn soft_delete(&self, store_id: Uuid, key: PluKey) -> Result<bool, StorageError> {
        PluRepository::soft_delete(self, store_id, key).await
    }
}

#[async_trait]
impl SalesSnapshotPort for SalesSnapshotRepository {
    async fn insert(&self, snapshot: &SalesSnapshot) -> Result<(), StorageError> {
        SalesSnapshotRepository::insert(self, snapshot).await
    }

    async fn list_recent(
        &self,
        store_id: Uuid,
        scale_id: Option<Uuid>,
        limit: i64,
    ) -> Result<Vec<SalesSnapshot>, StorageError> {
        SalesSnapshotRepository::list_recent(self, store_id, scale_id, limit).await
    }
}

#[async_trait]
impl ScalePort for ScaleRepository {
    async fn upsert(&self, scale: &Scale) -> Result<(), StorageError> {
        ScaleRepository::upsert(self, scale).await
    }

    async fn list_active(&self, store_id: Uuid) -> Result<Vec<Scale>, StorageError> {
        ScaleRepository::list_active(self, store_id).await
    }

    async fn get_by_id(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
    ) -> Result<Option<Scale>, StorageError> {
        ScaleRepository::get_by_id(self, store_id, scale_id).await
    }

    async fn update_status(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        status: ScaleStatus,
        last_seen_at: Option<DateTime<Utc>>,
    ) -> Result<bool, StorageError> {
        ScaleRepository::update_status(self, store_id, scale_id, status, last_seen_at).await
    }

    async fn soft_delete(&self, store_id: Uuid, scale_id: Uuid) -> Result<bool, StorageError> {
        ScaleRepository::soft_delete(self, store_id, scale_id).await
    }
}

#[async_trait]
impl SettingsPort for SettingsRepository {
    async fn get_app_setting(&self, key: &str) -> Result<Option<String>, StorageError> {
        SettingsRepository::get_app_setting(self, key).await
    }

    async fn set_app_setting(&self, key: &str, value_json: &str) -> Result<(), StorageError> {
        SettingsRepository::set_app_setting(self, key, value_json).await
    }

    async fn get_profile(
        &self,
        store_id: Uuid,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<Option<ScaleConfigProfile>, StorageError> {
        SettingsRepository::get_profile(self, store_id, scope, target_id, family).await
    }

    async fn list_profiles(
        &self,
        store_id: Uuid,
        family: Option<&str>,
    ) -> Result<Vec<ScaleConfigProfile>, StorageError> {
        SettingsRepository::list_profiles(self, store_id, family).await
    }

    async fn delete_profile(
        &self,
        store_id: Uuid,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<bool, StorageError> {
        SettingsRepository::delete_profile(self, store_id, scope, target_id, family).await
    }

    async fn upsert_profile(&self, profile: &ScaleConfigProfile) -> Result<(), StorageError> {
        SettingsRepository::upsert_profile(self, profile).await
    }
}

#[async_trait]
impl SyncJobPort for SyncJobRepository {
    async fn create_job(&self, job: &SyncJobRecord) -> Result<(), StorageError> {
        SyncJobRepository::create_job(self, job).await
    }

    async fn finish_job(
        &self,
        job_id: Uuid,
        status: &str,
        total_items: i64,
        processed_items: i64,
        failed_items: i64,
    ) -> Result<(), StorageError> {
        SyncJobRepository::finish_job(
            self,
            job_id,
            status,
            total_items,
            processed_items,
            failed_items,
        )
        .await
    }

    async fn record_item(&self, item: &SyncJobItemRecord) -> Result<(), StorageError> {
        SyncJobRepository::record_item(self, item).await
    }

    async fn mark_scale_entity_resolved(
        &self,
        scale_id: Uuid,
        entity_type: &str,
        entity_key: &str,
    ) -> Result<u64, StorageError> {
        SyncJobRepository::mark_scale_entity_resolved(self, scale_id, entity_type, entity_key).await
    }

    async fn update_item_retry_result(
        &self,
        item_id: Uuid,
        status: &str,
        error_message: Option<&str>,
        error_kind: Option<&str>,
        retryable: bool,
    ) -> Result<(), StorageError> {
        SyncJobRepository::update_item_retry_result(
            self,
            item_id,
            status,
            error_message,
            error_kind,
            retryable,
        )
        .await
    }

    async fn dismiss_item(&self, item_id: Uuid) -> Result<bool, StorageError> {
        SyncJobRepository::dismiss_item(self, item_id).await
    }

    async fn list_recent_jobs(
        &self,
        store_id: Uuid,
        limit: i64,
    ) -> Result<Vec<SyncJobRecord>, StorageError> {
        SyncJobRepository::list_recent_jobs(self, store_id, limit).await
    }

    async fn list_pending_items(
        &self,
        store_id: Uuid,
        scale_id: Option<Uuid>,
    ) -> Result<Vec<SyncJobItemRecord>, StorageError> {
        SyncJobRepository::list_pending_items(self, store_id, scale_id).await
    }

    async fn list_retryable_items_for_scale(
        &self,
        scale_id: Uuid,
        include_rejected: bool,
    ) -> Result<Vec<SyncJobItemRecord>, StorageError> {
        SyncJobRepository::list_retryable_items_for_scale(self, scale_id, include_rejected).await
    }
}

#[async_trait]
impl ScaleSyncStatePort for ScaleSyncStateRepository {
    async fn list_scale_plu_sync_states(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<ScalePluSyncState>, StorageError> {
        ScaleSyncStateRepository::list_scale_plu_sync_states(self, store_id).await
    }

    async fn load_plu_checksums(
        &self,
        scale_id: Uuid,
    ) -> Result<HashMap<PluKey, String>, StorageError> {
        ScaleSyncStateRepository::load_plu_checksums(self, scale_id).await
    }

    async fn upsert_plu_checksum(
        &self,
        scale_id: Uuid,
        key: PluKey,
        delta_hash: &str,
        synced_prices: Option<(MoneyCents, MoneyCents, MoneyCents)>,
        synced_at: &str,
    ) -> Result<(), StorageError> {
        ScaleSyncStateRepository::upsert_plu_checksum(
            self,
            scale_id,
            key,
            delta_hash,
            synced_prices,
            synced_at,
        )
        .await
    }

    async fn delete_plu_checksum(&self, scale_id: Uuid, key: PluKey) -> Result<(), StorageError> {
        ScaleSyncStateRepository::delete_plu_checksum(self, scale_id, key).await
    }
}

impl StoragePorts for Database {
    fn audit(&self) -> Arc<dyn AuditPort> {
        Arc::new(AuditRepository::new(self.pool().clone()))
    }

    fn branches(&self) -> Arc<dyn BranchPort> {
        Arc::new(BranchRepository::new(self.pool().clone()))
    }

    fn master_tables(&self) -> Arc<dyn MasterTablesPort> {
        Arc::new(MasterTablesRepository::new(self.pool().clone()))
    }

    fn operators(&self) -> Arc<dyn OperatorPort> {
        Arc::new(OperatorRepository::new(self.pool().clone()))
    }

    fn plus(&self) -> Arc<dyn PluPort> {
        Arc::new(PluRepository::new(self.pool().clone()))
    }

    fn sales(&self) -> Arc<dyn SalesSnapshotPort> {
        Arc::new(SalesSnapshotRepository::new(self.pool().clone()))
    }

    fn scales(&self) -> Arc<dyn ScalePort> {
        Arc::new(ScaleRepository::new(self.pool().clone()))
    }

    fn settings(&self) -> Arc<dyn SettingsPort> {
        Arc::new(SettingsRepository::new(self.pool().clone()))
    }

    fn sync_jobs(&self) -> Arc<dyn SyncJobPort> {
        Arc::new(SyncJobRepository::new(self.pool().clone()))
    }

    fn sync_state(&self) -> Arc<dyn ScaleSyncStatePort> {
        Arc::new(ScaleSyncStateRepository::new(self.pool().clone()))
    }
}

#[cfg(test)]
mod tests {
    use openscale_domain::types::new_id;
    use openscale_domain::{Department, SyncMetadata};

    use super::*;
    use crate::DEFAULT_LOCAL_STORE_ID;

    #[tokio::test]
    async fn sqlite_database_satisfies_storage_ports_polymorphically() {
        let db = Database::connect_in_memory().await.expect("in-memory db");
        let ports: Arc<dyn StoragePorts> = Arc::new(db);

        ports
            .settings()
            .set_app_setting("storage.backend", "\"sqlite\"")
            .await
            .expect("set_app_setting via trait");
        assert_eq!(
            ports
                .settings()
                .get_app_setting("storage.backend")
                .await
                .expect("get_app_setting via trait")
                .as_deref(),
            Some("\"sqlite\"")
        );

        ports
            .master_tables()
            .upsert_department(&Department {
                id: new_id(),
                did: 7,
                name: "Deli".to_string(),
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .expect("upsert_department via trait");
        let depts = ports
            .master_tables()
            .list_departments(DEFAULT_LOCAL_STORE_ID)
            .await
            .expect("list_departments via trait");
        assert_eq!(depts.len(), 1);
        assert_eq!(depts[0].name, "Deli");

        ports
            .audit()
            .record(&AuditLog {
                id: new_id(),
                store_id: DEFAULT_LOCAL_STORE_ID,
                actor_id: None,
                actor_name: "port-test".to_string(),
                action: "port_check".to_string(),
                target_type: "department".to_string(),
                target_id: Some("7".to_string()),
                details_json: None,
                created_at: Utc::now(),
            })
            .await
            .expect("audit record via trait");
        let logs = ports
            .audit()
            .list_recent(DEFAULT_LOCAL_STORE_ID, 5)
            .await
            .expect("audit list_recent via trait");
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].actor_name, "port-test");
    }
}
