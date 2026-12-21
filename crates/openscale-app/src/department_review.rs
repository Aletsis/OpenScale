//! Compares the departments of a scale with the catalog and applies what the user decides.
//!
//! A scale that was just added is not synchronized until this review finds nothing to ask, or the
//! user answers. The same review lets the user reconsider departments left out of a scale family.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;

use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{Department, Plu, PluKey, Scale, ScaleFamily, SyncMetadata};
use openscale_driver::DriverError;
use openscale_storage::repos::{MasterTablesRepository, PluRepository, ScaleRepository};
use openscale_storage::{StorageError, UnitOfWork};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::backup_engine::{BackupTrigger, ScaleBackupSelection};
use crate::department_moves::{
    DepartmentMove, DepartmentMoveApplyRequest, DepartmentMovePlan, DepartmentMoveResult,
};
use crate::error::AppError;
use crate::key_remap::key_columns;
use crate::move_delivery::{
    MovedCatalog, MovedDepartment, ScaleMoveStatus, accepts_did, create_move_tasks,
    create_overwrite_tasks,
};
use crate::service::OpenScaleApp;
use crate::sync_engine::{ExcludedDepartment, SyncEngine};

const FAMILIES: [ScaleFamily; 2] = [ScaleFamily::AveryBerkelXs, ScaleFamily::AveryBerkelXti];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DepartmentContent {
    pub did: u32,
    /// Empty when there are PLUs but no department with that number.
    pub name: String,
    pub plus: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewIssueKind {
    /// The catalog uses a number this scale does not accept.
    OutOfRange,
    /// The scale and the catalog use the same number for different things.
    DifferentContent,
    /// Only the scale has it, and other scales of the store do not accept its number.
    UnsupportedElsewhere,
}

/// A department the user has to decide about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReviewIssue {
    pub did: u32,
    pub kind: ReviewIssueKind,
    pub catalog: Option<DepartmentContent>,
    pub scale: Option<DepartmentContent>,
    /// Families that do not accept the number.
    pub families: Vec<ScaleFamily>,
    /// The user already chose to leave it out.
    pub acknowledged: bool,
    /// Free number every family accepts, if any is left.
    pub suggested_did: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleDepartmentReview {
    pub scale_id: Uuid,
    /// The scale receives nothing until the review is applied.
    pub pending: bool,
    /// Why the scale could not be read. Only range problems are known then.
    pub read_error: Option<String>,
    pub issues: Vec<ReviewIssue>,
    pub scale_departments: Vec<DepartmentContent>,
}

/// A department of the scale that enters the catalog, and the scale itself, under another number.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleDepartmentMove {
    pub from_did: u32,
    pub to_did: u32,
}

/// What the user answered.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReviewDecisions {
    /// Departments of the catalog that change number everywhere.
    #[serde(default)]
    pub moves: Vec<DepartmentMove>,
    /// Departments that stay out of the families that do not accept them.
    #[serde(default)]
    pub leave_out: Vec<u32>,
    /// Different names for the same department.
    #[serde(default)]
    pub same: Vec<u32>,
    #[serde(default)]
    pub scale_moves: Vec<ScaleDepartmentMove>,
    /// Departments whose products on the scale are replaced by the catalog's, after a backup.
    #[serde(default)]
    pub overwrite: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleReviewPlan {
    /// Plan of the catalog moves, if there are any.
    pub catalog: Option<DepartmentMovePlan>,
    /// Destinations the scale already uses for something else. Each needs another number or to be
    /// added to `overwrite`.
    pub clashes: Vec<DepartmentContent>,
    /// Departments without an answer.
    pub undecided: Vec<u32>,
    pub ready: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleReviewApplyRequest {
    pub decisions: ReviewDecisions,
    /// Fingerprint of the reviewed catalog plan. Required when there are catalog moves.
    #[serde(default)]
    pub fingerprint: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleReviewResult {
    pub moves: Option<DepartmentMoveResult>,
    pub scale_backup_id: Option<String>,
    /// Products of the scale that entered the catalog under another number.
    pub imported_plus: usize,
}

/// What the user should know about the departments of one scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleDepartmentNotice {
    pub scale_id: Uuid,
    pub review_pending: bool,
    pub excluded: Vec<ExcludedDepartment>,
    pub moving: Option<ScaleMoveStatus>,
}

/// A key that changed in an earlier department move.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct MovedKey {
    pub from: PluKey,
    pub to: PluKey,
    /// The catalog has a PLU under the new key.
    pub exists: bool,
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Validation(message.into())
}

