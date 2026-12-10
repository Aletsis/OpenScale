use std::collections::HashMap;

use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{AuditLog, BranchPluPrice, Plu, PluKey};
use openscale_storage::repos::{SyncJobItemRecord, SyncJobRecord};
use tokio::task::JoinSet;
use uuid::Uuid;

use super::{OpenScaleApp, PriceChangeItem, PriceChangeReport, PriceChangeScaleResult};
use crate::error::AppError;
use crate::sync_engine::{
    SyncErrorKind, SyncItemFailure, classify_sync_error, is_transient_network_error,
};

impl OpenScaleApp {
    /// Lists active PLUs in the local master catalog.
    pub async fn list_plus(&self) -> Result<Vec<Plu>, AppError> {
        Ok(self.plu_repo().list_active(self.store_id).await?)
    }

    /// Fetches a PLU by its department and PLU number.
    pub async fn get_plu(&self, key: PluKey) -> Result<Option<Plu>, AppError> {
        Ok(self.plu_repo().get_by_key(self.store_id, key).await?)
    }

    /// Stores the PLU and recalculates its hash used by delta synchronization.
    pub async fn upsert_plu(&self, mut plu: Plu) -> Result<Plu, AppError> {
        plu.delta_hash = plu.compute_delta_hash();
        self.plu_repo().upsert(&plu).await?;
        Ok(plu)
    }

    /// Soft-deletes a PLU from the local master catalog.
    pub async fn delete_plu(&self, key: PluKey) -> Result<bool, AppError> {
        Ok(self.plu_repo().soft_delete(self.store_id, key).await?)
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
        let plu_repo = self.plu_repo();
        let branch_repo = self.branch_repo();
        let now = Utc::now();
        let mut updated_records: Vec<(Plu, String)> = Vec::new();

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
            let Some(mut plu) = plu_repo.get_by_key(self.store_id, item.key).await? else {
                continue;
            };

            if let Some(bid) = branch_id {
                let mut prev_effective = plu.clone();
                if let Some(ov) = existing_branch_overrides.get(&item.key) {
                    prev_effective.price_1 = ov.price_1;
                    prev_effective.price_2 = ov.price_2;
                    prev_effective.price_3 = ov.price_3;
                    prev_effective.delta_hash = prev_effective.compute_delta_hash();
                }
                let prev_hash = prev_effective.delta_hash.clone();
                let prev_p1 = prev_effective.price_1.0;

                let new_p1 = item.price_1;
                let new_p2 = item.price_2.unwrap_or(prev_effective.price_2);
                let new_p3 = item.price_3.unwrap_or(prev_effective.price_3);

                branch_repo
                    .upsert_plu_price(&BranchPluPrice {
                        branch_id: bid,
                        key: item.key,
                        price_1: new_p1,
                        price_2: new_p2,
                        price_3: new_p3,
                        updated_at: now,
                    })
                    .await?;

                plu.price_1 = new_p1;
                plu.price_2 = new_p2;
                plu.price_3 = new_p3;
                plu.delta_hash = plu.compute_delta_hash();

                let _ = self
                    .audit_repo()
                    .record(&AuditLog {
                        id: new_id(),
                        store_id: self.store_id,
                        actor_id: None,
                        actor_name: "local".to_string(),
                        action: "price_change".to_string(),
                        target_type: "branch_plu".to_string(),
                        target_id: Some(format!("{}:{}:{}", bid, plu.key.did, plu.key.plu)),
                        details_json: Some(
                            serde_json::json!({
                                "scope": "branch",
                                "branch_id": bid.to_string(),
                                "previous_price_1": prev_p1,
                                "new_price_1": plu.price_1.0,
                                "new_price_2": plu.price_2.0,
                                "new_price_3": plu.price_3.0,
                            })
                            .to_string(),
                        ),
                        created_at: now,
                    })
                    .await;

                updated_records.push((plu, prev_hash));
            } else {
                let prev_hash = plu.delta_hash.clone();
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
                plu_repo.upsert(&plu).await?;

                let _ = self
                    .audit_repo()
                    .record(&AuditLog {
                        id: new_id(),
                        store_id: self.store_id,
                        actor_id: None,
                        actor_name: "local".to_string(),
                        action: "price_change".to_string(),
                        target_type: "plu".to_string(),
                        target_id: Some(format!("{}:{}", plu.key.did, plu.key.plu)),
                        details_json: Some(
                            serde_json::json!({
                                "scope": "global",
                                "previous_price_1": prev_p1,
                                "new_price_1": plu.price_1.0,
                                "new_price_2": plu.price_2.0,
                                "new_price_3": plu.price_3.0,
                            })
                            .to_string(),
                        ),
                        created_at: now,
                    })
                    .await;

                updated_records.push((plu, prev_hash));
            }
        }

