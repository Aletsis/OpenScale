//! Native backup and restore engine for both the local SQLite database and physical scales.
//!
//! Backups are stored in OpenScale's native `.osbak` binary envelope:
//! - 8-byte magic header (`OSBAK01\0`)
//! - 4-byte big-endian `u32` manifest length
//! - UTF-8 JSON [`BackupManifest`] including payload SHA-256 checksum and summary metadata
//! - Raw payload bytes (a consistent `VACUUM INTO` SQLite file or UTF-8 JSON [`ScaleSnapshotPayload`])

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Duration, Utc};
use openscale_domain::types::new_id;
use openscale_domain::{
    BarcodeFormat, Department, LabelFormat, Permission, Plu, ScaleFamily, ScaleOperatorRecord,
    StoredText, Tare, TaxRate,
};
use openscale_driver::{DriverError, ScaleSettings748};
use openscale_storage::repos::ScaleSyncStateRepository;
use openscale_storage::{Database, DatabaseTableCounts, StorageConfig, pending_restore_path};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::AppError;
use crate::scale_manager::ScaleHandle;
use crate::service::OpenScaleApp;

/// File extension for native OpenScale backup archives.
pub const BACKUP_FILE_EXTENSION: &str = "osbak";
/// 8-byte magic header identifying an OpenScale v1 backup file.
pub const BACKUP_MAGIC: &[u8; 8] = b"OSBAK01\0";
/// Current `.osbak` container format version.
pub const BACKUP_FORMAT_VERSION: u32 = 1;
/// `app_settings` key storing the serialized [`BackupPolicy`].
pub const BACKUP_POLICY_SETTING_KEY: &str = "backup_policy";
/// Subdirectory under the application data directory where backups are stored.
pub const BACKUPS_DIR_NAME: &str = "backups";
/// Standard 16-byte SQLite file header.
const SQLITE_MAGIC: &[u8; 16] = b"SQLite format 3\0";
/// Maximum manifest size accepted when parsing an untrusted `.osbak` file (4 MiB).
const MAX_MANIFEST_BYTES: usize = 4 * 1024 * 1024;

const CATALOG_TABLES: &[&str] = &[
    "plus",
    "departments",
    "tares",
    "tax_rates",
    "stored_texts",
    "media_assets",
    "barcode_formats",
    "label_formats",
    KEYBOARD_DESIGNS_TABLE,
    "department_moves",
    "plu_moves",
    "department_family_exclusions",
];

/// Saved keyboards call PLUs by key, so they are restored together with the catalog.
const KEYBOARD_DESIGNS_TABLE: &str = "keyboard_designs";

const SCALES_AND_BRANCHES_TABLES: &[&str] = &[
    "scale_groups",
    "scales",
    "branches",
    "branch_plus",
    "branch_plu_prices",
    "scale_plu_checksums",
    "scale_move_tasks",
    "scale_department_reviews",
];

const OPERATORS_TABLES: &[&str] = &["branch_operators"];

const SETTINGS_AND_PROFILES_TABLES: &[&str] = &["app_settings", "scale_config_profiles"];

const HISTORY_AND_REPORTS_TABLES: &[&str] = &[
    "sales_snapshots",
    "sync_jobs",
    "sync_job_items",
    "audit_logs",
];

/// Whether a backup contains the local OpenScale SQLite database or a physical scale snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackupKind {
    Database,
    Scale,
}

impl BackupKind {
    pub fn file_prefix(self) -> &'static str {
        match self {
            Self::Database => "db",
            Self::Scale => "scale",
        }
    }
}

/// Origin/trigger of a backup entry (used for retention pruning and UI badges).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackupTrigger {
    Manual,
    Auto,
    PreRestore,
}

impl BackupTrigger {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::Auto => "auto",
            Self::PreRestore => "pre_restore",
        }
    }
}

/// Payload encoding stored inside an `.osbak` archive.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackupPayloadFormat {
    Sqlite,
    ScaleSnapshotJson,
}

/// Selective categories for backing up or restoring the local SQLite database.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DatabaseBackupSelection {
    pub catalog: bool,
    pub scales_and_branches: bool,
    pub operators: bool,
    pub settings_and_profiles: bool,
    pub history_and_reports: bool,
}

impl Default for DatabaseBackupSelection {
    fn default() -> Self {
        Self::all()
    }
}

impl DatabaseBackupSelection {
    pub fn all() -> Self {
        Self {
            catalog: true,
            scales_and_branches: true,
            operators: true,
            settings_and_profiles: true,
            history_and_reports: true,
        }
    }

    pub fn is_full(&self) -> bool {
        self.catalog
            && self.scales_and_branches
            && self.operators
            && self.settings_and_profiles
            && self.history_and_reports
    }

    pub fn any_selected(&self) -> bool {
        self.catalog
            || self.scales_and_branches
            || self.operators
            || self.settings_and_profiles
            || self.history_and_reports
    }

    pub fn included_sections(&self) -> Vec<String> {
        let mut sections = Vec::new();
        if self.catalog {
            sections.push("catalog".to_string());
        }
        if self.scales_and_branches {
            sections.push("scales_and_branches".to_string());
        }
        if self.operators {
            sections.push("operators".to_string());
        }
        if self.settings_and_profiles {
            sections.push("settings_and_profiles".to_string());
        }
        if self.history_and_reports {
            sections.push("history_and_reports".to_string());
        }
        sections
    }

    pub fn selected_tables(&self) -> Vec<&'static str> {
        let mut tables = Vec::new();
        if self.catalog {
            tables.extend_from_slice(CATALOG_TABLES);
        }
        if self.scales_and_branches {
            tables.extend_from_slice(SCALES_AND_BRANCHES_TABLES);
        }
        if self.operators {
            tables.extend_from_slice(OPERATORS_TABLES);
        }
        if self.settings_and_profiles {
            tables.extend_from_slice(SETTINGS_AND_PROFILES_TABLES);
        }
        if self.history_and_reports {
            tables.extend_from_slice(HISTORY_AND_REPORTS_TABLES);
        }
        tables
    }

    pub fn excluded_tables(&self) -> Vec<&'static str> {
        let mut tables = Vec::new();
        if !self.catalog {
            tables.extend_from_slice(CATALOG_TABLES);
        }
        if !self.scales_and_branches {
            tables.extend_from_slice(SCALES_AND_BRANCHES_TABLES);
        }
        if !self.operators {
            tables.extend_from_slice(OPERATORS_TABLES);
        }
        if !self.settings_and_profiles {
            tables.extend_from_slice(SETTINGS_AND_PROFILES_TABLES);
        }
        if !self.history_and_reports {
            tables.extend_from_slice(HISTORY_AND_REPORTS_TABLES);
        }
        tables
    }
}

/// Selective categories for backing up or restoring a physical scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleBackupSelection {
    pub plus: bool,
    pub departments: bool,
    pub tares: bool,
    pub tax_rates: bool,
    pub stored_texts: bool,
    pub barcode_formats: bool,
    pub label_formats: bool,
    pub operators: bool,
    pub settings_748: bool,
    pub machine_params: bool,
    pub network_params: bool,
    pub local_printers: bool,
}

impl Default for ScaleBackupSelection {
    fn default() -> Self {
        Self {
            plus: true,
            departments: true,
            tares: true,
            tax_rates: true,
            stored_texts: true,
            barcode_formats: true,
            label_formats: true,
            operators: true,
            settings_748: true,
            machine_params: true,
            network_params: true,
            local_printers: true,
        }
    }
}

impl ScaleBackupSelection {
    /// Safer restore default that leaves `network_params` unchecked to avoid IP conflicts
    /// when cloning a backup to another scale.
    pub fn default_for_restore() -> Self {
        Self {
            network_params: false,
            ..Self::default()
        }
    }

    pub fn any_selected(&self) -> bool {
        self.plus
            || self.departments
            || self.tares
            || self.tax_rates
            || self.stored_texts
            || self.barcode_formats
            || self.label_formats
            || self.operators
            || self.settings_748
            || self.machine_params
            || self.network_params
            || self.local_printers
    }

    pub fn selected_sections(&self) -> Vec<String> {
        let mut out = Vec::new();
        if self.plus {
            out.push("plus".into());
        }
        if self.departments {
            out.push("departments".into());
        }
        if self.tares {
            out.push("tares".into());
        }
        if self.tax_rates {
            out.push("tax_rates".into());
        }
        if self.stored_texts {
            out.push("stored_texts".into());
        }
        if self.barcode_formats {
            out.push("barcode_formats".into());
        }
        if self.label_formats {
            out.push("label_formats".into());
        }
        if self.operators {
            out.push("operators".into());
        }
        if self.settings_748 {
            out.push("settings_748".into());
        }
        if self.machine_params {
            out.push("machine_params".into());
        }
        if self.network_params {
            out.push("network_params".into());
        }
        if self.local_printers {
            out.push("local_printers".into());
        }
        out
    }
}

/// Configurable automatic backup & retention policy persisted in `app_settings`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupPolicy {
    pub auto_backup_enabled: bool,
    pub interval_hours: u32,
    pub max_auto_backups: usize,
    pub max_pre_restore_backups: usize,
    pub pre_restore_safety_backup: bool,
    pub backup_on_startup_if_due: bool,
    pub last_auto_backup_at: Option<DateTime<Utc>>,
    #[serde(default)]
    pub default_db_selection: DatabaseBackupSelection,
}

impl Default for BackupPolicy {
    fn default() -> Self {
        Self {
            auto_backup_enabled: true,
            interval_hours: 24,
            max_auto_backups: 10,
            max_pre_restore_backups: 5,
            pre_restore_safety_backup: true,
            backup_on_startup_if_due: true,
            last_auto_backup_at: None,
            default_db_selection: DatabaseBackupSelection::all(),
        }
    }
}

impl BackupPolicy {
    pub fn normalized(mut self) -> Self {
        self.interval_hours = self.interval_hours.clamp(1, 24 * 30);
        self.max_auto_backups = self.max_auto_backups.clamp(1, 100);
        self.max_pre_restore_backups = self.max_pre_restore_backups.clamp(1, 50);
        if !self.default_db_selection.any_selected() {
            self.default_db_selection = DatabaseBackupSelection::all();
        }
        self
    }

    pub fn is_auto_backup_due(&self, now: DateTime<Utc>) -> bool {
        if !self.auto_backup_enabled {
            return false;
        }
        let Some(last) = self.last_auto_backup_at else {
            return true;
        };
        let interval = Duration::hours(i64::from(self.interval_hours.max(1)));
        now.signed_duration_since(last) >= interval
    }
}

