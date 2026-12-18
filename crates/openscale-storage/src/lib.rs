//! Capa de persistencia de OpenScale.
//!
//! Expone la conexión SQLite, los errores de almacenamiento y los repositorios
//! utilizados por el resto de la aplicación para leer y escribir entidades de dominio.

pub mod error;
pub mod pool;
pub mod ports;
pub mod repos;
pub mod unit_of_work;

pub use error::StorageError;
pub use pool::{
    DEFAULT_LOCAL_BRANCH_ID, DEFAULT_LOCAL_STORE_ID, Database, DatabaseTableCounts,
    PENDING_RESTORE_SUFFIX, StorageConfig, apply_pending_restore, pending_restore_path,
};
pub use ports::{
    AuditPort, BranchPort, KeyboardDesignPort, MasterTablesPort, OperatorPort, PluPort,
    SalesSnapshotPort, ScalePort, ScaleSyncStatePort, SettingsPort, StoragePorts, SyncJobPort,
};
pub use unit_of_work::UnitOfWork;
