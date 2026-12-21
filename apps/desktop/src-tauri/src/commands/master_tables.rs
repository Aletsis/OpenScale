use openscale_app::{
    BarcodeDeployReport, DepartmentDeleteResult, DepartmentDependencies, DepartmentSyncReport,
    ScaleMediaAssetDto,
};
use openscale_domain::{
    BarcodeFormat, Department, LabelFormat, SalesSnapshot, ScaleFamily, ScaleSalesReport,
    StoredText, Tare, TaxRate,
};
use tauri::State;
use uuid::Uuid;

use crate::{DesktopState, log_cmd_err};

#[tauri::command]
pub async fn list_departments(state: State<'_, DesktopState>) -> Result<Vec<Department>, String> {
    state
        .app
        .list_departments()
        .await
        .map_err(|e| log_cmd_err("list_departments", "", e))
}

#[tauri::command]
pub async fn upsert_department(
    state: State<'_, DesktopState>,
    dept: Department,
) -> Result<Department, String> {
    let ctx = format!("dept_id={}", dept.id);
    state
        .app
        .upsert_department(dept)
        .await
        .map_err(|e| log_cmd_err("upsert_department", &ctx, e))
}

#[tauri::command]
pub async fn inspect_department_dependencies(
    state: State<'_, DesktopState>,
    did: u32,
) -> Result<DepartmentDependencies, String> {
    let ctx = format!("did={did}");
    state
        .app
        .inspect_department_dependencies(did)
        .await
        .map_err(|e| log_cmd_err("inspect_department_dependencies", &ctx, e))
}

#[tauri::command]
pub async fn delete_department(
    state: State<'_, DesktopState>,
    did: u32,
    confirm_unassign: bool,
) -> Result<DepartmentDeleteResult, String> {
    let ctx = format!("did={did}, confirm_unassign={confirm_unassign}");
    state
        .app
        .delete_department(did, confirm_unassign)
        .await
        .map_err(|e| log_cmd_err("delete_department", &ctx, e))
}

#[tauri::command]
pub async fn sync_departments_to_scales(
    state: State<'_, DesktopState>,
    scale_ids: Vec<Uuid>,
    include_deletions: bool,
) -> Result<DepartmentSyncReport, String> {
    let ctx = format!(
        "scales={}, include_deletions={include_deletions}",
        scale_ids.len()
    );
    state
        .app
        .sync_departments_to_scales(scale_ids, include_deletions)
        .await
        .map_err(|e| log_cmd_err("sync_departments_to_scales", &ctx, e))
}

#[tauri::command]
pub async fn list_scale_media_assets(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
) -> Result<Vec<ScaleMediaAssetDto>, String> {
    let ctx = format!("scale_id={scale_id}");
    state
        .app
        .list_scale_media_assets(scale_id)
        .await
        .map_err(|e| log_cmd_err("list_scale_media_assets", &ctx, e))
}

#[tauri::command]
pub async fn list_tares(state: State<'_, DesktopState>) -> Result<Vec<Tare>, String> {
    state
        .app
        .list_tares()
        .await
        .map_err(|e| log_cmd_err("list_tares", "", e))
}

#[tauri::command]
pub async fn upsert_tare(state: State<'_, DesktopState>, tare: Tare) -> Result<Tare, String> {
    let ctx = format!("tare_id={}", tare.id);
    state
        .app
        .upsert_tare(tare)
        .await
        .map_err(|e| log_cmd_err("upsert_tare", &ctx, e))
}

#[tauri::command]
pub async fn list_tax_rates(state: State<'_, DesktopState>) -> Result<Vec<TaxRate>, String> {
    state
        .app
        .list_tax_rates()
        .await
        .map_err(|e| log_cmd_err("list_tax_rates", "", e))
}

#[tauri::command]
pub async fn upsert_tax_rate(
    state: State<'_, DesktopState>,
    tax: TaxRate,
) -> Result<TaxRate, String> {
    let ctx = format!("tax_id={}", tax.id);
    state
        .app
        .upsert_tax_rate(tax)
        .await
        .map_err(|e| log_cmd_err("upsert_tax_rate", &ctx, e))
}

#[tauri::command]
pub async fn list_stored_texts(state: State<'_, DesktopState>) -> Result<Vec<StoredText>, String> {
    state
        .app
        .list_stored_texts()
        .await
        .map_err(|e| log_cmd_err("list_stored_texts", "", e))
}

#[tauri::command]
pub async fn upsert_stored_text(
    state: State<'_, DesktopState>,
    text: StoredText,
) -> Result<StoredText, String> {
    let ctx = format!("text_id={}", text.id);
    state
        .app
        .upsert_stored_text(text)
        .await
        .map_err(|e| log_cmd_err("upsert_stored_text", &ctx, e))
}

