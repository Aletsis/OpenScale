//! Carries department moves out on each scale.
//!
//! A move changes the catalog at once and leaves one ordered list of tasks per scale. Each PLU is
//! written under its new key, checked, and only then removed from the old one, so an interruption
//! can leave a duplicate on the scale but never a missing PLU. Whatever a scale could not finish
//! stays pending until it answers again.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::future::Future;

use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{Department, Plu, PluKey, Scale, ScaleFamily};
use openscale_driver::{DriverCapabilities, DriverError};
use openscale_storage::StorageError;
use openscale_storage::repos::{MasterTablesRepository, ScaleRepository};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::SqliteConnection;
use uuid::Uuid;

use crate::audit_engine::diff_plu_for_audit;
use crate::error::AppError;
use crate::key_remap::key_columns;
use crate::scale_manager::ScaleHandle;
use crate::sync_engine::{
    SyncEngine, SyncErrorKind, SyncItemFailure, classify_sync_error, is_transient_network_error,
    parse_plu_key,
};

/// Whether scales of `family` can hold a department with this number.
pub fn accepts_did(family: ScaleFamily, did: u32) -> bool {
    let capabilities = match family {
        ScaleFamily::AveryBerkelXs => DriverCapabilities::xs_default(),
        ScaleFamily::AveryBerkelXti => DriverCapabilities::xti_default(),
    };
    capabilities.did_range.contains(did)
}

/// What the department moves still require from one scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleMoveStatus {
    pub scale_id: Uuid,
    /// Steps that run by themselves once the scale answers.
    pub pending: usize,
    /// Steps the scale refused, which need the user.
    pub rejected: usize,
    pub last_error: Option<String>,
}

/// Outcome of one attempt to finish the moves pending on a scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MoveDeliveryReport {
    pub scale_id: Uuid,
    pub written_plus: usize,
    pub deleted_plus: usize,
    /// Steps still to be done.
    pub remaining: usize,
    /// Why the scale stopped answering, if it did.
    pub offline_reason: Option<String>,
    pub failures: Vec<SyncItemFailure>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MoveAction {
    Department,
    UpsertPlu,
    DefaultDepartment,
    DeletePlu,
    DeleteDepartment,
}

impl MoveAction {
    fn as_str(self) -> &'static str {
        match self {
            Self::Department => "department",
            Self::UpsertPlu => "upsert_plu",
            Self::DefaultDepartment => "default_department",
            Self::DeletePlu => "delete_plu",
            Self::DeleteDepartment => "delete_department",
        }
    }

    fn parse(value: &str) -> Result<Self, StorageError> {
        [
            Self::Department,
            Self::UpsertPlu,
            Self::DefaultDepartment,
            Self::DeletePlu,
            Self::DeleteDepartment,
        ]
        .into_iter()
        .find(|a| a.as_str() == value)
        .ok_or_else(|| StorageError::InvalidEnumValue {
            column: "scale_move_tasks.action",
            value: value.to_string(),
        })
    }
}

#[derive(Debug, Clone, sqlx::FromRow)]
struct TaskRow {
    id: String,
    move_id: String,
    action: String,
    did: Option<i64>,
    plu_number: Option<i64>,
    depends_on: Option<String>,
    status: String,
}

impl TaskRow {
    fn did(&self) -> Option<u32> {
        self.did.and_then(|d| u32::try_from(d).ok())
    }

    fn key(&self) -> Option<PluKey> {
        PluKey::new(self.did()?, u64::try_from(self.plu_number?).ok()?).ok()
    }

    fn label(&self) -> String {
        match (self.did, self.plu_number) {
            (Some(did), Some(plu)) => format!("{did}:{plu}"),
            (Some(did), None) => did.to_string(),
            _ => String::new(),
        }
    }
}

/// One department changing number, with the id its history row has.
pub(crate) struct MovedDepartment {
    pub move_id: String,
    pub from_did: u32,
    pub to_did: u32,
}

