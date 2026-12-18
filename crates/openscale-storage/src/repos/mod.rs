//! Repositorios de persistencia organizados por entidad de dominio.

pub mod audit;
pub mod branches;
pub mod keyboards;
pub mod master_tables;
pub mod operators;
pub mod plus;
pub mod sales;
pub mod scales;
pub mod settings;
pub mod sync_jobs;
pub mod sync_state;

pub use audit::AuditRepository;
pub use branches::BranchRepository;
pub use keyboards::KeyboardDesignRepository;
pub use master_tables::MasterTablesRepository;
pub use operators::OperatorRepository;
pub use plus::PluRepository;
pub use sales::SalesSnapshotRepository;
pub use scales::ScaleRepository;
pub use settings::{ScaleConfigProfile, SettingsRepository};
pub use sync_jobs::{SyncJobItemRecord, SyncJobRecord, SyncJobRepository};
pub use sync_state::ScaleSyncStateRepository;
