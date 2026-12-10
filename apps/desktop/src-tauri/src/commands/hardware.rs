use openscale_domain::ScaleFamily;
use openscale_driver::{LcdFrame, ScaleSettings748, ServiceWeightReading};
use tauri::State;

use crate::{DesktopState, log_cmd_err};

// --- XsServicePort (TCP 28822) commands delegated to OpenScaleApp::service_port ---

#[tauri::command]
pub async fn xs_service_read_weight(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<ServiceWeightReading, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .service_read_weight(&host, port)
        .await
        .map_err(|e| log_cmd_err("xs_service_read_weight", &ctx, e))
}

#[tauri::command]
pub async fn xs_service_balance(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<String, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .service_balance(&host, port)
        .await
        .map_err(|e| log_cmd_err("xs_service_balance", &ctx, e))
}

#[tauri::command]
pub async fn xs_service_read_settings(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<ScaleSettings748, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .service_read_settings(&host, port)
        .await
        .map_err(|e| log_cmd_err("xs_service_read_settings", &ctx, e))
}

#[tauri::command]
pub async fn xs_service_write_settings(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    settings: ScaleSettings748,
) -> Result<String, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .service_write_settings(&host, port, &settings)
        .await
        .map_err(|e| log_cmd_err("xs_service_write_settings", &ctx, e))
}

#[tauri::command]
pub async fn xs_service_read_lcd(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<LcdFrame, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .service_read_lcd(&host, port)
        .await
        .map_err(|e| log_cmd_err("xs_service_read_lcd", &ctx, e))
}

#[tauri::command]
pub async fn xs_service_send_key(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    scan_code: u8,
    key_state: Option<u8>,
) -> Result<String, String> {
    let ctx = format!("host={host} port={port:?} scan_code={scan_code} key_state={key_state:?}");
    state
        .app
        .service_send_key(&host, port, scan_code, key_state)
        .await
        .map_err(|e| log_cmd_err("xs_service_send_key", &ctx, e))
}

#[tauri::command]
pub async fn xs_service_read_diag_log(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    log_type: String,
) -> Result<Vec<String>, String> {
    let ctx = format!("host={host} port={port:?} log_type={log_type}");
    state
        .app
        .service_read_diag_log(&host, port, &log_type)
        .await
        .map_err(|e| log_cmd_err("xs_service_read_diag_log", &ctx, e))
}

#[tauri::command]
pub async fn xs_service_action(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    action: String,
) -> Result<String, String> {
    let ctx = format!("host={host} port={port:?} action={action}");
    state
        .app
        .service_action(&host, port, &action)
        .await
        .map_err(|e| log_cmd_err("xs_service_action", &ctx, e))
}

// --- XS / M-Series (`MSeriesProtocol` TCP 3001) configuration & label records ---

#[tauri::command]
pub async fn xs_read_machine_params(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .read_machine_config(ScaleFamily::AveryBerkelXs, &host, port, None)
        .await
        .map_err(|e| log_cmd_err("xs_read_machine_params", &ctx, e))
}

#[tauri::command]
pub async fn xs_write_machine_params(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    params: serde_json::Value,
) -> Result<(), String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .write_machine_config(ScaleFamily::AveryBerkelXs, &host, port, None, params)
        .await
        .map(|_| ())
        .map_err(|e| log_cmd_err("xs_write_machine_params", &ctx, e))
}

#[tauri::command]
pub async fn xs_read_network_params(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .read_network_config(ScaleFamily::AveryBerkelXs, &host, port)
        .await
        .map_err(|e| log_cmd_err("xs_read_network_params", &ctx, e))
}

#[tauri::command]
pub async fn xs_write_network_params(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    params: serde_json::Value,
) -> Result<(), String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .write_network_config(ScaleFamily::AveryBerkelXs, &host, port, params)
        .await
        .map(|_| ())
        .map_err(|e| log_cmd_err("xs_write_network_params", &ctx, e))
}

#[tauri::command]
pub async fn xs_list_label_formats(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .list_label_format_records(ScaleFamily::AveryBerkelXs, &host, port)
        .await
        .map_err(|e| log_cmd_err("xs_list_label_formats", &ctx, e))
}