/// Everything a batch of moves changed in the catalog.
pub(crate) struct MovedCatalog<'a> {
    pub departments: &'a [MovedDepartment],
    /// Where each old key points now.
    pub keys: &'a HashMap<PluKey, PluKey>,
    /// PLUs deleted from the catalog.
    pub removed: &'a [PluKey],
}

/// Moves that free a number go before the one that takes it. A cycle has no such order and starts
/// anywhere.
fn freeing_order(moves: &[MovedDepartment]) -> Vec<&MovedDepartment> {
    let mut left: Vec<&MovedDepartment> = moves.iter().collect();
    let mut ordered = Vec::with_capacity(left.len());
    while !left.is_empty() {
        let next = left
            .iter()
            .position(|m| !left.iter().any(|other| other.from_did == m.to_did))
            .unwrap_or(0);
        ordered.push(left.remove(next));
    }
    ordered
}

struct NewTask {
    id: String,
    move_id: String,
    action: MoveAction,
    did: Option<u32>,
    plu: Option<u64>,
    depends_on: Option<String>,
}

impl NewTask {
    fn new(move_id: &str, action: MoveAction, did: Option<u32>, plu: Option<u64>) -> Self {
        Self {
            id: new_id().to_string(),
            move_id: move_id.to_string(),
            action,
            did,
            plu,
            depends_on: None,
        }
    }
}

/// Plans the work of one scale. `held` are the keys it has, or may have, a copy under.
fn tasks_for_scale(
    family: ScaleFamily,
    assigned_did: Option<u32>,
    held: &HashSet<PluKey>,
    moved: &MovedCatalog<'_>,
) -> Vec<NewTask> {
    let mut tasks = Vec::new();
    let mut written: HashMap<PluKey, String> = HashMap::new();
    let mut old_keys: Vec<(&PluKey, &PluKey)> = moved.keys.iter().collect();
    old_keys.sort();

    for dept in freeing_order(moved.departments) {
        if !accepts_did(family, dept.to_did) {
            continue;
        }
        let mut writes = Vec::new();
        for &(from, to) in old_keys.iter().filter(|(f, _)| f.did == dept.from_did) {
            if written.contains_key(to) || !(held.contains(from) || held.contains(to)) {
                continue;
            }
            let mut task = NewTask::new(
                &dept.move_id,
                MoveAction::UpsertPlu,
                Some(to.did),
                Some(to.plu),
            );
            // Overwriting a key whose PLU also moved is safe only once that PLU has its new copy.
            task.depends_on = moved.keys.get(to).and_then(|z| written.get(z)).cloned();
            written.insert(*to, task.id.clone());
            writes.push(task);
        }
        if !writes.is_empty() || assigned_did == Some(dept.from_did) {
            tasks.push(NewTask::new(
                &dept.move_id,
                MoveAction::Department,
                Some(dept.to_did),
                None,
            ));
        }
        tasks.append(&mut writes);
    }

    let assigned_moves = moved
        .departments
        .iter()
        .any(|d| assigned_did == Some(d.from_did));
    if (!tasks.is_empty() || assigned_moves)
        && let Some(first) = moved.departments.first()
    {
        tasks.push(NewTask::new(
            &first.move_id,
            MoveAction::DefaultDepartment,
            None,
            None,
        ));
    }

    let taken: HashSet<&PluKey> = moved.keys.values().collect();
    let mut vacated: Vec<&PluKey> = moved
        .keys
        .keys()
        .chain(moved.removed)
        .filter(|k| held.contains(k) && !taken.contains(k))
        .collect();
    vacated.sort();
    vacated.dedup();
    for key in vacated {
        let copy = moved.keys.get(key);
        // A PLU that left for a number this family does not accept keeps its last copy.
        if copy.is_some_and(|to| !accepts_did(family, to.did)) {
            continue;
        }
        let Some(dept) = moved
            .departments
            .iter()
            .find(|d| d.from_did == key.did)
            .or_else(|| moved.departments.iter().find(|d| d.to_did == key.did))
        else {
            continue;
        };
        let mut task = NewTask::new(
            &dept.move_id,
            MoveAction::DeletePlu,
            Some(key.did),
            Some(key.plu),
        );
        task.depends_on = copy.and_then(|to| written.get(to)).cloned();
        tasks.push(task);
    }

    // Clean up vacated source department numbers once all PLUs and default department moved,
    // unless another move in the same plan reuses that number as a destination.
    let reused_targets: HashSet<u32> = moved.departments.iter().map(|d| d.to_did).collect();
    for dept in moved.departments {
        if reused_targets.contains(&dept.from_did)
            || !accepts_did(family, dept.from_did)
            || !accepts_did(family, dept.to_did)
        {
            continue;
        }
        if !tasks.is_empty() || assigned_did == Some(dept.from_did) {
            tasks.push(NewTask::new(
                &dept.move_id,
                MoveAction::DeleteDepartment,
                Some(dept.from_did),
                None,
            ));
        }
    }
    tasks
}

