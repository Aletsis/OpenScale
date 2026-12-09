//! Cross-platform installation metadata, SemVer comparison, and transition history.

use std::cmp::Ordering;
use std::fmt;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Current schema version for `install-manifest.json`.
pub const INSTALL_MANIFEST_SCHEMA_VERSION: u32 = 1;
/// Filename for the cross-OS installation manifest stored in the app data directory.
pub const INSTALL_MANIFEST_FILENAME: &str = "install-manifest.json";
/// Filename for the SQLite database used to detect legacy pre-manifest installations.
pub const LEGACY_DB_FILENAME: &str = "openscale.db";
/// Application product name recorded in the manifest.
pub const PRODUCT_NAME: &str = "OpenScale";
/// Reverse-DNS application identifier matching `tauri.conf.json`.
pub const APP_IDENTIFIER: &str = "org.openscale.desktop";
/// Maximum number of install transition events retained in manifest history.
pub const MAX_INSTALL_HISTORY: usize = 50;

#[derive(Debug, Error)]
/// Failures while parsing versions or reading/writing installation metadata.
pub enum InstallError {
    #[error("invalid semantic version '{0}'")]
    InvalidVersion(String),
    #[error("I/O error accessing installation metadata: {0}")]
    Io(#[from] std::io::Error),
    #[error("failed to parse installation manifest JSON: {0}")]
    Json(#[from] serde_json::Error),
}

/// A parsed Semantic Version (SemVer 2.0.0) supporting optional leading `v`,
/// pre-release identifiers (`-alpha.1`), and build metadata (`+build.123`).
#[derive(Debug, Clone, Eq)]
pub struct AppVersion {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub prerelease: Vec<PrereleaseId>,
    pub build: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
/// A numeric or alphanumeric identifier in a semantic-version prerelease.
pub enum PrereleaseId {
    Numeric(u64),
    AlphaNumeric(String),
}

impl Ord for PrereleaseId {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (Self::Numeric(a), Self::Numeric(b)) => a.cmp(b),
            // SemVer 2.0.0 §11.4.3: Numeric identifiers always have lower precedence than non-numeric.
            (Self::Numeric(_), Self::AlphaNumeric(_)) => Ordering::Less,
            (Self::AlphaNumeric(_), Self::Numeric(_)) => Ordering::Greater,
            (Self::AlphaNumeric(a), Self::AlphaNumeric(b)) => a.cmp(b),
        }
    }
}

impl PartialOrd for PrereleaseId {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl PartialEq for AppVersion {
    fn eq(&self, other: &Self) -> bool {
        // SemVer 2.0.0 §10: Build metadata MUST be ignored when determining version precedence.
        self.major == other.major
            && self.minor == other.minor
            && self.patch == other.patch
            && self.prerelease == other.prerelease
    }
}

impl Ord for AppVersion {
    fn cmp(&self, other: &Self) -> Ordering {
        self.major
            .cmp(&other.major)
            .then_with(|| self.minor.cmp(&other.minor))
            .then_with(|| self.patch.cmp(&other.patch))
            .then_with(
                || match (self.prerelease.is_empty(), other.prerelease.is_empty()) {
                    // SemVer 2.0.0 §11.3: Normal version has higher precedence than a pre-release version.
                    (true, true) => Ordering::Equal,
                    (true, false) => Ordering::Greater,
                    (false, true) => Ordering::Less,
                    (false, false) => self.prerelease.cmp(&other.prerelease),
                },
            )
    }
}

impl PartialOrd for AppVersion {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl fmt::Display for AppVersion {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)?;
        if !self.prerelease.is_empty() {
            f.write_str("-")?;
            for (idx, id) in self.prerelease.iter().enumerate() {
                if idx > 0 {
                    f.write_str(".")?;
                }
                match id {
                    PrereleaseId::Numeric(n) => write!(f, "{n}")?,
                    PrereleaseId::AlphaNumeric(s) => f.write_str(s)?,
                }
            }
        }
        if let Some(build) = &self.build {
            write!(f, "+{build}")?;
        }
        Ok(())
    }
}

impl AppVersion {
    /// Parses a SemVer string such as `"0.7.0"`, `"v1.2.3-rc.1+sha.abc"`.
    pub fn parse(raw: &str) -> Result<Self, InstallError> {
        let trimmed = raw.trim();
        let without_v = trimmed.strip_prefix('v').unwrap_or(trimmed);
        if without_v.is_empty() {
            return Err(InstallError::InvalidVersion(raw.to_string()));
        }

        let (before_build, build) = match without_v.split_once('+') {
            Some((left, b)) => {
                if b.is_empty() {
                    return Err(InstallError::InvalidVersion(raw.to_string()));
                }
                (left, Some(b.to_string()))
            }
            None => (without_v, None),
        };

        let (core, pre_raw) = match before_build.split_once('-') {
            Some((left, pre)) => {
                if pre.is_empty() {
                    return Err(InstallError::InvalidVersion(raw.to_string()));
                }
                (left, Some(pre))
            }
            None => (before_build, None),
        };

        let parts: Vec<&str> = core.split('.').collect();
        if parts.len() != 3 {
            return Err(InstallError::InvalidVersion(raw.to_string()));
        }

        let major = parts[0]
            .parse::<u64>()
            .map_err(|_| InstallError::InvalidVersion(raw.to_string()))?;
        let minor = parts[1]
            .parse::<u64>()
            .map_err(|_| InstallError::InvalidVersion(raw.to_string()))?;
        let patch = parts[2]
            .parse::<u64>()
            .map_err(|_| InstallError::InvalidVersion(raw.to_string()))?;

        let mut prerelease = Vec::new();
        if let Some(pre) = pre_raw {
            for token in pre.split('.') {
                if token.is_empty() {
                    return Err(InstallError::InvalidVersion(raw.to_string()));
                }
                if token.chars().all(|c| c.is_ascii_digit()) {
                    let num = token
                        .parse::<u64>()
                        .map_err(|_| InstallError::InvalidVersion(raw.to_string()))?;
                    prerelease.push(PrereleaseId::Numeric(num));
                } else {
                    prerelease.push(PrereleaseId::AlphaNumeric(token.to_string()));
                }
            }
        }

        Ok(Self {
            major,
            minor,
            patch,
            prerelease,
            build,
        })
    }
}

/// Classification of an installation transition between an existing installation (if any)
/// and a candidate version being installed or launched.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallKind {
    /// No prior installation or database was detected on this machine.
    FreshInstall,
    /// No manifest existed, but an existing `openscale.db` was found (upgrading from a legacy build).
    LegacyUpgrade,
    /// Candidate version is strictly newer than the installed version.
    Upgrade,
    /// Candidate version equals the installed version (reinstall or repair).
    ReinstallOrRepair,
    /// Candidate version is strictly older than the installed version.
    Downgrade,
}

