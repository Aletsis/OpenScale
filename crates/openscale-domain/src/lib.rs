//! Modelos de dominio puros, objetos de valor y reglas compartidas de OpenScale.
//!
//! Este crate no depende de una interfaz gráfica ni de una implementación concreta
//! de almacenamiento. Agrupa autenticación, catálogos, ventas, sincronización y
//! errores que pueden reutilizar las capas de aplicación, controladores y persistencia.

pub mod auth;
pub mod error;
pub mod models;
pub mod sales;
pub mod types;

pub use auth::{ApiKey, AuthMode, Permission, Role, User};
pub use error::DomainError;
pub use models::{
    AuditLog, BarcodeFormat, Branch, BranchCatalogMode, BranchOperator, BranchPluPrice, Department,
    KeyboardDeployPayload, KeyboardDeployReport, KeyboardDeployTarget, KeyboardDesign,
    KeyboardKeyProgram, KeyboardScaleDeployResult, LabelFormat, MediaAsset, Plu, PluExtended,
    SalesSnapshot, Scale, ScaleGroup, ScaleKeyboardSnapshot, ScaleOperatorRecord,
    ScalePluSyncState, Store, StoredText, SyncJob, SyncJobItem, SyncJobStatus, Tare, TaxRate,
};
pub use sales::{
    DeptTotals, GrandTotals, GroupTotals, MachTotals, OperatorTotals, PluTotals, ScaleSalesReport,
};
pub use types::{
    CatalogFleetMode, FleetModeSource, FleetModeSummary, MoneyCents, PluKey, ProductType,
    ScaleFamily, ScaleStatus, SyncMetadata, TareMode,
};