fn same_name(a: &str, b: &str) -> bool {
    let (a, b) = (a.trim().to_lowercase(), b.trim().to_lowercase());
    // Scales may shorten long names.
    a == b || (a.len() >= 8 && b.len() >= 8 && (a.starts_with(&b) || b.starts_with(&a)))
}

/// Departments and PLUs of one side, the catalog or a scale.
#[derive(Default)]
struct Content {
    names: BTreeMap<u32, String>,
    plus: BTreeMap<PluKey, Plu>,
}

impl Content {
    fn new(departments: Vec<Department>, plus: Vec<Plu>) -> Self {
        Self {
            names: departments.into_iter().map(|d| (d.did, d.name)).collect(),
            plus: plus.into_iter().map(|p| (p.key, p)).collect(),
        }
    }

    fn dids(&self) -> BTreeSet<u32> {
        self.names
            .keys()
            .copied()
            .chain(self.plus.keys().map(|k| k.did))
            .collect()
    }

    fn plus_of(&self, did: u32) -> impl Iterator<Item = &Plu> {
        self.plus.values().filter(move |p| p.key.did == did)
    }

    fn department(&self, did: u32) -> Option<DepartmentContent> {
        let plus = self.plus_of(did).count();
        let name = self.names.get(&did);
        (name.is_some() || plus > 0).then(|| DepartmentContent {
            did,
            name: name.map(|n| n.trim().to_string()).unwrap_or_default(),
            plus,
        })
    }

    /// Whether department `did` here and `other_did` there are the same one.
    fn matches(&self, did: u32, other: &Content, other_did: u32) -> bool {
        let name = |c: &Content, did: u32| {
            c.names
                .get(&did)
                .map(|n| n.trim().to_string())
                .filter(|n| !n.is_empty())
        };
        if let (Some(a), Some(b)) = (name(self, did), name(other, other_did)) {
            return same_name(&a, &b);
        }
        // Without both names, only the products can tell.
        self.plus_of(did).all(|p| {
            PluKey::new(other_did, p.key.plu)
                .ok()
                .and_then(|k| other.plus.get(&k))
                .is_none_or(|o| same_name(&p.description, &o.description))
        })
    }
}

/// The state a review is computed from.
struct Comparison {
    scale: Scale,
    catalog: Content,
    on_scale: Content,
    review: ScaleDepartmentReview,
}

impl SyncEngine {
    pub(crate) async fn review_pending(&self, scale_id: Uuid) -> Result<bool, AppError> {
        let (pending,): (bool,) = sqlx::query_as(
            "SELECT EXISTS (SELECT 1 FROM scale_department_reviews WHERE scale_id = ?)",
        )
        .bind(scale_id.to_string())
        .fetch_one(self.db().pool())
        .await
        .map_err(StorageError::from)?;
        Ok(pending)
    }

    pub(crate) async fn set_review_pending(
        &self,
        scale_id: Uuid,
        pending: bool,
    ) -> Result<(), AppError> {
        let query = if pending {
            sqlx::query(
                "INSERT OR IGNORE INTO scale_department_reviews (scale_id, created_at) VALUES (?, ?)",
            )
            .bind(scale_id.to_string())
            .bind(Utc::now().to_rfc3339())
        } else {
            sqlx::query("DELETE FROM scale_department_reviews WHERE scale_id = ?")
                .bind(scale_id.to_string())
        };
        query
            .execute(self.db().pool())
            .await
            .map_err(StorageError::from)?;
        Ok(())
    }

    /// Fails while a scale has departments the user must decide about. A pending review that finds
    /// nothing to ask is closed here.
    pub(crate) async fn require_reviewed(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
    ) -> Result<(), AppError> {
        if !self.review_pending(scale_id).await? {
            return Ok(());
        }
        let review = self.compare(store_id, scale_id, false).await?.review;
        if review.read_error.is_none() && review.issues.is_empty() {
            return self.set_review_pending(scale_id, false).await;
        }
        Err(invalid(
            "Falta revisar los departamentos de esta báscula antes de enviarle o importar datos",
        ))
    }

