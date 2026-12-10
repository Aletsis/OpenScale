use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{
    AuditLog, KeyboardDeployPayload, KeyboardDeployReport, KeyboardDeployTarget,
    KeyboardScaleDeployResult, Scale,
};
use tokio::task::JoinSet;

use super::OpenScaleApp;
use crate::error::AppError;
use crate::sync_engine::classify_sync_error;

impl OpenScaleApp {
    /// Resolves which registered scales match a `KeyboardDeployTarget` scope
    /// (by Branch, Department, Branch + Department, or explicit Individual scale IDs).
    pub fn resolve_keyboard_target_scales(
        scales: &[Scale],
        target: &KeyboardDeployTarget,
    ) -> Vec<Scale> {
        match target {
            KeyboardDeployTarget::Branch { branch_id } => scales
                .iter()
                .filter(|s| s.branch_id == Some(*branch_id))
                .cloned()
                .collect(),
            KeyboardDeployTarget::Department { department_id } => scales
                .iter()
                .filter(|s| s.department_id == Some(*department_id))
                .cloned()
                .collect(),
            KeyboardDeployTarget::BranchDepartment {
                branch_id,
                department_id,
            } => scales
                .iter()
                .filter(|s| {
                    s.branch_id == Some(*branch_id) && s.department_id == Some(*department_id)
                })
                .cloned()
                .collect(),
            KeyboardDeployTarget::Individual { scale_ids } => {
                let mut seen = std::collections::HashSet::new();
                let mut out = Vec::new();
                for id in scale_ids {
                    if seen.insert(*id)
                        && let Some(scale) = scales.iter().find(|s| s.id == *id)
                    {
                        out.push(scale.clone());
                    }
                }
                out
            }
        }
    }

    /// Sends a keyboard design to all scales matching `target` (Branch, Department,
    /// Branch + Department, or Individual), running concurrently and isolating failures per scale.
    /// Results are returned in the same order as the resolved target list.
    pub async fn deploy_keyboard_design(
        &self,
        target: KeyboardDeployTarget,
        payload: KeyboardDeployPayload,
    ) -> Result<KeyboardDeployReport, AppError> {
        let all_scales = self.list_scales().await?;
        let target_scales = Self::resolve_keyboard_target_scales(&all_scales, &target);

        let total_keys = payload.keys.len().max(1);
        let mut join_set = JoinSet::new();
        for (idx, scale) in target_scales.into_iter().enumerate() {
            let scales_mgr = self.scales.clone();
            let payload_clone = payload.clone();
            join_set.spawn(async move {
                let res = async {
                    let handle = scales_mgr.get(scale.id).await?;
                    if handle.ping().await.is_err() {
                        handle.connect().await?;
                    }
                    handle.upload_keyboard_design(payload_clone).await
                }
                .await;

                let scale_result = match res {
                    Ok(keys_sent) => KeyboardScaleDeployResult {
                        scale_id: scale.id,
                        scale_name: scale.name,
                        scale_family: scale.family,
                        keys_sent,
                        keys_failed: 0,
                        success: true,
                        error: None,
                        aborted_offline: false,
                    },
                    Err(err) => {
                        let (_, retryable) = classify_sync_error(&err);
                        KeyboardScaleDeployResult {
                            scale_id: scale.id,
                            scale_name: scale.name,
                            scale_family: scale.family,
                            keys_sent: 0,
                            keys_failed: total_keys,
                            success: false,
                            error: Some(err.to_string()),
                            aborted_offline: retryable,
                        }
                    }
                };
                (idx, scale_result)
            });
        }

        let mut indexed: Vec<(usize, KeyboardScaleDeployResult)> = Vec::new();
        while let Some(joined) = join_set.join_next().await {
            if let Ok(item) = joined {
                indexed.push(item);
            }
        }
        indexed.sort_by_key(|(idx, _)| *idx);
        let results: Vec<KeyboardScaleDeployResult> = indexed.into_iter().map(|(_, r)| r).collect();

        let total_scales = results.len();
        let succeeded_scales = results.iter().filter(|r| r.success).count();
        let failed_scales = total_scales.saturating_sub(succeeded_scales);

        let _ = self
            .audit_repo()
            .record(&AuditLog {
                id: new_id(),
                store_id: self.store_id,
                actor_id: None,
                actor_name: "local".to_string(),
                action: "keyboard_deploy".to_string(),
                target_type: "keyboard_design".to_string(),
                target_id: Some(payload.design_id.clone()),
                details_json: Some(
                    serde_json::json!({
                        "design_name": payload.design_name,
                        "menu_id": payload.menu_id,
                        "target": target,
                        "total_scales": total_scales,
                        "succeeded_scales": succeeded_scales,
                        "failed_scales": failed_scales,
                    })
                    .to_string(),
                ),
                created_at: Utc::now(),
            })
            .await;

        Ok(KeyboardDeployReport {
            design_id: payload.design_id,
            design_name: payload.design_name,
            target,
            total_scales,
            succeeded_scales,
            failed_scales,
            results,
        })
    }
}