#[tauri::command]
pub async fn list_barcode_formats(
    state: State<'_, DesktopState>,
    family: Option<ScaleFamily>,
) -> Result<Vec<BarcodeFormat>, String> {
    state
        .app
        .list_barcode_formats_by_family(family)
        .await
        .map_err(|e| log_cmd_err("list_barcode_formats", &format!("family={family:?}"), e))
}

#[tauri::command]
pub async fn upsert_barcode_format(
    state: State<'_, DesktopState>,
    fmt: BarcodeFormat,
) -> Result<BarcodeFormat, String> {
    let ctx = format!("barcode_id={}", fmt.bid);
    state
        .app
        .upsert_barcode_format(fmt)
        .await
        .map_err(|e| log_cmd_err("upsert_barcode_format", &ctx, e))
}

#[tauri::command]
pub async fn scale_list_barcode_formats(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
) -> Result<Vec<BarcodeFormat>, String> {
    state
        .app
        .list_scale_barcode_formats(scale_id)
        .await
        .map_err(|e| {
            log_cmd_err(
                "scale_list_barcode_formats",
                &format!("scale_id={scale_id}"),
                e,
            )
        })
}

#[tauri::command]
pub async fn scale_write_barcode_format(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    fmt: BarcodeFormat,
) -> Result<BarcodeFormat, String> {
    let ctx = format!("scale_id={scale_id} barcode_id={}", fmt.bid);
    state
        .app
        .write_scale_barcode_format(scale_id, fmt)
        .await
        .map_err(|e| log_cmd_err("scale_write_barcode_format", &ctx, e))
}

#[tauri::command]
pub async fn scale_deploy_barcode_format(
    state: State<'_, DesktopState>,
    fmt: BarcodeFormat,
    scale_ids: Vec<Uuid>,
    set_as_default: bool,
) -> Result<BarcodeDeployReport, String> {
    let ctx = format!(
        "barcode_id={} scales={} set_as_default={set_as_default}",
        fmt.bid,
        scale_ids.len()
    );
    state
        .app
        .deploy_barcode_format(fmt, scale_ids, set_as_default)
        .await
        .map_err(|e| log_cmd_err("scale_deploy_barcode_format", &ctx, e))
}

#[tauri::command]
pub async fn list_label_formats(
    state: State<'_, DesktopState>,
    family: Option<ScaleFamily>,
) -> Result<Vec<LabelFormat>, String> {
    state
        .app
        .list_label_formats_by_family(family)
        .await
        .map_err(|e| log_cmd_err("list_label_formats", &format!("family={family:?}"), e))
}

#[tauri::command]
pub async fn upsert_label_format(
    state: State<'_, DesktopState>,
    fmt: LabelFormat,
) -> Result<LabelFormat, String> {
    let ctx = format!("label_format_id={}", fmt.pfid);
    state
        .app
        .upsert_label_format(fmt)
        .await
        .map_err(|e| log_cmd_err("upsert_label_format", &ctx, e))
}

#[tauri::command]
pub async fn delete_label_format(state: State<'_, DesktopState>, id: Uuid) -> Result<bool, String> {
    let ctx = format!("label_format_uuid={id}");
    state
        .app
        .delete_label_format(id)
        .await
        .map_err(|e| log_cmd_err("delete_label_format", &ctx, e))
}

#[tauri::command]
pub async fn scale_list_label_formats(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
) -> Result<Vec<LabelFormat>, String> {
    state
        .app
        .list_scale_label_formats(scale_id)
        .await
        .map_err(|e| {
            log_cmd_err(
                "scale_list_label_formats",
                &format!("scale_id={scale_id}"),
                e,
            )
        })
}

#[tauri::command]
pub async fn scale_write_label_format(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    fmt: LabelFormat,
) -> Result<LabelFormat, String> {
    let ctx = format!("scale_id={scale_id} label_format_id={}", fmt.pfid);
    state
        .app
        .write_scale_label_format(scale_id, fmt)
        .await
        .map_err(|e| log_cmd_err("scale_write_label_format", &ctx, e))
}

#[tauri::command]
pub async fn sync_master_tables(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
) -> Result<usize, String> {
    state
        .app
        .sync_master_tables(scale_id)
        .await
        .map_err(|e| log_cmd_err("sync_master_tables", &format!("scale_id={scale_id}"), e))
}

#[tauri::command]
pub async fn capture_sales_snapshot(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    period: u8,
) -> Result<ScaleSalesReport, String> {
    let ctx = format!("scale_id={scale_id} period={period}");
    state
        .app
        .capture_sales_snapshot(scale_id, period)
        .await
        .map_err(|e| log_cmd_err("capture_sales_snapshot", &ctx, e))
}

#[tauri::command]
pub async fn list_sales_snapshots(
    state: State<'_, DesktopState>,
    scale_id: Option<Uuid>,
) -> Result<Vec<SalesSnapshot>, String> {
    let ctx = format!("scale_id={scale_id:?}");
    state
        .app
        .list_sales_snapshots(scale_id, 50)
        .await
        .map_err(|e| log_cmd_err("list_sales_snapshots", &ctx, e))
}