/// Creates the tasks of every scale, inside the transaction that moves the catalog.
pub(crate) async fn create_move_tasks(
    conn: &mut SqliteConnection,
    now: &str,
    scales: &[(Scale, Option<u32>)],
    moved: &MovedCatalog<'_>,
) -> Result<(), StorageError> {
    let touched: HashSet<PluKey> = moved
        .keys
        .iter()
        .flat_map(|(from, to)| [*from, *to])
        .chain(moved.removed.iter().copied())
        .collect();

    for (scale, assigned_did) in scales {
        let scale_id = scale.id.to_string();
        let recorded: Vec<(i64, i64)> =
            sqlx::query_as("SELECT did, plu_number FROM scale_plu_checksums WHERE scale_id = ?")
                .bind(&scale_id)
                .fetch_all(&mut *conn)
                .await?;
        let recorded: HashSet<(i64, i64)> = recorded.into_iter().collect();
        let mut held: HashSet<PluKey> = touched
            .iter()
            .copied()
            .filter(|k| recorded.contains(&key_columns(*k)))
            .collect();

        // The tasks take over whatever was queued for these PLUs. A queued write may have reached
        // the scale without being acknowledged, so its key counts as held.
        let queued: Vec<(String, String, String)> = sqlx::query_as(
            "SELECT id, entity_key, action FROM sync_job_items \
             WHERE scale_id = ? AND entity_type = 'plu' \
               AND status IN ('pending', 'failed_retryable', 'rejected')",
        )
        .bind(&scale_id)
        .fetch_all(&mut *conn)
        .await?;
        for (item_id, entity_key, action) in queued {
            let Some(key) = parse_plu_key(&entity_key).filter(|k| touched.contains(k)) else {
                continue;
            };
            if action != "delete" {
                held.insert(key);
            }
            sqlx::query(
                "UPDATE sync_job_items SET status = 'dismissed', retryable = 0, updated_at = ? \
                 WHERE id = ?",
            )
            .bind(now)
            .bind(item_id)
            .execute(&mut *conn)
            .await?;
        }

        let tasks = tasks_for_scale(scale.family, *assigned_did, &held, moved);
        insert_tasks(conn, &scale_id, tasks, now).await?;
    }
    Ok(())
}

