use std::collections::HashMap;

use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{BranchPluPrice, Permission, Plu, PluKey};
use openscale_storage::StorageError;
use openscale_storage::repos::{SyncJobItemRecord, SyncJobRecord};
use serde_json::json;
use tokio::task::JoinSet;
use uuid::Uuid;

use super::{OpenScaleApp, PriceChangeItem, PriceChangeReport, PriceChangeScaleResult};
use crate::error::AppError;
use crate::persistence_issues::PersistenceIssues;
use crate::sync_engine::{
    SyncErrorKind, SyncItemFailure, classify_sync_error, is_transient_network_error,
};

impl OpenScaleApp {
    /// Lists active PLUs in the local master catalog.
    pub async fn list_plus(&self) -> Result<Vec<Plu>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self.plu_repo().list_active(self.store_id).await?)
    }

    /// Fetches a PLU by its department and PLU number.
    pub async fn get_plu(&self, key: PluKey) -> Result<Option<Plu>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self.plu_repo().get_by_key(self.store_id, key).await?)
    }

    /// Stores the PLU and recalculates its hash used by delta synchronization.
    pub async fn upsert_plu(&self, mut plu: Plu) -> Result<Plu, AppError> {
        self.authorize(Permission::EditPlu)?;
        plu.delta_hash = plu.compute_delta_hash();
        self.plu_repo().upsert(&plu).await?;
        self.record_audit(
            "upsert_plu",
            "plu",
            Some(format!("{}:{}", plu.key.did, plu.key.plu)),
            Some(json!({
                "description": plu.description,
                "price_1": plu.price_1.0,
            })),
        )
        .await;
        Ok(plu)
    }

    /// Soft-deletes a PLU from the local master catalog.
    pub async fn delete_plu(&self, key: PluKey) -> Result<bool, AppError> {
        self.authorize(Permission::EditPlu)?;
        let deleted = self.plu_repo().soft_delete(self.store_id, key).await?;
        if deleted {
            self.record_audit(
                "delete_plu",
                "plu",
                Some(format!("{}:{}", key.did, key.plu)),
                None,
            )
            .await;
        }
        Ok(deleted)
    }

    /// Updates global Master Catalog prices (when `branch_id` is `None`) or per-branch price
    /// overrides (when `branch_id` is `Some`), records an audit entry, and optionally pushes fast
    /// `CHANGE_PRICE` (`CMD 5` on XS / `READONE+WRITE` on XTi) directly to each selected scale
    /// whose branch includes that PLU.
    ///
    /// When immediate writes are enabled, targets are processed concurrently and individual
    /// driver failures are retained in the returned report.
    pub async fn apply_price_changes(
        &self,
        items: Vec<PriceChangeItem>,
        target_scale_ids: Vec<Uuid>,
        send_immediately: bool,
        branch_id: Option<Uuid>,
    ) -> Result<PriceChangeReport, AppError> {
        self.authorize(Permission::ChangePrice)?;
        if send_immediately {
            self.authorize(Permission::RunSync)?;
        }
        let plu_repo = self.plu_repo();
        let branch_repo = self.branch_repo();
        let now = Utc::now();
        let mut updated_records: Vec<Plu> = Vec::new();
        let mut branch_overrides: Vec<BranchPluPrice> = Vec::new();
        let mut global_plus: HashMap<PluKey, Plu> = HashMap::new();
        let mut audits: Vec<(&str, String, serde_json::Value)> = Vec::new();

        let existing_branch_overrides: HashMap<PluKey, BranchPluPrice> = match branch_id {
            Some(bid) => branch_repo
                .list_plu_prices(bid)
                .await?
                .into_iter()
                .map(|p| (p.key, p))
                .collect(),
            None => HashMap::new(),
        };

        for item in &items {
            // A repeated key builds on the change planned earlier in this same batch.
            let current = match global_plus.get(&item.key) {
                Some(planned) => Some(planned.clone()),
                None => plu_repo.get_by_key(self.store_id, item.key).await?,
            };
            let Some(mut plu) = current else {
                continue;
            };

            if let Some(bid) = branch_id {
                let mut prev_effective = plu.clone();
                if let Some(ov) = existing_branch_overrides.get(&item.key) {
                    prev_effective.price_1 = ov.price_1;
                    prev_effective.price_2 = ov.price_2;
                    prev_effective.price_3 = ov.price_3;
                }
                let prev_p1 = prev_effective.price_1.0;

                let new_p1 = item.price_1;
                let new_p2 = item.price_2.unwrap_or(prev_effective.price_2);
                let new_p3 = item.price_3.unwrap_or(prev_effective.price_3);

                branch_overrides.push(BranchPluPrice {
                    branch_id: bid,
                    key: item.key,
                    price_1: new_p1,
                    price_2: new_p2,
                    price_3: new_p3,
                    updated_at: now,
                });

                plu.price_1 = new_p1;
                plu.price_2 = new_p2;
                plu.price_3 = new_p3;
                plu.delta_hash = plu.compute_delta_hash();

                audits.push((
                    "branch_plu",
                    format!("{}:{}:{}", bid, plu.key.did, plu.key.plu),
                    json!({
                        "scope": "branch",
                        "branch_id": bid.to_string(),
                        "previous_price_1": prev_p1,
                        "new_price_1": plu.price_1.0,
                        "new_price_2": plu.price_2.0,
                        "new_price_3": plu.price_3.0,
                    }),
                ));

                updated_records.push(plu);
            } else {
                let prev_p1 = plu.price_1.0;

                plu.price_1 = item.price_1;
                if let Some(p2) = item.price_2 {
                    plu.price_2 = p2;
                }
                if let Some(p3) = item.price_3 {
                    plu.price_3 = p3;
                }
                plu.delta_hash = plu.compute_delta_hash();
                plu.meta.sync_version += 1;
                plu.meta.updated_at = now;
                global_plus.insert(plu.key, plu.clone());

                audits.push((
                    "plu",
                    format!("{}:{}", plu.key.did, plu.key.plu),
                    json!({
                        "scope": "global",
                        "previous_price_1": prev_p1,
                        "new_price_1": plu.price_1.0,
                        "new_price_2": plu.price_2.0,
                        "new_price_3": plu.price_3.0,
                    }),
                ));

                updated_records.push(plu);
            }
        }

        // Every price and the job that tracks their delivery persist together, before any scale
        // is contacted: a failure here leaves the catalog untouched and nothing sent.
        let job_id =
            (send_immediately && !updated_records.is_empty() && !target_scale_ids.is_empty())
                .then(new_id);
        let mut unit = self.db.begin_unit_of_work().await?;
        for price in &branch_overrides {
            unit.upsert_branch_plu_price(price).await?;
        }
        for plu in global_plus.values() {
            unit.upsert_plu(plu).await?;
        }
        if let Some(id) = job_id {
            let started_str = now.to_rfc3339();
            unit.create_sync_job(&SyncJobRecord {
                id,
                store_id: self.store_id,
                mode: "price_change".to_string(),
                status: "running".to_string(),
                total_items: 0,
                processed_items: 0,
                failed_items: 0,
                started_at: Some(started_str.clone()),
                finished_at: None,
                created_at: started_str,
            })
            .await?;
        }
        unit.commit().await?;

        for (target_type, target_id, details) in audits {
            self.record_audit("price_change", target_type, Some(target_id), Some(details))
                .await;
        }

        let mut scale_results = Vec::new();
        if let Some(job_id) = job_id {
            let job_repo = self.sync_job_repo();
            let shared_records = std::sync::Arc::new(updated_records.clone());
            let mut join_set = JoinSet::new();

            for (idx, scale_id) in target_scale_ids.into_iter().enumerate() {
                let app = self.clone();
                let records = std::sync::Arc::clone(&shared_records);
                join_set.spawn(async move {
                    let job_repo = app.sync_job_repo();
                    let mut issues = PersistenceIssues::new(scale_id);
                    if app.sync.review_pending(scale_id).await.unwrap_or(true) {
                        return (
                            idx,
                            PriceChangeScaleResult {
                                scale_id,
                                updated: 0,
                                failed: 0,
                                error: None,
                                aborted_offline: false,
                                failures: Vec::new(),
                                warnings: vec![
                                    "Los precios no se enviaron: falta revisar los departamentos de esta báscula"
                                        .to_string(),
                                ],
                            },
                        );
                    }
                    let mut warnings: Vec<String> = Vec::new();
                    let effective_map: HashMap<PluKey, Plu> = match app
                        .sync
                        .scale_catalog(app.store_id, scale_id)
                        .await
                    {
                        Ok(catalog) => {
                            for dept in &catalog.excluded_departments {
                                if !dept.acknowledged
                                    && records.iter().any(|p| p.key.did == dept.did)
                                {
                                    warnings.push(format!(
                                        "El departamento {} no cabe en esta báscula: sus precios no se enviaron",
                                        dept.did
                                    ));
                                }
                            }
                            catalog.plus.into_iter().map(|p| (p.key, p)).collect()
                        }
                        Err(err) => {
                            tracing::error!(%scale_id, error = %err, "could not resolve the scale catalog; prices not sent");
                            return (
                                idx,
                                PriceChangeScaleResult {
                                    scale_id,
                                    updated: 0,
                                    failed: records.len(),
                                    error: Some(err.to_string()),
                                    aborted_offline: false,
                                    failures: Vec::new(),
                                    warnings: Vec::new(),
                                },
                            );
                        }
                    };

                    let handle = match app.scales.get(scale_id).await {
                        Ok(h) => h,
                        Err(err) => {
                            let err_msg = err.to_string();
                            let (error_kind, retryable) = classify_sync_error(&err);
                            let mut failures = Vec::new();
                            for plu in records.iter() {
                                if !effective_map.contains_key(&plu.key) {
                                    continue;
                                }
                                let entity_key = format!("{}:{}", plu.key.did, plu.key.plu);
                                let status = if retryable {
                                    "failed_retryable"
                                } else {
                                    "rejected"
                                };
                                issues.check_queued(&entity_key, job_repo
                                    .record_item(&SyncJobItemRecord {
                                        id: new_id(),
                                        job_id,
                                        scale_id,
                                        entity_type: "plu".to_string(),
                                        entity_key: entity_key.clone(),
                                        action: "price_change".to_string(),
                                        status: status.to_string(),
                                        error_message: Some(err_msg.clone()),
                                        error_kind: Some(error_kind.as_str().to_string()),
                                        retryable,
                                        retry_count: 0,
                                        updated_at: Utc::now().to_rfc3339(),
                                    })
                                    .await);
                                failures.push(SyncItemFailure {
                                    entity_type: "plu".to_string(),
                                    entity_key,
                                    action: "price_change".to_string(),
                                    error: err_msg.clone(),
                                    error_kind,
                                    retryable,
                                });
                            }
                            let failed = failures.len();
                            issues.report_into(&mut warnings);
                            return (
                                idx,
                                PriceChangeScaleResult {
                                    scale_id,
                                    updated: 0,
                                    failed,
                                    error: Some(err_msg),
                                    aborted_offline: retryable,
                                    failures,
                                    warnings,
                                },
                            );
                        }
                    };

                    let mut updated = 0usize;
                    let mut failed = 0usize;
                    let mut last_err = None;
                    let mut failures = Vec::new();
                    let mut scale_unreachable_reason: Option<String> = None;
                    let moving = match app.sync.keys_being_moved(scale_id).await {
                        Ok(keys) => keys,
                        Err(err) => {
                            tracing::error!(%scale_id, error = %err, "could not read pending department moves; prices not sent");
                            return (
                                idx,
                                PriceChangeScaleResult {
                                    scale_id,
                                    updated: 0,
                                    failed: records.len(),
                                    error: Some(err.to_string()),
                                    aborted_offline: false,
                                    failures: Vec::new(),
                                    warnings: Vec::new(),
                                },
                            );
                        }
                    };
                    let mut waiting = 0usize;

                    for plu in records.iter() {
                        let Some(eff_plu) = effective_map.get(&plu.key) else {
                            continue;
                        };
                        // The move sends the PLU with its current price when it resumes.
                        if moving.contains(&eff_plu.key) {
                            waiting += 1;
                            continue;
                        }
                        let entity_key = format!("{}:{}", eff_plu.key.did, eff_plu.key.plu);

                        if let Some(ref offline_reason) = scale_unreachable_reason {
                            issues.check_queued(&entity_key, job_repo
                                .record_item(&SyncJobItemRecord {
                                    id: new_id(),
                                    job_id,
                                    scale_id,
                                    entity_type: "plu".to_string(),
                                    entity_key: entity_key.clone(),
                                    action: "price_change".to_string(),
                                    status: "failed_retryable".to_string(),
                                    error_message: Some(offline_reason.clone()),
                                    error_kind: Some(SyncErrorKind::Network.as_str().to_string()),
                                    retryable: true,
                                    retry_count: 0,
                                    updated_at: Utc::now().to_rfc3339(),
                                })
                                .await);
                            failures.push(SyncItemFailure {
                                entity_type: "plu".to_string(),
                                entity_key,
                                action: "price_change".to_string(),
                                error: offline_reason.clone(),
                                error_kind: SyncErrorKind::Network,
                                retryable: true,
                            });
                            last_err = Some(offline_reason.clone());
                            failed += 1;
                            continue;
                        }

                        let mut sent_whole_plu = false;
                        let res = match handle
                            .change_price(
                                eff_plu.key,
                                eff_plu.price_1,
                                Some(eff_plu.price_2),
                                Some(eff_plu.price_3),
                            )
                            .await
                        {
                            Ok(()) => Ok(()),
                            Err(e) if is_transient_network_error(&e) => {
                                if let Err(connect_err) = handle.connect().await {
                                    Err(connect_err)
                                } else {
                                    handle
                                        .change_price(
                                            eff_plu.key,
                                            eff_plu.price_1,
                                            Some(eff_plu.price_2),
                                            Some(eff_plu.price_3),
                                        )
                                        .await
                                }
                            }
                            Err(AppError::Driver(
                                openscale_driver::DriverError::NotFound
                                | openscale_driver::DriverError::Unsupported(_),
                            )) => {
                                sent_whole_plu = true;
                                handle.upsert_plu(eff_plu.clone()).await
                            }
                            Err(e) => Err(e),
                        };

                        match res {
                            Ok(()) => {
                                let recorded = if sent_whole_plu {
                                    app.sync.record_full_plu_sync(scale_id, eff_plu).await
                                } else {
                                    app.sync.record_price_change(scale_id, eff_plu).await
                                };
                                issues.check_recorded(&entity_key, recorded);
                                issues.check_recorded(&entity_key, job_repo
                                    .mark_scale_entity_resolved(scale_id, "plu", &entity_key)
                                    .await);
                                updated += 1;
                            }
                            Err(e) => {
                                let (error_kind, retryable) = classify_sync_error(&e);
                                let err_msg = e.to_string();
                                if retryable {
                                    scale_unreachable_reason = Some(err_msg.clone());
                                }
                                let status = if retryable {
                                    "failed_retryable"
                                } else {
                                    "rejected"
                                };
                                issues.check_queued(&entity_key, job_repo
                                    .record_item(&SyncJobItemRecord {
                                        id: new_id(),
                                        job_id,
                                        scale_id,
                                        entity_type: "plu".to_string(),
                                        entity_key: entity_key.clone(),
                                        action: "price_change".to_string(),
                                        status: status.to_string(),
                                        error_message: Some(err_msg.clone()),
                                        error_kind: Some(error_kind.as_str().to_string()),
                                        retryable,
                                        retry_count: 0,
                                        updated_at: Utc::now().to_rfc3339(),
                                    })
                                    .await);
                                failures.push(SyncItemFailure {
                                    entity_type: "plu".to_string(),
                                    entity_key,
                                    action: "price_change".to_string(),
                                    error: err_msg.clone(),
                                    error_kind,
                                    retryable,
                                });
                                last_err = Some(err_msg);
                                failed += 1;
                            }
                        }
                    }

                    if waiting > 0 {
                        warnings.push(format!(
                            "{waiting} cambio(s) de precio esperan a que termine el movimiento de departamento en esta báscula"
                        ));
                    }
                    issues.report_into(&mut warnings);
                    (
                        idx,
                        PriceChangeScaleResult {
                            scale_id,
                            updated,
                            failed,
                            error: last_err,
                            aborted_offline: scale_unreachable_reason.is_some(),
                            failures,
                            warnings,
                        },
                    )
                });
            }

            let mut indexed = Vec::new();
            while let Some(joined) = join_set.join_next().await {
                match joined {
                    Ok(pair) => indexed.push(pair),
                    Err(err) => tracing::error!(error = %err, "price change task aborted"),
                }
            }
            indexed.sort_by_key(|(idx, _)| *idx);
            scale_results = indexed.into_iter().map(|(_, r)| r).collect();

            let total_ok: usize = scale_results.iter().map(|r| r.updated).sum();
            let total_fail: usize = scale_results.iter().map(|r| r.failed).sum();
            let final_status = if total_fail == 0 {
                "completed"
            } else if total_ok > 0 {
                "partial"
            } else {
                "failed"
            };
            if let Err(err) = job_repo
                .finish_job(
                    job_id,
                    final_status,
                    (total_ok + total_fail) as i64,
                    total_ok as i64,
                    total_fail as i64,
                )
                .await
            {
                tracing::error!(%job_id, error = %err, "price change job could not be closed");
                if let Some(first) = scale_results.first_mut() {
                    first.warnings.push(format!(
                        "No se pudo cerrar el registro del envío en la base de datos local ({err})"
                    ));
                }
            }
        }

        Ok(PriceChangeReport {
            updated_catalog: updated_records.len(),
            scale_results,
        })
    }

    /// Diagnoses XS/XTi catalog compatibility issues for the requested migration direction.
    pub async fn diagnose_catalog_migration(
        &self,
        direction: crate::migration_engine::MigrationDirection,
    ) -> Result<crate::migration_engine::MigrationDiagnosticReport, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        crate::migration_engine::diagnose_catalog_migration(&self.db, self.store_id, direction)
            .await
    }

    /// Applies a user-approved XS/XTi catalog migration plan transactionally, creating a
    /// pre-migration database backup when `backups_dir` is provided.
    pub async fn apply_catalog_migration(
        &self,
        req: crate::migration_engine::CatalogMigrationApplyRequest,
        backups_dir: Option<&std::path::Path>,
        app_version: &str,
    ) -> Result<crate::migration_engine::CatalogMigrationApplyResult, AppError> {
        self.authorize(Permission::EditPlu)?;
        if !req.key_remaps.is_empty() {
            let mut conn = self.db.pool().acquire().await.map_err(StorageError::from)?;
            let busy =
                crate::move_delivery::scales_with_unfinished_moves(&mut conn, self.store_id, None)
                    .await?;
            if !busy.is_empty() {
                return Err(AppError::Validation(format!(
                    "Hay un movimiento de departamento pendiente en: {}",
                    busy.join(", ")
                )));
            }
        }
        let res = crate::migration_engine::apply_catalog_migration(
            self,
            &self.db,
            self.store_id,
            req,
            backups_dir,
            app_version,
        )
        .await?;
        self.record_audit(
            "catalog_migration",
            "catalog",
            None,
            Some(json!({
                "backup_id": res.backup_id,
                "remapped_keys": res.remapped_keys,
                "created_tares": res.created_tares,
                "updated_plus": res.updated_plus,
                "updated_keyboards": res.updated_keyboards,
            })),
        )
        .await;
        Ok(res)
    }

    /// Previews renumbering whole departments, without writing anything.
    pub async fn plan_department_moves(
        &self,
        moves: &[crate::department_moves::DepartmentMove],
    ) -> Result<crate::department_moves::DepartmentMovePlan, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        crate::department_moves::plan_department_moves(&self.db, self.store_id, moves).await
    }

    /// Applies department moves the user reviewed with [`Self::plan_department_moves`].
    pub async fn apply_department_moves(
        &self,
        req: crate::department_moves::DepartmentMoveApplyRequest,
        backups_dir: Option<&std::path::Path>,
        app_version: &str,
    ) -> Result<crate::department_moves::DepartmentMoveResult, AppError> {
        self.authorize(Permission::EditPlu)?;
        self.authorize(Permission::ManageMasterTables)?;
        let res =
            crate::department_moves::apply_department_moves(self, &req, backups_dir, app_version)
                .await?;
        let moves: Vec<_> = req.moves.iter().map(|m| [m.from_did, m.to_did]).collect();
        self.record_audit(
            "department_moves",
            "department",
            None,
            Some(json!({
                "moves": moves,
                "backup_id": res.backup_id,
                "moved_plus": res.moved_plus,
                "removed_plus": res.removed_plus,
                "updated_keyboards": res.updated_keyboards,
            })),
        )
        .await;
        Ok(res)
    }

    // --- Master Tables (v0.2) ---
}