impl InstallKind {
    /// Returns the stable snake-case value used by installers and telemetry.
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::FreshInstall => "fresh_install",
            Self::LegacyUpgrade => "legacy_upgrade",
            Self::Upgrade => "upgrade",
            Self::ReinstallOrRepair => "reinstall_or_repair",
            Self::Downgrade => "downgrade",
        }
    }
}

/// A single recorded installation or version transition event.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstallHistoryEntry {
    pub from_version: Option<String>,
    pub to_version: String,
    pub kind: InstallKind,
    pub source: String,
    pub timestamp: String,
}

/// Cross-OS installation manifest persisted in `<app_data_dir>/install-manifest.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstallManifest {
    pub schema_version: u32,
    pub product_name: String,
    pub identifier: String,
    pub installed_version: String,
    pub previous_version: Option<String>,
    pub last_install_kind: InstallKind,
    pub os: String,
    pub arch: String,
    pub install_path: Option<String>,
    pub installed_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub history: Vec<InstallHistoryEntry>,
}

/// Result returned when inspecting or recording an installation transition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstallCheckResult {
    pub installed_version: Option<String>,
    pub candidate_version: String,
    pub kind: InstallKind,
    pub has_existing_database: bool,
    pub data_dir: String,
    pub manifest_path: String,
    pub os: String,
    pub arch: String,
    pub manifest: Option<InstallManifest>,
}

/// Classifies the relationship between an optional currently installed version and a candidate version.
pub fn classify_version_transition(
    installed: Option<&AppVersion>,
    candidate: &AppVersion,
    has_existing_db: bool,
) -> InstallKind {
    match installed {
        None => {
            if has_existing_db {
                InstallKind::LegacyUpgrade
            } else {
                InstallKind::FreshInstall
            }
        }
        Some(prev) => match candidate.cmp(prev) {
            Ordering::Greater => InstallKind::Upgrade,
            Ordering::Equal => InstallKind::ReinstallOrRepair,
            Ordering::Less => InstallKind::Downgrade,
        },
    }
}

