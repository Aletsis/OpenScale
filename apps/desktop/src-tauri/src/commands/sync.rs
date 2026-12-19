use openscale_app::{
    DeltaSyncPreview, ImportSelection, ScaleImportApplyRequest, ScaleImportPreview,
    ScaleImportResult, ScalePluAuditReport, SyncMode, SyncReport,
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
) -> Result<SyncReport, String> {
    let ctx = format!("scale_id={scale_id} mode={mode:?}");
    state
        .app
        .sync_scale(scale_id, mode)
        .await
        .map_err(|e| log_cmd_err("sync_scale", &ctx, e))
}

#[tauri::command]
pub async fn preview_delta_sync(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
) -> Result<DeltaSyncPreview, String> {
    let ctx = format!("scale_id={scale_id}");
    state
        .app
        .preview_delta_sync(scale_id)
        .await
        .map_err(|e| log_cmd_err("preview_delta_sync", &ctx, e))
}

#[tauri::command]
pub async fn sync_scale_with_options(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    mode: SyncMode,
    include_deletes: bool,
) -> Result<SyncReport, String> {
    let ctx = format!("scale_id={scale_id} mode={mode:?} include_deletes={include_deletes}");
    state
        .app
        .sync_scale_with_options(scale_id, mode, include_deletes)
        .await
        .map_err(|e| log_cmd_err("sync_scale_with_options", &ctx, e))
}

#[tauri::command]
pub async fn sync_scales_batch(
    state: State<'_, DesktopState>,
    scale_ids: Vec<Uuid>,
    mode: SyncMode,
    include_deletes: bool,
) -> Result<Vec<SyncReport>, String> {
    let ctx = format!(
        "scales={} mode={mode:?} include_deletes={include_deletes}",
        scale_ids.len()
    );
    state
        .app
        .sync_scales_batch(scale_ids, mode, include_deletes)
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

#[tauri::command]
pub async fn review_scale_departments(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    include_acknowledged: bool,
) -> Result<openscale_app::ScaleDepartmentReview, String> {
    state
        .app
        .review_scale_departments(scale_id, include_acknowledged)
        .await
        .map_err(|e| {
            log_cmd_err(
                "review_scale_departments",
                &format!("scale_id={scale_id}"),
                e,
            )
        })
}

#[tauri::command]
pub async fn plan_scale_review(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    decisions: openscale_app::ReviewDecisions,
) -> Result<openscale_app::ScaleReviewPlan, String> {
    state
        .app
        .plan_scale_review(scale_id, &decisions)
        .await
        .map_err(|e| log_cmd_err("plan_scale_review", &format!("scale_id={scale_id}"), e))
}

#[tauri::command]
pub async fn apply_scale_review(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    request: openscale_app::ScaleReviewApplyRequest,
) -> Result<openscale_app::ScaleReviewResult, String> {
    let dir = state.data_dir.join(openscale_app::BACKUPS_DIR_NAME);
    state
        .app
        .apply_scale_review(scale_id, request, Some(&dir), env!("CARGO_PKG_VERSION"))
        .await
        .map_err(|e| log_cmd_err("apply_scale_review", &format!("scale_id={scale_id}"), e))
}

#[tauri::command]
pub async fn deliver_department_moves(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
) -> Result<openscale_app::MoveDeliveryReport, String> {
    state
        .app
        .deliver_department_moves(scale_id)
        .await
        .map_err(|e| {
            log_cmd_err(
                "deliver_department_moves",
                &format!("scale_id={scale_id}"),
                e,
            )
        })
}

#[tauri::command]
pub async fn overwrite_refused_products(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
) -> Result<openscale_app::MoveDeliveryReport, String> {
    let dir = state.data_dir.join(openscale_app::BACKUPS_DIR_NAME);
    state
        .app
        .overwrite_refused_products(scale_id, &dir, env!("CARGO_PKG_VERSION"))
        .await
        .map_err(|e| {
            log_cmd_err(
                "overwrite_refused_products",
                &format!("scale_id={scale_id}"),
                e,
            )
        })
}

#[tauri::command]
pub async fn list_department_notices(
    state: State<'_, DesktopState>,
) -> Result<Vec<openscale_app::ScaleDepartmentNotice>, String> {
    state
        .app
        .list_department_notices()
        .await
        .map_err(|e| log_cmd_err("list_department_notices", "", e))
}

#[tauri::command]
pub async fn find_moved_keys(
    state: State<'_, DesktopState>,
    keys: Vec<openscale_domain::PluKey>,
) -> Result<Vec<openscale_app::MovedKey>, String> {
    state
        .app
        .find_moved_keys(&keys)
        .await
        .map_err(|e| log_cmd_err("find_moved_keys", &format!("keys={}", keys.len()), e))
}
