//! Moves whole departments to another number, with the user deciding every conflict.
//!
//! [`plan_department_moves`] reports what would happen without writing. The user resolves what it
//! flags and sends the same moves back to [`apply_department_moves`], which refuses to run if the
//! departments involved changed after the review.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;

use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{Department, MoneyCents, Plu, PluKey, Scale, ScaleFamily};
use openscale_storage::repos::{MasterTablesRepository, PluRepository, ScaleRepository};
use openscale_storage::{Database, StorageError};
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::backup_engine::{BackupTrigger, DatabaseBackupSelection, sha256_hex};
use crate::error::AppError;
use crate::key_remap::{
    BRANCH_PLUS, BRANCH_PRICES, KeyboardRemap, clear_branch_key, key_columns, keyboards_to_rewrite,
    parked_did, remap_plu_keys, rewrite_keyboards,
};
use crate::migration_engine::PluKeyRemap;
use crate::move_delivery::{
    MovedCatalog, MovedDepartment, accepts_did, create_move_tasks, scales_with_unfinished_moves,
};
use crate::service::OpenScaleApp;

/// Highest department number any supported scale accepts.
const MAX_DID: u32 = 999_999;

/// What to do when the destination already has a department or PLUs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OccupiedAction {
    /// Keep the destination and its PLUs, and add the moved ones.
    Merge,
    /// Delete every PLU of the destination and take its place.
    Replace,
}

/// What to do when a merge finds the same PLU number on both sides.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum PluCollisionAction {
    /// Keep the PLU of the destination and delete the moved one.
    KeepExisting,
    /// Delete the PLU of the destination.
    ReplaceExisting,
    /// Keep both, giving the moved PLU another number.
    Renumber { plu: u64 },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluCollisionDecision {
    /// PLU number shared by both departments.
    pub plu: u64,
    pub action: PluCollisionAction,
}

/// One department the user wants to renumber, with the decisions taken so far.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentMove {
    pub from_did: u32,
    pub to_did: u32,
    #[serde(default)]
    pub if_occupied: Option<OccupiedAction>,
    #[serde(default)]
    pub collisions: Vec<PluCollisionDecision>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MovedPlu {
    pub key: PluKey,
    pub description: String,
    pub price_1: MoneyCents,
}

impl From<&Plu> for MovedPlu {
    fn from(plu: &Plu) -> Self {
        Self {
            key: plu.key,
            description: plu.description.clone(),
            price_1: plu.price_1,
        }
    }
}

/// Two PLUs that want the same key after a merge.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluCollision {
    pub incoming: MovedPlu,
    pub existing: MovedPlu,
    /// `None` until the user decides.
    pub action: Option<PluCollisionAction>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentMovePreview {
    pub from_did: u32,
    pub from_name: Option<String>,
    pub to_did: u32,
    /// Name of the department that already has the destination number, if any.
    pub to_name: Option<String>,
    /// The destination has a department or PLUs that are not moving away.
    pub occupied: bool,
    /// Active PLUs already in an occupied destination.
    pub existing_plus: usize,
    /// PLUs that end up in the destination.
    pub moved_plus: usize,
    /// PLUs that would be deleted from the catalog.
    pub removed_plus: Vec<MovedPlu>,
    pub collisions: Vec<PluCollision>,
    /// Families the store uses that do not accept the destination number.
    pub unreachable_families: Vec<ScaleFamily>,
}