/// Resolves the default cross-OS user application data directory matching Tauri's `app_local_data_dir()`.
///
/// Respects the `OPENSCALE_DATA_DIR` environment variable if set.
pub fn default_user_data_dir() -> Option<PathBuf> {
    if let Ok(override_dir) = std::env::var("OPENSCALE_DATA_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }

    #[cfg(target_os = "windows")]
    {
        std::env::var_os("LOCALAPPDATA").map(|base| PathBuf::from(base).join(APP_IDENTIFIER))
    }

    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(|home| {
            PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join(APP_IDENTIFIER)
        })
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME") {
            let path = PathBuf::from(xdg);
            if !path.as_os_str().is_empty() {
                return Some(path.join(APP_IDENTIFIER));
            }
        }
        std::env::var_os("HOME").map(|home| {
            PathBuf::from(home)
                .join(".local")
                .join("share")
                .join(APP_IDENTIFIER)
        })
    }
}

/// Resolves the optional OS-level system-wide state directory written by privileged installers
/// (e.g. `.deb`, `.rpm`, MSI per-machine, or macOS `/Library/Application Support`).
pub fn default_system_data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("PROGRAMDATA").map(|base| PathBuf::from(base).join(APP_IDENTIFIER))
    }

    #[cfg(target_os = "macos")]
    {
        Some(
            PathBuf::from("/Library")
                .join("Application Support")
                .join(APP_IDENTIFIER),
        )
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Some(PathBuf::from("/var/lib/openscale"))
    }
}

/// Attempts to read and parse `install-manifest.json` from `dir`.
/// Returns `Ok(None)` if the file does not exist.
pub fn read_manifest(dir: &Path) -> Result<Option<InstallManifest>, InstallError> {
    let path = dir.join(INSTALL_MANIFEST_FILENAME);
    if !path.exists() {
        return Ok(None);
    }
    let raw = std::fs::read_to_string(&path)?;
    let manifest: InstallManifest = serde_json::from_str(&raw)?;
    Ok(Some(manifest))
}

/// Inspects an installation directory (and optional system-wide fallback directory)
/// to determine what kind of transition installing `candidate_version` represents.
pub fn inspect_installation_with_fallback(
    user_data_dir: &Path,
    system_data_dir: Option<&Path>,
    candidate_version: &str,
) -> Result<InstallCheckResult, InstallError> {
    let candidate = AppVersion::parse(candidate_version)?;
    let manifest_path = user_data_dir.join(INSTALL_MANIFEST_FILENAME);
    let has_existing_database = user_data_dir.join(LEGACY_DB_FILENAME).exists();

    let user_manifest = match read_manifest(user_data_dir) {
        Ok(m) => m,
        Err(err) => {
            tracing::warn!(
                target: "openscale_app::install",
                path = %manifest_path.display(),
                error = %err,
                "Ignoring unreadable user install manifest"
            );
            None
        }
    };

    let manifest = match user_manifest {
        Some(m) => Some(m),
        None => system_data_dir.and_then(|sys_dir| read_manifest(sys_dir).ok().flatten()),
    };

    let installed_parsed = manifest
        .as_ref()
        .and_then(|m| AppVersion::parse(&m.installed_version).ok());

    let kind =
        classify_version_transition(installed_parsed.as_ref(), &candidate, has_existing_database);

    Ok(InstallCheckResult {
        installed_version: manifest.as_ref().map(|m| m.installed_version.clone()),
        candidate_version: candidate.to_string(),
        kind,
        has_existing_database,
        data_dir: user_data_dir.display().to_string(),
        manifest_path: manifest_path.display().to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        manifest,
    })
}

/// Convenience wrapper around [`inspect_installation_with_fallback`] without a system fallback.
pub fn inspect_installation(
    data_dir: &Path,
    candidate_version: &str,
) -> Result<InstallCheckResult, InstallError> {
    inspect_installation_with_fallback(data_dir, None, candidate_version)
}

