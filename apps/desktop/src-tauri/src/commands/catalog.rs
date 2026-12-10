use openscale_app::{PriceChangeItem, PriceChangeReport};
use openscale_domain::{
    KeyboardDeployPayload, KeyboardDeployReport, KeyboardDeployTarget, Plu, PluKey,
};
use tauri::State;
use uuid::Uuid;

use crate::{DesktopState, log_cmd_err};

#[tauri::command]
pub async fn list_plus(state: State<'_, DesktopState>) -> Result<Vec<Plu>, String> {
    state
        .app
        .list_plus()
        .await
        .map_err(|e| log_cmd_err("list_plus", "", e))
}

#[tauri::command]
pub async fn get_plu(state: State<'_, DesktopState>, key: PluKey) -> Result<Option<Plu>, String> {
    let ctx = format!("did={} plu={}", key.did, key.plu);
    state
        .app
        .get_plu(key)
        .await
        .map_err(|e| log_cmd_err("get_plu", &ctx, e))
}

#[tauri::command]
pub async fn upsert_plu(state: State<'_, DesktopState>, plu: Plu) -> Result<Plu, String> {
    let ctx = format!("did={} plu={}", plu.key.did, plu.key.plu);
    state
        .app
        .upsert_plu(plu)
        .await
        .map_err(|e| log_cmd_err("upsert_plu", &ctx, e))
}

#[tauri::command]
pub async fn delete_plu(state: State<'_, DesktopState>, key: PluKey) -> Result<bool, String> {
    let ctx = format!("did={} plu={}", key.did, key.plu);
    state
        .app
        .delete_plu(key)
        .await
        .map_err(|e| log_cmd_err("delete_plu", &ctx, e))
}

#[tauri::command]
pub async fn apply_price_changes(
    state: State<'_, DesktopState>,
    items: Vec<PriceChangeItem>,
    target_scale_ids: Vec<Uuid>,
    send_immediately: bool,
    branch_id: Option<Uuid>,
) -> Result<PriceChangeReport, String> {
    let ctx = format!(
        "items={} target_scales={} send_immediately={send_immediately} branch_id={branch_id:?}",
        items.len(),
        target_scale_ids.len()
    );
    state
        .app
        .apply_price_changes(items, target_scale_ids, send_immediately, branch_id)
        .await
        .map_err(|e| log_cmd_err("apply_price_changes", &ctx, e))
}

#[tauri::command]
pub async fn deploy_keyboard_design(
    state: State<'_, DesktopState>,
    target: KeyboardDeployTarget,
    payload: KeyboardDeployPayload,
) -> Result<KeyboardDeployReport, String> {
    let ctx = format!(
        "design_id={} menu_id={} keys={} target={target:?}",
        payload.design_id,
        payload.menu_id,
        payload.keys.len()
    );
    state
        .app
        .deploy_keyboard_design(target, payload)
        .await
        .map_err(|e| log_cmd_err("deploy_keyboard_design", &ctx, e))
}
