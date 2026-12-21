use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{
    BarcodeFormat, Department, LabelFormat, Permission, SalesSnapshot, Scale, ScaleFamily,
    ScaleSalesReport, StoredText, SyncMetadata, Tare, TaxRate,
};
use serde_json::json;
use tokio::task::JoinSet;
use uuid::Uuid;

use super::{
    BarcodeDeployReport, BarcodeScaleDeployResult, DepartmentDeleteResult, DepartmentDependencies,
    DepartmentScaleRef, DepartmentScaleSyncResult, DepartmentSyncReport, OpenScaleApp,
    ScaleMediaAssetDto,
};
use crate::error::AppError;
use crate::key_remap::count_department_keyboard_keys;
use crate::move_delivery::accepts_did;
use openscale_storage::StorageError;
use sqlx::Row;

impl OpenScaleApp {
    pub async fn list_departments(&self) -> Result<Vec<Department>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self
            .master_tables_repo()
            .list_departments(self.store_id)
            .await?)
    }

    pub async fn upsert_department(&self, mut dept: Department) -> Result<Department, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        if dept.did > 999_999 {
            return Err(AppError::Validation(format!(
                "department DID {} out of range (0..=999999)",
                dept.did
            )));
        }
        dept.name = dept.name.trim().to_string();
        if dept.name.is_empty() {
            return Err(AppError::Validation(
                "department name cannot be empty".to_string(),
            ));
        }
        dept.media_id = dept
            .media_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        if let Some(ref meid) = dept.media_id
            && meid.len() > 256
        {
            return Err(AppError::Validation(format!(
                "department media_id exceeds 256 bytes ({})",
                meid.len()
            )));
        }
        dept.meta.store_id = self.store_id;
        dept.meta.deleted_at = None;
        let saved = self.master_tables_repo().upsert_department(&dept).await?;
        self.record_audit(
            "upsert_department",
            "department",
            Some(saved.did.to_string()),
            Some(json!({ "name": saved.name, "media_id": saved.media_id })),
        )
        .await;
        Ok(saved)
    }

    /// Inspects catalog, keyboard, scale, and configuration dependencies for a department `DID`.
    pub async fn inspect_department_dependencies(
        &self,
        did: u32,
    ) -> Result<DepartmentDependencies, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        let mut conn = self.db.pool().acquire().await.map_err(StorageError::from)?;
        inspect_department_deps_with(&mut conn, self.store_id, did).await
    }

    /// Safely soft-deletes a department from the local catalog.
    ///
    /// - Blocks if any active PLU or saved keyboard department key (`301`/`316`) references `did`.
    /// - Requires `confirm_unassign = true` when scales or config profiles reference the department,
    ///   in which case they are unassigned/cleaned atomically in the same transaction.
    pub async fn delete_department(
        &self,
        did: u32,
        confirm_unassign: bool,
    ) -> Result<DepartmentDeleteResult, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        let mut tx = self.db.pool().begin().await.map_err(StorageError::from)?;
        let store_str = self.store_id.to_string();

        let dept_row = sqlx::query(
            "SELECT id FROM departments WHERE store_id = ? AND did = ? AND deleted_at IS NULL",
        )
        .bind(&store_str)
        .bind(i64::from(did))
        .fetch_optional(&mut *tx)
        .await
        .map_err(StorageError::from)?;

        let Some(dept_row) = dept_row else {
            return Err(AppError::Validation(format!(
                "department DID {did} not found"
            )));
        };
        let dept_id_str: String = dept_row.try_get("id").map_err(StorageError::from)?;

        let deps = inspect_department_deps_with(&mut tx, self.store_id, did).await?;
        if deps.plu_count > 0 || deps.keyboard_key_count > 0 {
            return Err(AppError::Validation(format!(
                "Cannot delete department {did}: referenced by {} PLU(s) and {} keyboard key(s). Move the department first.",
                deps.plu_count, deps.keyboard_key_count
            )));
        }
        if (!deps.assigned_scales.is_empty() || deps.config_profile_count > 0) && !confirm_unassign
        {
            return Err(AppError::Validation(format!(
                "Deleting department {did} requires confirmation to unassign {} scale(s) and remove {} config profile(s).",
                deps.assigned_scales.len(),
                deps.config_profile_count
            )));
        }

        let now = Utc::now().to_rfc3339();
        let unassigned_scales = sqlx::query(
            "UPDATE scales SET department_id = NULL, updated_at = ? WHERE store_id = ? AND department_id = ?",
        )
        .bind(&now)
        .bind(&store_str)
        .bind(&dept_id_str)
        .execute(&mut *tx)
        .await
        .map_err(StorageError::from)?
        .rows_affected() as usize;

        let branch_dept_suffix = format!("%:{dept_id_str}");
        let deleted_profiles = sqlx::query(
            "DELETE FROM scale_config_profiles WHERE store_id = ? AND ((scope = 'department' AND target_id = ?) OR (scope = 'branch_department' AND target_id LIKE ?))",
        )
        .bind(&store_str)
        .bind(&dept_id_str)
        .bind(&branch_dept_suffix)
        .execute(&mut *tx)
        .await
        .map_err(StorageError::from)?
        .rows_affected() as usize;

        sqlx::query("DELETE FROM department_family_exclusions WHERE store_id = ? AND did = ?")
            .bind(&store_str)
            .bind(i64::from(did))
            .execute(&mut *tx)
            .await
            .map_err(StorageError::from)?;

        sqlx::query(
            "UPDATE departments SET deleted_at = ?, updated_at = ?, sync_version = sync_version + 1 WHERE store_id = ? AND did = ? AND deleted_at IS NULL",
        )
        .bind(&now)
        .bind(&now)
        .bind(&store_str)
        .bind(i64::from(did))
        .execute(&mut *tx)
        .await
        .map_err(StorageError::from)?;

        tx.commit().await.map_err(StorageError::from)?;

        let result = DepartmentDeleteResult {
            did,
            unassigned_scales,
            deleted_profiles,
        };
        self.record_audit(
            "delete_department",
            "department",
            Some(did.to_string()),
            Some(json!({
                "unassigned_scales": result.unassigned_scales,
                "deleted_profiles": result.deleted_profiles,
            })),
        )
        .await;
        Ok(result)
    }

    pub async fn list_tares(&self) -> Result<Vec<Tare>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self.master_tables_repo().list_tares(self.store_id).await?)
    }

    pub async fn upsert_tare(&self, tare: Tare) -> Result<Tare, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        self.master_tables_repo().upsert_tare(&tare).await?;
        self.record_audit(
            "upsert_tare",
            "tare",
            Some(tare.cid.to_string()),
            Some(json!({ "grams": tare.weight_grams })),
        )
        .await;
        Ok(tare)
    }

    pub async fn list_tax_rates(&self) -> Result<Vec<TaxRate>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self
            .master_tables_repo()
            .list_tax_rates(self.store_id)
            .await?)
    }

    pub async fn upsert_tax_rate(&self, tax: TaxRate) -> Result<TaxRate, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        self.master_tables_repo().upsert_tax_rate(&tax).await?;
        self.record_audit(
            "upsert_tax_rate",
            "tax_rate",
            Some(tax.tax_id.to_string()),
            Some(json!({ "rate_basis_points": tax.rate_basis_points })),
        )
        .await;
        Ok(tax)
    }

    pub async fn list_stored_texts(&self) -> Result<Vec<StoredText>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self
            .master_tables_repo()
            .list_stored_texts(self.store_id)
            .await?)
    }

    pub async fn upsert_stored_text(&self, text: StoredText) -> Result<StoredText, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        self.master_tables_repo().upsert_stored_text(&text).await?;
        self.record_audit(
            "upsert_stored_text",
            "stored_text",
            Some(text.text_id.to_string()),
            None,
        )
        .await;
        Ok(text)
    }

    pub async fn list_barcode_formats(&self) -> Result<Vec<BarcodeFormat>, AppError> {
        self.list_barcode_formats_by_family(None).await
    }

    /// Lists local barcode formats, optionally filtered by compatible scale family.
    pub async fn list_barcode_formats_by_family(
        &self,
        family: Option<ScaleFamily>,
    ) -> Result<Vec<BarcodeFormat>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self
            .master_tables_repo()
            .list_barcode_formats_by_family(self.store_id, family)
            .await?)
    }

    /// Saves a barcode format in the local catalog.
    pub async fn upsert_barcode_format(
        &self,
        fmt: BarcodeFormat,
    ) -> Result<BarcodeFormat, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        self.master_tables_repo()
            .upsert_barcode_format(&fmt)
            .await?;
        self.record_audit(
            "upsert_barcode_format",
            "barcode_format",
            Some(fmt.bid.to_string()),
            Some(json!({ "name": fmt.name })),
        )
        .await;
        Ok(fmt)
    }

    /// Reads barcode formats from a registered scale, connecting when necessary.
    pub async fn list_scale_barcode_formats(
        &self,
        scale_id: Uuid,
    ) -> Result<Vec<BarcodeFormat>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        handle.list_barcode_formats().await
    }

    /// Writes a barcode format to the device and updates the local catalog.
    pub async fn write_scale_barcode_format(
        &self,
        scale_id: Uuid,
        fmt: BarcodeFormat,
    ) -> Result<BarcodeFormat, AppError> {
        self.authorize(Permission::RunSync)?;
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        handle.upsert_barcode_format(fmt.clone()).await?;
        self.master_tables_repo()
            .upsert_barcode_format(&fmt)
            .await?;
        self.record_audit(
            "write_scale_barcode_format",
            "barcode_format",
            Some(format!("{scale_id}:{}", fmt.bid)),
            None,
        )
        .await;
        Ok(fmt)
    }

    /// Saves a barcode format locally and deploys it to one or more compatible scales (XS or XTi),
    /// optionally updating `BIDLD` (default label barcode format in `MACHINE_PARAMETERS` / `MACH`).
    /// Device writes run concurrently and each target reports its own failure.
    pub async fn deploy_barcode_format(
        &self,
        fmt: BarcodeFormat,
        scale_ids: Vec<Uuid>,
        set_as_default: bool,
    ) -> Result<BarcodeDeployReport, AppError> {
        self.authorize(Permission::RunSync)?;
        self.master_tables_repo()
            .upsert_barcode_format(&fmt)
            .await?;

        let all_scales = self.list_scales().await?;
        let target_scales: Vec<Scale> = all_scales
            .into_iter()
            .filter(|s| scale_ids.contains(&s.id))
            .collect();

        let mut join_set = JoinSet::new();
        for (idx, scale) in target_scales.into_iter().enumerate() {
            let scales = self.scales.clone();
            let fmt = fmt.clone();
            join_set.spawn(async move {
                if !matches!(
                    scale.family,
                    ScaleFamily::AveryBerkelXs | ScaleFamily::AveryBerkelXti
                ) {
                    return (
                        idx,
                        BarcodeScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            format_written: false,
                            default_bid_updated: false,
                            error: Some(
                                "Solo básculas serie XS y XTi soportan configuración remota de códigos de barras (BID)"
                                    .to_string(),
                            ),
                        },
                    );
                }

                if scale.family != fmt.family {
                    let fmt_label = match fmt.family {
                        ScaleFamily::AveryBerkelXs => "XS",
                        ScaleFamily::AveryBerkelXti => "XTi",
                    };
                    return (
                        idx,
                        BarcodeScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            format_written: false,
                            default_bid_updated: false,
                            error: Some(format!(
                                "Formato de código de barras (BID {}) pertenece a serie {fmt_label}, incompatible con esta báscula",
                                fmt.bid
                            )),
                        },
                    );
                }

                let handle = match scales.get(scale.id).await {
                    Ok(h) => h,
                    Err(err) => {
                        return (
                            idx,
                            BarcodeScaleDeployResult {
                                scale_id: scale.id,
                                scale_name: scale.name,
                                format_written: false,
                                default_bid_updated: false,
                                error: Some(err.to_string()),
                            },
                        );
                    }
                };

                if handle.ping().await.is_err()
                    && let Err(err) = handle.connect().await
                {
                    return (
                        idx,
                        BarcodeScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            format_written: false,
                            default_bid_updated: false,
                            error: Some(err.to_string()),
                        },
                    );
                }

                if let Err(err) = handle.upsert_barcode_format(fmt.clone()).await {
                    return (
                        idx,
                        BarcodeScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            format_written: false,
                            default_bid_updated: false,
                            error: Some(err.to_string()),
                        },
                    );
                }

                let mut default_bid_updated = false;
                let mut default_err = None;
                if set_as_default {
                    match handle.set_default_barcode_format(fmt.bid).await {
                        Ok(()) => default_bid_updated = true,
                        Err(err) => default_err = Some(err.to_string()),
                    }
                }

                if let Some(err) = default_err {
                    (
                        idx,
                        BarcodeScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            format_written: true,
                            default_bid_updated: false,
                            error: Some(format!("BID escrito, pero falló actualizar BIDLD: {err}")),
                        },
                    )
                } else {
                    (
                        idx,
                        BarcodeScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            format_written: true,
                            default_bid_updated,
                            error: None,
                        },
                    )
                }
            });
        }

        let mut indexed = Vec::new();
        while let Some(joined) = join_set.join_next().await {
            if let Ok(pair) = joined {
                indexed.push(pair);
            }
        }
        indexed.sort_by_key(|(idx, _)| *idx);
        let results: Vec<BarcodeScaleDeployResult> = indexed.into_iter().map(|(_, r)| r).collect();
        let succeeded = results.iter().filter(|r| r.error.is_none()).count();
        let failed = results.len() - succeeded;

        self.record_audit(
            "deploy_barcode_format",
            "barcode_format",
            Some(fmt.bid.to_string()),
            Some(json!({
                "total_scales": results.len(),
                "succeeded": succeeded,
                "failed": failed,
                "set_as_default": set_as_default,
            })),
        )
        .await;

        Ok(BarcodeDeployReport {
            bid: fmt.bid,
            total_scales: results.len(),
            succeeded,
            failed,
            results,
        })
    }

    pub async fn list_label_formats(&self) -> Result<Vec<LabelFormat>, AppError> {
        self.list_label_formats_by_family(None).await
    }

    /// Lists local label formats, optionally filtered by compatible scale family.
    pub async fn list_label_formats_by_family(
        &self,
        family: Option<ScaleFamily>,
    ) -> Result<Vec<LabelFormat>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self
            .master_tables_repo()
            .list_label_formats_by_family(self.store_id, family)
            .await?)
    }

    /// Gets a single active label format by its persisted ID.
    pub async fn get_label_format(&self, id: Uuid) -> Result<Option<LabelFormat>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self
            .master_tables_repo()
            .get_label_format(self.store_id, id)
            .await?)
    }

    /// Saves a label format in the local catalog and returns the canonical persisted row.
    pub async fn upsert_label_format(&self, fmt: LabelFormat) -> Result<LabelFormat, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        self.master_tables_repo().upsert_label_format(&fmt).await?;
        let saved = self
            .master_tables_repo()
            .get_label_format_by_pfid(self.store_id, fmt.family, fmt.pfid)
            .await?
            .unwrap_or(fmt);
        self.record_audit(
            "upsert_label_format",
            "label_format",
            Some(saved.id.to_string()),
            Some(json!({ "name": saved.name, "pfid": saved.pfid, "family": saved.family })),
        )
        .await;
        Ok(saved)
    }

    /// Soft-deletes a label format from the local catalog.
    pub async fn delete_label_format(&self, id: Uuid) -> Result<bool, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        let deleted = self
            .master_tables_repo()
            .soft_delete_label_format(self.store_id, id)
            .await?;
        if deleted {
            self.record_audit(
                "delete_label_format",
                "label_format",
                Some(id.to_string()),
                None,
            )
            .await;
        }
        Ok(deleted)
    }

    /// Reads all active/populated label formats directly from a registered scale's TCP actor.
    pub async fn list_scale_label_formats(
        &self,
        scale_id: Uuid,
    ) -> Result<Vec<LabelFormat>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        handle.list_label_formats().await
    }

    /// Writes a label format to a registered scale and persists it to the local SQLite catalog.
    pub async fn write_scale_label_format(
        &self,
        scale_id: Uuid,
        fmt: LabelFormat,
    ) -> Result<LabelFormat, AppError> {
        self.authorize(Permission::RunSync)?;
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        handle.upsert_label_format(fmt.clone()).await?;
        self.master_tables_repo().upsert_label_format(&fmt).await?;
        let saved = self
            .master_tables_repo()
            .get_label_format_by_pfid(self.store_id, fmt.family, fmt.pfid)
            .await?
            .unwrap_or(fmt);
        self.record_audit(
            "write_scale_label_format",
            "label_format",
            Some(format!("{scale_id}:{}", saved.id)),
            None,
        )
        .await;
        Ok(saved)
    }

    /// Departments the user chose to leave out of a scale family.
    pub async fn list_department_exclusions(&self) -> Result<Vec<(ScaleFamily, u32)>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self
            .master_tables_repo()
            .list_department_exclusions(self.store_id)
            .await?)
    }

    /// Remembers, or forgets, that a department stays out of a family that cannot hold its number.
    pub async fn set_department_exclusion(
        &self,
        family: ScaleFamily,
        did: u32,
        excluded: bool,
    ) -> Result<(), AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        if excluded && accepts_did(family, did) {
            return Err(AppError::Validation(format!(
                "El departamento {did} sí cabe en esas básculas; no hace falta dejarlo fuera"
            )));
        }
        self.master_tables_repo()
            .set_department_exclusion(self.store_id, family, did, excluded)
            .await?;
        self.record_audit(
            "department_exclusion",
            "department",
            Some(did.to_string()),
            Some(json!({ "family": family, "excluded": excluded })),
        )
        .await;
        Ok(())
    }

    /// Pushes all active local master tables to a target scale.
    ///
    /// Skips departments the scale's family does not accept.
    /// Filters barcode formats by the target scale's family when known, preserves each
    /// stored text's `category_id` (`STTID`), and logs any item-level write failures.
    /// The returned count includes successful writes only.
    pub async fn sync_master_tables(&self, scale_id: Uuid) -> Result<usize, AppError> {
        self.authorize(Permission::RunSync)?;
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        let scale_family = self
            .scale_repo()
            .get_by_id(self.store_id, scale_id)
            .await?
            .map(|s| s.family);

        let mut sent = 0usize;
        let mut failed = 0usize;

        let mut skipped_depts = Vec::new();
        for dept in self.list_departments().await? {
            let did = dept.did;
            if scale_family.is_some_and(|family| !accepts_did(family, did)) {
                skipped_depts.push(did);
                continue;
            }
            match handle.upsert_department(dept).await {
                Ok(()) => sent += 1,
                Err(err) => {
                    failed += 1;
                    tracing::warn!(%scale_id, did, error = %err, "Failed to sync department");
                }
            }
        }
        if !skipped_depts.is_empty() {
            tracing::info!(
                %scale_id,
                skipped = ?skipped_depts,
                "Skipped departments out of range for target scale family"
            );
        }
        for tare in self.list_tares().await? {
            let cid = tare.cid;
            match handle.upsert_tare(tare).await {
                Ok(()) => sent += 1,
                Err(err) => {
                    failed += 1;
                    tracing::warn!(%scale_id, cid, error = %err, "Failed to sync tare");
                }
            }
        }
        for tax in self.list_tax_rates().await? {
            let tax_id = tax.tax_id;
            match handle.upsert_tax_rate(tax).await {
                Ok(()) => sent += 1,
                Err(err) => {
                    failed += 1;
                    tracing::warn!(%scale_id, tax_id, error = %err, "Failed to sync tax rate");
                }
            }
        }
        for text in self.list_stored_texts().await? {
            let text_id = text.text_id;
            let table = u8::try_from(text.category_id).unwrap_or(0);
            match handle.upsert_stored_text(text, table).await {
                Ok(()) => sent += 1,
                Err(err) => {
                    failed += 1;
                    tracing::warn!(%scale_id, text_id, error = %err, "Failed to sync stored text");
                }
            }
        }
        for fmt in self.list_barcode_formats_by_family(scale_family).await? {
            let bid = fmt.bid;
            match handle.upsert_barcode_format(fmt).await {
                Ok(()) => sent += 1,
                Err(err) => {
                    failed += 1;
                    tracing::warn!(%scale_id, bid, error = %err, "Failed to sync barcode format");
                }
            }
        }

        self.record_audit(
            "sync_master_tables",
            "scale",
            Some(scale_id.to_string()),
            Some(json!({ "sent": sent, "failed": failed })),
        )
        .await;
        Ok(sent)
    }

    /// Synchronizes active departments (and optionally soft-deleted departments) to one or more
    /// scales, returning per-scale counts, out-of-range skipped DIDs, warnings, and errors.
    pub async fn sync_departments_to_scales(
        &self,
        scale_ids: Vec<Uuid>,
        include_deletions: bool,
    ) -> Result<DepartmentSyncReport, AppError> {
        self.authorize(Permission::RunSync)?;
        let active_depts = self.list_departments().await?;
        let deleted_depts = if include_deletions {
            self.master_tables_repo()
                .list_deleted_departments(self.store_id)
                .await?
        } else {
            Vec::new()
        };
        let total_departments = active_depts.len();
        let mut scale_results = Vec::with_capacity(scale_ids.len());

        for scale_id in scale_ids {
            let scale = self.scale_repo().get_by_id(self.store_id, scale_id).await?;
            let scale_name = scale
                .as_ref()
                .map(|s| s.name.clone())
                .unwrap_or_else(|| scale_id.to_string());
            let scale_family = scale.as_ref().map(|s| s.family);

            let handle = match self.scales.get(scale_id).await {
                Ok(h) => h,
                Err(err) => {
                    scale_results.push(DepartmentScaleSyncResult {
                        scale_id,
                        scale_name,
                        sent: 0,
                        deleted: 0,
                        skipped_out_of_range: Vec::new(),
                        failed: 0,
                        warnings: Vec::new(),
                        error: Some(err.to_string()),
                    });
                    continue;
                }
            };
            if handle.ping().await.is_err()
                && let Err(err) = handle.connect().await
            {
                scale_results.push(DepartmentScaleSyncResult {
                    scale_id,
                    scale_name,
                    sent: 0,
                    deleted: 0,
                    skipped_out_of_range: Vec::new(),
                    failed: 0,
                    warnings: Vec::new(),
                    error: Some(err.to_string()),
                });
                continue;
            }

            let mut sent = 0usize;
            let mut deleted = 0usize;
            let mut failed = 0usize;
            let mut skipped_out_of_range = Vec::new();
            let mut warnings = Vec::new();

            for dept in &active_depts {
                if scale_family.is_some_and(|family| !accepts_did(family, dept.did)) {
                    skipped_out_of_range.push(dept.did);
                    continue;
                }
                match handle.upsert_department(dept.clone()).await {
                    Ok(()) => sent += 1,
                    Err(err) => {
                        failed += 1;
                        warnings.push(format!("DID {}: {err}", dept.did));
                    }
                }
            }

            for dept in &deleted_depts {
                if scale_family.is_some_and(|family| !accepts_did(family, dept.did)) {
                    continue;
                }
                match handle.delete_department(dept.did).await {
                    Ok(()) => deleted += 1,
                    Err(AppError::Driver(openscale_driver::DriverError::Unsupported(_))) => {
                        warnings.push(format!(
                            "DID {}: la báscula no soporta eliminar departamentos.",
                            dept.did
                        ));
                    }
                    Err(err) => {
                        failed += 1;
                        warnings.push(format!("Eliminar DID {}: {err}", dept.did));
                    }
                }
            }

            scale_results.push(DepartmentScaleSyncResult {
                scale_id,
                scale_name,
                sent,
                deleted,
                skipped_out_of_range,
                failed,
                warnings,
                error: None,
            });
        }

        self.record_audit(
            "sync_departments_to_scales",
            "department",
            None,
            Some(json!({
                "scales": scale_results.len(),
                "include_deletions": include_deletions,
            })),
        )
        .await;

        Ok(DepartmentSyncReport {
            total_departments,
            scale_results,
        })
    }

    /// Reads media assets from a connected scale (e.g. XTi `MEDIA:READ`) for visual icon selection.
    pub async fn list_scale_media_assets(
        &self,
        scale_id: Uuid,
    ) -> Result<Vec<ScaleMediaAssetDto>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        let assets = handle.list_media_assets().await?;
        Ok(assets
            .into_iter()
            .map(|a| ScaleMediaAssetDto {
                media_id: a.media_id,
                name: a.name,
                mime_type: a.mime_type,
                data_base64: if a.data.is_empty() {
                    None
                } else {
                    Some(encode_base64(&a.data))
                },
            })
            .collect())
    }

    // --- Sales & Snapshots (v0.2) ---

    /// Captures a sales report from a scale and persists the report as a local snapshot.
    pub async fn capture_sales_snapshot(
        &self,
        scale_id: Uuid,
        period: u8,
    ) -> Result<ScaleSalesReport, AppError> {
        self.authorize(Permission::ViewReports)?;
        let handle = self.scales.get(scale_id).await?;
        let report = handle.capture_sales_report(period).await?;
        let payload_json =
            serde_json::to_string(&report).map_err(openscale_storage::StorageError::Serde)?;

        let snapshot = SalesSnapshot {
            id: new_id(),
            scale_id,
            period,
            captured_at: Utc::now(),
            payload_json,
            meta: SyncMetadata::new(self.store_id),
        };
        self.sales_repo().insert(&snapshot).await?;
        self.record_audit(
            "capture_sales_snapshot",
            "scale",
            Some(scale_id.to_string()),
            Some(json!({ "period": period, "snapshot_id": snapshot.id.to_string() })),
        )
        .await;
        Ok(report)
    }

    /// Lists recent stored sales snapshots, optionally filtered to one scale.
    pub async fn list_sales_snapshots(
        &self,
        scale_id: Option<Uuid>,
        limit: i64,
    ) -> Result<Vec<SalesSnapshot>, AppError> {
        self.authorize(Permission::ViewReports)?;
        Ok(self
            .sales_repo()
            .list_recent(self.store_id, scale_id, limit)
            .await?)
    }

    // --- Branch Operators (1..=99, XS) ---
}