#[cfg(test)]
mod keyboard_target_tests {
    use super::*;
    use openscale_domain::ScaleStatus;
    use openscale_domain::{ScaleFamily, SyncMetadata};
    use uuid::Uuid;

    fn make_scale(name: &str, branch_id: Option<Uuid>, department_id: Option<Uuid>) -> Scale {
        Scale {
            id: new_id(),
            branch_id,
            department_id,
            group_id: None,
            name: name.to_string(),
            family: ScaleFamily::AveryBerkelXs,
            ip_address: "192.168.1.10".to_string(),
            data_port: 3001,
            service_port: Some(28822),
            serial_number: None,
            model: None,
            firmware_version: None,
            protocol_version: None,
            mac_address: None,
            status: ScaleStatus::Online,
            last_seen_at: None,
            meta: SyncMetadata::new(new_id()),
        }
    }

    #[test]
    fn resolves_all_four_keyboard_deploy_target_modes() {
        let b1 = new_id();
        let b2 = new_id();
        let d1 = new_id();
        let d2 = new_id();

        let s1 = make_scale("S1-B1-D1", Some(b1), Some(d1));
        let s2 = make_scale("S2-B1-D2", Some(b1), Some(d2));
        let s3 = make_scale("S3-B2-D1", Some(b2), Some(d1));
        let s4 = make_scale("S4-None", None, None);
        let all = vec![s1.clone(), s2.clone(), s3.clone(), s4.clone()];

        let by_branch = OpenScaleApp::resolve_keyboard_target_scales(
            &all,
            &KeyboardDeployTarget::Branch { branch_id: b1 },
        );
        assert_eq!(by_branch.len(), 2);
        assert_eq!(by_branch[0].id, s1.id);
        assert_eq!(by_branch[1].id, s2.id);

        let by_dept = OpenScaleApp::resolve_keyboard_target_scales(
            &all,
            &KeyboardDeployTarget::Department { department_id: d1 },
        );
        assert_eq!(by_dept.len(), 2);
        assert_eq!(by_dept[0].id, s1.id);
        assert_eq!(by_dept[1].id, s3.id);

        let by_both = OpenScaleApp::resolve_keyboard_target_scales(
            &all,
            &KeyboardDeployTarget::BranchDepartment {
                branch_id: b1,
                department_id: d1,
            },
        );
        assert_eq!(by_both.len(), 1);
        assert_eq!(by_both[0].id, s1.id);

        let by_individual = OpenScaleApp::resolve_keyboard_target_scales(
            &all,
            &KeyboardDeployTarget::Individual {
                scale_ids: vec![s4.id, s2.id, s4.id, new_id()],
            },
        );
        assert_eq!(by_individual.len(), 2);
        assert_eq!(by_individual[0].id, s4.id);
        assert_eq!(by_individual[1].id, s2.id);
    }
}