    async fn read_scale(&self, scale_id: Uuid) -> Result<Content, AppError> {
        let handle = self.scales().get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        let plus = match handle.list_plus(None, None).await {
            Err(AppError::Driver(DriverError::Unsupported(_))) => Vec::new(),
            other => other?,
        };
        let departments = match handle.list_departments().await {
            Err(AppError::Driver(DriverError::Unsupported(_))) => Vec::new(),
            other => other?,
        };
        Ok(Content::new(departments, plus))
    }

    async fn compare(
        &self,
        store_id: Uuid,
        scale_id: Uuid,
        include_acknowledged: bool,
    ) -> Result<Comparison, AppError> {
        let scales = ScaleRepository::new(self.db().pool().clone())
            .list_active(store_id)
            .await?;
        let scale = scales
            .iter()
            .find(|s| s.id == scale_id)
            .cloned()
            .ok_or(AppError::ScaleNotRegistered(scale_id))?;
        let master = MasterTablesRepository::new(self.db().pool().clone());
        let catalog = Content::new(
            master.list_departments(store_id).await?,
            PluRepository::new(self.db().pool().clone())
                .list_active(store_id)
                .await?,
        );
        let acknowledged: HashSet<(ScaleFamily, u32)> = master
            .list_department_exclusions(store_id)
            .await?
            .into_iter()
            .collect();
        let pending = self.review_pending(scale_id).await?;
        let (on_scale, read_error) = match self.read_scale(scale_id).await {
            Ok(content) => (content, None),
            Err(err) if matches!(err, AppError::Driver(_) | AppError::ActorUnavailable) => {
                (Content::default(), Some(err.to_string()))
            }
            Err(err) => return Err(err),
        };

        let mut issues = Vec::new();
        for excluded in self
            .scale_catalog(store_id, scale_id)
            .await?
            .excluded_departments
        {
            if excluded.acknowledged && !include_acknowledged {
                continue;
            }
            issues.push(ReviewIssue {
                did: excluded.did,
                kind: ReviewIssueKind::OutOfRange,
                catalog: catalog.department(excluded.did),
                scale: None,
                families: vec![scale.family],
                acknowledged: excluded.acknowledged,
                suggested_did: None,
            });
        }
        // The contents matter only until they are reviewed: afterwards the scale is kept in sync.
        if pending {
            let moving = self.keys_being_moved(scale_id).await?;
            for did in on_scale.dids() {
                // Its last products are already on their way to another number.
                if on_scale.plus_of(did).next().is_some()
                    && on_scale.plus_of(did).all(|p| moving.contains(&p.key))
                {
                    continue;
                }
                let local = catalog.department(did);
                let (kind, families) = if local.is_some() {
                    if on_scale.matches(did, &catalog, did) {
                        continue;
                    }
                    (ReviewIssueKind::DifferentContent, Vec::new())
                } else {
                    let families: Vec<ScaleFamily> = FAMILIES
                        .into_iter()
                        .filter(|f| {
                            scales.iter().any(|s| s.family == *f)
                                && !accepts_did(*f, did)
                                && !acknowledged.contains(&(*f, did))
                        })
                        .collect();
                    // An empty department is not worth a question.
                    if families.is_empty() || on_scale.plus_of(did).next().is_none() {
                        continue;
                    }
                    (ReviewIssueKind::UnsupportedElsewhere, families)
                };
                issues.push(ReviewIssue {
                    did,
                    kind,
                    catalog: local,
                    scale: on_scale.department(did),
                    families,
                    acknowledged: false,
                    suggested_did: None,
                });
            }
        }

        let used: BTreeSet<u32> = catalog.dids().union(&on_scale.dids()).copied().collect();
        let mut free = (1..=99).filter(|d| !used.contains(d));
        for issue in &mut issues {
            issue.suggested_did = free.next();
        }
        let scale_departments = on_scale
            .dids()
            .into_iter()
            .filter_map(|did| on_scale.department(did))
            .collect();
        Ok(Comparison {
            scale,
            catalog,
            on_scale,
            review: ScaleDepartmentReview {
                scale_id,
                pending,
                read_error,
                issues,
                scale_departments,
            },
        })
    }
}