/// Summary metadata embedded in the manifest for a physical scale backup.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleSnapshotSummary {
    pub scale_id: Uuid,
    pub scale_name: String,
    pub scale_ip: String,
    pub scale_family: ScaleFamily,
    pub scale_serial: Option<String>,
    pub plus: usize,
    pub departments: usize,
    pub tares: usize,
    pub tax_rates: usize,
    pub stored_texts: usize,
    pub barcode_formats: usize,
    pub label_formats: usize,
    pub operators: usize,
    pub has_settings_748: bool,
    pub has_machine_params: bool,
    pub has_network_params: bool,
    pub local_printers: usize,
    #[serde(default)]
    pub unsupported_sections: Vec<String>,
}

/// Summary embedded in [`BackupManifest`] describing what the backup contains.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupSummary {
    #[serde(default)]
    pub included_sections: Vec<String>,
    pub db_counts: Option<DatabaseTableCounts>,
    pub db_selection: Option<DatabaseBackupSelection>,
    pub scale: Option<ScaleSnapshotSummary>,
}

/// Self-describing manifest stored at the head of every `.osbak` archive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupManifest {
    pub format_version: u32,
    pub id: String,
    pub kind: BackupKind,
    pub trigger: BackupTrigger,
    pub created_at: DateTime<Utc>,
    pub app_version: String,
    pub schema_version: Option<i64>,
    pub note: Option<String>,
    pub payload_format: BackupPayloadFormat,
    pub payload_size_bytes: u64,
    pub payload_sha256: String,
    pub summary: BackupSummary,
}

/// A persisted backup file discovered inside the local backups directory.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupEntry {
    pub manifest: BackupManifest,
    pub file_name: String,
    pub file_path: String,
    pub file_size_bytes: u64,
}

/// Result of verifying a backup archive's checksum and internal payload structure.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupVerificationResult {
    pub backup_id: String,
    pub valid: bool,
    pub checksum_ok: bool,
    pub payload_ok: bool,
    pub schema_version: Option<i64>,
    pub error: Option<String>,
}

/// How a database restore was applied.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DatabaseRestoreMode {
    /// Complete database file validated, migrated, and staged for atomic swap on app restart.
    FullStaged,
    /// Selected table groups restored live in-place inside a single SQLite transaction.
    SelectiveLive,
}

/// Result of restoring a database backup.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DatabaseRestoreResult {
    pub backup_id: String,
    pub mode: DatabaseRestoreMode,
    pub restored_sections: Vec<String>,
    pub restored_rows: Option<u64>,
    pub pre_restore_backup_id: Option<String>,
    pub restart_required: bool,
}

/// Per-section outcome when restoring a scale backup to a target scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleRestoreSectionResult {
    pub section: String,
    pub attempted: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub skipped: bool,
    pub error: Option<String>,
}

/// Aggregate result of restoring a scale snapshot onto a target scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleRestoreResult {
    pub backup_id: String,
    pub target_scale_id: Uuid,
    pub target_scale_name: String,
    pub pre_restore_backup_id: Option<String>,
    pub sections: Vec<ScaleRestoreSectionResult>,
    pub total_succeeded: usize,
    pub total_failed: usize,
}

/// Full serialized payload stored inside a physical scale `.osbak` archive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleSnapshotPayload {
    pub scale_id: Uuid,
    pub scale_name: String,
    pub scale_ip: String,
    pub scale_family: ScaleFamily,
    pub scale_serial: Option<String>,
    pub captured_at: DateTime<Utc>,
    pub selection: ScaleBackupSelection,
    #[serde(default)]
    pub plus: Vec<Plu>,
    #[serde(default)]
    pub departments: Vec<Department>,
    #[serde(default)]
    pub tares: Vec<Tare>,
    #[serde(default)]
    pub tax_rates: Vec<TaxRate>,
    #[serde(default)]
    pub stored_texts: Vec<StoredText>,
    #[serde(default)]
    pub barcode_formats: Vec<BarcodeFormat>,
    #[serde(default)]
    pub label_formats: Vec<LabelFormat>,
    #[serde(default)]
    pub operators: Vec<ScaleOperatorRecord>,
    #[serde(default)]
    pub settings_748: Option<ScaleSettings748>,
    #[serde(default)]
    pub machine_params: Option<serde_json::Value>,
    #[serde(default)]
    pub network_params: Option<serde_json::Value>,
    #[serde(default)]
    pub local_printers: Option<serde_json::Value>,
    #[serde(default)]
    pub unsupported_sections: Vec<String>,
}

/// Result of enforcing retention limits on automatic and pre-restore backups.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PruneBackupsResult {
    pub deleted_auto: usize,
    pub deleted_pre_restore: usize,
    pub deleted_files: Vec<String>,
}

/// Result of checking and optionally running a scheduled automatic backup.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScheduledBackupResult {
    pub executed: bool,
    pub reason: String,
    pub backup: Option<BackupEntry>,
    pub pruned: Option<PruneBackupsResult>,
}

/// Encodes a [`BackupManifest`] and raw payload bytes into the `.osbak` binary envelope.
pub fn encode_osbak(manifest: &BackupManifest, payload: &[u8]) -> Result<Vec<u8>, AppError> {
    let manifest_bytes = serde_json::to_vec(manifest)
        .map_err(|e| AppError::Validation(format!("failed to serialize backup manifest: {e}")))?;
    let manifest_len = u32::try_from(manifest_bytes.len()).map_err(|_| {
        AppError::Validation("backup manifest exceeds maximum supported length".to_string())
    })?;

    let mut out = Vec::with_capacity(BACKUP_MAGIC.len() + 4 + manifest_bytes.len() + payload.len());
    out.extend_from_slice(BACKUP_MAGIC);
    out.extend_from_slice(&manifest_len.to_be_bytes());
    out.extend_from_slice(&manifest_bytes);
    out.extend_from_slice(payload);
    Ok(out)
}

/// Decodes and validates the envelope header and SHA-256 checksum of an `.osbak` buffer.
pub fn decode_osbak(bytes: &[u8]) -> Result<(BackupManifest, Vec<u8>), AppError> {
    if bytes.len() < BACKUP_MAGIC.len() + 4 {
        return Err(AppError::Validation(
            "file is too small to be a valid OpenScale backup (.osbak)".to_string(),
        ));
    }
    if &bytes[..BACKUP_MAGIC.len()] != BACKUP_MAGIC {
        return Err(AppError::Validation(
            "invalid OpenScale backup header (expected OSBAK01)".to_string(),
        ));
    }
    let len_bytes: [u8; 4] = bytes[BACKUP_MAGIC.len()..BACKUP_MAGIC.len() + 4]
        .try_into()
        .map_err(|_| AppError::Validation("corrupted backup manifest length".to_string()))?;
    let manifest_len = u32::from_be_bytes(len_bytes) as usize;
    if manifest_len == 0 || manifest_len > MAX_MANIFEST_BYTES {
        return Err(AppError::Validation(format!(
            "invalid backup manifest length: {manifest_len} bytes"
        )));
    }
    let payload_offset = BACKUP_MAGIC.len() + 4 + manifest_len;
    if bytes.len() < payload_offset {
        return Err(AppError::Validation(
            "truncated backup file: manifest extends past end of file".to_string(),
        ));
    }
    let manifest: BackupManifest =
        serde_json::from_slice(&bytes[BACKUP_MAGIC.len() + 4..payload_offset])
            .map_err(|e| AppError::Validation(format!("invalid backup manifest JSON: {e}")))?;
    if manifest.format_version != BACKUP_FORMAT_VERSION {
        return Err(AppError::Validation(format!(
            "unsupported backup format version {} (expected {})",
            manifest.format_version, BACKUP_FORMAT_VERSION
        )));
    }
    let payload = bytes[payload_offset..].to_vec();
    if payload.len() as u64 != manifest.payload_size_bytes {
        return Err(AppError::Validation(format!(
            "backup payload size mismatch: expected {} bytes, found {} bytes",
            manifest.payload_size_bytes,
            payload.len()
        )));
    }
    let actual_sha = sha256_hex(&payload);
    if !actual_sha.eq_ignore_ascii_case(&manifest.payload_sha256) {
        return Err(AppError::Validation(format!(
            "backup checksum mismatch: expected {}, computed {}",
            manifest.payload_sha256, actual_sha
        )));
    }
    Ok((manifest, payload))
}

/// Reads only the [`BackupManifest`] from an `.osbak` file without loading the full payload.
pub fn read_osbak_manifest(path: &Path) -> Result<BackupManifest, AppError> {
    use std::io::Read;
    let mut file = fs::File::open(path)?;
    let mut header = [0u8; 12];
    file.read_exact(&mut header).map_err(|_| {
        AppError::Validation(format!(
            "backup file {} is truncated or unreadable",
            path.display()
        ))
    })?;
    if &header[..8] != BACKUP_MAGIC {
        return Err(AppError::Validation(format!(
            "file {} is not a valid OpenScale backup",
            path.display()
        )));
    }
    let manifest_len = u32::from_be_bytes([header[8], header[9], header[10], header[11]]) as usize;
    if manifest_len == 0 || manifest_len > MAX_MANIFEST_BYTES {
        return Err(AppError::Validation(format!(
            "invalid manifest length in {}",
            path.display()
        )));
    }
    let mut manifest_buf = vec![0u8; manifest_len];
    file.read_exact(&mut manifest_buf)?;
    let manifest: BackupManifest = serde_json::from_slice(&manifest_buf)
        .map_err(|e| AppError::Validation(format!("invalid manifest JSON: {e}")))?;
    Ok(manifest)
}

/// Computes the lowercase hex SHA-256 digest of a byte slice.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

fn build_backup_filename(
    kind: BackupKind,
    trigger: BackupTrigger,
    created_at: DateTime<Utc>,
    id: &str,
) -> String {
    let ts = created_at.format("%Y%m%d-%H%M%S");
    // Use the trailing random segment of UUIDv7 (leading chars are timestamp bits and collide within ~65s).
    let cleaned_id: String = id.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    let short_id = if cleaned_id.len() > 8 {
        &cleaned_id[cleaned_id.len() - 8..]
    } else {
        cleaned_id.as_str()
    };
    format!(
        "{}-{}-{}-{}.{}",
        kind.file_prefix(),
        trigger.as_str(),
        ts,
        short_id,
        BACKUP_FILE_EXTENSION
    )
}

fn write_file_atomic(target: &Path, bytes: &[u8]) -> Result<(), AppError> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp_name = format!(
        ".{}.{}.tmp",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("backup"),
        new_id()
    );
    let tmp_path = target
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(tmp_name);

    {
        let mut f = fs::File::create(&tmp_path)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }

    if let Err(err) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(AppError::Io(err));
    }
    Ok(())
}

fn temp_work_path(backups_dir: &Path, prefix: &str, ext: &str) -> PathBuf {
    let tmp_dir = backups_dir.join(".tmp");
    let _ = fs::create_dir_all(&tmp_dir);
    tmp_dir.join(format!("{prefix}-{}.{ext}", new_id()))
}

