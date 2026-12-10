use openscale_app::{OperatorImportResult, OperatorSyncReport};
use openscale_domain::BranchOperator;
use tauri::State;
use uuid::Uuid;

use crate::{DesktopState, log_cmd_err};

#[tauri::command]
pub async fn list_branch_operators(
    state: State<'_, DesktopState>,
    branch_id: Uuid,
) -> Result<Vec<BranchOperator>, String> {
    state
        .app
        .list_branch_operators(branch_id)
        .await
        .map_err(|e| {
            log_cmd_err(
                "list_branch_operators",
                &format!("branch_id={branch_id}"),
                e,
            )
        })
}

#[tauri::command]
pub async fn upsert_branch_operator(
    state: State<'_, DesktopState>,
    operator: BranchOperator,
) -> Result<BranchOperator, String> {
    let ctx = format!(
        "branch_id={} operator_id={}",
        operator.branch_id, operator.operator_id
    );
    state
        .app
        .upsert_branch_operator(operator)
        .await
        .map_err(|e| log_cmd_err("upsert_branch_operator", &ctx, e))
}

#[tauri::command]
pub async fn upsert_branch_operators_batch(
    state: State<'_, DesktopState>,
    branch_id: Uuid,
    operators: Vec<BranchOperator>,
) -> Result<usize, String> {
    let ctx = format!("branch_id={branch_id} count={}", operators.len());
    state
        .app
        .upsert_branch_operators_batch(branch_id, operators)
        .await
        .map_err(|e| log_cmd_err("upsert_branch_operators_batch", &ctx, e))
}

#[tauri::command]
pub async fn delete_branch_operator(
    state: State<'_, DesktopState>,
    branch_id: Uuid,
    operator_id: u8,
) -> Result<bool, String> {
    let ctx = format!("branch_id={branch_id} operator_id={operator_id}");
    state
        .app
        .delete_branch_operator(branch_id, operator_id)
        .await
        .map_err(|e| log_cmd_err("delete_branch_operator", &ctx, e))
}

#[tauri::command]
pub async fn copy_branch_operators(
    state: State<'_, DesktopState>,
    from_branch_id: Uuid,
    to_branch_id: Uuid,
) -> Result<usize, String> {
    let ctx = format!("from={from_branch_id} to={to_branch_id}");
    state
        .app
        .copy_branch_operators(from_branch_id, to_branch_id)
        .await
        .map_err(|e| log_cmd_err("copy_branch_operators", &ctx, e))
}

#[tauri::command]
pub async fn import_operators_from_scale(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
    branch_id: Uuid,
) -> Result<OperatorImportResult, String> {
    let ctx = format!("scale_id={scale_id} branch_id={branch_id}");
    state
        .app
        .import_operators_from_scale(scale_id, branch_id)
        .await
        .map_err(|e| log_cmd_err("import_operators_from_scale", &ctx, e))
}

#[tauri::command]
pub async fn sync_branch_operators(
    state: State<'_, DesktopState>,
    branch_id: Uuid,
    scale_ids: Option<Vec<Uuid>>,
    operator_ids: Option<Vec<u8>>,
    only_configured: Option<bool>,
    sync_keys: Option<bool>,
) -> Result<OperatorSyncReport, String> {
    let ctx = format!("branch_id={branch_id}");
    state
        .app
        .sync_branch_operators(
            branch_id,
            scale_ids,
            operator_ids,
            only_configured.unwrap_or(false),
            sync_keys.unwrap_or(true),
        )
        .await
        .map_err(|e| log_cmd_err("sync_branch_operators", &ctx, e))
}