impl Comparison {
    /// Departments of the scale that a catalog move would be mixed with.
    fn clashes(&self, decisions: &ReviewDecisions) -> Vec<DepartmentContent> {
        let leaving: HashSet<u32> = decisions.moves.iter().map(|m| m.from_did).collect();
        decisions
            .moves
            .iter()
            .filter(|m| accepts_did(self.scale.family, m.to_did))
            .filter(|m| !decisions.overwrite.contains(&m.to_did))
            // A destination the catalog keeps was compared with the scale on its own.
            .filter(|m| leaving.contains(&m.to_did) || self.catalog.department(m.to_did).is_none())
            .filter(|m| !self.on_scale.matches(m.to_did, &self.catalog, m.from_did))
            .filter_map(|m| self.on_scale.department(m.to_did))
            .collect()
    }

    fn undecided(&self, decisions: &ReviewDecisions) -> Vec<u32> {
        let moved = |did| decisions.moves.iter().any(|m| m.from_did == did);
        let scale_moved = |did| decisions.scale_moves.iter().any(|m| m.from_did == did);
        self.review
            .issues
            .iter()
            .filter(|i| match i.kind {
                ReviewIssueKind::OutOfRange => {
                    !(i.acknowledged || moved(i.did) || decisions.leave_out.contains(&i.did))
                }
                ReviewIssueKind::DifferentContent => {
                    !(moved(i.did)
                        || scale_moved(i.did)
                        || decisions.same.contains(&i.did)
                        || decisions.overwrite.contains(&i.did))
                }
                ReviewIssueKind::UnsupportedElsewhere => {
                    !(scale_moved(i.did) || decisions.leave_out.contains(&i.did))
                }
            })
            .map(|i| i.did)
            .collect()
    }

    fn check_scale_moves(&self, decisions: &ReviewDecisions) -> Result<(), AppError> {
        let catalog_targets: HashSet<u32> = decisions.moves.iter().map(|m| m.to_did).collect();
        let mut sources = HashSet::new();
        let mut targets = HashSet::new();
        for m in &decisions.scale_moves {
            if self.on_scale.department(m.from_did).is_none() || !sources.insert(m.from_did) {
                return Err(invalid(format!(
                    "La báscula no tiene un departamento {} que mover",
                    m.from_did
                )));
            }
            if catalog_targets.contains(&m.from_did) {
                return Err(invalid(format!(
                    "El número {} no puede recibir un departamento y liberarse a la vez",
                    m.from_did
                )));
            }
            if !accepts_did(self.scale.family, m.to_did) {
                return Err(invalid(format!(
                    "La báscula no admite el departamento {}",
                    m.to_did
                )));
            }
            if self.catalog.department(m.to_did).is_some()
                || self.on_scale.department(m.to_did).is_some()
                || catalog_targets.contains(&m.to_did)
                || !targets.insert(m.to_did)
            {
                return Err(invalid(format!(
                    "El departamento {} ya está ocupado; elige un número libre",
                    m.to_did
                )));
            }
        }
        Ok(())
    }

    /// Products of the scale that count as copies of the catalog's, so the moves replace them.
    fn held(&self, decisions: &ReviewDecisions) -> Vec<PluKey> {
        let different: HashSet<u32> = self
            .review
            .issues
            .iter()
            .filter(|i| i.kind == ReviewIssueKind::DifferentContent)
            .map(|i| i.did)
            .collect();
        self.on_scale
            .plus
            .keys()
            .copied()
            .filter(|k| {
                decisions.overwrite.contains(&k.did)
                    || (!different.contains(&k.did)
                        && self.catalog.plus.contains_key(k)
                        && decisions.moves.iter().any(|m| m.from_did == k.did))
            })
            .collect()
    }
}

async fn plan(
    app: &OpenScaleApp,
    comparison: &Comparison,
    decisions: &ReviewDecisions,
) -> Result<ScaleReviewPlan, AppError> {
    comparison.check_scale_moves(decisions)?;
    let catalog = if decisions.moves.is_empty() {
        None
    } else {
        Some(
            crate::department_moves::plan_department_moves(&app.db, app.store_id, &decisions.moves)
                .await?,
        )
    };
    let clashes = comparison.clashes(decisions);
    let undecided = comparison.undecided(decisions);
    Ok(ScaleReviewPlan {
        ready: undecided.is_empty()
            && clashes.is_empty()
            && catalog.as_ref().is_none_or(|p| p.ready),
        catalog,
        clashes,
        undecided,
    })
}

