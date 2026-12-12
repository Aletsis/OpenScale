use openscale_domain::{Branch, BranchPluPrice, MoneyCents, PluKey, ScalePluSyncState};
use tauri::State;
use uuid::Uuid;

use crate::{DesktopState, log_cmd_err};

#[tauri::command]
pub async fn list_branches(state: State<'_, DesktopState>) -> Result<Vec<Branch>, String> {
    state
        .app
        .list_branches()
        .await
        .map_err(|e| log_cmd_err("list_branches", "", e))
}

#[tauri::command]
pub async fn upsert_branch(
    state: State<'_, DesktopState>,
    branch: Branch,
) -> Result<Branch, String> {
    let ctx = format!("branch_id={} code={}", branch.id, branch.code);
    state
        .app
        .upsert_branch(branch)
        .await
        .map_err(|e| log_cmd_err("upsert_branch", &ctx, e))
}

#[tauri::command]
pub async fn delete_branch(
    state: State<'_, DesktopState>,
    branch_id: Uuid,
) -> Result<bool, String> {
    state
        .app
        .delete_branch(branch_id)
        .await
        .map_err(|e| log_cmd_err("delete_branch", &format!("branch_id={branch_id}"), e))
}

#[tauri::command]
pub async fn list_branch_plu_keys(
    state: State<'_, DesktopState>,
    branch_id: Uuid,
) -> Result<Vec<PluKey>, String> {
    state
        .app
        .list_branch_plu_keys(branch_id)
        .await
        .map_err(|e| log_cmd_err("list_branch_plu_keys", &format!("branch_id={branch_id}"), e))
}

#[tauri::command]
pub async fn set_branch_plu_keys(
    state: State<'_, DesktopState>,
    branch_id: Uuid,
    keys: Vec<PluKey>,
) -> Result<usize, String> {
    let ctx = format!("branch_id={branch_id} keys_count={}", keys.len());
    state
        .app
        .set_branch_plu_keys(branch_id, keys)
        .await
        .map_err(|e| log_cmd_err("set_branch_plu_keys", &ctx, e))
}

#[tauri::command]
pub async fn list_branch_plu_prices(
    state: State<'_, DesktopState>,
    branch_id: Option<Uuid>,
) -> Result<Vec<BranchPluPrice>, String> {
    let ctx = format!("branch_id={branch_id:?}");
    state
        .app
        .list_branch_plu_prices(branch_id)
        .await
        .map_err(|e| log_cmd_err("list_branch_plu_prices", &ctx, e))
}

#[tauri::command]
pub async fn set_branch_plu_price(
    state: State<'_, DesktopState>,
    branch_id: Uuid,
    key: PluKey,
    price_1: MoneyCents,
    price_2: MoneyCents,
    price_3: MoneyCents,
) -> Result<BranchPluPrice, String> {
    let ctx = format!("branch_id={branch_id} key={}:{}", key.did, key.plu);
    state
        .app
        .set_branch_plu_price(branch_id, key, price_1, price_2, price_3)
        .await
        .map_err(|e| log_cmd_err("set_branch_plu_price", &ctx, e))
}

#[tauri::command]
pub async fn delete_branch_plu_price(
    state: State<'_, DesktopState>,
    branch_id: Uuid,
    key: PluKey,
) -> Result<bool, String> {
    let ctx = format!("branch_id={branch_id} key={}:{}", key.did, key.plu);
    state
        .app
        .delete_branch_plu_price(branch_id, key)
        .await
        .map_err(|e| log_cmd_err("delete_branch_plu_price", &ctx, e))
}

#[tauri::command]
pub async fn list_scale_plu_sync_states(
    state: State<'_, DesktopState>,
) -> Result<Vec<ScalePluSyncState>, String> {
    state
        .app
        .list_scale_plu_sync_states()
        .await
        .map_err(|e| log_cmd_err("list_scale_plu_sync_states", "", e))
}