/// Inspects the current installation state and atomically updates `install-manifest.json`
/// in `user_data_dir` to record `candidate_version`.
pub fn record_installation_with_fallback(
    user_data_dir: &Path,
    system_data_dir: Option<&Path>,
    candidate_version: &str,
    install_path: Option<String>,
    source: &str,
) -> Result<InstallCheckResult, InstallError> {
    let mut check =
        inspect_installation_with_fallback(user_data_dir, system_data_dir, candidate_version)?;

    std::fs::create_dir_all(user_data_dir)?;
    let now = Utc::now().to_rfc3339();

    let (installed_at, mut history, previous_version) = match &check.manifest {
        Some(prev) => (
            prev.installed_at.clone(),
            prev.history.clone(),
            Some(prev.installed_version.clone()),
        ),
        None => (now.clone(), Vec::new(), None),
    };

    // Always append to history on first record, version change, or explicit installer run.
    let should_append_history = history.is_empty()
        || check.kind != InstallKind::ReinstallOrRepair
        || source != "app_startup";

    if should_append_history {
        history.push(InstallHistoryEntry {
            from_version: previous_version.clone(),
            to_version: check.candidate_version.clone(),
            kind: check.kind,
            source: source.to_string(),
            timestamp: now.clone(),
        });
        if history.len() > MAX_INSTALL_HISTORY {
            let overflow = history.len() - MAX_INSTALL_HISTORY;
            history.drain(0..overflow);
        }
    }

    let updated_manifest = InstallManifest {
        schema_version: INSTALL_MANIFEST_SCHEMA_VERSION,
        product_name: PRODUCT_NAME.to_string(),
        identifier: APP_IDENTIFIER.to_string(),
        installed_version: check.candidate_version.clone(),
        previous_version: if check.kind == InstallKind::ReinstallOrRepair {
            check
                .manifest
                .as_ref()
                .and_then(|m| m.previous_version.clone())
        } else {
            previous_version
        },
        last_install_kind: check.kind,
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        install_path: install_path
            .or_else(|| check.manifest.as_ref().and_then(|m| m.install_path.clone())),
        installed_at,
        updated_at: now,
        history,
    };

    let manifest_path = user_data_dir.join(INSTALL_MANIFEST_FILENAME);
    let tmp_path = user_data_dir.join(format!("{INSTALL_MANIFEST_FILENAME}.tmp"));
    let serialized = serde_json::to_string_pretty(&updated_manifest)?;
    std::fs::write(&tmp_path, serialized)?;
    std::fs::rename(&tmp_path, &manifest_path)?;

    check.manifest = Some(updated_manifest);
    Ok(check)
}

