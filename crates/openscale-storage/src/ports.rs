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
    AuditLog, BarcodeFormat, Branch, BranchOperator, BranchPluPrice, Department, KeyboardDesign,
    LabelFormat, MoneyCents, Plu, PluKey, SalesSnapshot, Scale, ScaleFamily, ScalePluSyncState,
    ScaleStatus, StoredText, Tare, TaxRate,
};
use uuid::Uuid;

use crate::error::StorageError;
use crate::pool::Database;
use crate::repos::{
    AuditRepository, BranchRepository, KeyboardDesignRepository, MasterTablesRepository,
    OperatorRepository, PluRepository, SalesSnapshotRepository, ScaleConfigProfile,
    ScaleRepository, ScaleSyncStateRepository, SettingsRepository, SyncJobItemRecord,
    SyncJobRecord, SyncJobRepository,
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
    async fn upsert_department(&self, dept: &Department) -> Result<Department, StorageError>;
    async fn get_department_by_did(
        &self,
        store_id: Uuid,
        did: u32,
    ) -> Result<Option<Department>, StorageError>;
    async fn list_departments(&self, store_id: Uuid) -> Result<Vec<Department>, StorageError>;
    async fn list_deleted_departments(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<Department>, StorageError>;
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
    async fn get_label_format(
        &self,
        store_id: Uuid,
        id: Uuid,
    ) -> Result<Option<LabelFormat>, StorageError>;
    async fn get_label_format_by_pfid(
        &self,
        store_id: Uuid,
        family: ScaleFamily,
        pfid: u16,
    ) -> Result<Option<LabelFormat>, StorageError>;
    async fn soft_delete_label_format(
        &self,
        store_id: Uuid,
        id: Uuid,
    ) -> Result<bool, StorageError>;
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
#[async_trait]
pub trait KeyboardDesignPort: Send + Sync {
    async fn upsert(&self, design: &KeyboardDesign) -> Result<(), StorageError>;
    async fn get_by_id(
        &self,
        store_id: Uuid,
        id: Uuid,
    ) -> Result<Option<KeyboardDesign>, StorageError>;
    async fn list(
        &self,
        store_id: Uuid,
        family: Option<ScaleFamily>,
        branch_id: Option<Uuid>,
    ) -> Result<Vec<KeyboardDesign>, StorageError>;
    async fn find_by_scope(
        &self,
        store_id: Uuid,
        family: ScaleFamily,
        branch_id: Option<Uuid>,
        menu_id: u32,
    ) -> Result<Vec<KeyboardDesign>, StorageError>;
    async fn soft_delete(&self, store_id: Uuid, id: Uuid) -> Result<bool, StorageError>;
}

pub trait StoragePorts: Send + Sync {
    fn audit(&self) -> Arc<dyn AuditPort>;
    fn branches(&self) -> Arc<dyn BranchPort>;
    fn keyboards(&self) -> Arc<dyn KeyboardDesignPort>;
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
    async fn upsert_department(&self, dept: &Department) -> Result<Department, StorageError> {
        MasterTablesRepository::upsert_department(self, dept).await
    }

    async fn get_department_by_did(
        &self,
        store_id: Uuid,
        did: u32,
    ) -> Result<Option<Department>, StorageError> {
        MasterTablesRepository::get_department_by_did(self, store_id, did).await
    }

    async fn list_departments(&self, store_id: Uuid) -> Result<Vec<Department>, StorageError> {
        MasterTablesRepository::list_departments(self, store_id).await
    }

    async fn list_deleted_departments(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<Department>, StorageError> {
        MasterTablesRepository::list_deleted_departments(self, store_id).await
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

    async fn get_label_format(
        &self,
        store_id: Uuid,
        id: Uuid,
    ) -> Result<Option<LabelFormat>, StorageError> {
        MasterTablesRepository::get_label_format(self, store_id, id).await
    }

    async fn get_label_format_by_pfid(
        &self,
        store_id: Uuid,
        family: ScaleFamily,
        pfid: u16,
    ) -> Result<Option<LabelFormat>, StorageError> {
        MasterTablesRepository::get_label_format_by_pfid(self, store_id, family, pfid).await
    }

    async fn soft_delete_label_format(
        &self,
        store_id: Uuid,
        id: Uuid,
    ) -> Result<bool, StorageError> {
        MasterTablesRepository::soft_delete_label_format(self, store_id, id).await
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

#[async_trait]
impl KeyboardDesignPort for KeyboardDesignRepository {
    async fn upsert(&self, design: &KeyboardDesign) -> Result<(), StorageError> {
        KeyboardDesignRepository::upsert(self, design).await
    }

    async fn get_by_id(
        &self,
        store_id: Uuid,
        id: Uuid,
    ) -> Result<Option<KeyboardDesign>, StorageError> {
        KeyboardDesignRepository::get_by_id(self, store_id, id).await
    }

    async fn list(
        &self,
        store_id: Uuid,
        family: Option<ScaleFamily>,
        branch_id: Option<Uuid>,
    ) -> Result<Vec<KeyboardDesign>, StorageError> {
        KeyboardDesignRepository::list(self, store_id, family, branch_id).await
    }

    async fn find_by_scope(
        &self,
        store_id: Uuid,
        family: ScaleFamily,
        branch_id: Option<Uuid>,
        menu_id: u32,
    ) -> Result<Vec<KeyboardDesign>, StorageError> {
        KeyboardDesignRepository::find_by_scope(self, store_id, family, branch_id, menu_id).await
    }

    async fn soft_delete(&self, store_id: Uuid, id: Uuid) -> Result<bool, StorageError> {
        KeyboardDesignRepository::soft_delete(self, store_id, id).await
    }
}

impl StoragePorts for Database {
    fn audit(&self) -> Arc<dyn AuditPort> {
        Arc::new(AuditRepository::new(self.pool().clone()))
    }

    fn branches(&self) -> Arc<dyn BranchPort> {
        Arc::new(BranchRepository::new(self.pool().clone()))
    }

    fn keyboards(&self) -> Arc<dyn KeyboardDesignPort> {
        Arc::new(KeyboardDesignRepository::new(self.pool().clone()))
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
    use openscale_domain::{BranchCatalogMode, Department, PluExtended, ProductType, SyncMetadata};

    use super::*;
    use crate::{DEFAULT_LOCAL_BRANCH_ID, DEFAULT_LOCAL_STORE_ID};

    #[tokio::test]
    async fn sqlite_database_satisfies_storage_ports_polymorphically() {
        let db = Database::connect_in_memory().await.expect("in-memory db");
        let ports: Arc<dyn StoragePorts> = Arc::new(db);

        // --- SettingsPort ---
        let settings = ports.settings();
        settings
            .set_app_setting("storage.backend", "\"sqlite\"")
            .await
            .expect("set_app_setting via trait");
        assert_eq!(
            settings
                .get_app_setting("storage.backend")
                .await
                .expect("get_app_setting via trait")
                .as_deref(),
            Some("\"sqlite\"")
        );

        let profile = ScaleConfigProfile {
            id: new_id(),
            store_id: DEFAULT_LOCAL_STORE_ID,
            scope: "global".to_string(),
            target_id: "global".to_string(),
            family: "avery_berkel_xs".to_string(),
            machine_params_json: Some("{}".to_string()),
            network_params_json: None,
            printer_params_json: None,
            banks_748_json: None,
            overrides_json: "[]".to_string(),
            updated_at: Utc::now().to_rfc3339(),
        };
        settings.upsert_profile(&profile).await.unwrap();
        let fetched_profile = settings
            .get_profile(
                DEFAULT_LOCAL_STORE_ID,
                "global",
                "global",
                "avery_berkel_xs",
            )
            .await
            .unwrap()
            .expect("profile should exist");
        assert_eq!(fetched_profile.id, profile.id);
        assert_eq!(
            settings
                .list_profiles(DEFAULT_LOCAL_STORE_ID, Some("avery_berkel_xs"))
                .await
                .unwrap()
                .len(),
            1
        );
        assert!(
            settings
                .delete_profile(
                    DEFAULT_LOCAL_STORE_ID,
                    "global",
                    "global",
                    "avery_berkel_xs",
                )
                .await
                .unwrap()
        );
        assert!(
            !settings
                .delete_profile(
                    DEFAULT_LOCAL_STORE_ID,
                    "global",
                    "global",
                    "avery_berkel_xs",
                )
                .await
                .unwrap()
        );

        // --- MasterTablesPort ---
        let master = ports.master_tables();
        master
            .upsert_department(&Department {
                id: new_id(),
                did: 7,
                name: "Deli".to_string(),
                media_id: None,
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
        assert_eq!(
            master
                .list_departments(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );

        master
            .upsert_tare(&Tare {
                id: new_id(),
                cid: 1,
                name: "Charola".to_string(),
                weight_grams: 15,
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
        assert_eq!(
            master
                .list_tares(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );

        master
            .upsert_tax_rate(&TaxRate {
                id: new_id(),
                tax_id: 1,
                name: "IVA 16%".to_string(),
                rate_basis_points: 1600,
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
        assert_eq!(
            master
                .list_tax_rates(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );

        master
            .upsert_stored_text(&StoredText {
                id: new_id(),
                category_id: 1,
                text_id: 1,
                title: "Header".to_string(),
                content: "OpenScale".to_string(),
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
        assert_eq!(
            master
                .list_stored_texts(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );

        master
            .upsert_barcode_format(&BarcodeFormat {
                id: new_id(),
                family: ScaleFamily::AveryBerkelXs,
                bid: 1,
                name: "EAN-13".to_string(),
                definition_json: "{}".to_string(),
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
        assert_eq!(
            master
                .list_barcode_formats(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            master
                .list_barcode_formats_by_family(
                    DEFAULT_LOCAL_STORE_ID,
                    Some(ScaleFamily::AveryBerkelXs),
                )
                .await
                .unwrap()
                .len(),
            1
        );

        master
            .upsert_label_format(&LabelFormat {
                id: new_id(),
                family: ScaleFamily::AveryBerkelXs,
                pfid: 1,
                name: "Etiqueta 1".to_string(),
                width_tenths_mm: 580,
                height_tenths_mm: 400,
                definition_json: "{}".to_string(),
                raw_binary: None,
                raw_xml: None,
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
        assert_eq!(
            master
                .list_label_formats(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            master
                .list_label_formats_by_family(
                    DEFAULT_LOCAL_STORE_ID,
                    Some(ScaleFamily::AveryBerkelXs),
                )
                .await
                .unwrap()
                .len(),
            1
        );

        // --- KeyboardDesignPort ---
        let kb_port = ports.keyboards();
        let kb_id = new_id();
        kb_port
            .upsert(&KeyboardDesign {
                id: kb_id,
                family: ScaleFamily::AveryBerkelXs,
                branch_id: None,
                menu_id: 1,
                name: "XS Port Test".to_string(),
                capability_id: "xs_9100_58key".to_string(),
                keyboard_type: 54,
                definition_json: "{}".to_string(),
                raw_xml: None,
                source_scale_id: None,
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
        assert_eq!(
            kb_port
                .get_by_id(DEFAULT_LOCAL_STORE_ID, kb_id)
                .await
                .unwrap()
                .unwrap()
                .name,
            "XS Port Test"
        );
        assert_eq!(
            kb_port
                .list(
                    DEFAULT_LOCAL_STORE_ID,
                    Some(ScaleFamily::AveryBerkelXs),
                    None
                )
                .await
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            kb_port
                .find_by_scope(DEFAULT_LOCAL_STORE_ID, ScaleFamily::AveryBerkelXs, None, 1)
                .await
                .unwrap()
                .len(),
            1
        );
        assert!(
            kb_port
                .soft_delete(DEFAULT_LOCAL_STORE_ID, kb_id)
                .await
                .unwrap()
        );
        assert!(
            !kb_port
                .soft_delete(DEFAULT_LOCAL_STORE_ID, kb_id)
                .await
                .unwrap()
        );
        assert!(
            kb_port
                .get_by_id(DEFAULT_LOCAL_STORE_ID, kb_id)
                .await
                .unwrap()
                .is_none()
        );

        // --- AuditPort ---
        let audit = ports.audit();
        audit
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
            .unwrap();
        let logs = audit.list_recent(DEFAULT_LOCAL_STORE_ID, 5).await.unwrap();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].actor_name, "port-test");
    }

    #[tokio::test]
    async fn storage_ports_cover_branches_operators_plus_scales_sales_and_sync() {
        let db = Database::connect_in_memory().await.expect("in-memory db");
        let ports: Arc<dyn StoragePorts> = Arc::new(db);

        // --- BranchPort ---
        let branches = ports.branches();
        let branch = Branch {
            id: new_id(),
            code: "PORT-B2".to_string(),
            name: "Sucursal Port".to_string(),
            address: Some("Calle 1".to_string()),
            notes: None,
            catalog_mode: BranchCatalogMode::Selected,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        branches.upsert(&branch).await.unwrap();
        assert!(
            branches
                .list_active(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .iter()
                .any(|b| b.id == branch.id)
        );
        assert_eq!(
            branches
                .get_by_id(DEFAULT_LOCAL_STORE_ID, branch.id)
                .await
                .unwrap()
                .expect("branch found")
                .code,
            "PORT-B2"
        );

        let key1 = PluKey::new(1, 101).unwrap();
        let key2 = PluKey::new(1, 102).unwrap();
        assert_eq!(
            branches
                .set_plu_keys(branch.id, &[key1, key2])
                .await
                .unwrap(),
            2
        );
        assert_eq!(
            branches.list_plu_keys(branch.id).await.unwrap(),
            vec![key1, key2]
        );

        let branch_price = BranchPluPrice {
            branch_id: branch.id,
            key: key1,
            price_1: MoneyCents(4500),
            price_2: MoneyCents(4200),
            price_3: MoneyCents(0),
            updated_at: Utc::now(),
        };
        branches.upsert_plu_price(&branch_price).await.unwrap();
        assert_eq!(branches.list_plu_prices(branch.id).await.unwrap().len(), 1);
        assert_eq!(
            branches
                .list_all_plu_prices(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );
        assert!(branches.delete_plu_price(branch.id, key1).await.unwrap());
        assert!(!branches.delete_plu_price(branch.id, key1).await.unwrap());

        // --- OperatorPort ---
        let operators = ports.operators();
        let make_op = |operator_id: u8, name: &str| BranchOperator {
            id: new_id(),
            branch_id: DEFAULT_LOCAL_BRANCH_ID,
            operator_id,
            payroll_number: format!("P{operator_id}"),
            name: name.to_string(),
            pin: "1234".to_string(),
            security_level: 5,
            training_mode: false,
            logged_on: true,
            key_keyboard_type: None,
            key_position: None,
            xti_role_id: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        let op1 = make_op(1, "Op Uno");
        operators.upsert(&op1).await.unwrap();
        let batch = vec![make_op(2, "Op Dos"), make_op(3, "Op Tres")];
        assert_eq!(operators.upsert_batch(&batch).await.unwrap(), 2);
        assert_eq!(
            operators
                .list_by_branch(DEFAULT_LOCAL_STORE_ID, DEFAULT_LOCAL_BRANCH_ID)
                .await
                .unwrap()
                .len(),
            3
        );
        assert_eq!(
            operators
                .copy_between_branches(DEFAULT_LOCAL_STORE_ID, DEFAULT_LOCAL_BRANCH_ID, branch.id)
                .await
                .unwrap(),
            3
        );
        assert!(
            operators
                .delete(DEFAULT_LOCAL_STORE_ID, branch.id, 1)
                .await
                .unwrap()
        );
        assert!(
            !operators
                .delete(DEFAULT_LOCAL_STORE_ID, branch.id, 1)
                .await
                .unwrap()
        );

        assert!(
            branches
                .soft_delete(DEFAULT_LOCAL_STORE_ID, branch.id)
                .await
                .unwrap()
        );
        assert!(
            !branches
                .soft_delete(DEFAULT_LOCAL_STORE_ID, branch.id)
                .await
                .unwrap()
        );

        // --- PluPort ---
        let plus = ports.plus();
        let plu = Plu {
            id: new_id(),
            key: key1,
            description: "CARNE MOLIDA".to_string(),
            button_text: Some("Molida".to_string()),
            price_1: MoneyCents(15900),
            price_2: MoneyCents(0),
            price_3: MoneyCents(0),
            product_type: ProductType::ByWeight,
            ean: None,
            sku: None,
            group_id: 1,
            barcode_format_id: 1,
            label_format_id: 1,
            tare_id: None,
            tare_grams: None,
            date_offset_1: 0,
            date_print_control_1: 0,
            date_offset_2: 0,
            date_print_control_2: 0,
            tax_rate_id_1: 0,
            tax_rate_id_2: 0,
            text_areas: vec![],
            extended: PluExtended::default(),
            delta_hash: "hash-1".to_string(),
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        plus.upsert(&plu).await.unwrap();
        assert_eq!(
            plus.get_by_key(DEFAULT_LOCAL_STORE_ID, key1)
                .await
                .unwrap()
                .expect("plu found")
                .description,
            "CARNE MOLIDA"
        );
        assert_eq!(
            plus.list_active(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );
        assert!(
            plus.soft_delete(DEFAULT_LOCAL_STORE_ID, key1)
                .await
                .unwrap()
        );
        assert!(
            !plus
                .soft_delete(DEFAULT_LOCAL_STORE_ID, key1)
                .await
                .unwrap()
        );

        // --- ScalePort ---
        let scales = ports.scales();
        let scale = Scale {
            id: new_id(),
            branch_id: Some(DEFAULT_LOCAL_BRANCH_ID),
            department_id: None,
            group_id: None,
            name: "Báscula Port".to_string(),
            family: ScaleFamily::AveryBerkelXs,
            ip_address: "192.168.10.20".to_string(),
            data_port: 3001,
            service_port: Some(28822),
            serial_number: None,
            model: Some("XS200".to_string()),
            firmware_version: None,
            protocol_version: None,
            mac_address: None,
            status: ScaleStatus::Offline,
            last_seen_at: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        scales.upsert(&scale).await.unwrap();
        assert_eq!(
            scales
                .list_active(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            scales
                .get_by_id(DEFAULT_LOCAL_STORE_ID, scale.id)
                .await
                .unwrap()
                .expect("scale found")
                .name,
            "Báscula Port"
        );
        assert!(
            scales
                .update_status(
                    DEFAULT_LOCAL_STORE_ID,
                    scale.id,
                    ScaleStatus::Online,
                    Some(Utc::now()),
                )
                .await
                .unwrap()
        );
        assert!(
            !scales
                .update_status(DEFAULT_LOCAL_STORE_ID, new_id(), ScaleStatus::Online, None,)
                .await
                .unwrap()
        );

        // --- SalesSnapshotPort ---
        let sales = ports.sales();
        sales
            .insert(&SalesSnapshot {
                id: new_id(),
                scale_id: scale.id,
                period: 1,
                captured_at: Utc::now(),
                payload_json: "{\"total\":100}".to_string(),
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
        assert_eq!(
            sales
                .list_recent(DEFAULT_LOCAL_STORE_ID, Some(scale.id), 10)
                .await
                .unwrap()
                .len(),
            1
        );

        // --- SyncJobPort ---
        let sync_jobs = ports.sync_jobs();
        let now = Utc::now().to_rfc3339();
        let job = SyncJobRecord {
            id: new_id(),
            store_id: DEFAULT_LOCAL_STORE_ID,
            mode: "delta".to_string(),
            status: "running".to_string(),
            total_items: 2,
            processed_items: 0,
            failed_items: 0,
            started_at: Some(now.clone()),
            finished_at: None,
            created_at: now.clone(),
        };
        sync_jobs.create_job(&job).await.unwrap();
        sync_jobs
            .finish_job(job.id, "completed_with_errors", 2, 0, 2)
            .await
            .unwrap();
        let jobs = sync_jobs
            .list_recent_jobs(DEFAULT_LOCAL_STORE_ID, 5)
            .await
            .unwrap();
        assert_eq!(jobs.len(), 1);
        assert_eq!(jobs[0].status, "completed_with_errors");

        let item1 = SyncJobItemRecord {
            id: new_id(),
            job_id: job.id,
            scale_id: scale.id,
            entity_type: "plu".to_string(),
            entity_key: "1:101".to_string(),
            action: "upsert".to_string(),
            status: "failed_retryable".to_string(),
            error_message: Some("timeout".to_string()),
            error_kind: Some("network".to_string()),
            retryable: true,
            retry_count: 0,
            updated_at: now.clone(),
        };
        let item2 = SyncJobItemRecord {
            id: new_id(),
            entity_key: "1:101".to_string(),
            ..item1.clone()
        };
        let item3 = SyncJobItemRecord {
            id: new_id(),
            entity_key: "1:102".to_string(),
            ..item1.clone()
        };
        sync_jobs.record_item(&item1).await.unwrap();
        sync_jobs.record_item(&item2).await.unwrap();
        sync_jobs.record_item(&item3).await.unwrap();
        assert_eq!(
            sync_jobs
                .list_pending_items(DEFAULT_LOCAL_STORE_ID, Some(scale.id))
                .await
                .unwrap()
                .len(),
            2
        );
        assert_eq!(
            sync_jobs
                .list_retryable_items_for_scale(scale.id, false)
                .await
                .unwrap()
                .len(),
            2
        );
        sync_jobs
            .update_item_retry_result(
                item3.id,
                "failed_retryable",
                Some("still offline"),
                Some("network"),
                true,
            )
            .await
            .unwrap();
        let pending_after_retry = sync_jobs
            .list_pending_items(DEFAULT_LOCAL_STORE_ID, Some(scale.id))
            .await
            .unwrap();
        assert_eq!(
            pending_after_retry
                .iter()
                .find(|i| i.id == item3.id)
                .unwrap()
                .retry_count,
            1
        );
        assert_eq!(
            sync_jobs
                .mark_scale_entity_resolved(scale.id, "plu", "1:101")
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            sync_jobs
                .mark_scale_entity_resolved(scale.id, "plu", "1:101")
                .await
                .unwrap(),
            0
        );
        assert!(sync_jobs.dismiss_item(item3.id).await.unwrap());
        assert!(!sync_jobs.dismiss_item(item3.id).await.unwrap());

        // --- ScaleSyncStatePort ---
        let sync_state = ports.sync_state();
        sync_state
            .upsert_plu_checksum(
                scale.id,
                key1,
                "abc123",
                Some((MoneyCents(100), MoneyCents(0), MoneyCents(0))),
                &now,
            )
            .await
            .unwrap();
        let checksums = sync_state.load_plu_checksums(scale.id).await.unwrap();
        assert_eq!(checksums.get(&key1).map(String::as_str), Some("abc123"));
        assert_eq!(
            sync_state
                .list_scale_plu_sync_states(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );
        sync_state
            .delete_plu_checksum(scale.id, key1)
            .await
            .unwrap();
        assert!(
            sync_state
                .load_plu_checksums(scale.id)
                .await
                .unwrap()
                .is_empty()
        );

        // Soft delete scale at the end (after FK dependents were exercised)
        assert!(
            scales
                .soft_delete(DEFAULT_LOCAL_STORE_ID, scale.id)
                .await
                .unwrap()
        );
        assert!(
            !scales
                .soft_delete(DEFAULT_LOCAL_STORE_ID, scale.id)
                .await
                .unwrap()
        );
    }
}
