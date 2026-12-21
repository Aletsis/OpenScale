//! Application-layer orchestration for OpenScale.
//!
//! This crate coordinates domain models, storage repositories, and scale drivers without
//! depending on a particular user interface or HTTP framework.

pub mod audit_engine;
pub mod backup_engine;
pub mod context;
pub mod department_moves;
pub mod department_review;
pub mod error;
pub mod hardware;
pub mod health_monitor;
pub mod identity;
pub mod import_engine;
pub mod install;
mod key_remap;
pub mod migration_engine;
pub mod move_delivery;
mod persistence_issues;
pub mod scale_manager;
pub mod service;
pub mod service_port;
pub mod sync_engine;

pub use audit_engine::{
    PluAuditDiff, PluAuditSummary, ScalePluAuditReport, compare_plu_catalogs, diff_plu_for_audit,
};
pub use backup_engine::{
    BACKUP_FILE_EXTENSION, BACKUP_FORMAT_VERSION, BACKUP_MAGIC, BACKUP_POLICY_SETTING_KEY,
    BACKUPS_DIR_NAME, BackupEntry, BackupKind, BackupManifest, BackupPayloadFormat, BackupPolicy,
    BackupSummary, BackupTrigger, BackupVerificationResult, DatabaseBackupSelection,
    DatabaseRestoreMode, DatabaseRestoreResult, PruneBackupsResult, ScaleBackupSelection,
    ScaleRestoreResult, ScaleRestoreSectionResult, ScaleSnapshotPayload, ScaleSnapshotSummary,
    ScheduledBackupResult, decode_osbak, encode_osbak, read_osbak_manifest, sha256_hex,
};
pub use context::ExecutionContext;
pub use department_moves::{
    DepartmentMove, DepartmentMoveApplyRequest, DepartmentMovePlan, DepartmentMovePreview,
    DepartmentMoveResult, MoveScaleImpact, MovedPlu, OccupiedAction, PluCollision,
    PluCollisionAction, PluCollisionDecision,
};
pub use department_review::{
    DepartmentContent, MovedKey, ReviewDecisions, ReviewIssue, ReviewIssueKind,
    ScaleDepartmentMove, ScaleDepartmentNotice, ScaleDepartmentReview, ScaleReviewApplyRequest,
    ScaleReviewPlan, ScaleReviewResult,
};
pub use error::AppError;
pub use health_monitor::{DEFAULT_HEALTH_CHECK_INTERVAL, ScaleHealthCheckResult};
pub use identity::{DiscoveredScaleMatch, ScaleIdentityStatus, classify_discovered_scales};
pub use import_engine::{
    FieldDiff, ImportCategory, ImportCategoryCounts, ImportConflict, ImportSelection,
    ScaleImportApplyRequest, ScaleImportPreview, ScaleImportResult,
};
pub use install::{
    APP_IDENTIFIER, AppVersion, INSTALL_MANIFEST_FILENAME, INSTALL_MANIFEST_SCHEMA_VERSION,
    InstallCheckResult, InstallError, InstallHistoryEntry, InstallKind, InstallManifest,
    classify_version_transition, default_system_data_dir, default_user_data_dir,
    inspect_installation, inspect_installation_with_fallback, read_manifest, record_installation,
    record_installation_with_fallback,
};
pub use migration_engine::{
    CatalogMigrationApplyRequest, CatalogMigrationApplyResult, MigrationDiagnosticReport,
    MigrationDirection, MigrationIssue, MigrationSeverity, PluEanUpdate, PluKeyRemap,
    ProposedTareCreation,
};
pub use move_delivery::{MoveDeliveryReport, ScaleMoveStatus};
pub use scale_manager::{ScaleHandle, ScaleManager, forward_scale_events};
pub use service::{
    BarcodeDeployReport, BarcodeScaleDeployResult, DepartmentDeleteResult, DepartmentDependencies,
    DepartmentScaleRef, DepartmentScaleSyncResult, DepartmentSyncReport, OpenScaleApp,
    OperatorImportResult, OperatorScaleSyncResult, OperatorSyncReport, PriceChangeItem,
    PriceChangeReport, PriceChangeScaleResult, ScaleMediaAssetDto,
};
pub use service_port::ServicePortPool;
pub use sync_engine::{
    DeltaSyncPreview, ExcludedDepartment, SyncEngine, SyncErrorKind, SyncItemFailure, SyncMode,
    SyncReport,
};