async fn inspect_department_deps_with(
    conn: &mut sqlx::SqliteConnection,
    store_id: Uuid,
    did: u32,
) -> Result<DepartmentDependencies, AppError> {
    let store_str = store_id.to_string();
    let did_i64 = i64::from(did);

    let plu_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM plus WHERE store_id = ? AND did = ? AND deleted_at IS NULL",
    )
    .bind(&store_str)
    .bind(did_i64)
    .fetch_one(&mut *conn)
    .await
    .map_err(StorageError::from)?;

    let keyboard_key_count = count_department_keyboard_keys(&mut *conn, &store_str, did).await?;

    let dept_id_opt: Option<String> = sqlx::query_scalar(
        "SELECT id FROM departments WHERE store_id = ? AND did = ? AND deleted_at IS NULL",
    )
    .bind(&store_str)
    .bind(did_i64)
    .fetch_optional(&mut *conn)
    .await
    .map_err(StorageError::from)?;

    let (assigned_scales, config_profile_count) = if let Some(dept_id_str) = dept_id_opt {
        let scale_rows = sqlx::query(
            "SELECT id, name, ip_address FROM scales WHERE store_id = ? AND department_id = ? ORDER BY name ASC",
        )
        .bind(&store_str)
        .bind(&dept_id_str)
        .fetch_all(&mut *conn)
        .await
        .map_err(StorageError::from)?;

        let mut scales = Vec::with_capacity(scale_rows.len());
        for row in scale_rows {
            let id_str: String = row.try_get("id").map_err(StorageError::from)?;
            scales.push(DepartmentScaleRef {
                id: Uuid::parse_str(&id_str).map_err(StorageError::from)?,
                name: row.try_get("name").map_err(StorageError::from)?,
                ip_address: row.try_get("ip_address").map_err(StorageError::from)?,
            });
        }

        let branch_dept_suffix = format!("%:{dept_id_str}");
        let profile_count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM scale_config_profiles WHERE store_id = ? AND ((scope = 'department' AND target_id = ?) OR (scope = 'branch_department' AND target_id LIKE ?))",
        )
        .bind(&store_str)
        .bind(&dept_id_str)
        .bind(&branch_dept_suffix)
        .fetch_one(&mut *conn)
        .await
        .map_err(StorageError::from)?;

        (scales, profile_count as usize)
    } else {
        (Vec::new(), 0)
    };

    let exclusion_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM department_family_exclusions WHERE store_id = ? AND did = ?",
    )
    .bind(&store_str)
    .bind(did_i64)
    .fetch_one(&mut *conn)
    .await
    .map_err(StorageError::from)?;

    Ok(DepartmentDependencies {
        did,
        plu_count: plu_count as usize,
        keyboard_key_count,
        assigned_scales,
        config_profile_count,
        has_exclusions: exclusion_count > 0,
    })
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = u32::from(chunk.get(1).copied().unwrap_or(0));
        let b2 = u32::from(chunk.get(2).copied().unwrap_or(0));
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 0x3F) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::encode_base64;

    #[test]
    fn base64_encoder_matches_rfc4648_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
        assert_eq!(encode_base64(&[0x89, b'P', b'N', b'G']), "iVBORw==");
    }
}
