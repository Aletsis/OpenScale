use openscale_domain::Permission;
use openscale_storage::repos::{SyncJobItemRecord, SyncJobRecord};
use serde_json::json;
use tokio::task::JoinSet;
use uuid::Uuid;

use super::OpenScaleApp;
use crate::audit_engine::{ScalePluAuditReport, audit_scale_plus as audit_scale_plus_impl};
use crate::error::AppError;
use crate::import_engine::{
    ImportSelection, ScaleImportApplyRequest, ScaleImportPreview, ScaleImportResult,
    apply_scale_import as apply_scale_import_impl,
    preview_import_from_scale as preview_import_from_scale_impl,
};
use crate::move_delivery::{MoveDeliveryReport, ScaleMoveStatus};
use crate::sync_engine::{
    DeltaSyncPreview, SyncItemFailure, SyncMode, SyncReport, classify_sync_error,
};

impl OpenScaleApp {
    /// Synchronizes one scale using the selected delta or full mode.
    pub async fn sync_scale(&self, scale_id: Uuid, mode: SyncMode) -> Result<SyncReport, AppError> {
        self.authorize(Permission::RunSync)?;
        let report = self
            .sync
            .sync_to_scale(self.store_id, scale_id, mode)
            .await?;
        self.record_audit(
            "sync_scale",
            "scale",
            Some(scale_id.to_string()),
            Some(json!({
                "mode": format!("{mode:?}"),
                "sent_plus": report.sent_plus,
                "failed_plus": report.failed_plus,
            })),
        )
        .await;
        Ok(report)
    }

    /// Returns the pending PLU changes without writing to the target scale.
    pub async fn preview_delta_sync(&self, scale_id: Uuid) -> Result<DeltaSyncPreview, AppError> {
        self.authorize(Permission::ViewScales)?;
        self.sync.preview_delta_sync(self.store_id, scale_id).await
    }

    /// Synchronizes one scale, optionally deleting from it what the catalog no longer has.
    pub async fn sync_scale_with_options(
        &self,
        scale_id: Uuid,
        mode: SyncMode,
        include_deletes: bool,
    ) -> Result<SyncReport, AppError> {
        self.authorize(Permission::RunSync)?;
        let report = self
            .sync
            .sync_to_scale_with_options(self.store_id, scale_id, mode, include_deletes)
            .await?;
        self.record_audit(
            "sync_scale",
            "scale",
            Some(scale_id.to_string()),
            Some(json!({
                "mode": format!("{mode:?}"),
                "include_deletes": include_deletes,
                "sent_plus": report.sent_plus,
                "failed_plus": report.failed_plus,
            })),
        )
        .await;
        Ok(report)
    }

    /// Synchronizes multiple scales concurrently, isolating failures per scale so an offline or
    /// misconfigured scale never blocks or aborts the remaining scales. Preserves the input order.
    ///
    /// A scale-level error is returned as a failure in that scale's report.
    pub async fn sync_scales_batch(
        &self,
        scale_ids: Vec<Uuid>,
        mode: SyncMode,
        include_deletes: bool,
    ) -> Result<Vec<SyncReport>, AppError> {
        self.authorize(Permission::RunSync)?;
        let requested_count = scale_ids.len();
        let mut join_set = JoinSet::new();
        for (idx, scale_id) in scale_ids.into_iter().enumerate() {
            let sync = self.sync.clone();
            let store_id = self.store_id;
            join_set.spawn(async move {
                let report = match sync
                    .sync_to_scale_with_options(store_id, scale_id, mode, include_deletes)
                    .await
                {
                    Ok(report) => report,
                    Err(err) => {
                        let (error_kind, retryable) = classify_sync_error(&err);
                        SyncReport {
                            scale_id,
                            mode,
                            total_catalog_plus: 0,
                            sent_plus: 0,
                            skipped_unchanged: 0,
                            failed_plus: 1,
                            deleted_plus: 0,
                            job_id: None,
                            aborted_offline: retryable,
                            failures: vec![SyncItemFailure {
                                entity_type: "scale".to_string(),
                                entity_key: scale_id.to_string(),
                                action: "sync".to_string(),
                                error: err.to_string(),
                                error_kind,
                                retryable,
                            }],
                            excluded_plus: 0,
                            warnings: Vec::new(),
                        }
                    }
                };
                (idx, report)
            });
        }

        let mut indexed = Vec::new();
        while let Some(joined) = join_set.join_next().await {
            match joined {
                Ok(pair) => indexed.push(pair),
                Err(err) => tracing::error!(error = %err, "scale sync task aborted"),
            }
        }
        indexed.sort_by_key(|(idx, _)| *idx);
        let reports: Vec<SyncReport> = indexed.into_iter().map(|(_, r)| r).collect();
        self.record_audit(
            "sync_scales_batch",
            "scale_batch",
            None,
            Some(json!({
                "mode": format!("{mode:?}"),
                "requested_scales": requested_count,
                "include_deletes": include_deletes,
            })),
        )
        .await;
        Ok(reports)
    }