/// Convenience wrapper around [`record_installation_with_fallback`] without a system fallback.
pub fn record_installation(
    data_dir: &Path,
    candidate_version: &str,
    install_path: Option<String>,
    source: &str,
) -> Result<InstallCheckResult, InstallError> {
    record_installation_with_fallback(data_dir, None, candidate_version, install_path, source)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("openscale_install_test_{name}_{nanos}"));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn semver_parsing_and_ordering() {
        let v060 = AppVersion::parse("0.6.0").unwrap();
        let v070_alpha = AppVersion::parse("v0.7.0-alpha.1").unwrap();
        let v070_alpha2 = AppVersion::parse("0.7.0-alpha.2").unwrap();
        let v070_beta = AppVersion::parse("0.7.0-beta.1").unwrap();
        let v070 = AppVersion::parse("0.7.0").unwrap();
        let v070_build = AppVersion::parse("0.7.0+20261205").unwrap();
        let v071 = AppVersion::parse("0.7.1").unwrap();
        let v100 = AppVersion::parse("1.0.0").unwrap();

        assert!(v060 < v070_alpha);
        assert!(v070_alpha < v070_alpha2);
        assert!(v070_alpha2 < v070_beta);
        assert!(v070_beta < v070);
        assert_eq!(v070, v070_build);
        assert!(v070 < v071);
        assert!(v071 < v100);
        assert_eq!(v070_alpha.to_string(), "0.7.0-alpha.1");
        assert_eq!(v070_build.to_string(), "0.7.0+20261205");

        // Numeric prerelease < alphanumeric prerelease
        let v_num = AppVersion::parse("1.0.0-1").unwrap();
        let v_alpha = AppVersion::parse("1.0.0-alpha").unwrap();
        assert!(v_num < v_alpha);
    }

    #[test]
    fn semver_rejects_invalid_inputs() {
        for bad in [
            "",
            "1.0",
            "1.0.0.0",
            "a.b.c",
            "1.0.0-",
            "1.0.0+",
            "1.0.0-a..b",
        ] {
            assert!(AppVersion::parse(bad).is_err(), "expected error for {bad}");
        }
    }

    #[test]
    fn classifies_all_install_transitions() {
        let v070 = AppVersion::parse("0.7.0").unwrap();
        let v080 = AppVersion::parse("0.8.0").unwrap();
        let v060 = AppVersion::parse("0.6.0").unwrap();

        assert_eq!(
            classify_version_transition(None, &v070, false),
            InstallKind::FreshInstall
        );
        assert_eq!(
            classify_version_transition(None, &v070, true),
            InstallKind::LegacyUpgrade
        );
        assert_eq!(
            classify_version_transition(Some(&v070), &v080, true),
            InstallKind::Upgrade
        );
        assert_eq!(
            classify_version_transition(Some(&v070), &v070, true),
            InstallKind::ReinstallOrRepair
        );
        assert_eq!(
            classify_version_transition(Some(&v070), &v060, true),
            InstallKind::Downgrade
        );
    }

    #[test]
    fn inspect_and_record_lifecycle() {
        let dir = temp_dir("lifecycle");

        // 1. Fresh install
        let check1 = inspect_installation(&dir, "0.7.0").unwrap();
        assert_eq!(check1.kind, InstallKind::FreshInstall);
        assert!(check1.installed_version.is_none());

        let rec1 = record_installation(
            &dir,
            "0.7.0",
            Some("/usr/bin/openscale".into()),
            "app_startup",
        )
        .unwrap();
        assert_eq!(rec1.kind, InstallKind::FreshInstall);
        assert_eq!(rec1.manifest.as_ref().unwrap().history.len(), 1);

        // 2. Reinstall / Repair (same version)
        let check2 = inspect_installation(&dir, "0.7.0").unwrap();
        assert_eq!(check2.kind, InstallKind::ReinstallOrRepair);
        assert_eq!(check2.installed_version.as_deref(), Some("0.7.0"));

        let rec2 = record_installation(&dir, "0.7.0", None, "installer_nsis").unwrap();
        assert_eq!(rec2.kind, InstallKind::ReinstallOrRepair);
        assert_eq!(rec2.manifest.as_ref().unwrap().history.len(), 2);

        // 3. Upgrade (higher version)
        let rec3 = record_installation(&dir, "0.8.0", None, "app_startup").unwrap();
        assert_eq!(rec3.kind, InstallKind::Upgrade);
        assert_eq!(rec3.installed_version.as_deref(), Some("0.7.0"));
        assert_eq!(
            rec3.manifest.as_ref().unwrap().previous_version.as_deref(),
            Some("0.7.0")
        );
        assert_eq!(rec3.manifest.as_ref().unwrap().history.len(), 3);

        // 4. Downgrade (lower version)
        let rec4 = record_installation(&dir, "0.6.5", None, "installer_deb").unwrap();
        assert_eq!(rec4.kind, InstallKind::Downgrade);
        assert_eq!(rec4.installed_version.as_deref(), Some("0.8.0"));
        assert_eq!(rec4.manifest.as_ref().unwrap().installed_version, "0.6.5");
        assert_eq!(rec4.manifest.as_ref().unwrap().history.len(), 4);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn detects_legacy_database_without_manifest() {
        let dir = temp_dir("legacy");
        std::fs::write(dir.join(LEGACY_DB_FILENAME), b"sqlite-placeholder").unwrap();

        let check = inspect_installation(&dir, "0.7.0").unwrap();
        assert_eq!(check.kind, InstallKind::LegacyUpgrade);
        assert!(check.has_existing_database);
        assert!(check.installed_version.is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn falls_back_to_system_manifest_when_user_manifest_absent() {
        let user_dir = temp_dir("sys_user");
        let sys_dir = temp_dir("sys_root");

        record_installation(
            &sys_dir,
            "0.6.0",
            Some("/usr/bin/openscale".into()),
            "installer_deb",
        )
        .unwrap();

        let check = inspect_installation_with_fallback(&user_dir, Some(&sys_dir), "0.7.0").unwrap();
        assert_eq!(check.kind, InstallKind::Upgrade);
        assert_eq!(check.installed_version.as_deref(), Some("0.6.0"));

        let _ = std::fs::remove_dir_all(&user_dir);
        let _ = std::fs::remove_dir_all(&sys_dir);
    }

    #[test]
    fn handles_corrupt_manifest_gracefully() {
        let dir = temp_dir("corrupt");
        std::fs::write(dir.join(INSTALL_MANIFEST_FILENAME), b"{not valid json").unwrap();

        let check = inspect_installation(&dir, "0.7.0").unwrap();
        assert_eq!(check.kind, InstallKind::FreshInstall);
        assert!(check.manifest.is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