#[tauri::command]
pub async fn xs_read_label_format(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    pfid: u8,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?} pfid={pfid}");
    state
        .app
        .read_label_format_record(ScaleFamily::AveryBerkelXs, &host, port, pfid)
        .await
        .map_err(|e| log_cmd_err("xs_read_label_format", &ctx, e))
}

#[tauri::command]
pub async fn xs_write_label_format(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    record: serde_json::Value,
) -> Result<(), String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .write_label_format_record(ScaleFamily::AveryBerkelXs, &host, port, record)
        .await
        .map_err(|e| log_cmd_err("xs_write_label_format", &ctx, e))
}

// --- XTi / XTRA (`XtraDataPort` TCP 3002) configuration & control commands ---

#[tauri::command]
pub async fn xti_read_machine_params(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    machine_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .read_machine_config(ScaleFamily::AveryBerkelXti, &host, port, machine_id)
        .await
        .map_err(|e| log_cmd_err("xti_read_machine_params", &ctx, e))
}

#[tauri::command]
pub async fn xti_write_machine_params(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    machine_id: Option<String>,
    patch: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .write_machine_config(ScaleFamily::AveryBerkelXti, &host, port, machine_id, patch)
        .await
        .map_err(|e| log_cmd_err("xti_write_machine_params", &ctx, e))
}

#[tauri::command]
pub async fn xti_read_network_params(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .read_network_config(ScaleFamily::AveryBerkelXti, &host, port)
        .await
        .map_err(|e| log_cmd_err("xti_read_network_params", &ctx, e))
}

#[tauri::command]
pub async fn xti_write_network_params(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    patch: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .write_network_config(ScaleFamily::AveryBerkelXti, &host, port, patch)
        .await
        .map_err(|e| log_cmd_err("xti_write_network_params", &ctx, e))
}

#[tauri::command]
pub async fn xti_list_local_printers(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .list_local_printers(ScaleFamily::AveryBerkelXti, &host, port)
        .await
        .map_err(|e| log_cmd_err("xti_list_local_printers", &ctx, e))
}

#[tauri::command]
pub async fn xti_write_local_printer(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    printer_id: u32,
    patch: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?} printer_id={printer_id}");
    state
        .app
        .write_local_printer(ScaleFamily::AveryBerkelXti, &host, port, printer_id, patch)
        .await
        .map_err(|e| log_cmd_err("xti_write_local_printer", &ctx, e))
}

#[tauri::command]
pub async fn xti_list_printers(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .list_printers(ScaleFamily::AveryBerkelXti, &host, port)
        .await
        .map_err(|e| log_cmd_err("xti_list_printers", &ctx, e))
}

#[tauri::command]
pub async fn xti_read_asset_info(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .read_asset_info(ScaleFamily::AveryBerkelXti, &host, port)
        .await
        .map_err(|e| log_cmd_err("xti_read_asset_info", &ctx, e))
}

#[tauri::command]
pub async fn xti_read_diagnostics(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .read_diagnostics(ScaleFamily::AveryBerkelXti, &host, port)
        .await
        .map_err(|e| log_cmd_err("xti_read_diagnostics", &ctx, e))
}

#[tauri::command]
pub async fn xti_reboot_scale(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
    reboot_type: String,
) -> Result<(), String> {
    let ctx = format!("host={host} port={port:?} reboot_type={reboot_type}");
    state
        .app
        .reboot_scale(ScaleFamily::AveryBerkelXti, &host, port, reboot_type)
        .await
        .map_err(|e| log_cmd_err("xti_reboot_scale", &ctx, e))
}

#[tauri::command]
pub async fn xti_list_operator_roles(
    state: State<'_, DesktopState>,
    host: String,
    port: Option<u16>,
) -> Result<serde_json::Value, String> {
    let ctx = format!("host={host} port={port:?}");
    state
        .app
        .list_operator_roles(ScaleFamily::AveryBerkelXti, &host, port)
        .await
        .map_err(|e| log_cmd_err("xti_list_operator_roles", &ctx, e))
}
