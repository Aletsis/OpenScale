use openscale_app::{PriceChangeItem, PriceChangeReport};
use openscale_domain::{
    KeyboardDeployPayload, KeyboardDeployReport, KeyboardDeployTarget, KeyboardDesign, Plu, PluKey,
    ScaleFamily, ScaleKeyboardSnapshot,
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

#[tauri::command]
pub async fn list_keyboard_designs(
    state: State<'_, DesktopState>,
    family: Option<ScaleFamily>,
    branch_id: Option<Uuid>,
) -> Result<Vec<KeyboardDesign>, String> {
    let ctx = format!("family={family:?} branch_id={branch_id:?}");
    state
        .app
        .list_keyboard_designs(family, branch_id)
        .await
        .map_err(|e| log_cmd_err("list_keyboard_designs", &ctx, e))
}

#[tauri::command]
pub async fn get_keyboard_design(
    state: State<'_, DesktopState>,
    id: Uuid,
) -> Result<Option<KeyboardDesign>, String> {
    state
        .app
        .get_keyboard_design(id)
        .await
        .map_err(|e| log_cmd_err("get_keyboard_design", &format!("id={id}"), e))
}

#[tauri::command]
pub async fn save_keyboard_design(
    state: State<'_, DesktopState>,
    design: KeyboardDesign,
) -> Result<KeyboardDesign, String> {
    let ctx = format!(
        "id={} family={:?} branch_id={:?} menu_id={}",
        design.id, design.family, design.branch_id, design.menu_id
    );
    state
        .app
        .save_keyboard_design(design)
        .await
        .map_err(|e| log_cmd_err("save_keyboard_design", &ctx, e))
}

#[tauri::command]
pub async fn delete_keyboard_design(
    state: State<'_, DesktopState>,
    id: Uuid,
) -> Result<bool, String> {
    state
        .app
        .delete_keyboard_design(id)
        .await
        .map_err(|e| log_cmd_err("delete_keyboard_design", &format!("id={id}"), e))
}

#[tauri::command]
pub async fn read_keyboards_from_scale(
    state: State<'_, DesktopState>,
    scale_id: Uuid,
) -> Result<Vec<ScaleKeyboardSnapshot>, String> {
    state
        .app
        .read_keyboards_from_scale(scale_id)
        .await
        .map_err(|e| {
            log_cmd_err(
                "read_keyboards_from_scale",
                &format!("scale_id={scale_id}"),
                e,
            )
        })
}

#[tauri::command]
pub async fn diagnose_catalog_migration(
    state: State<'_, DesktopState>,
    direction: openscale_app::MigrationDirection,
) -> Result<openscale_app::MigrationDiagnosticReport, String> {
    state
        .app
        .diagnose_catalog_migration(direction)
        .await
        .map_err(|e| {
            log_cmd_err(
                "diagnose_catalog_migration",
                &format!("direction={direction:?}"),
                e,
            )
        })
}

#[tauri::command]
pub async fn apply_catalog_migration(
    state: State<'_, DesktopState>,
    request: openscale_app::CatalogMigrationApplyRequest,
) -> Result<openscale_app::CatalogMigrationApplyResult, String> {
    let dir = state.data_dir.join(openscale_app::BACKUPS_DIR_NAME);
    state
        .app
        .apply_catalog_migration(request, Some(&dir), env!("CARGO_PKG_VERSION"))
        .await
        .map_err(|e| log_cmd_err("apply_catalog_migration", "", e))
}