        let mut scale_results = Vec::new();
        if send_immediately && !updated_records.is_empty() && !target_scale_ids.is_empty() {
            let job_id = new_id();
            let job_repo = self.sync_job_repo();
            let started_str = now.to_rfc3339();
            let _ = job_repo
                .create_job(&SyncJobRecord {
                    id: job_id,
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
                .await;

            let shared_records = std::sync::Arc::new(updated_records.clone());
            let mut join_set = JoinSet::new();

            for (idx, scale_id) in target_scale_ids.into_iter().enumerate() {
                let app = self.clone();
                let records = std::sync::Arc::clone(&shared_records);
                join_set.spawn(async move {
                    let job_repo = app.sync_job_repo();
                    let effective_map: HashMap<PluKey, Plu> = app
                        .sync
                        .effective_catalog_for_scale(app.store_id, scale_id)
                        .await
                        .unwrap_or_default()
                        .into_iter()
                        .map(|p| (p.key, p))
                        .collect();

                    let handle = match app.scales.get(scale_id).await {
                        Ok(h) => h,
                        Err(err) => {
                            let err_msg = err.to_string();
                            let (error_kind, retryable) = classify_sync_error(&err);
                            let mut failures = Vec::new();
                            for (plu, _) in records.iter() {
                                if !effective_map.contains_key(&plu.key) {
                                    continue;
                                }
                                let entity_key = format!("{}:{}", plu.key.did, plu.key.plu);
                                let status = if retryable {
                                    "failed_retryable"
                                } else {
                                    "rejected"
                                };
                                let _ = job_repo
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
                                    .await;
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
                            return (
                                idx,
                                PriceChangeScaleResult {
                                    scale_id,
                                    updated: 0,
                                    failed,
                                    error: Some(err_msg),
                                    aborted_offline: retryable,
                                    failures,
                                },
                            );
                        }
                    };

                    let mut updated = 0usize;
                    let mut failed = 0usize;
                    let mut last_err = None;
                    let mut failures = Vec::new();
                    let mut scale_unreachable_reason: Option<String> = None;

                    for (plu, prev_hash) in records.iter() {
                        let Some(eff_plu) = effective_map.get(&plu.key) else {
                            continue;
                        };
                        let entity_key = format!("{}:{}", eff_plu.key.did, eff_plu.key.plu);

                        if let Some(ref offline_reason) = scale_unreachable_reason {
                            let _ = job_repo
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
                                .await;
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
                            Err(e) => Err(e),
                        };

                        match res {
                            Ok(()) => {
                                let _ = app
                                    .sync
                                    .record_plu_checksum_if_synced(
                                        scale_id,
                                        eff_plu.key,
                                        prev_hash,
                                        &eff_plu.delta_hash,
                                        (eff_plu.price_1, eff_plu.price_2, eff_plu.price_3),
                                    )
                                    .await;
                                let _ = job_repo
                                    .mark_scale_entity_resolved(scale_id, "plu", &entity_key)
                                    .await;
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
                                let _ = job_repo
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
                                    .await;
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

                    (
                        idx,
                        PriceChangeScaleResult {
                            scale_id,
                            updated,
                            failed,
                            error: last_err,
                            aborted_offline: scale_unreachable_reason.is_some(),
                            failures,
                        },
                    )
                });
            }

            let mut indexed = Vec::new();
            while let Some(joined) = join_set.join_next().await {
                if let Ok(pair) = joined {
                    indexed.push(pair);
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
            let _ = job_repo
                .finish_job(
                    job_id,
                    final_status,
                    (total_ok + total_fail) as i64,
                    total_ok as i64,
                    total_fail as i64,
                )
                .await;
        }

        Ok(PriceChangeReport {
            updated_catalog: updated_records.len(),
            scale_results,
        })
    }

    // --- Master Tables (v0.2) ---
}
