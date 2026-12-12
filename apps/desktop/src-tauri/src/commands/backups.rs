use std::path::PathBuf;

use openscale_app::{
    BACKUPS_DIR_NAME, BackupEntry, BackupPolicy, BackupTrigger, BackupVerificationResult,
    DatabaseBackupSelection, DatabaseRestoreResult, ScaleBackupSelection, ScaleRestoreResult,
    ScheduledBackupResult,
};
use openscale_storage::pending_restore_path;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::{DesktopState, log_cmd_err};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupsDirInfo {
    pub path: String,
    pub pending_restore: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportedBackupPayload {
    pub file_name: String,
    pub base64_data: String,
}

fn backups_dir_for(state: &DesktopState) -> PathBuf {
    state.data_dir.join(BACKUPS_DIR_NAME)
}

fn db_path_for(state: &DesktopState) -> PathBuf {
    state.data_dir.join("openscale.db")
}

#[tauri::command]
pub async fn get_backups_dir_info(
    state: State<'_, DesktopState>,
) -> Result<BackupsDirInfo, String> {
    let dir = backups_dir_for(&state);
    if let Err(err) = std::fs::create_dir_all(&dir) {
        return Err(log_cmd_err(
            "get_backups_dir_info",
            &format!("dir={}", dir.display()),
            err,
        ));
    }
    let pending = pending_restore_path(&db_path_for(&state)).exists();
    Ok(BackupsDirInfo {
        path: dir.display().to_string(),
        pending_restore: pending,
    })
}

#[tauri::command]
pub async fn open_backups_dir(state: State<'_, DesktopState>) -> Result<(), String> {
    let dir = backups_dir_for(&state);
    if let Err(err) = std::fs::create_dir_all(&dir) {
        return Err(log_cmd_err(
            "open_backups_dir",
            &format!("dir={}", dir.display()),
            err,
        ));
    }
    #[cfg(target_os = "windows")]
    let spawn_res = std::process::Command::new("explorer").arg(&dir).spawn();
    #[cfg(target_os = "macos")]
    let spawn_res = std::process::Command::new("open").arg(&dir).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawn_res = std::process::Command::new("xdg-open").arg(&dir).spawn();

    spawn_res
        .map(|_| ())
        .map_err(|e| log_cmd_err("open_backups_dir", &format!("dir={}", dir.display()), e))
}

#[tauri::command]
pub async fn get_backup_policy(state: State<'_, DesktopState>) -> Result<BackupPolicy, String> {
    state
        .app
        .get_backup_policy()
        .await
        .map_err(|e| log_cmd_err("get_backup_policy", "", e))
}

#[tauri::command]
pub async fn save_backup_policy(
    state: State<'_, DesktopState>,
    policy: BackupPolicy,
) -> Result<BackupPolicy, String> {
    state
        .app
        .save_backup_policy(policy)
        .await
        .map_err(|e| log_cmd_err("save_backup_policy", "", e))
}

#[tauri::command]
pub async fn list_backups(state: State<'_, DesktopState>) -> Result<Vec<BackupEntry>, String> {
    let dir = backups_dir_for(&state);
    state
        .app
        .list_backups(&dir)
        .await
        .map_err(|e| log_cmd_err("list_backups", "", e))
}

#[tauri::command]
pub async fn create_database_backup(
    state: State<'_, DesktopState>,
    selection: DatabaseBackupSelection,
    note: Option<String>,
) -> Result<BackupEntry, String> {
    let dir = backups_dir_for(&state);
    state
        .app
        .create_database_backup(
            &dir,
            selection,
            BackupTrigger::Manual,
            note,
            env!("CARGO_PKG_VERSION"),
        )
        .await
        .map_err(|e| log_cmd_err("create_database_backup", "", e))
}

#[tauri::command]
pub async fn create_scale_backup(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    selection: ScaleBackupSelection,
    note: Option<String>,
) -> Result<BackupEntry, String> {
    let dir = backups_dir_for(&state);
    let ctx = format!("scale_id={scale_id}");
    state
        .app
        .create_scale_backup(
            &dir,
            scale_id,
            selection,
            BackupTrigger::Manual,
            note,
            env!("CARGO_PKG_VERSION"),
        )
        .await
        .map_err(|e| log_cmd_err("create_scale_backup", &ctx, e))
}

#[tauri::command]
pub async fn verify_backup(
    state: State<'_, DesktopState>,
    backup_id: String,
) -> Result<BackupVerificationResult, String> {
    let dir = backups_dir_for(&state);
    state
        .app
        .verify_backup(&dir, &backup_id)
        .await
        .map_err(|e| log_cmd_err("verify_backup", &format!("backup_id={backup_id}"), e))
}

#[tauri::command]
pub async fn delete_backup(
    state: State<'_, DesktopState>,
    backup_id: String,
) -> Result<bool, String> {
    let dir = backups_dir_for(&state);
    state
        .app
        .delete_backup(&dir, &backup_id)
        .await
        .map_err(|e| log_cmd_err("delete_backup", &format!("backup_id={backup_id}"), e))
}

#[tauri::command]
pub async fn export_backup(
    state: State<'_, DesktopState>,
    backup_id: String,
) -> Result<ExportedBackupPayload, String> {
    let dir = backups_dir_for(&state);
    let (file_name, bytes) = state
        .app
        .export_backup_bytes(&dir, &backup_id)
        .await
        .map_err(|e| log_cmd_err("export_backup", &format!("backup_id={backup_id}"), e))?;
    Ok(ExportedBackupPayload {
        file_name,
        base64_data: base64_encode(&bytes),
    })
}

#[tauri::command]
pub async fn import_backup(
    state: State<'_, DesktopState>,
    file_name: String,
    base64_data: String,
) -> Result<BackupEntry, String> {
    let dir = backups_dir_for(&state);
    let bytes = base64_decode(&base64_data)
        .map_err(|msg| format!("Failed to decode backup file data: {msg}"))?;
    state
        .app
        .import_backup_bytes(&dir, &file_name, &bytes, env!("CARGO_PKG_VERSION"))
        .await
        .map_err(|e| log_cmd_err("import_backup", &format!("file_name={file_name}"), e))
}

#[tauri::command]
pub async fn restore_database_backup(
    state: State<'_, DesktopState>,
    backup_id: String,
    selection: DatabaseBackupSelection,
    create_safety_backup: bool,
) -> Result<DatabaseRestoreResult, String> {
    let dir = backups_dir_for(&state);
    let db_path = db_path_for(&state);
    let ctx = format!("backup_id={backup_id} safety={create_safety_backup}");
    state
        .app
        .restore_database_backup(
            &dir,
            &db_path,
            &backup_id,
            selection,
            create_safety_backup,
            env!("CARGO_PKG_VERSION"),
        )
        .await
        .map_err(|e| log_cmd_err("restore_database_backup", &ctx, e))
}

#[tauri::command]
pub async fn restore_scale_backup(
    state: State<'_, DesktopState>,
    backup_id: String,
    target_scale_id: Uuid,
    selection: ScaleBackupSelection,
    create_safety_backup: bool,
) -> Result<ScaleRestoreResult, String> {
    let dir = backups_dir_for(&state);
    let ctx = format!(
        "backup_id={backup_id} target_scale_id={target_scale_id} safety={create_safety_backup}"
    );
    state
        .app
        .restore_scale_backup(
            &dir,
            &backup_id,
            target_scale_id,
            selection,
            create_safety_backup,
            env!("CARGO_PKG_VERSION"),
        )
        .await
        .map_err(|e| log_cmd_err("restore_scale_backup", &ctx, e))
}

#[tauri::command]
pub async fn run_scheduled_backup_check(
    state: State<'_, DesktopState>,
    force: bool,
) -> Result<ScheduledBackupResult, String> {
    let dir = backups_dir_for(&state);
    state
        .app
        .run_scheduled_backup_if_due(&dir, env!("CARGO_PKG_VERSION"), force)
        .await
        .map_err(|e| log_cmd_err("run_scheduled_backup_check", &format!("force={force}"), e))
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    tracing::info!(
        target: "openscale_desktop::backup",
        "Restarting OpenScale to apply staged database restore"
    );
    app.restart();
}

const B64_ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = if chunk.len() > 1 {
            u32::from(chunk[1])
        } else {
            0
        };
        let b2 = if chunk.len() > 2 {
            u32::from(chunk[2])
        } else {
            0
        };
        let n = (b0 << 16) | (b1 << 8) | b2;

        out.push(B64_ALPHABET[((n >> 18) & 0x3F) as usize] as char);
        out.push(B64_ALPHABET[((n >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(B64_ALPHABET[((n >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(B64_ALPHABET[(n & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn base64_val(byte: u8) -> Option<u8> {
    match byte {
        b'A'..=b'Z' => Some(byte - b'A'),
        b'a'..=b'z' => Some(byte - b'a' + 26),
        b'0'..=b'9' => Some(byte - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

fn base64_decode(input: &str) -> Result<Vec<u8>, &'static str> {
    let cleaned: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if !cleaned.len().is_multiple_of(4) {
        return Err("invalid base64 length");
    }
    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    for chunk in cleaned.as_chunks::<4>().0 {
        let v0 = base64_val(chunk[0]).ok_or("invalid base64 character")?;
        let v1 = base64_val(chunk[1]).ok_or("invalid base64 character")?;
        out.push((v0 << 2) | (v1 >> 4));
        if chunk[2] != b'=' {
            let v2 = base64_val(chunk[2]).ok_or("invalid base64 character")?;
            out.push((v1 << 4) | (v2 >> 2));
            if chunk[3] != b'=' {
                let v3 = base64_val(chunk[3]).ok_or("invalid base64 character")?;
                out.push((v2 << 6) | v3);
            }
        }
    }
    Ok(out)
}
