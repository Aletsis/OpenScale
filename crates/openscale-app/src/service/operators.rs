use std::collections::HashMap;

use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{
    BranchOperator, KeyboardDeployPayload, Permission, Scale, ScaleFamily, ScaleOperatorRecord,
    SyncMetadata,
};
use serde_json::json;
use tokio::task::JoinSet;
use uuid::Uuid;

use super::{OpenScaleApp, OperatorImportResult, OperatorScaleSyncResult, OperatorSyncReport};
use crate::error::AppError;
use crate::sync_engine::is_transient_network_error;

impl OpenScaleApp {
    /// Lists operator records configured for a branch.
    pub async fn list_branch_operators(
        &self,
        branch_id: Uuid,
    ) -> Result<Vec<BranchOperator>, AppError> {
        self.authorize(Permission::ViewScales)?;
        Ok(self
            .operator_repo()
            .list_by_branch(self.store_id, branch_id)
            .await?)
    }

    fn validate_and_normalize_operator(op: &mut BranchOperator) -> Result<(), AppError> {
        if !(1..=99).contains(&op.operator_id) {
            return Err(AppError::Validation(format!(
                "operator_id {} must be between 1 and 99",
                op.operator_id
            )));
        }
        op.payroll_number = op.payroll_number.trim().to_string();
        op.name = op.name.trim().to_string();
        op.pin = op.pin.trim().to_string();
        if op.pin.len() > 7 || !op.pin.bytes().all(|b| b.is_ascii_digit()) {
            return Err(AppError::Validation(format!(
                "operator {} PIN must be 0..=7 numeric digits",
                op.operator_id
            )));
        }
        if op.security_level > 9 {
            return Err(AppError::Validation(format!(
                "operator {} security_level {} must be between 0 and 9",
                op.operator_id, op.security_level
            )));
        }
        match op.key_position {
            Some(pos) => {
                let kty = op.key_keyboard_type.unwrap_or(54);
                let max_pos = match kty {
                    54 => 58u16,
                    55 => 104u16,
                    other => {
                        return Err(AppError::Validation(format!(
                            "operator {} key_keyboard_type {} must be 54 (XS 58-key) or 55 (XS TK)",
                            op.operator_id, other
                        )));
                    }
                };
                if !(1..=max_pos).contains(&pos) {
                    return Err(AppError::Validation(format!(
                        "operator {} key_position {} must be between 1 and {} for keyboard type {}",
                        op.operator_id, pos, max_pos, kty
                    )));
                }
                op.key_keyboard_type = Some(kty);
            }
            None => {
                op.key_keyboard_type = None;
            }
        }
        Ok(())
    }

