use std::time::Duration;

use openscale_app::{DiscoveredScaleMatch, ScaleHealthCheckResult};
use openscale_domain::Scale;
use openscale_driver::DiscoveredScale;
use tauri::State;
use uuid::Uuid;

use crate::{DesktopState, log_cmd_err};

#[tauri::command]
pub async fn discover_scales(
    state: State<'_, DesktopState>,
) -> Result<Vec<DiscoveredScale>, String> {
    state
        .app
        .discover_scales(Duration::from_secs(2))
        .await
        .map_err(|e| log_cmd_err("discover_scales", "", e))
}

#[tauri::command]
pub async fn discover_scales_with_identity(
    state: State<'_, DesktopState>,
) -> Result<Vec<DiscoveredScaleMatch>, String> {
    state
        .app
        .discover_scales_with_identity(Duration::from_secs(2))
        .await
        .map_err(|e| log_cmd_err("discover_scales_with_identity", "", e))
}

#[tauri::command]
pub async fn probe_scale(
    state: State<'_, DesktopState>,
    ip_address: String,
    data_port: u16,
) -> Result<Option<DiscoveredScale>, String> {
    let ctx = format!("ip={ip_address} port={data_port}");
    state
        .app
        .probe_scale(&ip_address, data_port, Duration::from_secs(2))
        .await
        .map_err(|e| log_cmd_err("probe_scale", &ctx, e))
}

#[tauri::command]
pub async fn reassign_scale_ip(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    new_ip: String,
) -> Result<Scale, String> {
    let ctx = format!("scale_id={scale_id} new_ip={new_ip}");
    state
        .app
        .reassign_scale_ip(scale_id, new_ip)
        .await
        .map_err(|e| log_cmd_err("reassign_scale_ip", &ctx, e))
}

#[tauri::command]
pub async fn swap_scale_ips(
    state: State<'_, DesktopState>,
    scale_a_id: Uuid,
    scale_b_id: Uuid,
) -> Result<(Scale, Scale), String> {
    let ctx = format!("scale_a_id={scale_a_id} scale_b_id={scale_b_id}");
    state
        .app
        .swap_scale_ips(scale_a_id, scale_b_id)
        .await
        .map_err(|e| log_cmd_err("swap_scale_ips", &ctx, e))
}

#[tauri::command]
pub async fn list_scales(state: State<'_, DesktopState>) -> Result<Vec<Scale>, String> {
    state
        .app
        .list_scales()
        .await
        .map_err(|e| log_cmd_err("list_scales", "", e))
}

#[tauri::command]
pub async fn upsert_scale(state: State<'_, DesktopState>, scale: Scale) -> Result<Scale, String> {
    let ctx = format!("scale_id={} ip={}", scale.id, scale.ip_address);
    state
        .app
        .upsert_scale(scale)
        .await
        .map_err(|e| log_cmd_err("upsert_scale", &ctx, e))
}

#[tauri::command]
pub async fn delete_scale(state: State<'_, DesktopState>, scale_id: Uuid) -> Result<bool, String> {
    state
        .app
        .delete_scale(scale_id)
        .await
        .map_err(|e| log_cmd_err("delete_scale", &format!("scale_id={scale_id}"), e))
}

#[tauri::command]
pub async fn check_scale_health(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
) -> Result<ScaleHealthCheckResult, String> {
    state
        .app
        .check_scale_health(scale_id)
        .await
        .map_err(|e| log_cmd_err("check_scale_health", &format!("scale_id={scale_id}"), e))
}

#[tauri::command]
pub async fn check_all_scales_health(
    state: State<'_, DesktopState>,
) -> Result<Vec<ScaleHealthCheckResult>, String> {
    state
        .app
        .check_all_scales_health()
        .await
        .map_err(|e| log_cmd_err("check_all_scales_health", "", e))
}