pub(crate) async fn review_scale(
    app: &OpenScaleApp,
    scale_id: Uuid,
    include_acknowledged: bool,
) -> Result<ScaleDepartmentReview, AppError> {
    let review = app
        .sync
        .compare(app.store_id, scale_id, include_acknowledged)
        .await?
        .review;
    if review.pending && review.read_error.is_none() && review.issues.is_empty() {
        app.sync.set_review_pending(scale_id, false).await?;
    }
    Ok(review)
}

pub(crate) async fn plan_scale_review(
    app: &OpenScaleApp,
    scale_id: Uuid,
    decisions: &ReviewDecisions,
) -> Result<ScaleReviewPlan, AppError> {
    let comparison = app.sync.compare(app.store_id, scale_id, true).await?;
    plan(app, &comparison, decisions).await
}

/// Applies the answers. The catalog changes here; every scale still has to carry out its part.
pub(crate) async fn apply_scale_review(
    app: &OpenScaleApp,
    scale_id: Uuid,
    req: &ScaleReviewApplyRequest,
    backups_dir: Option<&Path>,
    app_version: &str,
) -> Result<ScaleReviewResult, AppError> {
    let decisions = &req.decisions;
    let comparison = app.sync.compare(app.store_id, scale_id, true).await?;
    let needs_scale = comparison.review.pending
        || !decisions.overwrite.is_empty()
        || !decisions.scale_moves.is_empty();
    if let Some(error) = comparison
        .review
        .read_error
        .as_ref()
        .filter(|_| needs_scale)
    {
        return Err(invalid(format!("No se pudo leer la báscula: {error}")));
    }
    if !plan(app, &comparison, decisions).await?.ready {
        return Err(invalid(
            "Faltan decisiones, o la báscula cambió después de la revisión; revísala de nuevo",
        ));
    }

    let scale_backup_id = if decisions.overwrite.is_empty() {
        None
    } else {
        Some(back_up_scale(app, scale_id, backups_dir, app_version).await?)
    };

    let held = comparison.held(decisions);
    let added = record_held(app, scale_id, &held).await?;
    let moves = if decisions.moves.is_empty() {
        None
    } else {
        let request = DepartmentMoveApplyRequest {
            moves: decisions.moves.clone(),
            fingerprint: req.fingerprint.clone().unwrap_or_default(),
        };
        match crate::department_moves::apply_department_moves(
            app,
            &request,
            backups_dir,
            app_version,
        )
        .await
        {
            Ok(result) => Some(result),
            Err(err) => {
                // Nothing moved, so these products are still the scale's own.
                for key in added {
                    app.sync.delete_checksum(scale_id, key).await?;
                }
                return Err(err);
            }
        }
    };

    let _guard = app.sync.lock_scale(scale_id).await;
    // After the moves, so the replaced products are compared with what the numbers mean now.
    let wanted: HashSet<PluKey> = app
        .sync
        .effective_catalog_for_scale(app.store_id, scale_id)
        .await?
        .into_iter()
        .map(|p| p.key)
        .collect();
    let families: HashSet<ScaleFamily> = app
        .scale_repo()
        .list_active(app.store_id)
        .await?
        .into_iter()
        .map(|s| s.family)
        .collect();

    let now = Utc::now().to_rfc3339();
    let mut unit = app.db.begin_unit_of_work().await?;
    let imported_plus =
        import_scale_departments(&mut unit, &comparison, &decisions.scale_moves, &now).await?;
    for &did in &decisions.overwrite {
        let move_id = insert_history(&mut unit, app.store_id, did, did, "overwrite", &now).await?;
        let keys: Vec<PluKey> = comparison
            .on_scale
            .plus_of(did)
            .map(|p| p.key)
            .chain(wanted.iter().copied().filter(|k| k.did == did))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();
        create_overwrite_tasks(
            unit.connection(),
            scale_id,
            &move_id,
            did,
            &keys,
            &wanted,
            &now,
        )
        .await?;
    }
    for &did in &decisions.leave_out {
        for family in FAMILIES {
            if families.contains(&family) && !accepts_did(family, did) {
                unit.exclude_department(app.store_id, family, did).await?;
            }
        }
    }
    sqlx::query("DELETE FROM scale_department_reviews WHERE scale_id = ?")
        .bind(scale_id.to_string())
        .execute(unit.connection())
        .await
        .map_err(StorageError::from)?;
    unit.commit().await?;

    Ok(ScaleReviewResult {
        moves,
        scale_backup_id,
        imported_plus,
    })
}

