mod branches;
mod catalog;
mod keyboards;
mod master_tables;
mod operators;
mod scales;
mod settings;
mod sync;

use std::sync::Arc;

use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{AuditLog, MoneyCents, Permission, PluKey};
use openscale_driver::ScaleDriverFactory;
use openscale_storage::repos::{
    AuditRepository, BranchRepository, KeyboardDesignRepository, MasterTablesRepository,
    OperatorRepository, PluRepository, SalesSnapshotRepository, ScaleRepository,
    SettingsRepository, SyncJobRepository,
};
use openscale_storage::{DEFAULT_LOCAL_STORE_ID, Database};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::context::ExecutionContext;
use crate::error::AppError;
use crate::scale_manager::ScaleManager;
use crate::service_port::ServicePortPool;
use crate::sync_engine::{SyncEngine, SyncItemFailure};

/// Summary of a scale assigned to a department (used by dependency inspection).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentScaleRef {
    pub id: Uuid,
    pub name: String,
    pub ip_address: String,
}

/// Dependencies referencing a department in the local catalog.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentDependencies {
    pub did: u32,
    pub plu_count: usize,
    pub keyboard_key_count: usize,
    pub assigned_scales: Vec<DepartmentScaleRef>,
    pub config_profile_count: usize,
    pub has_exclusions: bool,
}

/// Outcome of deleting a department in the local catalog.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentDeleteResult {
    pub did: u32,
    pub unassigned_scales: usize,
    pub deleted_profiles: usize,
}

/// Per-scale outcome of a dedicated department synchronization run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentScaleSyncResult {
    pub scale_id: Uuid,
    pub scale_name: String,
    pub sent: usize,
    pub deleted: usize,
    #[serde(default)]
    pub skipped_out_of_range: Vec<u32>,
    pub failed: usize,
    #[serde(default)]
    pub warnings: Vec<String>,
    pub error: Option<String>,
}

/// Aggregated report for synchronizing departments across one or more scales.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentSyncReport {
    pub total_departments: usize,
    pub scale_results: Vec<DepartmentScaleSyncResult>,
}

/// Media asset returned from a scale (e.g. XTi `MEDIA:READ`) for visual icon selection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleMediaAssetDto {
    pub media_id: u32,
    pub name: String,
    pub mime_type: String,
    pub data_base64: Option<String>,
}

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
    #[serde(default)]
    pub warnings: Vec<String>,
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
    pub context: ExecutionContext,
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
            context: ExecutionContext::local_desktop(),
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
            context: ExecutionContext::local_desktop(),
            service_port,
        }
    }

    /// Returns a lightweight clone of this facade bound to a specific caller [`ExecutionContext`].
    ///
    /// Useful for per-request authentication/RBAC in HTTP/WS handlers or scoped multi-user actions.
    pub fn with_context(&self, context: ExecutionContext) -> Self {
        let mut cloned = self.clone();
        cloned.context = context;
        cloned
    }

    /// Enforces [`Permission`] against the current [`ExecutionContext`].
    pub(crate) fn authorize(&self, permission: Permission) -> Result<(), AppError> {
        self.context.authorize(permission)
    }

    /// Persists an audit trail entry attributed to the current [`ExecutionContext`].
    ///
    /// Failures are logged as warnings so a completed domain/hardware action is not masked.
    pub(crate) async fn record_audit(
        &self,
        action: &str,
        target_type: &str,
        target_id: Option<String>,
        details: Option<serde_json::Value>,
    ) {
        let entry = AuditLog {
            id: new_id(),
            store_id: self.store_id,
            actor_id: self.context.actor_id,
            actor_name: self.context.actor_name.clone(),
            action: action.to_string(),
            target_type: target_type.to_string(),
            target_id,
            details_json: details.map(|v| v.to_string()),
            created_at: Utc::now(),
        };
        if let Err(err) = self.audit_repo().record(&entry).await {
            tracing::warn!(
                action,
                target_type,
                error = %err,
                "failed to persist audit log entry"
            );
        }
    }

    /// Lists recent audit log entries for the active store.
    pub async fn list_audit_logs(&self, limit: i64) -> Result<Vec<AuditLog>, AppError> {
        self.authorize(Permission::ViewReports)?;
        Ok(self.audit_repo().list_recent(self.store_id, limit).await?)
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

    pub fn keyboards_repo(&self) -> KeyboardDesignRepository {
        KeyboardDesignRepository::new(self.db.pool().clone())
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
}