fn cleanup_sqlite_temp(path: &Path) {
    let _ = fs::remove_file(path);
    for suffix in ["-wal", "-shm"] {
        let mut os = path.as_os_str().to_os_string();
        os.push(suffix);
        let _ = fs::remove_file(PathBuf::from(os));
    }
}

fn is_unsupported_err(err: &AppError) -> bool {
    matches!(err, AppError::Driver(DriverError::Unsupported(_)))
}

impl OpenScaleApp {
    /// Reads the persisted [`BackupPolicy`] from `app_settings`, falling back to defaults.
    pub async fn get_backup_policy(&self) -> Result<BackupPolicy, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        let raw = self
            .settings_repo()
            .get_app_setting(BACKUP_POLICY_SETTING_KEY)
            .await?;
        let policy = match raw {
            Some(json_str) => serde_json::from_str::<BackupPolicy>(&json_str)
                .unwrap_or_default()
                .normalized(),
            None => BackupPolicy::default(),
        };
        Ok(policy)
    }

    /// Saves the [`BackupPolicy`] to `app_settings`.
    pub async fn save_backup_policy(&self, policy: BackupPolicy) -> Result<BackupPolicy, AppError> {
        self.authorize(Permission::ImportExportCatalog)?;
        let normalized = policy.normalized();
        let serialized = serde_json::to_string(&normalized)
            .map_err(|e| AppError::Validation(format!("failed to serialize backup policy: {e}")))?;
        self.settings_repo()
            .set_app_setting(BACKUP_POLICY_SETTING_KEY, &serialized)
            .await?;
        self.record_audit(
            "save_backup_policy",
            "backup_policy",
            None,
            Some(json!({
                "auto_backup_enabled": normalized.auto_backup_enabled,
                "interval_hours": normalized.interval_hours,
                "max_auto_backups": normalized.max_auto_backups,
                "max_pre_restore_backups": normalized.max_pre_restore_backups,
            })),
        )
        .await;
        Ok(normalized)
    }

    /// Lists all valid `.osbak` backups inside `backups_dir`, sorted newest first.
    pub async fn list_backups(&self, backups_dir: &Path) -> Result<Vec<BackupEntry>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        if !backups_dir.exists() {
            return Ok(Vec::new());
        }
        let mut entries = Vec::new();
        for dir_entry in fs::read_dir(backups_dir)? {
            let dir_entry = dir_entry?;
            let path = dir_entry.path();
            if !path.is_file() {
                continue;
            }
            let is_osbak = path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case(BACKUP_FILE_EXTENSION));
            if !is_osbak {
                continue;
            }
            let Ok(manifest) = read_osbak_manifest(&path) else {
                tracing::warn!(
                    path = %path.display(),
                    "Skipping unreadable or malformed .osbak file in backups directory"
                );
                continue;
            };
            let file_size_bytes = dir_entry.metadata().map(|m| m.len()).unwrap_or(0);
            let file_name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or_default()
                .to_string();
            entries.push(BackupEntry {
                manifest,
                file_name,
                file_path: path.display().to_string(),
                file_size_bytes,
            });
        }
        entries.sort_by_key(|a| std::cmp::Reverse(a.manifest.created_at));
        Ok(entries)
    }

    async fn find_backup_entry(
        &self,
        backups_dir: &Path,
        backup_id: &str,
    ) -> Result<BackupEntry, AppError> {
        let entries = self.list_backups(backups_dir).await?;
        entries
            .into_iter()
            .find(|e| e.manifest.id == backup_id)
            .ok_or_else(|| AppError::Validation(format!("backup '{backup_id}' not found")))
    }

    /// Creates a consistent SQLite database backup (full or selective) in `.osbak` format.
    pub async fn create_database_backup(
        &self,
        backups_dir: &Path,
        selection: DatabaseBackupSelection,
        trigger: BackupTrigger,
        note: Option<String>,
        app_version: &str,
    ) -> Result<BackupEntry, AppError> {
        self.authorize(Permission::ImportExportCatalog)?;
        if !selection.any_selected() {
            return Err(AppError::Validation(
                "at least one database backup section must be selected".to_string(),
            ));
        }
        fs::create_dir_all(backups_dir)?;

        let tmp_db_path = temp_work_path(backups_dir, "db-snap", "db");
        let work_result: Result<(Vec<u8>, DatabaseTableCounts, Option<i64>), AppError> = async {
            self.db.vacuum_into(&tmp_db_path).await?;
            let snap_db = Database::connect(&StorageConfig::new(&tmp_db_path)).await?;
            let excluded = selection.excluded_tables();
            if !excluded.is_empty() {
                snap_db.clear_tables_and_vacuum(&excluded).await?;
            }
            snap_db.integrity_check().await?;
            let counts = snap_db.collect_table_counts().await?;
            let schema_version = snap_db.schema_version().await?;
            snap_db.checkpoint_and_close().await?;

            let payload = fs::read(&tmp_db_path)?;
            Ok((payload, counts, schema_version))
        }
        .await;
        cleanup_sqlite_temp(&tmp_db_path);

        let (payload, counts, schema_version) = work_result?;
        let created_at = Utc::now();
        let id = new_id().to_string();
        let payload_sha256 = sha256_hex(&payload);
        let cleaned_note = note.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());

        let manifest = BackupManifest {
            format_version: BACKUP_FORMAT_VERSION,
            id: id.clone(),
            kind: BackupKind::Database,
            trigger,
            created_at,
            app_version: app_version.to_string(),
            schema_version,
            note: cleaned_note,
            payload_format: BackupPayloadFormat::Sqlite,
            payload_size_bytes: payload.len() as u64,
            payload_sha256,
            summary: BackupSummary {
                included_sections: selection.included_sections(),
                db_counts: Some(counts),
                db_selection: Some(selection),
                scale: None,
            },
        };

        let archive_bytes = encode_osbak(&manifest, &payload)?;
        let file_name = build_backup_filename(BackupKind::Database, trigger, created_at, &id);
        let target_path = backups_dir.join(&file_name);
        write_file_atomic(&target_path, &archive_bytes)?;

        self.record_audit(
            "create_database_backup",
            "backup",
            Some(id),
            Some(json!({
                "trigger": trigger.as_str(),
                "file_name": file_name,
                "size_bytes": archive_bytes.len(),
                "sections": manifest.summary.included_sections,
            })),
        )
        .await;

        Ok(BackupEntry {
            manifest,
            file_name,
            file_path: target_path.display().to_string(),
            file_size_bytes: archive_bytes.len() as u64,
        })
    }

    /// Creates a selective backup snapshot of a physical scale in `.osbak` format.
    pub async fn create_scale_backup(
        &self,
        backups_dir: &Path,
        scale_id: Uuid,
        selection: ScaleBackupSelection,
        trigger: BackupTrigger,
        note: Option<String>,
        app_version: &str,
    ) -> Result<BackupEntry, AppError> {
        self.authorize(Permission::ImportExportCatalog)?;
        if !selection.any_selected() {
            return Err(AppError::Validation(
                "at least one scale backup section must be selected".to_string(),
            ));
        }

        let scale = self
            .scale_repo()
            .get_by_id(self.store_id, scale_id)
            .await?
            .ok_or(AppError::ScaleNotRegistered(scale_id))?;
        let handle = self.scales.get(scale_id).await?;

        let mut unsupported_sections = Vec::new();
        let mut plus = Vec::new();
        let mut departments = Vec::new();
        let mut tares = Vec::new();
        let mut tax_rates = Vec::new();
        let mut stored_texts = Vec::new();
        let mut barcode_formats = Vec::new();
        let mut label_formats = Vec::new();
        let mut operators = Vec::new();
        let mut settings_748: Option<ScaleSettings748> = None;
        let mut machine_params: Option<serde_json::Value> = None;
        let mut network_params: Option<serde_json::Value> = None;
        let mut local_printers: Option<serde_json::Value> = None;

        if selection.plus {
            match handle.list_plus(None, None).await {
                Ok(v) => plus = v,
                Err(e) if is_unsupported_err(&e) => unsupported_sections.push("plus".into()),
                Err(e) => return Err(e),
            }
        }
        if selection.departments {
            match handle.list_departments().await {
                Ok(v) => departments = v,
                Err(e) if is_unsupported_err(&e) => {
                    unsupported_sections.push("departments".into());
                }
                Err(e) => return Err(e),
            }
        }
        if selection.tares {
            match handle.list_tares().await {
                Ok(v) => tares = v,
                Err(e) if is_unsupported_err(&e) => unsupported_sections.push("tares".into()),
                Err(e) => return Err(e),
            }
        }
        if selection.tax_rates {
            match handle.list_tax_rates().await {
                Ok(v) => tax_rates = v,
                Err(e) if is_unsupported_err(&e) => unsupported_sections.push("tax_rates".into()),
                Err(e) => return Err(e),
            }
        }
        if selection.stored_texts {
            match handle.list_stored_texts().await {
                Ok(v) => stored_texts = v,
                Err(e) if is_unsupported_err(&e) => {
                    unsupported_sections.push("stored_texts".into());
                }
                Err(e) => return Err(e),
            }
        }
        if selection.barcode_formats {
            match handle.list_barcode_formats().await {
                Ok(v) => barcode_formats = v,
                Err(e) if is_unsupported_err(&e) => {
                    unsupported_sections.push("barcode_formats".into());
                }
                Err(e) => return Err(e),
            }
        }
        if selection.label_formats {
            match handle.list_label_formats().await {
                Ok(v) => label_formats = v,
                Err(e) if is_unsupported_err(&e) => {
                    unsupported_sections.push("label_formats".into());
                }
                Err(e) => return Err(e),
            }
        }
        if selection.operators {
            match handle.list_operators().await {
                Ok(v) => operators = v,
                Err(e) if is_unsupported_err(&e) => unsupported_sections.push("operators".into()),
                Err(e) => return Err(e),
            }
        }
        if selection.settings_748 {
            if scale.family == ScaleFamily::AveryBerkelXs {
                match self
                    .service_port
                    .read_settings(&scale.ip_address, scale.service_port)
                    .await
                {
                    Ok(v) => settings_748 = Some(v),
                    Err(e) if is_unsupported_err(&e) => {
                        unsupported_sections.push("settings_748".into());
                    }
                    Err(e) => {
                        tracing::warn!(
                            scale_id = %scale_id,
                            error = %e,
                            "Skipping #748 service settings during scale backup"
                        );
                        unsupported_sections.push("settings_748".into());
                    }
                }
            } else {
                unsupported_sections.push("settings_748".into());
            }
        }
        if selection.machine_params {
            match handle.read_machine_config_json(None).await {
                Ok(v) => machine_params = Some(v),
                Err(e) if is_unsupported_err(&e) => {
                    unsupported_sections.push("machine_params".into());
                }
                Err(e) => return Err(e),
            }
        }
        if selection.network_params {
            match handle.read_network_config_json().await {
                Ok(v) => network_params = Some(v),
                Err(e) if is_unsupported_err(&e) => {
                    unsupported_sections.push("network_params".into());
                }
                Err(e) => return Err(e),
            }
        }
        if selection.local_printers {
            match handle.list_local_printers_json().await {
                Ok(v) => local_printers = Some(v),
                Err(e) if is_unsupported_err(&e) => {
                    unsupported_sections.push("local_printers".into());
                }
                Err(e) => return Err(e),
            }
        }

        let created_at = Utc::now();
        let local_printers_count = local_printers
            .as_ref()
            .and_then(|v| v.as_array())
            .map_or(0, Vec::len);

        let scale_summary = ScaleSnapshotSummary {
            scale_id: scale.id,
            scale_name: scale.name.clone(),
            scale_ip: scale.ip_address.clone(),
            scale_family: scale.family,
            scale_serial: scale.serial_number.clone(),
            plus: plus.len(),
            departments: departments.len(),
            tares: tares.len(),
            tax_rates: tax_rates.len(),
            stored_texts: stored_texts.len(),
            barcode_formats: barcode_formats.len(),
            label_formats: label_formats.len(),
            operators: operators.len(),
            has_settings_748: settings_748.is_some(),
            has_machine_params: machine_params.is_some(),
            has_network_params: network_params.is_some(),
            local_printers: local_printers_count,
            unsupported_sections: unsupported_sections.clone(),
        };

        let included_sections: Vec<String> = selection
            .selected_sections()
            .into_iter()
            .filter(|s| !unsupported_sections.contains(s))
            .collect();

        let snapshot = ScaleSnapshotPayload {
            scale_id: scale.id,
            scale_name: scale.name.clone(),
            scale_ip: scale.ip_address.clone(),
            scale_family: scale.family,
            scale_serial: scale.serial_number.clone(),
            captured_at: created_at,
            selection,
            plus,
            departments,
            tares,
            tax_rates,
            stored_texts,
            barcode_formats,
            label_formats,
            operators,
            settings_748,
            machine_params,
            network_params,
            local_printers,
            unsupported_sections,
        };

        let payload = serde_json::to_vec(&snapshot).map_err(|e| {
            AppError::Validation(format!("failed to serialize scale snapshot: {e}"))
        })?;
        let id = new_id().to_string();
        let payload_sha256 = sha256_hex(&payload);
        let cleaned_note = note.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());

        let manifest = BackupManifest {
            format_version: BACKUP_FORMAT_VERSION,
            id: id.clone(),
            kind: BackupKind::Scale,
            trigger,
            created_at,
            app_version: app_version.to_string(),
            schema_version: None,
            note: cleaned_note,
            payload_format: BackupPayloadFormat::ScaleSnapshotJson,
            payload_size_bytes: payload.len() as u64,
            payload_sha256,
            summary: BackupSummary {
                included_sections,
                db_counts: None,
                db_selection: None,
                scale: Some(scale_summary),
            },
        };

        let archive_bytes = encode_osbak(&manifest, &payload)?;
        fs::create_dir_all(backups_dir)?;
        let file_name = build_backup_filename(BackupKind::Scale, trigger, created_at, &id);
        let target_path = backups_dir.join(&file_name);
        write_file_atomic(&target_path, &archive_bytes)?;

        self.record_audit(
            "create_scale_backup",
            "scale_backup",
            Some(id),
            Some(json!({
                "scale_id": scale_id,
                "scale_name": scale.name,
                "trigger": trigger.as_str(),
                "file_name": file_name,
                "sections": manifest.summary.included_sections,
            })),
        )
        .await;

        Ok(BackupEntry {
            manifest,
            file_name,
            file_path: target_path.display().to_string(),
            file_size_bytes: archive_bytes.len() as u64,
        })
    }

    /// Verifies an existing backup's SHA-256 checksum and payload integrity (SQLite `PRAGMA integrity_check` or JSON schema).
    pub async fn verify_backup(
        &self,
        backups_dir: &Path,
        backup_id: &str,
    ) -> Result<BackupVerificationResult, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        let entry = self.find_backup_entry(backups_dir, backup_id).await?;
        let raw_bytes = fs::read(&entry.file_path)?;

        let (manifest, payload) = match decode_osbak(&raw_bytes) {
            Ok(decoded) => decoded,
            Err(err) => {
                return Ok(BackupVerificationResult {
                    backup_id: backup_id.to_string(),
                    valid: false,
                    checksum_ok: false,
                    payload_ok: false,
                    schema_version: None,
                    error: Some(err.to_string()),
                });
            }
        };

        match manifest.payload_format {
            BackupPayloadFormat::Sqlite => {
                if payload.len() < SQLITE_MAGIC.len()
                    || &payload[..SQLITE_MAGIC.len()] != SQLITE_MAGIC
                {
                    return Ok(BackupVerificationResult {
                        backup_id: backup_id.to_string(),
                        valid: false,
                        checksum_ok: true,
                        payload_ok: false,
                        schema_version: None,
                        error: Some("payload does not have a valid SQLite header".to_string()),
                    });
                }
                let tmp_db = temp_work_path(backups_dir, "verify", "db");
                let check_res: Result<Option<i64>, AppError> = async {
                    fs::write(&tmp_db, &payload)?;
                    let db = Database::connect(&StorageConfig::new(&tmp_db)).await?;
                    db.integrity_check().await?;
                    let ver = db.schema_version().await?;
                    db.checkpoint_and_close().await?;
                    Ok(ver)
                }
                .await;
                cleanup_sqlite_temp(&tmp_db);

                match check_res {
                    Ok(ver) => Ok(BackupVerificationResult {
                        backup_id: backup_id.to_string(),
                        valid: true,
                        checksum_ok: true,
                        payload_ok: true,
                        schema_version: ver,
                        error: None,
                    }),
                    Err(err) => Ok(BackupVerificationResult {
                        backup_id: backup_id.to_string(),
                        valid: false,
                        checksum_ok: true,
                        payload_ok: false,
                        schema_version: None,
                        error: Some(err.to_string()),
                    }),
                }
            }
            BackupPayloadFormat::ScaleSnapshotJson => {
                match serde_json::from_slice::<ScaleSnapshotPayload>(&payload) {
                    Ok(_) => Ok(BackupVerificationResult {
                        backup_id: backup_id.to_string(),
                        valid: true,
                        checksum_ok: true,
                        payload_ok: true,
                        schema_version: None,
                        error: None,
                    }),
                    Err(err) => Ok(BackupVerificationResult {
                        backup_id: backup_id.to_string(),
                        valid: false,
                        checksum_ok: true,
                        payload_ok: false,
                        schema_version: None,
                        error: Some(format!("invalid scale snapshot JSON: {err}")),
                    }),
                }
            }
        }
    }

    /// Reads the raw `.osbak` bytes for exporting/downloading a backup archive.
    pub async fn export_backup_bytes(
        &self,
        backups_dir: &Path,
        backup_id: &str,
    ) -> Result<(String, Vec<u8>), AppError> {
        self.authorize(Permission::ImportExportCatalog)?;
        let entry = self.find_backup_entry(backups_dir, backup_id).await?;
        let bytes = fs::read(&entry.file_path)?;
        Ok((entry.file_name, bytes))
    }

    /// Imports an external `.osbak` archive or raw SQLite `.db` file into `backups_dir`
    /// after validating integrity and checksums.
    pub async fn import_backup_bytes(
        &self,
        backups_dir: &Path,
        original_file_name: &str,
        bytes: &[u8],
        app_version: &str,
    ) -> Result<BackupEntry, AppError> {
        self.authorize(Permission::ImportExportCatalog)?;
        fs::create_dir_all(backups_dir)?;

        // Case 1: Native .osbak archive
        if bytes.len() >= BACKUP_MAGIC.len() && &bytes[..BACKUP_MAGIC.len()] == BACKUP_MAGIC {
            let (mut manifest, payload) = decode_osbak(bytes)?;
            // Validate payload before storing
            match manifest.payload_format {
                BackupPayloadFormat::Sqlite => {
                    let tmp_db = temp_work_path(backups_dir, "import-check", "db");
                    let res: Result<(), AppError> = async {
                        fs::write(&tmp_db, &payload)?;
                        let db = Database::connect(&StorageConfig::new(&tmp_db)).await?;
                        db.integrity_check().await?;
                        db.checkpoint_and_close().await?;
                        Ok(())
                    }
                    .await;
                    cleanup_sqlite_temp(&tmp_db);
                    res?;
                }
                BackupPayloadFormat::ScaleSnapshotJson => {
                    let _: ScaleSnapshotPayload =
                        serde_json::from_slice(&payload).map_err(|e| {
                            AppError::Validation(format!("invalid scale snapshot payload: {e}"))
                        })?;
                }
            }

            // Ensure unique ID if the same backup is imported twice
            let existing = self.list_backups(backups_dir).await?;
            if existing.iter().any(|e| e.manifest.id == manifest.id) {
                manifest.id = new_id().to_string();
            }

            let reencoded = encode_osbak(&manifest, &payload)?;
            let file_name = build_backup_filename(
                manifest.kind,
                manifest.trigger,
                manifest.created_at,
                &manifest.id,
            );
            let target_path = backups_dir.join(&file_name);
            write_file_atomic(&target_path, &reencoded)?;

            self.record_audit(
                "import_backup",
                "backup",
                Some(manifest.id.clone()),
                Some(json!({
                    "original_file_name": original_file_name,
                    "file_name": file_name,
                    "kind": manifest.kind,
                })),
            )
            .await;

            return Ok(BackupEntry {
                manifest,
                file_name,
                file_path: target_path.display().to_string(),
                file_size_bytes: reencoded.len() as u64,
            });
        }

        // Case 2: Raw SQLite .db file fallback
        if bytes.len() >= SQLITE_MAGIC.len() && &bytes[..SQLITE_MAGIC.len()] == SQLITE_MAGIC {
            let tmp_db = temp_work_path(backups_dir, "import-raw", "db");
            let inspect_res: Result<(Vec<u8>, DatabaseTableCounts, Option<i64>), AppError> =
                async {
                    fs::write(&tmp_db, bytes)?;
                    let db = Database::connect(&StorageConfig::new(&tmp_db)).await?;
                    db.integrity_check().await?;
                    let counts = db.collect_table_counts().await?;
                    let schema_version = db.schema_version().await?;
                    db.checkpoint_and_close().await?;
                    let normalized_bytes = fs::read(&tmp_db)?;
                    Ok((normalized_bytes, counts, schema_version))
                }
                .await;
            cleanup_sqlite_temp(&tmp_db);

            let (payload, counts, schema_version) = inspect_res?;
            let created_at = Utc::now();
            let id = new_id().to_string();
            let selection = DatabaseBackupSelection::all();
            let manifest = BackupManifest {
                format_version: BACKUP_FORMAT_VERSION,
                id: id.clone(),
                kind: BackupKind::Database,
                trigger: BackupTrigger::Manual,
                created_at,
                app_version: app_version.to_string(),
                schema_version,
                note: Some(format!("Imported from {original_file_name}")),
                payload_format: BackupPayloadFormat::Sqlite,
                payload_size_bytes: payload.len() as u64,
                payload_sha256: sha256_hex(&payload),
                summary: BackupSummary {
                    included_sections: selection.included_sections(),
                    db_counts: Some(counts),
                    db_selection: Some(selection),
                    scale: None,
                },
            };
            let archive_bytes = encode_osbak(&manifest, &payload)?;
            let file_name =
                build_backup_filename(BackupKind::Database, BackupTrigger::Manual, created_at, &id);
            let target_path = backups_dir.join(&file_name);
            write_file_atomic(&target_path, &archive_bytes)?;

            self.record_audit(
                "import_backup",
                "backup",
                Some(id),
                Some(json!({
                    "original_file_name": original_file_name,
                    "file_name": file_name,
                    "format": "raw_sqlite",
                })),
            )
            .await;

            return Ok(BackupEntry {
                manifest,
                file_name,
                file_path: target_path.display().to_string(),
                file_size_bytes: archive_bytes.len() as u64,
            });
        }

        Err(AppError::Validation(
            "unsupported backup file format (expected .osbak or SQLite .db)".to_string(),
        ))
    }

    /// Deletes a backup file from `backups_dir`.
    pub async fn delete_backup(
        &self,
        backups_dir: &Path,
        backup_id: &str,
    ) -> Result<bool, AppError> {
        self.authorize(Permission::ImportExportCatalog)?;
        let entry = self.find_backup_entry(backups_dir, backup_id).await?;
        fs::remove_file(&entry.file_path)?;
        self.record_audit(
            "delete_backup",
            "backup",
            Some(backup_id.to_string()),
            Some(json!({ "file_name": entry.file_name })),
        )
        .await;
        Ok(true)
    }

    /// Restores a database backup, either staging a full atomic SQLite replacement on next startup
    /// or restoring only the selected table categories live in-place.
    pub async fn restore_database_backup(
        &self,
        backups_dir: &Path,
        live_db_path: &Path,
        backup_id: &str,
        selection: DatabaseBackupSelection,
        create_safety_backup: bool,
        app_version: &str,
    ) -> Result<DatabaseRestoreResult, AppError> {
        self.authorize(Permission::ImportExportCatalog)?;
        if !selection.any_selected() {
            return Err(AppError::Validation(
                "at least one database section must be selected to restore".to_string(),
            ));
        }

        let entry = self.find_backup_entry(backups_dir, backup_id).await?;
        if entry.manifest.kind != BackupKind::Database
            || entry.manifest.payload_format != BackupPayloadFormat::Sqlite
        {
            return Err(AppError::Validation(
                "selected backup is not a database backup".to_string(),
            ));
        }

        let raw_bytes = fs::read(&entry.file_path)?;
        let (manifest, payload) = decode_osbak(&raw_bytes)?;

        // Validate and migrate the candidate SQLite payload in an isolated temp file first.
        let tmp_db = temp_work_path(backups_dir, "restore-candidate", "db");
        let validate_res: Result<bool, AppError> = async {
            fs::write(&tmp_db, &payload)?;
            let candidate_db = Database::connect(&StorageConfig::new(&tmp_db)).await?;
            candidate_db.integrity_check().await?;
            // The scales kept changing after this backup, so its record of what they hold is stale.
            ScaleSyncStateRepository::new(candidate_db.pool().clone())
                .invalidate_all_plu_checksums()
                .await?;
            let has_keyboards = sqlx::query("SELECT 1 FROM keyboard_designs LIMIT 1")
                .fetch_optional(candidate_db.pool())
                .await
                .map_err(openscale_storage::StorageError::from)?
                .is_some();
            candidate_db.checkpoint_and_close().await?;
            Ok(has_keyboards)
        }
        .await;
        let backup_has_keyboards = match validate_res {
            Ok(has_keyboards) => has_keyboards,
            Err(err) => {
                cleanup_sqlite_temp(&tmp_db);
                return Err(err);
            }
        };

        // Create automatic pre-restore safety backup before making any changes.
        let pre_restore_backup_id = if create_safety_backup {
            let safety = self
                .create_database_backup(
                    backups_dir,
                    DatabaseBackupSelection::all(),
                    BackupTrigger::PreRestore,
                    Some(format!("Pre-restore safety backup before {backup_id}")),
                    app_version,
                )
                .await?;
            let policy = self.get_backup_policy().await.unwrap_or_default();
            let _ = self.prune_backups(backups_dir, &policy).await;
            Some(safety.manifest.id)
        } else {
            None
        };

        let backup_is_full = manifest
            .summary
            .db_selection
            .as_ref()
            .is_none_or(DatabaseBackupSelection::is_full);
        let use_full_staged = selection.is_full() && backup_is_full;

        if use_full_staged {
            let pending_path = pending_restore_path(live_db_path);
            let validated_bytes = fs::read(&tmp_db)?;
            cleanup_sqlite_temp(&tmp_db);
            write_file_atomic(&pending_path, &validated_bytes)?;

            self.record_audit(
                "restore_database_backup",
                "database",
                Some(backup_id.to_string()),
                Some(json!({
                    "mode": "full_staged",
                    "pre_restore_backup_id": pre_restore_backup_id,
                })),
            )
            .await;

            Ok(DatabaseRestoreResult {
                backup_id: backup_id.to_string(),
                mode: DatabaseRestoreMode::FullStaged,
                restored_sections: selection.included_sections(),
                restored_rows: None,
                pre_restore_backup_id,
                restart_required: true,
            })
        } else {
            let mut tables = selection.selected_tables();
            if !backup_has_keyboards {
                // Backups older than keyboard storage have none; keep the current ones.
                tables.retain(|t| *t != KEYBOARD_DESIGNS_TABLE);
            }
            let restored_rows = self.db.restore_selected_tables(&tmp_db, &tables).await;
            cleanup_sqlite_temp(&tmp_db);
            let restored_rows = restored_rows?;

            // If scales were restored live, refresh ScaleManager registrations.
            if selection.scales_and_branches
                && let Ok(scales) = self.scale_repo().list_active(self.store_id).await
            {
                for scale in &scales {
                    self.scales.register_scale(scale).await;
                }
            }

            self.record_audit(
                "restore_database_backup",
                "database",
                Some(backup_id.to_string()),
                Some(json!({
                    "mode": "selective_live",
                    "sections": selection.included_sections(),
                    "restored_rows": restored_rows,
                    "pre_restore_backup_id": pre_restore_backup_id,
                })),
            )
            .await;

            Ok(DatabaseRestoreResult {
                backup_id: backup_id.to_string(),
                mode: DatabaseRestoreMode::SelectiveLive,
                restored_sections: selection.included_sections(),
                restored_rows: Some(restored_rows),
                pre_restore_backup_id,
                restart_required: false,
            })
        }
    }

    /// Restores selected sections of a scale backup onto the specified target scale.
    pub async fn restore_scale_backup(
        &self,
        backups_dir: &Path,
        backup_id: &str,
        target_scale_id: Uuid,
        selection: ScaleBackupSelection,
        create_safety_backup: bool,
        app_version: &str,
    ) -> Result<ScaleRestoreResult, AppError> {
        self.authorize(Permission::ImportExportCatalog)?;
        if !selection.any_selected() {
            return Err(AppError::Validation(
                "at least one scale section must be selected to restore".to_string(),
            ));
        }

        let entry = self.find_backup_entry(backups_dir, backup_id).await?;
        if entry.manifest.kind != BackupKind::Scale
            || entry.manifest.payload_format != BackupPayloadFormat::ScaleSnapshotJson
        {
            return Err(AppError::Validation(
                "selected backup is not a physical scale backup".to_string(),
            ));
        }

        let raw_bytes = fs::read(&entry.file_path)?;
        let (_manifest, payload_bytes) = decode_osbak(&raw_bytes)?;
        let snapshot: ScaleSnapshotPayload = serde_json::from_slice(&payload_bytes)
            .map_err(|e| AppError::Validation(format!("corrupted scale snapshot JSON: {e}")))?;

        let target_scale = self
            .scale_repo()
            .get_by_id(self.store_id, target_scale_id)
            .await?
            .ok_or(AppError::ScaleNotRegistered(target_scale_id))?;

        if target_scale.family != snapshot.scale_family {
            return Err(AppError::Validation(format!(
                "incompatible scale family: backup is for {:?}, target scale '{}' is {:?}",
                snapshot.scale_family, target_scale.name, target_scale.family
            )));
        }

        // Capture a pre-restore safety snapshot of the target scale before overwriting it.
        let pre_restore_backup_id = if create_safety_backup {
            let safety = self
                .create_scale_backup(
                    backups_dir,
                    target_scale_id,
                    selection.clone(),
                    BackupTrigger::PreRestore,
                    Some(format!(
                        "Pre-restore safety backup of {} before restoring {}",
                        target_scale.name, backup_id
                    )),
                    app_version,
                )
                .await?;
            let policy = self.get_backup_policy().await.unwrap_or_default();
            let _ = self.prune_backups(backups_dir, &policy).await;
            Some(safety.manifest.id)
        } else {
            None
        };

        let handle = self.scales.get(target_scale_id).await?;
        let mut sections = Vec::new();

        if selection.departments {
            sections.push(
                restore_items("departments", &snapshot.departments, |item| async {
                    handle.upsert_department(item.clone()).await
                })
                .await,
            );
        }
        if selection.tares {
            sections.push(
                restore_items("tares", &snapshot.tares, |item| async {
                    handle.upsert_tare(item.clone()).await
                })
                .await,
            );
        }
        if selection.tax_rates {
            sections.push(
                restore_items("tax_rates", &snapshot.tax_rates, |item| async {
                    handle.upsert_tax_rate(item.clone()).await
                })
                .await,
            );
        }
        if selection.stored_texts {
            sections.push(
                restore_items("stored_texts", &snapshot.stored_texts, |item| async {
                    let table = u8::try_from(item.category_id).unwrap_or(0);
                    handle.upsert_stored_text(item.clone(), table).await
                })
                .await,
            );
        }
        if selection.barcode_formats {
            sections.push(
                restore_items("barcode_formats", &snapshot.barcode_formats, |item| async {
                    handle.upsert_barcode_format(item.clone()).await
                })
                .await,
            );
        }
        if selection.label_formats {
            sections.push(
                restore_items("label_formats", &snapshot.label_formats, |item| async {
                    handle.upsert_label_format(item.clone()).await
                })
                .await,
            );
        }
        if selection.operators {
            sections.push(
                restore_items("operators", &snapshot.operators, |item| async {
                    handle.upsert_operator(item.clone()).await
                })
                .await,
            );
        }
        if selection.plus {
            sections.push(
                restore_items("plus", &snapshot.plus, |item| {
                    self.restore_scale_plu(&handle, target_scale_id, item)
                })
                .await,
            );
        }
        if selection.settings_748 {
            if let Some(ref s748) = snapshot.settings_748 {
                let res = self
                    .service_port
                    .write_settings(&target_scale.ip_address, target_scale.service_port, s748)
                    .await;
                sections.push(single_section_result("settings_748", res.map(|_| ())));
            } else {
                sections.push(skipped_section("settings_748"));
            }
        }
        if selection.machine_params {
            if let Some(ref params) = snapshot.machine_params {
                let res = handle.write_machine_config_json(None, params.clone()).await;
                sections.push(single_section_result("machine_params", res.map(|_| ())));
            } else {
                sections.push(skipped_section("machine_params"));
            }
        }
        if selection.network_params {
            if let Some(ref params) = snapshot.network_params {
                let res = handle.write_network_config_json(params.clone()).await;
                sections.push(single_section_result("network_params", res.map(|_| ())));
            } else {
                sections.push(skipped_section("network_params"));
            }
        }
        if selection.local_printers {
            if let Some(ref printers) = snapshot.local_printers {
                if let Some(arr) = printers.as_array() {
                    let mut attempted = 0usize;
                    let mut succeeded = 0usize;
                    let mut failed = 0usize;
                    let mut last_err = None;
                    for item in arr {
                        attempted += 1;
                        let Some(printer_id) = local_printer_id(item) else {
                            failed += 1;
                            last_err = Some("local printer without a valid PID".to_string());
                            continue;
                        };
                        match handle
                            .write_local_printer_json(printer_id, item.clone())
                            .await
                        {
                            Ok(_) => succeeded += 1,
                            Err(err) => {
                                failed += 1;
                                last_err = Some(err.to_string());
                            }
                        }
                    }
                    sections.push(ScaleRestoreSectionResult {
                        section: "local_printers".into(),
                        attempted,
                        succeeded,
                        failed,
                        skipped: attempted == 0,
                        error: last_err,
                    });
                } else {
                    sections.push(skipped_section("local_printers"));
                }
            } else {
                sections.push(skipped_section("local_printers"));
            }
        }

        let total_succeeded: usize = sections.iter().map(|s| s.succeeded).sum();
        let total_failed: usize = sections.iter().map(|s| s.failed).sum();

        self.record_audit(
            "restore_scale_backup",
            "scale",
            Some(target_scale_id.to_string()),
            Some(json!({
                "backup_id": backup_id,
                "target_scale_name": target_scale.name,
                "pre_restore_backup_id": pre_restore_backup_id,
                "total_succeeded": total_succeeded,
                "total_failed": total_failed,
            })),
        )
        .await;

        Ok(ScaleRestoreResult {
            backup_id: backup_id.to_string(),
            target_scale_id,
            target_scale_name: target_scale.name,
            pre_restore_backup_id,
            sections,
            total_succeeded,
            total_failed,
        })
    }

    /// Writes a backed-up PLU to a scale and records it as what the scale now holds.
    ///
    /// The previous record is invalidated first: if the write fails halfway or the new record is
    /// lost, the next delta sync sends the PLU again instead of trusting the old state.
    async fn restore_scale_plu(
        &self,
        handle: &ScaleHandle,
        scale_id: Uuid,
        plu: &Plu,
    ) -> Result<(), AppError> {
        let sync_state = ScaleSyncStateRepository::new(self.db.pool().clone());
        sync_state
            .invalidate_plu_checksum(scale_id, plu.key)
            .await?;
        handle.upsert_plu(plu.clone()).await?;
        if let Err(err) = sync_state
            .upsert_plu_checksum(
                scale_id,
                plu.key,
                &plu.compute_delta_hash(),
                Some((plu.price_1, plu.price_2, plu.price_3)),
                &Utc::now().to_rfc3339(),
            )
            .await
        {
            tracing::error!(
                %scale_id, did = plu.key.did, plu = plu.key.plu, error = %err,
                "restored PLU could not be recorded; the next delta sync will send it again"
            );
        }
        Ok(())
    }

    /// Prunes old `Auto` and `PreRestore` backups according to [`BackupPolicy`].
    /// Manual backups are never deleted automatically.
    pub async fn prune_backups(
        &self,
        backups_dir: &Path,
        policy: &BackupPolicy,
    ) -> Result<PruneBackupsResult, AppError> {
        let entries = self.list_backups(backups_dir).await?;
        let mut auto_entries: Vec<BackupEntry> = entries
            .iter()
            .filter(|e| e.manifest.trigger == BackupTrigger::Auto)
            .cloned()
            .collect();
        let mut pre_restore_entries: Vec<BackupEntry> = entries
            .iter()
            .filter(|e| e.manifest.trigger == BackupTrigger::PreRestore)
            .cloned()
            .collect();

        // Already sorted newest first; drop oldest beyond retention cap.
        auto_entries.sort_by_key(|a| std::cmp::Reverse(a.manifest.created_at));
        pre_restore_entries.sort_by_key(|a| std::cmp::Reverse(a.manifest.created_at));

        let mut result = PruneBackupsResult::default();
        for entry in auto_entries.into_iter().skip(policy.max_auto_backups) {
            if fs::remove_file(&entry.file_path).is_ok() {
                result.deleted_auto += 1;
                result.deleted_files.push(entry.file_name);
            }
        }
        for entry in pre_restore_entries
            .into_iter()
            .skip(policy.max_pre_restore_backups)
        {
            if fs::remove_file(&entry.file_path).is_ok() {
                result.deleted_pre_restore += 1;
                result.deleted_files.push(entry.file_name);
            }
        }
        Ok(result)
    }

    /// Checks whether an automatic local database backup is due under [`BackupPolicy`],
    /// creates it if due, updates `last_auto_backup_at`, and prunes old backups.
    pub async fn run_scheduled_backup_if_due(
        &self,
        backups_dir: &Path,
        app_version: &str,
        force: bool,
    ) -> Result<ScheduledBackupResult, AppError> {
        let mut policy = self.get_backup_policy().await?;
        let now = Utc::now();
        if !force && !policy.auto_backup_enabled {
            return Ok(ScheduledBackupResult {
                executed: false,
                reason: "automatic backups are disabled".to_string(),
                backup: None,
                pruned: None,
            });
        }
        if !force && !policy.is_auto_backup_due(now) {
            return Ok(ScheduledBackupResult {
                executed: false,
                reason: "next scheduled backup is not due yet".to_string(),
                backup: None,
                pruned: None,
            });
        }

        let backup = self
            .create_database_backup(
                backups_dir,
                policy.default_db_selection.clone(),
                BackupTrigger::Auto,
                Some("Scheduled automatic backup".to_string()),
                app_version,
            )
            .await?;
        policy.last_auto_backup_at = Some(now);
        let _ = self.save_backup_policy(policy.clone()).await;
        let pruned = self.prune_backups(backups_dir, &policy).await?;

        Ok(ScheduledBackupResult {
            executed: true,
            reason: "automatic backup completed".to_string(),
            backup: Some(backup),
            pruned: Some(pruned),
        })
    }
}