async fn back_up_scale(
    app: &OpenScaleApp,
    scale_id: Uuid,
    backups_dir: Option<&Path>,
    app_version: &str,
) -> Result<String, AppError> {
    let dir = backups_dir.ok_or_else(|| {
        invalid("No se puede sobrescribir en la báscula sin una carpeta de respaldos")
    })?;
    let entry = app
        .create_scale_backup(
            dir,
            scale_id,
            ScaleBackupSelection::default(),
            BackupTrigger::PreRestore,
            Some("Respaldo automático previo a sobrescribir departamentos".to_string()),
            app_version,
        )
        .await?;
    Ok(entry.manifest.id)
}

/// Notes that the scale has copies under `keys`. Returns the ones that were not known.
async fn record_held(
    app: &OpenScaleApp,
    scale_id: Uuid,
    keys: &[PluKey],
) -> Result<Vec<PluKey>, AppError> {
    let known = app.sync.load_checksums(scale_id).await?;
    let added: Vec<PluKey> = keys
        .iter()
        .copied()
        .filter(|k| !known.contains_key(k))
        .collect();
    let now = Utc::now().to_rfc3339();
    let mut unit = app.db.begin_unit_of_work().await?;
    for &key in &added {
        // Without a hash, so a sync never takes it as up to date.
        unit.upsert_plu_checksum(scale_id, key, "", None, &now)
            .await?;
    }
    unit.commit().await?;
    Ok(added)
}

async fn insert_history(
    unit: &mut UnitOfWork,
    store_id: Uuid,
    from_did: u32,
    to_did: u32,
    mode: &str,
    now: &str,
) -> Result<String, StorageError> {
    let id = new_id().to_string();
    sqlx::query(
        "INSERT INTO department_moves (id, store_id, from_did, to_did, mode, created_at) \
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(store_id.to_string())
    .bind(i64::from(from_did))
    .bind(i64::from(to_did))
    .bind(mode)
    .bind(now)
    .execute(unit.connection())
    .await?;
    Ok(id)
}

/// Adds departments of the scale to the catalog under their new number, and plans the same change
/// on the scale.
async fn import_scale_departments(
    unit: &mut UnitOfWork,
    comparison: &Comparison,
    moves: &[ScaleDepartmentMove],
    now: &str,
) -> Result<usize, AppError> {
    if moves.is_empty() {
        return Ok(0);
    }
    let scale = &comparison.scale;
    let store_id = scale.meta.store_id;
    let mut departments = Vec::new();
    let mut keys = HashMap::new();
    for m in moves {
        let name = comparison
            .on_scale
            .department(m.from_did)
            .map(|d| d.name)
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| format!("Departamento {}", m.to_did));
        unit.upsert_department(&Department {
            id: new_id(),
            did: m.to_did,
            name,
            media_id: None,
            meta: SyncMetadata::new(store_id),
        })
        .await?;
        for on_scale in comparison.on_scale.plus_of(m.from_did) {
            let key = PluKey::new(m.to_did, on_scale.key.plu)?;
            let mut plu = on_scale.clone();
            plu.id = new_id();
            plu.key = key;
            plu.meta = SyncMetadata::new(store_id);
            plu.delta_hash = plu.compute_delta_hash();
            unit.upsert_plu(&plu).await?;
            unit.upsert_plu_checksum(scale.id, on_scale.key, "", None, now)
                .await?;
            // A branch with its own assortment must keep selling what its scale already had.
            sqlx::query(
                "INSERT OR IGNORE INTO branch_plus (branch_id, did, plu_number, created_at) \
                 SELECT id, ?, ?, ? FROM branches WHERE id = ? AND catalog_mode = 'selected'",
            )
            .bind(key_columns(key).0)
            .bind(key_columns(key).1)
            .bind(now)
            .bind(scale.branch_id.map(|id| id.to_string()))
            .execute(unit.connection())
            .await
            .map_err(StorageError::from)?;
            keys.insert(on_scale.key, key);
        }
        departments.push(MovedDepartment {
            move_id: insert_history(unit, store_id, m.from_did, m.to_did, "import", now).await?,
            from_did: m.from_did,
            to_did: m.to_did,
        });
    }
    create_move_tasks(
        unit.connection(),
        now,
        &[(scale.clone(), None)],
        &MovedCatalog {
            departments: &departments,
            keys: &keys,
            removed: &[],
        },
    )
    .await?;
    Ok(keys.len())
}

