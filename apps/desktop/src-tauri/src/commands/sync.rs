use openscale_app::{
    DeltaSyncPreview, ImportSelection, ScaleImportApplyRequest, ScaleImportPreview,
    ScaleImportResult, ScalePluAuditReport, SyncMode, SyncReport, ZeroDeptPolicy,
};
use openscale_storage::repos::{SyncJobItemRecord, SyncJobRecord};
use tauri::State;
use uuid::Uuid;

use crate::{DesktopState, log_cmd_err};

#[tauri::command]
pub async fn import_from_scale(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
) -> Result<usize, String> {
    state
        .app
        .sync
        .import_from_scale(scale_id)
        .await
        .map_err(|e| log_cmd_err("import_from_scale", &format!("scale_id={scale_id}"), e))
}

#[tauri::command]
pub async fn preview_import_from_scale(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    selection: ImportSelection,
) -> Result<ScaleImportPreview, String> {
    state
        .app
        .preview_import_from_scale(scale_id, selection)
        .await
        .map_err(|e| {
            log_cmd_err(
                "preview_import_from_scale",
                &format!("scale_id={scale_id}"),
                e,
            )
        })
}

#[tauri::command]
pub async fn apply_scale_import(
    state: State<'_, DesktopState>,
    request: ScaleImportApplyRequest,
) -> Result<ScaleImportResult, String> {
    let ctx = format!("scale_id={}", request.scale_id);
    state
        .app
        .apply_scale_import(request)
        .await
        .map_err(|e| log_cmd_err("apply_scale_import", &ctx, e))
}

#[tauri::command]
pub async fn audit_scale_plus(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
) -> Result<ScalePluAuditReport, String> {
    state
        .app
        .audit_scale_plus(scale_id)
        .await
        .map_err(|e| log_cmd_err("audit_scale_plus", &format!("scale_id={scale_id}"), e))
}

#[tauri::command]
pub async fn sync_scale(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    mode: SyncMode,
    zero_dept_policy: Option<ZeroDeptPolicy>,
) -> Result<SyncReport, String> {
    let policy = zero_dept_policy.unwrap_or_default();
    let ctx = format!("scale_id={scale_id} mode={mode:?} policy={policy:?}");
    state
        .app
        .sync_scale_with_policy(scale_id, mode, false, policy)
        .await
        .map_err(|e| log_cmd_err("sync_scale", &ctx, e))
}

#[tauri::command]
pub async fn preview_delta_sync(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    zero_dept_policy: Option<ZeroDeptPolicy>,
) -> Result<DeltaSyncPreview, String> {
    let policy = zero_dept_policy.unwrap_or_default();
    let ctx = format!("scale_id={scale_id} policy={policy:?}");
    state
        .app
        .preview_delta_sync_with_policy(scale_id, policy)
        .await
        .map_err(|e| log_cmd_err("preview_delta_sync", &ctx, e))
}

#[tauri::command]
pub async fn sync_scale_with_options(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    mode: SyncMode,
    include_deletes: bool,
    zero_dept_policy: Option<ZeroDeptPolicy>,
) -> Result<SyncReport, String> {
    let policy = zero_dept_policy.unwrap_or_default();
    let ctx = format!(
        "scale_id={scale_id} mode={mode:?} include_deletes={include_deletes} policy={policy:?}"
    );
    state
        .app
        .sync_scale_with_policy(scale_id, mode, include_deletes, policy)
        .await
        .map_err(|e| log_cmd_err("sync_scale_with_options", &ctx, e))
}

#[tauri::command]
pub async fn sync_scales_batch(
    state: State<'_, DesktopState>,
    scale_ids: Vec<Uuid>,
    mode: SyncMode,
    include_deletes: bool,
    zero_dept_policy: Option<ZeroDeptPolicy>,
) -> Result<Vec<SyncReport>, String> {
    let policy = zero_dept_policy.unwrap_or_default();
    let ctx = format!(
        "scales={} mode={mode:?} include_deletes={include_deletes} policy={policy:?}",
        scale_ids.len()
    );
    state
        .app
        .sync_scales_batch_with_policy(scale_ids, mode, include_deletes, policy)
        .await
        .map_err(|e| log_cmd_err("sync_scales_batch", &ctx, e))
}

#[tauri::command]
pub async fn list_sync_jobs(
    state: State<'_, DesktopState>,
    limit: Option<i64>,
) -> Result<Vec<SyncJobRecord>, String> {
    state
        .app
        .list_sync_jobs(limit.unwrap_or(50))
        .await
        .map_err(|e| log_cmd_err("list_sync_jobs", "", e))
}

#[tauri::command]
pub async fn list_pending_sync_items(
    state: State<'_, DesktopState>,
    scale_id: Option<Uuid>,
) -> Result<Vec<SyncJobItemRecord>, String> {
    let ctx = format!("scale_id={scale_id:?}");
    state
        .app
        .list_pending_sync_items(scale_id)
        .await
        .map_err(|e| log_cmd_err("list_pending_sync_items", &ctx, e))
}

#[tauri::command]
pub async fn retry_scale_pending_sync(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    include_rejected: Option<bool>,
) -> Result<SyncReport, String> {
    let include = include_rejected.unwrap_or(true);
    let ctx = format!("scale_id={scale_id} include_rejected={include}");
    state
        .app
        .retry_scale_pending_sync(scale_id, include)
        .await
        .map_err(|e| log_cmd_err("retry_scale_pending_sync", &ctx, e))
}

#[tauri::command]
pub async fn dismiss_sync_item(
    state: State<'_, DesktopState>,
    item_id: Uuid,
) -> Result<bool, String> {
    let ctx = format!("item_id={item_id}");
    state
        .app
        .dismiss_sync_item(item_id)
        .await
        .map_err(|e| log_cmd_err("dismiss_sync_item", &ctx, e))
}