async fn restore_items<'a, T, F, Fut>(
    section: &str,
    items: &'a [T],
    mut op: F,
) -> ScaleRestoreSectionResult
where
    F: FnMut(&'a T) -> Fut,
    Fut: std::future::Future<Output = Result<(), AppError>>,
{
    if items.is_empty() {
        return skipped_section(section);
    }
    let mut succeeded = 0usize;
    let mut failed = 0usize;
    let mut last_err = None;
    for item in items {
        match op(item).await {
            Ok(()) => succeeded += 1,
            Err(err) => {
                failed += 1;
                last_err = Some(err.to_string());
            }
        }
    }
    ScaleRestoreSectionResult {
        section: section.to_string(),
        attempted: items.len(),
        succeeded,
        failed,
        skipped: false,
        error: last_err,
    }
}

fn single_section_result(section: &str, res: Result<(), AppError>) -> ScaleRestoreSectionResult {
    match res {
        Ok(()) => ScaleRestoreSectionResult {
            section: section.to_string(),
            attempted: 1,
            succeeded: 1,
            failed: 0,
            skipped: false,
            error: None,
        },
        Err(err) => ScaleRestoreSectionResult {
            section: section.to_string(),
            attempted: 1,
            succeeded: 0,
            failed: 1,
            skipped: false,
            error: Some(err.to_string()),
        },
    }
}

/// Reads the printer ID (`PID`) of a local printer record as the XTi driver serializes it.
fn local_printer_id(printer: &serde_json::Value) -> Option<u32> {
    printer
        .get("fields")?
        .get("PID")?
        .as_str()?
        .trim()
        .parse()
        .ok()
}

fn skipped_section(section: &str) -> ScaleRestoreSectionResult {
    ScaleRestoreSectionResult {
        section: section.to_string(),
        attempted: 0,
        succeeded: 0,
        failed: 0,
        skipped: true,
        error: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use openscale_domain::{MoneyCents, PluExtended, PluKey, ProductType, SyncMetadata};
    use openscale_storage::apply_pending_restore;

    fn temp_test_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("openscale-backup-test-{label}-{}", new_id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample_plu(store_id: Uuid, plu_num: u64, name: &str, price_cents: i64) -> Plu {
        let mut plu = Plu {
            id: new_id(),
            key: PluKey::new(1, plu_num).unwrap(),
            description: name.to_string(),
            button_text: None,
            price_1: MoneyCents(price_cents),
            price_2: MoneyCents(0),
            price_3: MoneyCents(0),
            product_type: ProductType::ByWeight,
            ean: None,
            sku: None,
            group_id: 0,
            barcode_format_id: 0,
            label_format_id: 0,
            tare_id: None,
            tare_grams: None,
            date_offset_1: 0,
            date_print_control_1: 0,
            date_offset_2: 0,
            date_print_control_2: 0,
            tax_rate_id_1: 0,
            tax_rate_id_2: 0,
            text_areas: Vec::new(),
            extended: PluExtended::default(),
            delta_hash: String::new(),
            meta: SyncMetadata::new(store_id),
        };
        plu.delta_hash = plu.compute_delta_hash();
        plu
    }

    #[test]
    fn local_printer_id_is_read_from_the_backed_up_record() {
        let id = |pid: serde_json::Value| local_printer_id(&json!({ "fields": { "PID": pid } }));
        assert_eq!(id(json!("3")), Some(3));
        assert_eq!(id(json!(" 12 ")), Some(12));
        assert_eq!(id(json!("")), None);
        assert_eq!(local_printer_id(&json!({ "fields": {} })), None);
    }

    #[tokio::test]
    async fn database_backup_verify_selective_restore_and_full_staged_restore() {
        let dir = temp_test_dir("db-roundtrip");
        let db_path = dir.join("openscale.db");
        let backups_dir = dir.join("backups");

        let db = Database::connect(&StorageConfig::new(&db_path))
            .await
            .unwrap();
        let app = OpenScaleApp::new(db);

        // Seed 2 PLUs and a setting
        app.upsert_plu(sample_plu(app.store_id, 100, "Apple", 250))
            .await
            .unwrap();
        app.upsert_plu(sample_plu(app.store_id, 101, "Banana", 180))
            .await
            .unwrap();
        app.set_app_setting("custom_flag", "true").await.unwrap();

        // Create full backup
        let full_backup = app
            .create_database_backup(
                &backups_dir,
                DatabaseBackupSelection::all(),
                BackupTrigger::Manual,
                Some("Initial snapshot".to_string()),
                "0.27.0",
            )
            .await
            .unwrap();

        assert_eq!(full_backup.manifest.kind, BackupKind::Database);
        assert_eq!(
            full_backup
                .manifest
                .summary
                .db_counts
                .as_ref()
                .unwrap()
                .plus,
            2
        );

        // Verify integrity
        let verification = app
            .verify_backup(&backups_dir, &full_backup.manifest.id)
            .await
            .unwrap();
        assert!(verification.valid);
        assert!(verification.checksum_ok);
        assert!(verification.payload_ok);

        // Mutate live DB: delete PLU 101 and change custom_flag
        app.delete_plu(PluKey::new(1, 101).unwrap()).await.unwrap();
        app.set_app_setting("custom_flag", "false").await.unwrap();
        assert_eq!(app.list_plus().await.unwrap().len(), 1);

        // Selective live restore: restore ONLY catalog (keep custom_flag = "false"!)
        let selective_res = app
            .restore_database_backup(
                &backups_dir,
                &db_path,
                &full_backup.manifest.id,
                DatabaseBackupSelection {
                    catalog: true,
                    scales_and_branches: false,
                    operators: false,
                    settings_and_profiles: false,
                    history_and_reports: false,
                },
                true,
                "0.27.0",
            )
            .await
            .unwrap();

        assert_eq!(selective_res.mode, DatabaseRestoreMode::SelectiveLive);
        assert!(!selective_res.restart_required);
        assert!(selective_res.pre_restore_backup_id.is_some());
        assert_eq!(app.list_plus().await.unwrap().len(), 2);
        assert_eq!(
            app.get_app_setting("custom_flag").await.unwrap().as_deref(),
            Some("false")
        );

        // Full staged restore: should stage pending_restore and require restart
        let full_res = app
            .restore_database_backup(
                &backups_dir,
                &db_path,
                &full_backup.manifest.id,
                DatabaseBackupSelection::all(),
                false,
                "0.27.0",
            )
            .await
            .unwrap();
        assert_eq!(full_res.mode, DatabaseRestoreMode::FullStaged);
        assert!(full_res.restart_required);
        assert!(pending_restore_path(&db_path).exists());

        // Close live DB and drop remaining app handles before simulating next startup
        app.db.checkpoint_and_close().await.unwrap();
        drop(app.sync);
        drop(app.scales);
        let applied = apply_pending_restore(&db_path).unwrap();
        assert!(applied);
        assert!(!pending_restore_path(&db_path).exists());

        let reopened_db = Database::connect(&StorageConfig::new(&db_path))
            .await
            .unwrap();
        let reopened_app = OpenScaleApp::new(reopened_db);
        assert_eq!(
            reopened_app
                .get_app_setting("custom_flag")
                .await
                .unwrap()
                .as_deref(),
            Some("true")
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn corrupted_backup_checksum_is_rejected() {
        let dir = temp_test_dir("corrupt");
        let backups_dir = dir.join("backups");
        let db = Database::connect_in_memory().await.unwrap();
        let app = OpenScaleApp::new(db);

        let entry = app
            .create_database_backup(
                &backups_dir,
                DatabaseBackupSelection::all(),
                BackupTrigger::Manual,
                None,
                "0.27.0",
            )
            .await
            .unwrap();

        // Flip a byte in the payload
        let mut bytes = fs::read(&entry.file_path).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 0xFF;
        fs::write(&entry.file_path, &bytes).unwrap();

        let verification = app
            .verify_backup(&backups_dir, &entry.manifest.id)
            .await
            .unwrap();
        assert!(!verification.valid);
        assert!(!verification.checksum_ok);

        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn retention_pruning_keeps_manual_and_trims_auto_and_pre_restore() {
        let dir = temp_test_dir("prune");
        let backups_dir = dir.join("backups");
        let db = Database::connect_in_memory().await.unwrap();
        let app = OpenScaleApp::new(db);

        // Create 2 manual, 3 auto, 2 pre_restore
        for _ in 0..2 {
            app.create_database_backup(
                &backups_dir,
                DatabaseBackupSelection::all(),
                BackupTrigger::Manual,
                None,
                "0.27.0",
            )
            .await
            .unwrap();
        }
        for _ in 0..3 {
            app.create_database_backup(
                &backups_dir,
                DatabaseBackupSelection::all(),
                BackupTrigger::Auto,
                None,
                "0.27.0",
            )
            .await
            .unwrap();
        }
        for _ in 0..2 {
            app.create_database_backup(
                &backups_dir,
                DatabaseBackupSelection::all(),
                BackupTrigger::PreRestore,
                None,
                "0.27.0",
            )
            .await
            .unwrap();
        }

        let policy = BackupPolicy {
            max_auto_backups: 1,
            max_pre_restore_backups: 1,
            ..BackupPolicy::default()
        };
        let pruned = app.prune_backups(&backups_dir, &policy).await.unwrap();
        assert_eq!(pruned.deleted_auto, 2);
        assert_eq!(pruned.deleted_pre_restore, 1);

        let remaining = app.list_backups(&backups_dir).await.unwrap();
        assert_eq!(remaining.len(), 4); // 2 manual + 1 auto + 1 pre_restore

        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn policy_roundtrip_dir_info_and_scheduled_backup() {
        let dir = temp_test_dir("policy");
        let backups_dir = dir.join("backups");
        let db_path = dir.join("openscale.db");
        let db = Database::connect(&StorageConfig::new(&db_path))
            .await
            .unwrap();
        let app = OpenScaleApp::new(db);

        let default_policy = app.get_backup_policy().await.unwrap();
        assert!(default_policy.auto_backup_enabled);
        assert_eq!(default_policy.interval_hours, 24);

        // Save policy with out-of-range values to verify clamping.
        let saved = app
            .save_backup_policy(BackupPolicy {
                auto_backup_enabled: false,
                interval_hours: 0,
                max_auto_backups: 999,
                max_pre_restore_backups: 0,
                backup_on_startup_if_due: true,
                pre_restore_safety_backup: true,
                default_db_selection: DatabaseBackupSelection::all(),
                last_auto_backup_at: None,
            })
            .await
            .unwrap();
        assert_eq!(saved.interval_hours, 1);
        assert_eq!(saved.max_auto_backups, 100);
        assert_eq!(saved.max_pre_restore_backups, 1);

        // Disabled -> not executed unless forced.
        let skipped = app
            .run_scheduled_backup_if_due(&backups_dir, "0.27.0", false)
            .await
            .unwrap();
        assert!(!skipped.executed);

        // Enable auto backup -> due immediately because last_auto_backup_at is None.
        let mut enabled = saved;
        enabled.auto_backup_enabled = true;
        enabled.interval_hours = 24;
        app.save_backup_policy(enabled).await.unwrap();

        let ran = app
            .run_scheduled_backup_if_due(&backups_dir, "0.27.0", false)
            .await
            .unwrap();
        assert!(ran.executed);
        assert!(ran.backup.is_some());

        // Immediately afterwards -> not due yet.
        let not_due = app
            .run_scheduled_backup_if_due(&backups_dir, "0.27.0", false)
            .await
            .unwrap();
        assert!(!not_due.executed);

        // Forced run executes even when not due.
        let forced = app
            .run_scheduled_backup_if_due(&backups_dir, "0.27.0", true)
            .await
            .unwrap();
        assert!(forced.executed);

        let all = app.list_backups(&backups_dir).await.unwrap();
        assert_eq!(all.len(), 2);

        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn export_import_raw_sqlite_and_delete_backup() {
        let dir = temp_test_dir("import-export");
        let backups_dir = dir.join("backups");
        let db_path = dir.join("openscale.db");
        let db = Database::connect(&StorageConfig::new(&db_path))
            .await
            .unwrap();
        let app = OpenScaleApp::new(db);

        // Empty selection is rejected.
        let empty = DatabaseBackupSelection {
            catalog: false,
            scales_and_branches: false,
            operators: false,
            settings_and_profiles: false,
            history_and_reports: false,
        };
        assert!(
            app.create_database_backup(&backups_dir, empty, BackupTrigger::Manual, None, "0.27.0")
                .await
                .is_err()
        );

        let created = app
            .create_database_backup(
                &backups_dir,
                DatabaseBackupSelection::all(),
                BackupTrigger::Manual,
                Some("  initial note  ".to_string()),
                "0.27.0",
            )
            .await
            .unwrap();
        assert_eq!(created.manifest.note.as_deref(), Some("initial note"));

        let (exported_name, exported_bytes) = app
            .export_backup_bytes(&backups_dir, &created.manifest.id)
            .await
            .unwrap();
        assert_eq!(exported_name, created.file_name);
        assert!(!exported_bytes.is_empty());

        // Delete original and re-import via .osbak bytes.
        assert!(
            app.delete_backup(&backups_dir, &created.manifest.id)
                .await
                .unwrap()
        );
        let reimported = app
            .import_backup_bytes(&backups_dir, &exported_name, &exported_bytes, "0.27.0")
            .await
            .unwrap();
        assert_eq!(reimported.manifest.kind, BackupKind::Database);

        // Import raw SQLite .db bytes fallback.
        let raw_db_bytes = fs::read(&db_path).unwrap();
        let raw_imported = app
            .import_backup_bytes(&backups_dir, "legacy.db", &raw_db_bytes, "0.27.0")
            .await
            .unwrap();
        assert_eq!(raw_imported.manifest.kind, BackupKind::Database);
        assert_eq!(raw_imported.manifest.trigger, BackupTrigger::Manual);

        // Invalid bytes are rejected.
        assert!(
            app.import_backup_bytes(&backups_dir, "junk.bin", b"not a backup", "0.27.0")
                .await
                .is_err()
        );

        // decode_osbak error paths.
        assert!(decode_osbak(b"short").is_err());
        assert!(decode_osbak(b"BADMAGIC1234567890").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn scale_backup_verify_import_and_restore_roundtrip() {
        use async_trait::async_trait;
        use openscale_domain::{Scale, ScaleStatus};
        use openscale_driver::{DriverCapabilities, ScaleDateTime, ScaleDriver, ScaleInfo};
        use std::sync::{Arc, Mutex};

        #[derive(Default)]
        struct BackupMockState {
            plus: Vec<Plu>,
            departments: Vec<Department>,
            tares: Vec<Tare>,
            tax_rates: Vec<TaxRate>,
            stored_texts: Vec<StoredText>,
            barcode_formats: Vec<BarcodeFormat>,
            label_formats: Vec<LabelFormat>,
            operators: Vec<ScaleOperatorRecord>,
        }

        struct BackupMockDriver {
            state: Arc<Mutex<BackupMockState>>,
        }

        #[async_trait]
        impl ScaleDriver for BackupMockDriver {
            fn capabilities(&self) -> DriverCapabilities {
                DriverCapabilities::xs_default()
            }
            async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
                Ok(ScaleInfo {
                    family: ScaleFamily::AveryBerkelXs,
                    model: "XS200".to_string(),
                    serial_number: Some("MOCK-BK".to_string()),
                    firmware_version: "1.0".to_string(),
                    protocol_version: Some("1.0".to_string()),
                    mac_address: None,
                    requires_auth: false,
                })
            }
            async fn disconnect(&mut self) -> Result<(), DriverError> {
                Ok(())
            }
            async fn ping(&mut self) -> Result<(), DriverError> {
                Ok(())
            }
            async fn get_info(&mut self) -> Result<ScaleInfo, DriverError> {
                self.connect().await
            }
            async fn get_datetime(&mut self) -> Result<ScaleDateTime, DriverError> {
                Ok(ScaleDateTime {
                    year: 2026,
                    month: 12,
                    day: 11,
                    hour: 12,
                    minute: 0,
                    second: 0,
                })
            }
            async fn set_datetime(&mut self, _dt: ScaleDateTime) -> Result<(), DriverError> {
                Ok(())
            }
            async fn read_plu(&mut self, _key: PluKey) -> Result<Option<Plu>, DriverError> {
                Ok(None)
            }
            async fn list_plus(
                &mut self,
                _from: Option<PluKey>,
                _to: Option<PluKey>,
            ) -> Result<Vec<Plu>, DriverError> {
                Ok(self.state.lock().unwrap().plus.clone())
            }
            async fn count_plus(&mut self) -> Result<u64, DriverError> {
                Ok(self.state.lock().unwrap().plus.len() as u64)
            }
            async fn upsert_plu(&mut self, plu: &Plu) -> Result<(), DriverError> {
                self.state.lock().unwrap().plus.push(plu.clone());
                Ok(())
            }
            async fn delete_plu(&mut self, _key: PluKey) -> Result<(), DriverError> {
                Ok(())
            }
            async fn change_price(
                &mut self,
                _key: PluKey,
                _price_1: MoneyCents,
                _price_2: Option<MoneyCents>,
                _price_3: Option<MoneyCents>,
            ) -> Result<(), DriverError> {
                Ok(())
            }
            async fn list_departments(&mut self) -> Result<Vec<Department>, DriverError> {
                Ok(self.state.lock().unwrap().departments.clone())
            }
            async fn upsert_department(&mut self, dept: &Department) -> Result<(), DriverError> {
                self.state.lock().unwrap().departments.push(dept.clone());
                Ok(())
            }
            async fn list_tares(&mut self) -> Result<Vec<Tare>, DriverError> {
                Ok(self.state.lock().unwrap().tares.clone())
            }
            async fn upsert_tare(&mut self, tare: &Tare) -> Result<(), DriverError> {
                self.state.lock().unwrap().tares.push(tare.clone());
                Ok(())
            }
            async fn list_tax_rates(&mut self) -> Result<Vec<TaxRate>, DriverError> {
                Ok(self.state.lock().unwrap().tax_rates.clone())
            }
            async fn upsert_tax_rate(&mut self, tax: &TaxRate) -> Result<(), DriverError> {
                self.state.lock().unwrap().tax_rates.push(tax.clone());
                Ok(())
            }
            async fn list_stored_texts(&mut self) -> Result<Vec<StoredText>, DriverError> {
                Ok(self.state.lock().unwrap().stored_texts.clone())
            }
            async fn upsert_stored_text(
                &mut self,
                text: &StoredText,
                _table: u8,
            ) -> Result<(), DriverError> {
                self.state.lock().unwrap().stored_texts.push(text.clone());
                Ok(())
            }
            async fn list_barcode_formats(&mut self) -> Result<Vec<BarcodeFormat>, DriverError> {
                Ok(self.state.lock().unwrap().barcode_formats.clone())
            }
            async fn upsert_barcode_format(
                &mut self,
                fmt: &BarcodeFormat,
            ) -> Result<(), DriverError> {
                self.state.lock().unwrap().barcode_formats.push(fmt.clone());
                Ok(())
            }
            async fn list_label_formats(&mut self) -> Result<Vec<LabelFormat>, DriverError> {
                Ok(self.state.lock().unwrap().label_formats.clone())
            }
            async fn upsert_label_format(&mut self, fmt: &LabelFormat) -> Result<(), DriverError> {
                self.state.lock().unwrap().label_formats.push(fmt.clone());
                Ok(())
            }
            async fn list_operators(&mut self) -> Result<Vec<ScaleOperatorRecord>, DriverError> {
                Ok(self.state.lock().unwrap().operators.clone())
            }
            async fn upsert_operator(
                &mut self,
                op: &ScaleOperatorRecord,
            ) -> Result<(), DriverError> {
                self.state.lock().unwrap().operators.push(op.clone());
                Ok(())
            }
        }

        let dir = temp_test_dir("scale-backup");
        let backups_dir = dir.join("backups");
        let db = Database::connect_in_memory().await.unwrap();
        let app = OpenScaleApp::new(db);
        let meta = SyncMetadata::new(app.store_id);

        let xs_scale = Scale {
            id: new_id(),
            branch_id: None,
            department_id: None,
            group_id: None,
            name: "XS Carniceria".to_string(),
            family: ScaleFamily::AveryBerkelXs,
            model: Some("XS200".to_string()),
            ip_address: "10.0.5.10".to_string(),
            data_port: 3001,
            service_port: Some(1500),
            serial_number: Some("MOCK-BK".to_string()),
            protocol_version: None,
            mac_address: None,
            firmware_version: None,
            status: ScaleStatus::Online,
            last_seen_at: None,
            meta: meta.clone(),
        };
        let xti_scale = Scale {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXti,
            name: "XTi Panaderia".to_string(),
            ip_address: "10.0.5.11".to_string(),
            data_port: 6123,
            ..xs_scale.clone()
        };
        app.scale_repo().upsert(&xs_scale).await.unwrap();
        app.scale_repo().upsert(&xti_scale).await.unwrap();

        let state = Arc::new(Mutex::new(BackupMockState {
            plus: vec![sample_plu(app.store_id, 10, "Arrachera", 25000)],
            departments: vec![Department {
                id: new_id(),
                did: 1,
                name: "Carnes".to_string(),
                media_id: Some("7".to_string()),
                meta: meta.clone(),
            }],
            tares: vec![Tare {
                id: new_id(),
                cid: 1,
                name: "Charola".to_string(),
                weight_grams: 25,
                meta: meta.clone(),
            }],
            tax_rates: vec![TaxRate {
                id: new_id(),
                tax_id: 1,
                name: "IVA".to_string(),
                rate_basis_points: 1600,
                meta: meta.clone(),
            }],
            stored_texts: vec![StoredText {
                id: new_id(),
                category_id: 0,
                text_id: 1,
                title: "Nota".to_string(),
                content: "Fresco".to_string(),
                meta: meta.clone(),
            }],
            barcode_formats: vec![BarcodeFormat {
                id: new_id(),
                family: ScaleFamily::AveryBerkelXs,
                bid: 1,
                name: "EAN13".to_string(),
                definition_json: "{}".to_string(),
                meta: meta.clone(),
            }],
            label_formats: vec![LabelFormat {
                id: new_id(),
                family: ScaleFamily::AveryBerkelXs,
                pfid: 1,
                name: "Std".to_string(),
                width_tenths_mm: 580,
                height_tenths_mm: 400,
                definition_json: "{}".to_string(),
                raw_binary: None,
                raw_xml: None,
                meta: meta.clone(),
            }],
            operators: vec![ScaleOperatorRecord {
                operator_id: 1,
                scale_name: "Ana".to_string(),
                pin: "1234".to_string(),
                security_level: 1,
                training_mode: false,
                logged_on: false,
            }],
        }));
        app.scales
            .register_driver(
                xs_scale.id,
                Box::new(BackupMockDriver {
                    state: Arc::clone(&state),
                }),
            )
            .await;

        let backup = app
            .create_scale_backup(
                &backups_dir,
                xs_scale.id,
                ScaleBackupSelection::default(),
                BackupTrigger::Manual,
                Some("Before maintenance".to_string()),
                "0.27.0",
            )
            .await
            .unwrap();
        assert_eq!(backup.manifest.kind, BackupKind::Scale);

        let verify = app
            .verify_backup(&backups_dir, &backup.manifest.id)
            .await
            .unwrap();
        assert!(verify.valid);

        // Re-import the scale .osbak archive.
        let (fname, bytes) = app
            .export_backup_bytes(&backups_dir, &backup.manifest.id)
            .await
            .unwrap();
        let imported = app
            .import_backup_bytes(&backups_dir, &fname, &bytes, "0.27.0")
            .await
            .unwrap();
        assert_eq!(imported.manifest.kind, BackupKind::Scale);

        // Incompatible family scale is rejected.
        assert!(
            app.restore_scale_backup(
                &backups_dir,
                &backup.manifest.id,
                xti_scale.id,
                ScaleBackupSelection::default_for_restore(),
                false,
                "0.27.0",
            )
            .await
            .is_err()
        );

        // Restore onto compatible XS scale with pre-restore safety backup.
        let restore_res = app
            .restore_scale_backup(
                &backups_dir,
                &backup.manifest.id,
                xs_scale.id,
                ScaleBackupSelection::default_for_restore(),
                true,
                "0.27.0",
            )
            .await
            .unwrap();
        assert!(restore_res.pre_restore_backup_id.is_some());
        assert!(restore_res.total_succeeded >= 8);
        assert_eq!(restore_res.total_failed, 0);

        let _ = fs::remove_dir_all(&dir);
    }
}