async fn insert_tasks(
    conn: &mut SqliteConnection,
    scale_id: &str,
    tasks: Vec<NewTask>,
    now: &str,
) -> Result<(), StorageError> {
    for (seq, task) in tasks.into_iter().enumerate() {
        sqlx::query(
            "INSERT INTO scale_move_tasks \
             (id, move_id, scale_id, seq, action, did, plu_number, depends_on, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(task.id)
        .bind(task.move_id)
        .bind(scale_id)
        .bind(seq as i64)
        .bind(task.action.as_str())
        .bind(task.did.map(i64::from))
        .bind(task.plu.map(|p| p as i64))
        .bind(task.depends_on)
        .bind(now)
        .bind(now)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

/// Plans replacing a whole department of a scale with the catalog's: every key in `wanted` is
/// written and the rest are deleted.
pub(crate) async fn create_overwrite_tasks(
    conn: &mut SqliteConnection,
    scale_id: Uuid,
    move_id: &str,
    did: u32,
    keys: &[PluKey],
    wanted: &HashSet<PluKey>,
    now: &str,
) -> Result<(), StorageError> {
    let mut tasks = vec![NewTask::new(
        move_id,
        MoveAction::Department,
        Some(did),
        None,
    )];
    for action in [MoveAction::UpsertPlu, MoveAction::DeletePlu] {
        tasks.extend(
            keys.iter()
                .filter(|k| wanted.contains(k) == (action == MoveAction::UpsertPlu))
                .map(|k| NewTask::new(move_id, action, Some(k.did), Some(k.plu))),
        );
    }
    insert_tasks(conn, &scale_id.to_string(), tasks, now).await
}

/// Names of the scales still finishing a move of this store. With `dids`, only moves that involve
/// one of those departments count.
pub(crate) async fn scales_with_unfinished_moves(
    conn: &mut SqliteConnection,
    store_id: Uuid,
    dids: Option<&HashSet<u32>>,
) -> Result<Vec<String>, StorageError> {
    let rows: Vec<(String, i64, i64)> = sqlx::query_as(
        "SELECT DISTINCT s.name, m.from_did, m.to_did FROM scale_move_tasks t \
         JOIN department_moves m ON m.id = t.move_id \
         JOIN scales s ON s.id = t.scale_id \
         WHERE m.store_id = ? AND t.status <> 'done' AND s.deleted_at IS NULL \
         ORDER BY s.name",
    )
    .bind(store_id.to_string())
    .fetch_all(conn)
    .await?;
    let mut names = Vec::new();
    for (name, from, to) in rows {
        let involved = dids.is_none_or(|dids| {
            dids.iter()
                .any(|d| i64::from(*d) == from || i64::from(*d) == to)
        });
        if involved && !names.contains(&name) {
            names.push(name);
        }
    }
    Ok(names)
}

/// Runs a scale operation, reconnecting and repeating it once after a network error.
async fn with_reconnect<T, F, Fut>(handle: &ScaleHandle, op: F) -> Result<T, AppError>
where
    F: Fn() -> Fut,
    Fut: Future<Output = Result<T, AppError>>,
{
    match op().await {
        Err(err) if is_transient_network_error(&err) => {
            handle.connect().await?;
            op().await
        }
        other => other,
    }
}

fn refused(message: String) -> AppError {
    AppError::Driver(DriverError::Protocol {
        code: None,
        message,
    })
}

async fn read_plu(handle: &ScaleHandle, key: PluKey) -> Result<Option<Plu>, AppError> {
    match with_reconnect(handle, || handle.read_plu(key)).await {
        Err(AppError::Driver(DriverError::NotFound)) => Ok(None),
        other => other,
    }
}

/// Scales may shorten long names, so a shorter one still counts as the same product.
fn same_product(expected: &Plu, actual: &Plu) -> bool {
    let name = actual.description.trim();
    expected.description.trim() == name
        || (!name.is_empty() && expected.description.trim().starts_with(name))
}

/// Reads the default department out of a scale configuration, and builds the change that sets it.
fn default_department(config: &Value) -> Option<u32> {
    config
        .get("department_id")
        .and_then(Value::as_u64)
        .and_then(|d| u32::try_from(d).ok())
        .or_else(|| config.get("fields")?.get("DID")?.as_str()?.parse().ok())
}

fn with_default_department(mut config: Value, did: u32) -> Value {
    if config.get("department_id").is_some() {
        config["department_id"] = json!(did);
        config
    } else {
        // XTi merges a partial change by itself.
        json!({ "fields": { "DID": did.to_string() } })
    }
}

/// What a scale needs at hand to run its tasks.
struct Delivery<'a> {
    store_id: Uuid,
    scale: &'a Scale,
    handle: &'a ScaleHandle,
    departments: &'a BTreeMap<u32, Department>,
    /// Keys OpenScale knows the scale has a copy under.
    known: HashSet<PluKey>,
    warnings: Vec<String>,
}

impl SyncEngine {
    async fn unfinished_tasks(&self, scale_id: Uuid) -> Result<Vec<TaskRow>, AppError> {
        let rows = sqlx::query_as(
            "SELECT t.id, t.move_id, t.action, t.did, t.plu_number, t.depends_on, t.status \
             FROM scale_move_tasks t JOIN department_moves m ON m.id = t.move_id \
             WHERE t.scale_id = ? AND t.status <> 'done' \
             ORDER BY t.created_at, t.seq",
        )
        .bind(scale_id.to_string())
        .fetch_all(self.db().pool())
        .await
        .map_err(StorageError::from)?;
        Ok(rows)
    }

    /// PLU keys a scale is still moving. Nothing else may write or delete them meanwhile.
    pub(crate) async fn keys_being_moved(
        &self,
        scale_id: Uuid,
    ) -> Result<HashSet<PluKey>, AppError> {
        Ok(self
            .unfinished_tasks(scale_id)
            .await?
            .iter()
            .filter_map(TaskRow::key)
            .collect())
    }

    /// Destinations of the PLUs the scale refused.
    pub(crate) async fn refused_keys(&self, scale_id: Uuid) -> Result<Vec<PluKey>, AppError> {
        Ok(self
            .unfinished_tasks(scale_id)
            .await?
            .iter()
            .filter(|t| t.status == "rejected" && t.action == MoveAction::UpsertPlu.as_str())
            .filter_map(TaskRow::key)
            .collect())
    }

    pub(crate) async fn ensure_no_unfinished_moves(&self, scale_id: Uuid) -> Result<(), AppError> {
        if self.unfinished_tasks(scale_id).await?.is_empty() {
            return Ok(());
        }
        Err(AppError::Validation(
            "La báscula tiene un movimiento de departamento pendiente; complétalo antes de importar"
                .to_string(),
        ))
    }

    /// Whether a scale has steps that can run without the user.
    pub(crate) async fn has_runnable_moves(&self, scale_id: Uuid) -> Result<bool, AppError> {
        let (runnable,): (bool,) = sqlx::query_as(
            "SELECT EXISTS (SELECT 1 FROM scale_move_tasks t \
             JOIN department_moves m ON m.id = t.move_id \
             LEFT JOIN scale_move_tasks d ON d.id = t.depends_on \
             WHERE t.scale_id = ? AND t.status = 'pending' \
               AND (d.id IS NULL OR d.status = 'done'))",
        )
        .bind(scale_id.to_string())
        .fetch_one(self.db().pool())
        .await
        .map_err(StorageError::from)?;
        Ok(runnable)
    }

    /// Scales of the store that have not finished their department moves.
    pub async fn list_scale_move_status(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<ScaleMoveStatus>, AppError> {
        let rows: Vec<(String, i64, i64, Option<String>)> = sqlx::query_as(
            "SELECT t.scale_id, SUM(t.status = 'pending'), SUM(t.status = 'rejected'), \
                    MAX(t.error_message) \
             FROM scale_move_tasks t \
             JOIN department_moves m ON m.id = t.move_id \
             JOIN scales s ON s.id = t.scale_id \
             WHERE m.store_id = ? AND t.status <> 'done' AND s.deleted_at IS NULL \
             GROUP BY t.scale_id ORDER BY s.name",
        )
        .bind(store_id.to_string())
        .fetch_all(self.db().pool())
        .await
        .map_err(StorageError::from)?;
        rows.into_iter()
            .map(|(scale_id, pending, rejected, last_error)| {
                Ok(ScaleMoveStatus {
                    scale_id: Uuid::parse_str(&scale_id).map_err(StorageError::from)?,
                    pending: pending as usize,
                    rejected: rejected as usize,
                    last_error,
                })
            })
            .collect()
    }

    /// Continues the moves pending on a scale. Refused steps are repeated only when
    /// `include_rejected`, that is, when the user asked for it.
    pub async fn deliver_moves(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        include_rejected: bool,
    ) -> Result<MoveDeliveryReport, AppError> {
        let _guard = self.lock_scale(scale_id).await;
        // It may be another device now.
        self.require_reviewed(store_id, scale_id).await?;
        self.deliver_moves_locked(store_id, scale_id, include_rejected)
            .await
    }

    /// Same as [`Self::deliver_moves`], for callers that already hold the scale's lock.
    pub(crate) async fn deliver_moves_locked(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        include_rejected: bool,
    ) -> Result<MoveDeliveryReport, AppError> {
        let mut report = MoveDeliveryReport {
            scale_id,
            written_plus: 0,
            deleted_plus: 0,
            remaining: 0,
            offline_reason: None,
            failures: Vec::new(),
            warnings: Vec::new(),
        };
        let tasks = self.unfinished_tasks(scale_id).await?;
        if tasks.is_empty() {
            return Ok(report);
        }
        let scale = ScaleRepository::new(self.db().pool().clone())
            .get_by_id(store_id, scale_id)
            .await?
            .ok_or(AppError::ScaleNotRegistered(scale_id))?;
        let handle = self.scales().get(scale_id).await?;
        let departments = MasterTablesRepository::new(self.db().pool().clone())
            .list_departments(store_id)
            .await?
            .into_iter()
            .map(|d| (d.did, d))
            .collect();
        let mut delivery = Delivery {
            store_id,
            scale: &scale,
            handle: &handle,
            departments: &departments,
            known: self.load_checksums(scale_id).await?.into_keys().collect(),
            warnings: Vec::new(),
        };

        let mut unfinished: HashSet<&str> = tasks.iter().map(|t| t.id.as_str()).collect();
        for task in &tasks {
            let waits = task
                .depends_on
                .as_deref()
                .is_some_and(|id| unfinished.contains(id));
            if waits || (task.status == "rejected" && !include_rejected) {
                continue;
            }
            let action = MoveAction::parse(&task.action)?;
            match self.run_task(&mut delivery, task, action).await {
                Ok(changed) => {
                    unfinished.remove(task.id.as_str());
                    match action {
                        MoveAction::UpsertPlu if changed => report.written_plus += 1,
                        MoveAction::DeletePlu if changed => report.deleted_plus += 1,
                        _ => {}
                    }
                }
                // A local failure says nothing about the scale; the step runs again later.
                Err(err) if !matches!(err, AppError::Driver(_) | AppError::ActorUnavailable) => {
                    return Err(err);
                }
                Err(err) => {
                    let (error_kind, retryable) = classify_sync_error(&err);
                    let error = err.to_string();
                    let status = if retryable { "pending" } else { "rejected" };
                    self.set_task_status(&task.id, status, Some(&error)).await?;
                    tracing::warn!(
                        %scale_id, task = %task.action, target = %task.label(), %error,
                        "Department move step failed"
                    );
                    report.failures.push(SyncItemFailure {
                        entity_type: "department_move".to_string(),
                        entity_key: task.label(),
                        action: task.action.clone(),
                        error: error.clone(),
                        error_kind,
                        retryable,
                    });
                    if error_kind == SyncErrorKind::Network {
                        report.offline_reason = Some(error);
                        break;
                    }
                }
            }
        }
        report.remaining = unfinished.len();
        report.warnings = delivery.warnings;
        Ok(report)
    }

    async fn set_task_status(
        &self,
        id: &str,
        status: &str,
        error: Option<&str>,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE scale_move_tasks SET status = ?, error_message = ?, updated_at = ? WHERE id = ?",
        )
        .bind(status)
        .bind(error)
        .bind(Utc::now().to_rfc3339())
        .bind(id)
        .execute(self.db().pool())
        .await
        .map_err(StorageError::from)?;
        Ok(())
    }

    /// Runs a task and marks it done. Returns whether it changed the scale.
    ///
    /// Every task can be repeated: the scale may have done it without us learning about it.
    async fn run_task(
        &self,
        delivery: &mut Delivery<'_>,
        task: &TaskRow,
        action: MoveAction,
    ) -> Result<bool, AppError> {
        let changed = match (action, task.key(), task.did()) {
            (MoveAction::UpsertPlu, Some(key), _) => {
                return self.run_upsert(delivery, task, key).await;
            }
            (MoveAction::DeletePlu, Some(key), _) => self.run_delete(delivery, key).await?,
            (MoveAction::Department, _, Some(did)) => {
                Self::run_department(delivery, did).await?;
                true
            }
            (MoveAction::DefaultDepartment, _, _) => {
                self.run_default_department(delivery, task).await?;
                true
            }
            (MoveAction::DeleteDepartment, _, Some(did)) => {
                self.run_delete_department(delivery, did).await?
            }
            _ => false,
        };
        self.set_task_status(&task.id, "done", None).await?;
        Ok(changed)
    }

    async fn run_upsert(
        &self,
        delivery: &mut Delivery<'_>,
        task: &TaskRow,
        key: PluKey,
    ) -> Result<bool, AppError> {
        let scale_id = delivery.scale.id;
        let handle = delivery.handle;
        let mut changed = false;
        loop {
            let current = self
                .effective_plu_for_scale(delivery.store_id, scale_id, key)
                .await?;
            // Deleted or left out since the move: nothing to write.
            let Some(plu) = current else {
                self.set_task_status(&task.id, "done", None).await?;
                return Ok(changed);
            };

            // The scale may have a product OpenScale never sent. Only the user can discard it.
            if !delivery.known.contains(&key)
                && let Some(other) = read_plu(handle, key).await?
                && !same_product(&plu, &other)
            {
                return Err(refused(format!(
                    "La báscula ya tiene otro producto en {}:{} ({})",
                    key.did,
                    key.plu,
                    other.description.trim()
                )));
            }

            with_reconnect(handle, || handle.upsert_plu(plu.clone())).await?;
            match read_plu(handle, key).await {
                Ok(Some(written)) => {
                    let price_differs = diff_plu_for_audit(&plu, &written, delivery.scale.family)
                        .iter()
                        .any(|d| d.field == "price_1");
                    if price_differs {
                        return Err(refused(format!(
                            "La báscula no guardó el precio de {}:{}",
                            key.did, key.plu
                        )));
                    }
                }
                Ok(None) => {
                    return Err(refused(format!(
                        "La báscula no guardó el PLU {}:{}",
                        key.did, key.plu
                    )));
                }
                // Cannot be checked; the scale did accept the write.
                Err(AppError::Driver(DriverError::Unsupported(_))) => {}
                Err(err) => return Err(err),
            }
            self.record_full_plu_sync(scale_id, &plu).await?;
            delivery.known.insert(key);
            changed = true;
            self.set_task_status(&task.id, "done", None).await?;

            // A price changed while this was being sent was held back because the task was still
            // open, so it has to go out from here.
            let latest = self
                .effective_plu_for_scale(delivery.store_id, scale_id, key)
                .await?;
            if latest.is_none_or(|p| p.delta_hash == plu.delta_hash) {
                return Ok(true);
            }
            self.set_task_status(&task.id, "pending", None).await?;
        }
    }

    async fn run_delete(&self, delivery: &mut Delivery<'_>, key: PluKey) -> Result<bool, AppError> {
        let scale_id = delivery.scale.id;
        // Someone may have created a new PLU under the old key.
        if self
            .effective_plu_for_scale(delivery.store_id, scale_id, key)
            .await?
            .is_some()
        {
            return Ok(false);
        }
        let handle = delivery.handle;
        let deleted = with_reconnect(handle, || handle.delete_plu(key)).await;
        if let Err(err) = deleted {
            if is_transient_network_error(&err) {
                return Err(err);
            }
            // Some scales refuse to delete what is already gone.
            if !matches!(read_plu(handle, key).await, Ok(None)) {
                return Err(err);
            }
        }
        self.delete_checksum(scale_id, key).await?;
        delivery.known.remove(&key);
        Ok(true)
    }

    async fn run_department(delivery: &mut Delivery<'_>, did: u32) -> Result<(), AppError> {
        let Some(dept) = delivery.departments.get(&did) else {
            return Ok(());
        };
        let handle = delivery.handle;
        let on_scale = match with_reconnect(handle, || handle.list_departments()).await {
            Ok(list) => list.into_iter().find(|d| d.did == did),
            Err(err) if is_transient_network_error(&err) => return Err(err),
            Err(_) => None,
        };
        if let Some(existing) = &on_scale {
            let name = existing.name.trim();
            if name == dept.name.trim() {
                return Ok(());
            }
            if !name.is_empty() {
                delivery.warnings.push(format!(
                    "El departamento {did} de la báscula se llamaba {name} y ahora se llama {}",
                    dept.name.trim()
                ));
            }
        }
        with_reconnect(handle, || handle.upsert_department(dept.clone())).await
    }

    async fn run_delete_department(
        &self,
        delivery: &mut Delivery<'_>,
        did: u32,
    ) -> Result<bool, AppError> {
        // Do not remove a department if it was recreated locally or still has PLUs on this scale.
        if delivery.departments.contains_key(&did) || delivery.known.iter().any(|k| k.did == did) {
            return Ok(false);
        }
        let handle = delivery.handle;
        match with_reconnect(handle, || handle.delete_department(did)).await {
            Ok(()) => Ok(true),
            Err(AppError::Driver(DriverError::Unsupported(_))) => {
                delivery.warnings.push(format!(
                    "La báscula no permite borrar el departamento {did}; el nombre anterior permanece."
                ));
                Ok(false)
            }
            Err(err) if is_transient_network_error(&err) => Err(err),
            Err(err) => {
                delivery.warnings.push(format!(
                    "No se pudo borrar el departamento anterior {did} en la báscula: {err}"
                ));
                Ok(false)
            }
        }
    }

    /// Moves the scale's own default department along, if it was one of the moved ones.
    async fn run_default_department(
        &self,
        delivery: &mut Delivery<'_>,
        task: &TaskRow,
    ) -> Result<(), AppError> {
        let handle = delivery.handle;
        let config = match with_reconnect(handle, || handle.read_machine_config_json(None)).await {
            Ok(config) => config,
            Err(AppError::Driver(DriverError::Unsupported(_))) => return Ok(()),
            Err(err) => return Err(err),
        };
        let target = match task.did() {
            Some(did) => did,
            None => {
                let Some(current) = default_department(&config) else {
                    return Ok(());
                };
                // Every move confirmed together shares its timestamp.
                let target: Option<(i64,)> = sqlx::query_as(
                    "SELECT m.to_did FROM department_moves m \
                     JOIN department_moves b ON b.id = ? \
                      AND b.store_id = m.store_id AND b.created_at = m.created_at \
                     WHERE m.from_did = ?",
                )
                .bind(&task.move_id)
                .bind(i64::from(current))
                .fetch_optional(self.db().pool())
                .await
                .map_err(StorageError::from)?;
                let Some(target) = target
                    .and_then(|(d,)| u32::try_from(d).ok())
                    .filter(|d| accepts_did(delivery.scale.family, *d))
                else {
                    return Ok(());
                };
                // Saved before writing: after a lost reply the scale already has the new number,
                // and in a chain (0 -> 5, 5 -> 8) looking it up again would move it twice.
                sqlx::query("UPDATE scale_move_tasks SET did = ? WHERE id = ?")
                    .bind(i64::from(target))
                    .bind(&task.id)
                    .execute(self.db().pool())
                    .await
                    .map_err(StorageError::from)?;
                target
            }
        };
        if default_department(&config) == Some(target) {
            return Ok(());
        }
        let change = with_default_department(config, target);
        let written = with_reconnect(handle, || {
            handle.write_machine_config_json(None, change.clone())
        })
        .await;
        match written {
            Err(err) if is_transient_network_error(&err) => Err(err),
            // The products are already in place; this alone must not hold up later moves.
            Err(err) => {
                delivery.warnings.push(format!(
                    "No se pudo cambiar el departamento predeterminado de la báscula a {target} ({err})"
                ));
                Ok(())
            }
            Ok(_) => Ok(()),
        }
    }
}
