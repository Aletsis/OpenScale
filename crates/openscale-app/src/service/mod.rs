mod branches;
mod catalog;
mod keyboards;
mod master_tables;
mod operators;
mod scales;
mod settings;
mod sync;

use std::sync::Arc;

use openscale_domain::{MoneyCents, PluKey};
use openscale_driver::ScaleDriverFactory;
use openscale_storage::repos::{
    AuditRepository, BranchRepository, MasterTablesRepository, OperatorRepository, PluRepository,
    SalesSnapshotRepository, ScaleRepository, SettingsRepository, SyncJobRepository,
};
use openscale_storage::{DEFAULT_LOCAL_STORE_ID, Database};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::scale_manager::ScaleManager;
use crate::service_port::ServicePortPool;
use crate::sync_engine::{SyncEngine, SyncItemFailure};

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
}