    /// Lists recent synchronization jobs for this store.
    pub async fn list_sync_jobs(&self, limit: i64) -> Result<Vec<SyncJobRecord>, AppError> {
        self.authorize(Permission::ViewScales)?;
        Ok(self
            .sync_job_repo()
            .list_recent_jobs(self.store_id, limit)
            .await?)
    }

    /// Lists pending outbox items, optionally limited to a specific scale.
    pub async fn list_pending_sync_items(
        &self,
        scale_id: Option<Uuid>,
    ) -> Result<Vec<SyncJobItemRecord>, AppError> {
        self.authorize(Permission::ViewScales)?;
        Ok(self
            .sync_job_repo()
            .list_pending_items(self.store_id, scale_id)
            .await?)
    }

    /// Retries eligible outbox items; rejected protocol operations are included only when requested.
    pub async fn retry_scale_pending_sync(
        &self,
        scale_id: Uuid,
        include_rejected: bool,
    ) -> Result<SyncReport, AppError> {
        self.authorize(Permission::RunSync)?;
        let report = self
            .sync
            .retry_pending_for_scale(self.store_id, scale_id, include_rejected)
            .await?;
        self.record_audit(
            "retry_scale_pending_sync",
            "scale",
            Some(scale_id.to_string()),
            Some(json!({
                "include_rejected": include_rejected,
                "sent_plus": report.sent_plus,
                "failed_plus": report.failed_plus,
            })),
        )
        .await;
        Ok(report)
    }

    /// Lists the scales that still have to finish a department move.
    pub async fn list_scale_move_status(&self) -> Result<Vec<ScaleMoveStatus>, AppError> {
        self.authorize(Permission::ViewScales)?;
        self.sync.list_scale_move_status(self.store_id).await
    }

    /// Continues the department moves pending on a scale, repeating the steps it refused.
    pub async fn deliver_department_moves(
        &self,
        scale_id: Uuid,
    ) -> Result<MoveDeliveryReport, AppError> {
        self.authorize(Permission::RunSync)?;
        let report = self
            .sync
            .deliver_moves(self.store_id, scale_id, true)
            .await?;
        self.record_audit(
            "deliver_department_moves",
            "scale",
            Some(scale_id.to_string()),
            Some(json!({
                "written_plus": report.written_plus,
                "deleted_plus": report.deleted_plus,
                "remaining": report.remaining,
            })),
        )
        .await;
        Ok(report)
    }

    /// Marks an unresolved sync item as dismissed so it is no longer pending.
    pub async fn dismiss_sync_item(&self, item_id: Uuid) -> Result<bool, AppError> {
        self.authorize(Permission::RunSync)?;
        let dismissed = self.sync_job_repo().dismiss_item(item_id).await?;
        if dismissed {
            self.record_audit(
                "dismiss_sync_item",
                "sync_job_item",
                Some(item_id.to_string()),
                None,
            )
            .await;
        }
        Ok(dismissed)
    }

    /// Compares the selected categories on a scale with the local catalog without importing them.
    pub async fn preview_import_from_scale(
        &self,
        scale_id: Uuid,
        selection: ImportSelection,
    ) -> Result<ScaleImportPreview, AppError> {
        self.authorize(Permission::ImportExportCatalog)?;
        self.sync.ensure_no_unfinished_moves(scale_id).await?;
        preview_import_from_scale_impl(&self.db, &self.scales, self.store_id, scale_id, &selection)
            .await
    }

    /// Applies a previously reviewed import selection to the local catalog.
    pub async fn apply_scale_import(
        &self,
        request: ScaleImportApplyRequest,
    ) -> Result<ScaleImportResult, AppError> {
        self.authorize(Permission::ImportExportCatalog)?;
        let scale_id = request.scale_id;
        // The scale still has the old numbers, and importing them would bring them back.
        self.sync.ensure_no_unfinished_moves(scale_id).await?;
        let result = apply_scale_import_impl(&self.db, request).await?;
        self.record_audit(
            "apply_scale_import",
            "scale",
            Some(scale_id.to_string()),
            Some(json!({
                "imported_plus": result.imported_plus,
                "imported_departments": result.imported_departments,
            })),
        )
        .await;
        Ok(result)
    }

    /// Compares the local effective PLU catalog with the live contents of a scale.
    pub async fn audit_scale_plus(&self, scale_id: Uuid) -> Result<ScalePluAuditReport, AppError> {
        self.authorize(Permission::ViewScales)?;
        audit_scale_plus_impl(&self.db, &self.scales, &self.sync, self.store_id, scale_id).await
    }
}