/// Backs the scale up and lets the pending moves replace the products that stopped them.
pub(crate) async fn overwrite_refused_products(
    app: &OpenScaleApp,
    scale_id: Uuid,
    backups_dir: &Path,
    app_version: &str,
) -> Result<String, AppError> {
    let backup = back_up_scale(app, scale_id, Some(backups_dir), app_version).await?;
    let keys = app.sync.refused_keys(scale_id).await?;
    record_held(app, scale_id, &keys).await?;
    Ok(backup)
}

pub(crate) async fn list_department_notices(
    app: &OpenScaleApp,
) -> Result<Vec<ScaleDepartmentNotice>, AppError> {
    let mut moving: HashMap<Uuid, ScaleMoveStatus> = app
        .sync
        .list_scale_move_status(app.store_id)
        .await?
        .into_iter()
        .map(|s| (s.scale_id, s))
        .collect();
    let mut notices = Vec::new();
    for scale in app.scale_repo().list_active(app.store_id).await? {
        let notice = ScaleDepartmentNotice {
            scale_id: scale.id,
            review_pending: app.sync.review_pending(scale.id).await?,
            excluded: app
                .sync
                .scale_catalog(app.store_id, scale.id)
                .await?
                .excluded_departments,
            moving: moving.remove(&scale.id),
        };
        if notice.review_pending || !notice.excluded.is_empty() || notice.moving.is_some() {
            notices.push(notice);
        }
    }
    Ok(notices)
}

/// Departments and PLUs, as `(did, plu)`, that moves confirmed together renumbered.
type MoveBatch = (HashMap<i64, i64>, HashMap<(i64, i64), (i64, i64)>);

/// Finds which of these keys stopped existing in an earlier department move, and where they went.
pub(crate) async fn find_moved_keys(
    app: &OpenScaleApp,
    keys: &[PluKey],
) -> Result<Vec<MovedKey>, AppError> {
    let catalog = Content::new(
        app.master_tables_repo()
            .list_departments(app.store_id)
            .await?,
        app.plu_repo().list_active(app.store_id).await?,
    );
    // Moves confirmed together share their timestamp and happened at once.
    let departments: Vec<(String, i64, i64)> = sqlx::query_as(
        "SELECT created_at, from_did, to_did FROM department_moves \
         WHERE store_id = ? AND mode IN ('move', 'merge', 'replace') ORDER BY created_at",
    )
    .bind(app.store_id.to_string())
    .fetch_all(app.db.pool())
    .await
    .map_err(StorageError::from)?;
    let plus: Vec<(String, i64, i64, i64, i64)> = sqlx::query_as(
        "SELECT m.created_at, p.from_did, p.from_plu_number, p.to_did, p.to_plu_number \
         FROM plu_moves p JOIN department_moves m ON m.id = p.move_id WHERE m.store_id = ?",
    )
    .bind(app.store_id.to_string())
    .fetch_all(app.db.pool())
    .await
    .map_err(StorageError::from)?;
    let mut batches: BTreeMap<String, MoveBatch> = BTreeMap::new();
    for (at, from, to) in departments {
        batches.entry(at).or_default().0.insert(from, to);
    }
    for (at, from_did, from_plu, to_did, to_plu) in plus {
        batches
            .entry(at)
            .or_default()
            .1
            .insert((from_did, from_plu), (to_did, to_plu));
    }

    let mut found = Vec::new();
    for &from in keys {
        if catalog.plus.contains_key(&from) {
            continue;
        }
        let mut current = key_columns(from);
        let mut known = false;
        for (departments, plus) in batches.values() {
            if let Some(to) = plus.get(&current) {
                current = *to;
                known = true;
            } else if let Some(to) = departments.get(&current.0) {
                current.0 = *to;
            }
        }
        // A number in use again means a new product, unless that very product is known to have moved.
        if current == key_columns(from) || (!known && catalog.names.contains_key(&from.did)) {
            continue;
        }
        let to = PluKey::new(current.0 as u32, current.1 as u64)?;
        found.push(MovedKey {
            from,
            to,
            exists: catalog.plus.contains_key(&to),
        });
    }
    Ok(found)
}