    /// Validates and saves one branch operator record.
    pub async fn upsert_branch_operator(
        &self,
        mut operator: BranchOperator,
    ) -> Result<BranchOperator, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        Self::validate_and_normalize_operator(&mut operator)?;
        operator.meta.store_id = self.store_id;
        operator.meta.updated_at = Utc::now();
        self.operator_repo().upsert(&operator).await?;
        self.record_audit(
            "upsert_branch_operator",
            "branch_operator",
            Some(format!("{}:{}", operator.branch_id, operator.operator_id)),
            Some(json!({ "name": operator.name, "payroll_number": operator.payroll_number })),
        )
        .await;
        Ok(operator)
    }

    /// Validates and saves a set of branch operators in one repository operation.
    pub async fn upsert_branch_operators_batch(
        &self,
        branch_id: Uuid,
        mut operators: Vec<BranchOperator>,
    ) -> Result<usize, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        let now = Utc::now();
        for op in &mut operators {
            Self::validate_and_normalize_operator(op)?;
            op.branch_id = branch_id;
            op.meta.store_id = self.store_id;
            op.meta.updated_at = now;
        }
        let saved = self.operator_repo().upsert_batch(&operators).await?;
        self.record_audit(
            "upsert_branch_operators_batch",
            "branch_operator",
            Some(branch_id.to_string()),
            Some(json!({ "count": saved })),
        )
        .await;
        Ok(saved)
    }

    /// Deletes an operator record from a branch.
    pub async fn delete_branch_operator(
        &self,
        branch_id: Uuid,
        operator_id: u8,
    ) -> Result<bool, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        let deleted = self
            .operator_repo()
            .delete(self.store_id, branch_id, operator_id)
            .await?;
        if deleted {
            self.record_audit(
                "delete_branch_operator",
                "branch_operator",
                Some(format!("{branch_id}:{operator_id}")),
                None,
            )
            .await;
        }
        Ok(deleted)
    }

    /// Copies operator records from one branch to another.
    pub async fn copy_branch_operators(
        &self,
        from_branch_id: Uuid,
        to_branch_id: Uuid,
    ) -> Result<usize, AppError> {
        self.authorize(Permission::ManageMasterTables)?;
        let copied = self
            .operator_repo()
            .copy_between_branches(self.store_id, from_branch_id, to_branch_id)
            .await?;
        self.record_audit(
            "copy_branch_operators",
            "branch_operator",
            Some(format!("{from_branch_id}->{to_branch_id}")),
            Some(json!({ "copied": copied })),
        )
        .await;
        Ok(copied)
    }

    /// Reads operators (1..=99) from an XS scale and imports their scale names as
    /// `payroll_number` into `branch_id`, preserving any existing administrative `name`.
    pub async fn import_operators_from_scale(
        &self,
        scale_id: Uuid,
        branch_id: Uuid,
    ) -> Result<OperatorImportResult, AppError> {
        self.authorize(Permission::ImportExportCatalog)?;
        let handle = self.scales.get(scale_id).await?;
        if handle.ping().await.is_err() {
            handle.connect().await?;
        }
        let scale_ops = handle.list_operators().await?;
        let total_read = scale_ops.len();

        let existing: HashMap<u8, BranchOperator> = self
            .list_branch_operators(branch_id)
            .await?
            .into_iter()
            .map(|op| (op.operator_id, op))
            .collect();

        let now = Utc::now();
        let mut to_upsert = Vec::new();
        let mut skipped_default = 0usize;

        for rec in scale_ops {
            let trimmed = rec.scale_name.trim();
            let default_en = format!("Operator {}", rec.operator_id);
            let default_es = format!("Operador {}", rec.operator_id);
            let has_custom_name = !trimmed.is_empty()
                && !trimmed.eq_ignore_ascii_case(&default_en)
                && !trimmed.eq_ignore_ascii_case(&default_es);
            let pin = rec.pin.trim().to_string();
            let has_custom_settings =
                !pin.is_empty() || rec.security_level != 0 || rec.training_mode || !rec.logged_on;
            let is_default = !has_custom_name && !has_custom_settings;

            if let Some(prev) = existing.get(&rec.operator_id) {
                if is_default {
                    skipped_default += 1;
                    continue;
                }
                to_upsert.push(BranchOperator {
                    id: prev.id,
                    branch_id,
                    operator_id: rec.operator_id,
                    payroll_number: if has_custom_name {
                        trimmed.to_string()
                    } else {
                        prev.payroll_number.clone()
                    },
                    name: prev.name.clone(),
                    pin,
                    security_level: rec.security_level.min(9),
                    training_mode: rec.training_mode,
                    logged_on: rec.logged_on,
                    key_keyboard_type: prev.key_keyboard_type,
                    key_position: prev.key_position,
                    xti_role_id: prev.xti_role_id,
                    meta: SyncMetadata {
                        store_id: self.store_id,
                        sync_version: prev.meta.sync_version + 1,
                        updated_at: now,
                        deleted_at: None,
                    },
                });
            } else if is_default {
                skipped_default += 1;
            } else {
                to_upsert.push(BranchOperator {
                    id: new_id(),
                    branch_id,
                    operator_id: rec.operator_id,
                    payroll_number: if has_custom_name {
                        trimmed.to_string()
                    } else {
                        String::new()
                    },
                    name: String::new(),
                    pin,
                    security_level: rec.security_level.min(9),
                    training_mode: rec.training_mode,
                    logged_on: rec.logged_on,
                    key_keyboard_type: None,
                    key_position: None,
                    xti_role_id: None,
                    meta: SyncMetadata {
                        store_id: self.store_id,
                        sync_version: 1,
                        updated_at: now,
                        deleted_at: None,
                    },
                });
            }
        }

        let imported = self.operator_repo().upsert_batch(&to_upsert).await?;
        self.record_audit(
            "import_operators_from_scale",
            "branch_operator",
            Some(format!("{scale_id}->{branch_id}")),
            Some(json!({
                "total_read": total_read,
                "imported": imported,
                "skipped_default": skipped_default,
            })),
        )
        .await;
        Ok(OperatorImportResult {
            scale_id,
            branch_id,
            total_read,
            imported,
            skipped_default,
        })
    }

    /// Syncs a branch's operators to all XS scales in that branch (or a specified subset of scales).
    ///
    /// For each operator slot (`1..=99` or the requested `operator_ids`), writes `payroll_number`
    /// as the scale's operator name, or resets empty slots to `"Operator N"`.
    pub async fn sync_branch_operators(
        &self,
        branch_id: Uuid,
        scale_ids: Option<Vec<Uuid>>,
        operator_ids: Option<Vec<u8>>,
        only_configured: bool,
        sync_keys: bool,
    ) -> Result<OperatorSyncReport, AppError> {
        self.authorize(Permission::RunSync)?;
        let all_scales = self.list_scales().await?;
        let target_scales: Vec<Scale> = match scale_ids {
            Some(ids) => all_scales
                .into_iter()
                .filter(|s| ids.contains(&s.id))
                .collect(),
            None => all_scales
                .into_iter()
                .filter(|s| {
                    s.branch_id == Some(branch_id) && s.family == ScaleFamily::AveryBerkelXs
                })
                .collect(),
        };

        let branch_ops: HashMap<u8, BranchOperator> = self
            .list_branch_operators(branch_id)
            .await?
            .into_iter()
            .map(|op| (op.operator_id, op))
            .collect();

        let slots: Vec<u8> = match operator_ids {
            Some(ids) => {
                let mut valid: Vec<u8> =
                    ids.into_iter().filter(|id| (1..=99).contains(id)).collect();
                valid.sort_unstable();
                valid.dedup();
                valid
            }
            None if only_configured => {
                let mut ids: Vec<u8> = branch_ops
                    .values()
                    .filter(|op| {
                        !op.payroll_number.trim().is_empty()
                            || !op.pin.trim().is_empty()
                            || op.security_level != 0
                            || op.training_mode
                            || !op.logged_on
                            || op.key_position.is_some()
                    })
                    .map(|op| op.operator_id)
                    .collect();
                ids.sort_unstable();
                ids
            }
            None => (1u8..=99).collect(),
        };

        let key_programs: Vec<openscale_domain::KeyboardKeyProgram> = if sync_keys {
            slots
                .iter()
                .filter_map(|op_id| {
                    let op = branch_ops.get(op_id)?;
                    let kp = op.key_position?;
                    let kty = op.key_keyboard_type.unwrap_or(54);
                    Some(openscale_domain::KeyboardKeyProgram {
                        keyboard_id: 1,
                        keyboard_type: kty,
                        key_position: kp,
                        operation_id: 302,
                        xs_scale_code: None,
                        reference1: u32::from(*op_id),
                        reference2: 0,
                        active: true,
                    })
                })
                .collect()
        } else {
            Vec::new()
        };

        let records: Vec<ScaleOperatorRecord> = slots
            .into_iter()
            .map(|op_id| {
                if let Some(op) = branch_ops.get(&op_id) {
                    let trimmed = op.payroll_number.trim();
                    let scale_name = if trimmed.is_empty() {
                        format!("Operador {op_id}")
                    } else {
                        trimmed.to_string()
                    };
                    ScaleOperatorRecord {
                        operator_id: op_id,
                        scale_name,
                        pin: op.pin.trim().to_string(),
                        security_level: op.security_level.min(9),
                        training_mode: op.training_mode,
                        logged_on: op.logged_on,
                    }
                } else {
                    ScaleOperatorRecord {
                        operator_id: op_id,
                        scale_name: format!("Operador {op_id}"),
                        pin: String::new(),
                        security_level: 0,
                        training_mode: false,
                        logged_on: true,
                    }
                }
            })
            .collect();

        let shared_records = std::sync::Arc::new(records);
        let shared_keys = std::sync::Arc::new(key_programs);
        let mut join_set = JoinSet::new();
        for (idx, scale) in target_scales.into_iter().enumerate() {
            let scales = self.scales.clone();
            let records = std::sync::Arc::clone(&shared_records);
            let key_programs = std::sync::Arc::clone(&shared_keys);
            join_set.spawn(async move {
                if scale.family != ScaleFamily::AveryBerkelXs {
                    return (
                        idx,
                        OperatorScaleSyncResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            updated: 0,
                            failed: records.len(),
                            keys_updated: 0,
                            keys_failed: key_programs.len(),
                            error: Some(
                                "Solo básculas serie XS soportan operadores por ahora".to_string(),
                            ),
                            aborted_offline: false,
                        },
                    );
                }

                let handle = match scales.get(scale.id).await {
                    Ok(h) => h,
                    Err(err) => {
                        return (
                            idx,
                            OperatorScaleSyncResult {
                                scale_id: scale.id,
                                scale_name: scale.name,
                                updated: 0,
                                failed: records.len(),
                                keys_updated: 0,
                                keys_failed: key_programs.len(),
                                error: Some(err.to_string()),
                                aborted_offline: is_transient_network_error(&err),
                            },
                        );
                    }
                };

                if handle.ping().await.is_err()
                    && let Err(err) = handle.connect().await
                {
                    return (
                        idx,
                        OperatorScaleSyncResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            updated: 0,
                            failed: records.len(),
                            keys_updated: 0,
                            keys_failed: key_programs.len(),
                            error: Some(err.to_string()),
                            aborted_offline: true,
                        },
                    );
                }

                let mut updated = 0usize;
                let mut failed = 0usize;
                let mut keys_updated = 0usize;
                let mut keys_failed = 0usize;
                let mut last_error = None;
                let mut aborted_offline = false;

                for rec in records.iter() {
                    if aborted_offline {
                        failed += 1;
                        continue;
                    }

                    let res = match handle.upsert_operator(rec.clone()).await {
                        Ok(()) => Ok(()),
                        Err(err) if is_transient_network_error(&err) => {
                            match handle.connect().await {
                                Ok(_) => handle.upsert_operator(rec.clone()).await,
                                Err(connect_err) => Err(connect_err),
                            }
                        }
                        Err(err) => Err(err),
                    };

                    match res {
                        Ok(()) => updated += 1,
                        Err(err) => {
                            if is_transient_network_error(&err) {
                                aborted_offline = true;
                            }
                            failed += 1;
                            last_error = Some(err.to_string());
                        }
                    }
                }

                if !key_programs.is_empty() {
                    if aborted_offline {
                        keys_failed = key_programs.len();
                    } else {
                        let kty = key_programs[0].keyboard_type;
                        let payload = KeyboardDeployPayload {
                            design_id: format!("operators-{branch_id}"),
                            design_name: "Operator Keys".to_string(),
                            menu_id: 1,
                            keyboard_type: kty,
                            keys: (*key_programs).clone(),
                            xml: String::new(),
                        };
                        let key_res = match handle.upload_keyboard_design(payload.clone()).await {
                            Ok(count) => Ok(count),
                            Err(err) if is_transient_network_error(&err) => {
                                match handle.connect().await {
                                    Ok(_) => handle.upload_keyboard_design(payload).await,
                                    Err(connect_err) => Err(connect_err),
                                }
                            }
                            Err(err) => Err(err),
                        };
                        match key_res {
                            Ok(count) => keys_updated = count,
                            Err(err) => {
                                if is_transient_network_error(&err) {
                                    aborted_offline = true;
                                }
                                keys_failed = key_programs.len();
                                last_error = Some(err.to_string());
                            }
                        }
                    }
                }

                (
                    idx,
                    OperatorScaleSyncResult {
                        scale_id: scale.id,
                        scale_name: scale.name,
                        updated,
                        failed,
                        keys_updated,
                        keys_failed,
                        error: last_error,
                        aborted_offline,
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
        let scale_results: Vec<OperatorScaleSyncResult> =
            indexed.into_iter().map(|(_, r)| r).collect();
        self.record_audit(
            "sync_branch_operators",
            "branch_operator",
            Some(branch_id.to_string()),
            Some(json!({
                "scales": scale_results.len(),
                "sync_keys": sync_keys,
            })),
        )
        .await;

        Ok(OperatorSyncReport {
            branch_id,
            scale_results,
        })
    }
}
