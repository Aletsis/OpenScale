use openscale_app::{
    InstallCheckResult, default_system_data_dir, inspect_installation_with_fallback,
};
use openscale_domain::{CatalogFleetMode, FleetModeSummary};
use openscale_storage::repos::ScaleConfigProfile;
use tauri::State;

use crate::logging::{DEFAULT_LOG_TAIL_LINES, LogInfo, LogReadResult};
use crate::{DesktopState, log_cmd_err};

#[tauri::command]
pub async fn get_install_info(
    state: State<'_, DesktopState>,
) -> Result<InstallCheckResult, String> {
    Ok(state.install_info.clone())
}

#[tauri::command]
pub async fn check_version_transition(
    state: State<'_, DesktopState>,
    candidate_version: String,
) -> Result<InstallCheckResult, String> {
    let sys_dir = default_system_data_dir();
    inspect_installation_with_fallback(&state.data_dir, sys_dir.as_deref(), &candidate_version)
        .map_err(|e| {
            log_cmd_err(
                "check_version_transition",
                &format!("candidate_version={candidate_version}"),
                e,
            )
        })
}

#[tauri::command]
pub async fn get_fleet_mode_summary(
    state: State<'_, DesktopState>,
) -> Result<FleetModeSummary, String> {
    state
        .app
        .get_fleet_mode_summary()
        .await
        .map_err(|e| log_cmd_err("get_fleet_mode_summary", "", e))
}

#[tauri::command]
pub async fn set_initial_fleet_mode(
    state: State<'_, DesktopState>,
    mode: CatalogFleetMode,
) -> Result<FleetModeSummary, String> {
    state
        .app
        .set_initial_fleet_mode(mode)
        .await
        .map_err(|e| log_cmd_err("set_initial_fleet_mode", &format!("mode={mode:?}"), e))
}

#[tauri::command]
pub async fn get_app_setting(
    state: State<'_, DesktopState>,
    key: String,
) -> Result<Option<String>, String> {
    state
        .app
        .get_app_setting(&key)
        .await
        .map_err(|e| log_cmd_err("get_app_setting", &format!("key={key}"), e))
}

#[tauri::command]
pub async fn set_app_setting(
    state: State<'_, DesktopState>,
    key: String,
    value_json: String,
) -> Result<(), String> {
    state
        .app
        .set_app_setting(&key, &value_json)
        .await
        .map_err(|e| log_cmd_err("set_app_setting", &format!("key={key}"), e))
}

#[tauri::command]
pub async fn get_scale_config_profile(
    state: State<'_, DesktopState>,
    scope: String,
    target_id: String,
    family: String,
) -> Result<Option<ScaleConfigProfile>, String> {
    let ctx = format!("scope={scope} target_id={target_id} family={family}");
    state
        .app
        .get_scale_config_profile(&scope, &target_id, &family)
        .await
        .map_err(|e| log_cmd_err("get_scale_config_profile", &ctx, e))
}

#[tauri::command]
pub async fn list_scale_config_profiles(
    state: State<'_, DesktopState>,
    family: Option<String>,
) -> Result<Vec<ScaleConfigProfile>, String> {
    let ctx = format!("family={family:?}");
    state
        .app
        .list_scale_config_profiles(family.as_deref())
        .await
        .map_err(|e| log_cmd_err("list_scale_config_profiles", &ctx, e))
}

#[tauri::command]
pub async fn save_scale_config_profile(
    state: State<'_, DesktopState>,
    profile: ScaleConfigProfile,
) -> Result<ScaleConfigProfile, String> {
    let ctx = format!(
        "id={} scope={} target_id={}",
        profile.id, profile.scope, profile.target_id
    );
    state
        .app
        .save_scale_config_profile(profile)
        .await
        .map_err(|e| log_cmd_err("save_scale_config_profile", &ctx, e))
}

#[tauri::command]
pub async fn delete_scale_config_profile(
    state: State<'_, DesktopState>,
    scope: String,
    target_id: String,
    family: String,
) -> Result<bool, String> {
    let ctx = format!("scope={scope} target_id={target_id} family={family}");
    state
        .app
        .delete_scale_config_profile(&scope, &target_id, &family)
        .await
        .map_err(|e| log_cmd_err("delete_scale_config_profile", &ctx, e))
}

#[tauri::command]
pub async fn log_frontend_event(
    state: State<'_, DesktopState>,
    level: String,
    source: String,
    message: String,
    stack: Option<String>,
    context: Option<String>,
) -> Result<(), String> {
    state.logger.log_frontend(
        &level,
        &source,
        &message,
        stack.as_deref(),
        context.as_deref(),
    );
    Ok(())
}

#[tauri::command]
pub async fn get_log_info(state: State<'_, DesktopState>) -> Result<LogInfo, String> {
    state.logger.info()
}

#[tauri::command]
pub async fn read_log_entries(
    state: State<'_, DesktopState>,
    file_name: Option<String>,
    max_lines: Option<usize>,
    level_filter: Option<String>,
) -> Result<LogReadResult, String> {
    state.logger.read_entries(
        file_name.as_deref(),
        max_lines.unwrap_or(DEFAULT_LOG_TAIL_LINES),
        level_filter.as_deref(),
    )
}

#[tauri::command]
pub async fn open_logs_dir(state: State<'_, DesktopState>) -> Result<(), String> {
    let dir = state.logger.log_dir().to_path_buf();
    #[cfg(target_os = "windows")]
    let spawn_res = std::process::Command::new("explorer").arg(&dir).spawn();
    #[cfg(target_os = "macos")]
    let spawn_res = std::process::Command::new("open").arg(&dir).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawn_res = std::process::Command::new("xdg-open").arg(&dir).spawn();

    spawn_res
        .map(|_| ())
        .map_err(|e| log_cmd_err("open_logs_dir", &format!("dir={}", dir.display()), e))
}

#[tauri::command]
pub async fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err("Only https:// URLs are allowed".to_string());
    }
    #[cfg(target_os = "windows")]
    let spawn_res = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", trimmed])
        .spawn();
    #[cfg(target_os = "macos")]
    let spawn_res = std::process::Command::new("open").arg(trimmed).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawn_res = std::process::Command::new("xdg-open").arg(trimmed).spawn();

    spawn_res
        .map(|_| ())
        .map_err(|e| log_cmd_err("open_external_url", &format!("url={trimmed}"), e))
}