/// A scale holding PLUs under keys that stop being valid.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MoveScaleImpact {
    pub scale_id: Uuid,
    pub name: String,
    pub copies: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentMovePlan {
    /// Identifies the reviewed state; must be sent back to apply the moves.
    pub fingerprint: String,
    /// Every conflict has a decision, so the moves can be applied.
    pub ready: bool,
    pub moves: Vec<DepartmentMovePreview>,
    pub scales: Vec<MoveScaleImpact>,
    /// Saved keyboards that change and must be sent to their scales again.
    pub affected_keyboards: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentMoveApplyRequest {
    pub moves: Vec<DepartmentMove>,
    pub fingerprint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentMoveResult {
    pub backup_id: Option<String>,
    pub moved_plus: usize,
    pub removed_plus: usize,
    pub updated_keyboards: usize,
    /// Copies under an old key that scales still hold.
    pub stale_scale_copies: usize,
}

/// Writes that carry out a reviewed plan.
#[derive(Default)]
struct MoveSteps {
    /// Deleted PLUs.
    removed: Vec<PluKey>,
    /// Moved PLUs, each with its `delta_hash` under the new key.
    remaps: Vec<(PluKeyRemap, String)>,
    /// Deleted PLUs whose place is taken by the destination's own PLU.
    absorbed: Vec<PluKeyRemap>,
}

impl MoveSteps {
    /// Where each old key points now, for keyboards and the move history.
    fn key_map(&self) -> HashMap<PluKey, PluKey> {
        self.remaps
            .iter()
            .map(|(remap, _)| remap)
            .chain(&self.absorbed)
            .map(|r| (r.from, r.to))
            .collect()
    }
}

fn invalid(message: String) -> AppError {
    AppError::Validation(message)
}

/// Reports what the moves would change and which decisions are missing. Writes nothing.
pub async fn plan_department_moves(
    db: &Database,
    store_id: Uuid,
    moves: &[DepartmentMove],
) -> Result<DepartmentMovePlan, AppError> {
    Ok(build_plan(db, store_id, moves).await?.0)
}

async fn build_plan(
    db: &Database,
    store_id: Uuid,
    moves: &[DepartmentMove],
) -> Result<(DepartmentMovePlan, MoveSteps), AppError> {
    let sources: HashSet<u32> = moves.iter().map(|m| m.from_did).collect();
    let targets: HashSet<u32> = moves.iter().map(|m| m.to_did).collect();
    if moves.is_empty() {
        return Err(invalid("No hay departamentos que mover".to_string()));
    }
    if sources.len() != moves.len() || targets.len() != moves.len() {
        return Err(invalid(
            "Cada departamento se puede mover una sola vez y a un destino distinto".to_string(),
        ));
    }

    // Taken before reading, so a change made meanwhile makes the plan stale instead of wrong.
    let fingerprint = {
        let mut conn = db.pool().acquire().await.map_err(StorageError::from)?;
        let touched = sources.union(&targets).copied().collect();
        let busy = scales_with_unfinished_moves(&mut conn, store_id, Some(&touched)).await?;
        if !busy.is_empty() {
            return Err(invalid(format!(
                "Estos departamentos tienen un movimiento pendiente en: {}",
                busy.join(", ")
            )));
        }
        fingerprint(&mut conn, store_id, moves).await?
    };
    let plus = PluRepository::new(db.pool().clone())
        .list_active(store_id)
        .await?;
    let departments: BTreeMap<u32, Department> = MasterTablesRepository::new(db.pool().clone())
        .list_departments(store_id)
        .await?
        .into_iter()
        .map(|d| (d.did, d))
        .collect();
    let scales = ScaleRepository::new(db.pool().clone())
        .list_active(store_id)
        .await?;
    let mut plus_by_did: BTreeMap<u32, BTreeMap<u64, &Plu>> = BTreeMap::new();
    for plu in &plus {
        plus_by_did
            .entry(plu.key.did)
            .or_default()
            .insert(plu.key.plu, plu);
    }

    let mut steps = MoveSteps::default();
    let mut previews = Vec::with_capacity(moves.len());
    let mut ready = true;
    let no_plus = BTreeMap::new();

    for m in moves {
        if m.from_did == m.to_did {
            return Err(invalid(format!(
                "El departamento {} ya tiene ese número",
                m.from_did
            )));
        }
        if m.to_did > MAX_DID {
            return Err(invalid(format!(
                "El número de departamento {} supera el máximo ({MAX_DID})",
                m.to_did
            )));
        }
        let from_dept = departments.get(&m.from_did);
        let incoming = plus_by_did.get(&m.from_did).unwrap_or(&no_plus);
        if from_dept.is_none() && incoming.is_empty() {
            return Err(invalid(format!(
                "El departamento {} no existe en el catálogo",
                m.from_did
            )));
        }

        // A destination that is itself moving away is free by the time this one arrives.
        let vacated = sources.contains(&m.to_did);
        let to_dept = departments.get(&m.to_did).filter(|_| !vacated);
        let existing = plus_by_did
            .get(&m.to_did)
            .filter(|_| !vacated)
            .unwrap_or(&no_plus);
        let occupied = to_dept.is_some() || !existing.is_empty();
        let action = m.if_occupied.filter(|_| occupied);
        ready &= !occupied || action.is_some();

        let mut removed: Vec<&Plu> = Vec::new();
        let mut collisions = Vec::new();
        let mut moved_plus = 0;
        if action == Some(OccupiedAction::Replace) {
            removed.extend(existing.values().copied());
        }
        let decisions: HashMap<u64, PluCollisionAction> =
            m.collisions.iter().map(|c| (c.plu, c.action)).collect();
        let mut renumbered = HashSet::new();

        for (&number, &plu) in incoming {
            let mut to = PluKey::new(m.to_did, number)?;
            let clash = existing
                .get(&number)
                .filter(|_| action != Some(OccupiedAction::Replace));
            if let Some(&other) = clash {
                let decision = decisions.get(&number).copied();
                collisions.push(PluCollision {
                    incoming: plu.into(),
                    existing: other.into(),
                    action: decision,
                });
                match decision {
                    None => {
                        ready = false;
                        continue;
                    }
                    Some(PluCollisionAction::KeepExisting) => {
                        removed.push(plu);
                        steps.absorbed.push(PluKeyRemap { from: plu.key, to });
                        continue;
                    }
                    Some(PluCollisionAction::ReplaceExisting) => removed.push(other),
                    Some(PluCollisionAction::Renumber { plu: new_number }) => {
                        if existing.contains_key(&new_number)
                            || incoming.contains_key(&new_number)
                            || !renumbered.insert(new_number)
                        {
                            return Err(invalid(format!(
                                "El PLU {}:{new_number} ya está ocupado",
                                m.to_did
                            )));
                        }
                        to = PluKey::new(m.to_did, new_number)?;
                    }
                }
            }
            let mut relocated = plu.clone();
            relocated.key = to;
            steps.remaps.push((
                PluKeyRemap { from: plu.key, to },
                relocated.compute_delta_hash(),
            ));
            moved_plus += 1;
        }

        steps.removed.extend(removed.iter().map(|p| p.key));
        previews.push(DepartmentMovePreview {
            from_did: m.from_did,
            from_name: from_dept.map(|d| d.name.clone()),
            to_did: m.to_did,
            to_name: to_dept.map(|d| d.name.clone()),
            occupied,
            existing_plus: existing.len(),
            moved_plus,
            removed_plus: removed.into_iter().map(MovedPlu::from).collect(),
            collisions,
            unreachable_families: [ScaleFamily::AveryBerkelXs, ScaleFamily::AveryBerkelXti]
                .into_iter()
                .filter(|f| scales.iter().any(|s| s.family == *f) && !accepts_did(*f, m.to_did))
                .collect(),
        });
    }

    let mut conn = db.pool().acquire().await.map_err(StorageError::from)?;
    let affected_keyboards = keyboards_to_rewrite(
        &mut conn,
        &store_id.to_string(),
        &keyboard_remap(moves, &steps),
    )
    .await?
    .len();
    let vacated_keys: HashSet<PluKey> = steps
        .remaps
        .iter()
        .map(|(r, _)| r.from)
        .chain(steps.removed.iter().copied())
        .collect();
    let mut impacts = Vec::new();
    for scale in &scales {
        let held: Vec<(i64, i64)> =
            sqlx::query_as("SELECT did, plu_number FROM scale_plu_checksums WHERE scale_id = ?")
                .bind(scale.id.to_string())
                .fetch_all(&mut *conn)
                .await
                .map_err(StorageError::from)?;
        let held: HashSet<(i64, i64)> = held.into_iter().collect();
        let copies = vacated_keys
            .iter()
            .filter(|k| held.contains(&key_columns(**k)))
            .count();
        if copies > 0 {
            impacts.push(MoveScaleImpact {
                scale_id: scale.id,
                name: scale.name.clone(),
                copies,
            });
        }
    }

    let plan = DepartmentMovePlan {
        fingerprint,
        ready,
        moves: previews,
        scales: impacts,
        affected_keyboards,
    };
    Ok((plan, steps))
}

/// Carries out moves whose plan is ready. Either everything changes or nothing does.
pub(crate) async fn apply_department_moves(
    app: &OpenScaleApp,
    req: &DepartmentMoveApplyRequest,
    backups_dir: Option<&Path>,
    app_version: &str,
) -> Result<DepartmentMoveResult, AppError> {
    let stale = || {
        invalid(
            "Los departamentos cambiaron después de la revisión; revísalos de nuevo".to_string(),
        )
    };
    let (plan, steps) = build_plan(&app.db, app.store_id, &req.moves).await?;
    if plan.fingerprint != req.fingerprint {
        return Err(stale());
    }
    if !plan.ready {
        return Err(invalid(
            "Faltan decisiones sobre departamentos o productos que chocan".to_string(),
        ));
    }

    let backup_id = match backups_dir {
        Some(dir) => {
            let entry = app
                .create_database_backup(
                    dir,
                    DatabaseBackupSelection::default(),
                    BackupTrigger::PreRestore,
                    Some("Respaldo automático previo a mover departamentos".to_string()),
                    app_version,
                )
                .await?;
            Some(entry.manifest.id)
        }
        None => None,
    };

    // Lets every sync in progress finish: one that already read the old numbers would send them
    // after the move. Always in the same order, so two moves cannot wait for each other.
    let scales = scales_with_department(app).await?;
    let mut guards = Vec::with_capacity(scales.len());
    for (scale, _) in &scales {
        guards.push(app.sync.lock_scale(scale.id).await);
    }

    // Takes the write lock first: nothing can change between the check and the writes.
    let mut tx = app
        .db
        .pool()
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(StorageError::from)?;
    if fingerprint(&mut tx, app.store_id, &req.moves).await? != req.fingerprint {
        return Err(stale());
    }
    let updated_keyboards = write_moves(
        &mut tx,
        app.store_id,
        req,
        &plan,
        &steps,
        &scales,
        backup_id.as_deref(),
    )
    .await?;
    tx.commit().await.map_err(StorageError::from)?;

    Ok(DepartmentMoveResult {
        backup_id,
        moved_plus: steps.remaps.len(),
        removed_plus: steps.removed.len(),
        updated_keyboards,
        stale_scale_copies: plan.scales.iter().map(|s| s.copies).sum(),
    })
}

async fn write_moves(
    conn: &mut SqliteConnection,
    store_id: Uuid,
    req: &DepartmentMoveApplyRequest,
    plan: &DepartmentMovePlan,
    steps: &MoveSteps,
    scales: &[(Scale, Option<u32>)],
    backup_id: Option<&str>,
) -> Result<usize, StorageError> {
    let store = store_id.to_string();
    let now = Utc::now().to_rfc3339();

    // The surviving PLU takes over the branches that sold the one it absorbs.
    for PluKeyRemap { from, to } in &steps.absorbed {
        sqlx::query(
            r#"
            INSERT OR IGNORE INTO branch_plus (branch_id, did, plu_number, created_at)
            SELECT branch_id, ?, ?, created_at FROM branch_plus
            WHERE did = ? AND plu_number = ?
              AND branch_id IN (SELECT id FROM branches WHERE store_id = ?)
            "#,
        )
        .bind(i64::from(to.did))
        .bind(to.plu as i64)
        .bind(i64::from(from.did))
        .bind(from.plu as i64)
        .bind(&store)
        .execute(&mut *conn)
        .await?;
    }
    for &key in &steps.removed {
        let columns = key_columns(key);
        sqlx::query(
            r#"
            UPDATE plus SET deleted_at = ?, updated_at = ?, sync_version = sync_version + 1
            WHERE store_id = ? AND did = ? AND plu_number = ? AND deleted_at IS NULL
            "#,
        )
        .bind(&now)
        .bind(&now)
        .bind(&store)
        .bind(columns.0)
        .bind(columns.1)
        .execute(&mut *conn)
        .await?;
        clear_branch_key(conn, BRANCH_PLUS, &store, columns).await?;
        clear_branch_key(conn, BRANCH_PRICES, &store, columns).await?;
    }

    let remaps: Vec<PluKeyRemap> = steps.remaps.iter().map(|(r, _)| r.clone()).collect();
    remap_plu_keys(conn, &store, &now, &remaps).await?;
    for (remap, delta_hash) in &steps.remaps {
        sqlx::query(
            "UPDATE plus SET delta_hash = ? WHERE store_id = ? AND did = ? AND plu_number = ?",
        )
        .bind(delta_hash)
        .bind(&store)
        .bind(i64::from(remap.to.did))
        .bind(remap.to.plu as i64)
        .execute(&mut *conn)
        .await?;
    }

    move_department_rows(conn, &store, &now, &req.moves, plan).await?;
    let keyboards =
        rewrite_keyboards(conn, &store, &now, &keyboard_remap(&req.moves, steps)).await?;
    let departments = record_moves(conn, &store, &now, req, plan, steps, backup_id).await?;
    // The answer "leave it out" was about a number the department no longer has.
    for m in &req.moves {
        sqlx::query("DELETE FROM department_family_exclusions WHERE store_id = ? AND did = ?")
            .bind(&store)
            .bind(i64::from(m.from_did))
            .execute(&mut *conn)
            .await?;
    }
    create_move_tasks(
        conn,
        &now,
        scales,
        &MovedCatalog {
            departments: &departments,
            keys: &steps.key_map(),
            removed: &steps.removed,
        },
    )
    .await?;
    Ok(keyboards)
}

/// Active scales ordered by id, each with the number of the department it is assigned to.
async fn scales_with_department(app: &OpenScaleApp) -> Result<Vec<(Scale, Option<u32>)>, AppError> {
    let dids: HashMap<Uuid, u32> = MasterTablesRepository::new(app.db.pool().clone())
        .list_departments(app.store_id)
        .await?
        .into_iter()
        .map(|d| (d.id, d.did))
        .collect();
    let mut scales = ScaleRepository::new(app.db.pool().clone())
        .list_active(app.store_id)
        .await?;
    scales.sort_by_key(|s| s.id);
    Ok(scales
        .into_iter()
        .map(|s| {
            let did = s.department_id.and_then(|id| dids.get(&id).copied());
            (s, did)
        })
        .collect())
}

async fn move_department_rows(
    conn: &mut SqliteConnection,
    store: &str,
    now: &str,
    moves: &[DepartmentMove],
    plan: &DepartmentMovePlan,
) -> Result<(), StorageError> {
    const SET_DID: &str = "UPDATE departments SET did = ?, updated_at = ?, \
        sync_version = sync_version + 1 WHERE store_id = ? AND did = ? AND deleted_at IS NULL";

    let mut relocated = Vec::new();
    for (idx, (m, preview)) in moves.iter().zip(&plan.moves).enumerate() {
        let Some(from_name) = &preview.from_name else {
            continue;
        };
        if preview.to_name.is_none() {
            relocated.push((parked_did(idx), m.to_did));
            sqlx::query(SET_DID)
                .bind(parked_did(idx))
                .bind(now)
                .bind(store)
                .bind(i64::from(m.from_did))
                .execute(&mut *conn)
                .await?;
            continue;
        }

        // The destination row survives; scales assigned to the moved department follow it.
        sqlx::query(
            r#"
            UPDATE scales SET updated_at = ?, sync_version = sync_version + 1, department_id =
                (SELECT id FROM departments WHERE store_id = ? AND did = ? AND deleted_at IS NULL)
            WHERE department_id =
                (SELECT id FROM departments WHERE store_id = ? AND did = ? AND deleted_at IS NULL)
            "#,
        )
        .bind(now)
        .bind(store)
        .bind(i64::from(m.to_did))
        .bind(store)
        .bind(i64::from(m.from_did))
        .execute(&mut *conn)
        .await?;
        if m.if_occupied == Some(OccupiedAction::Replace) {
            sqlx::query(
                "UPDATE departments SET name = ?, updated_at = ?, sync_version = sync_version + 1 \
                 WHERE store_id = ? AND did = ? AND deleted_at IS NULL",
            )
            .bind(from_name)
            .bind(now)
            .bind(store)
            .bind(i64::from(m.to_did))
            .execute(&mut *conn)
            .await?;
        }
        sqlx::query(
            "UPDATE departments SET deleted_at = ?, updated_at = ?, sync_version = sync_version + 1 \
             WHERE store_id = ? AND did = ? AND deleted_at IS NULL",
        )
        .bind(now)
        .bind(now)
        .bind(store)
        .bind(i64::from(m.from_did))
        .execute(&mut *conn)
        .await?;
    }

    for (parked, to_did) in relocated {
        sqlx::query(
            "DELETE FROM departments WHERE store_id = ? AND did = ? AND deleted_at IS NOT NULL",
        )
        .bind(store)
        .bind(i64::from(to_did))
        .execute(&mut *conn)
        .await?;
        sqlx::query(SET_DID)
            .bind(i64::from(to_did))
            .bind(now)
            .bind(store)
            .bind(parked)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

async fn record_moves(
    conn: &mut SqliteConnection,
    store: &str,
    now: &str,
    req: &DepartmentMoveApplyRequest,
    plan: &DepartmentMovePlan,
    steps: &MoveSteps,
    backup_id: Option<&str>,
) -> Result<Vec<MovedDepartment>, StorageError> {
    let mut move_ids = HashMap::new();
    for (m, preview) in req.moves.iter().zip(&plan.moves) {
        let id = new_id().to_string();
        let mode = match m.if_occupied.filter(|_| preview.occupied) {
            None => "move",
            Some(OccupiedAction::Merge) => "merge",
            Some(OccupiedAction::Replace) => "replace",
        };
        sqlx::query(
            "INSERT INTO department_moves (id, store_id, from_did, to_did, mode, backup_id, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&id)
        .bind(store)
        .bind(i64::from(m.from_did))
        .bind(i64::from(m.to_did))
        .bind(mode)
        .bind(backup_id)
        .bind(now)
        .execute(&mut *conn)
        .await?;
        move_ids.insert(m.from_did, id);
    }
    for (from, to) in steps.key_map() {
        sqlx::query(
            "INSERT INTO plu_moves (move_id, from_did, from_plu_number, to_did, to_plu_number) \
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(&move_ids[&from.did])
        .bind(i64::from(from.did))
        .bind(from.plu as i64)
        .bind(i64::from(to.did))
        .bind(to.plu as i64)
        .execute(&mut *conn)
        .await?;
    }
    Ok(req
        .moves
        .iter()
        .map(|m| MovedDepartment {
            move_id: move_ids[&m.from_did].clone(),
            from_did: m.from_did,
            to_did: m.to_did,
        })
        .collect())
}

fn keyboard_remap(moves: &[DepartmentMove], steps: &MoveSteps) -> KeyboardRemap {
    KeyboardRemap {
        plus: steps.key_map(),
        departments: moves.iter().map(|m| (m.from_did, m.to_did)).collect(),
    }
}

/// Hash of the departments and PLUs the moves touch. Edits elsewhere do not change it.
async fn fingerprint(
    conn: &mut SqliteConnection,
    store_id: Uuid,
    moves: &[DepartmentMove],
) -> Result<String, StorageError> {
    let touched: BTreeSet<u32> = moves.iter().flat_map(|m| [m.from_did, m.to_did]).collect();
    let mut state = String::new();
    for did in touched {
        let rows: Vec<(String, i64, i64, String)> = sqlx::query_as(
            r#"
            SELECT id, -1 AS plu_number, sync_version, updated_at FROM departments
            WHERE store_id = ?1 AND did = ?2 AND deleted_at IS NULL
            UNION ALL
            SELECT id, plu_number, sync_version, updated_at FROM plus
            WHERE store_id = ?1 AND did = ?2 AND deleted_at IS NULL
            ORDER BY plu_number
            "#,
        )
        .bind(store_id.to_string())
        .bind(i64::from(did))
        .fetch_all(&mut *conn)
        .await?;
        state.push_str(&format!("#{did}\n"));
        for (id, plu, version, updated_at) in rows {
            state.push_str(&format!("{id} {plu} {version} {updated_at}\n"));
        }
    }
    Ok(sha256_hex(state.as_bytes()))
}

#[cfg(test)]
mod tests;
