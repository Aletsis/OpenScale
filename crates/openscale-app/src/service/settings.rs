use openscale_domain::{
    CatalogFleetMode, FleetModeSource, FleetModeSummary, Permission, Scale, ScaleFamily,
};
use openscale_storage::repos::ScaleConfigProfile;
use serde_json::json;

use super::OpenScaleApp;
use crate::error::AppError;

pub const CATALOG_INITIAL_FLEET_MODE_KEY: &str = "catalog_initial_fleet_mode";

fn is_xti_51_scale(scale: &Scale) -> bool {
    if scale.family != ScaleFamily::AveryBerkelXti {
        return false;
    }
    let proto_is_51 = scale
        .protocol_version
        .as_deref()
        .map(str::trim)
        .is_some_and(|v| v.starts_with("51") || v.starts_with("5.1"));
    let fw_is_51 = scale
        .firmware_version
        .as_deref()
        .map(str::trim)
        .is_some_and(|v| v.starts_with("5.1"));
    proto_is_51 || fw_is_51
}

/// Computes the effective store-wide catalog fleet mode from active scales and any saved initial mode.
pub fn compute_fleet_mode_summary(
    scales: &[Scale],
    initial_fleet_mode: Option<CatalogFleetMode>,
) -> FleetModeSummary {
    let mut xs_count = 0usize;
    let mut xti_count = 0usize;
    let mut has_xti_51 = false;

    for scale in scales {
        if scale.meta.deleted_at.is_some() {
            continue;
        }
        match scale.family {
            ScaleFamily::AveryBerkelXs => xs_count += 1,
            ScaleFamily::AveryBerkelXti => {
                xti_count += 1;
                if is_xti_51_scale(scale) {
                    has_xti_51 = true;
                }
            }
        }
    }

    let (mode, source, needs_initial_mode_setup) = if xs_count > 0 && xti_count > 0 {
        (CatalogFleetMode::Mixed, FleetModeSource::Scales, false)
    } else if xs_count > 0 {
        (CatalogFleetMode::XsOnly, FleetModeSource::Scales, false)
    } else if xti_count > 0 {
        (CatalogFleetMode::XtiOnly, FleetModeSource::Scales, false)
    } else if let Some(initial) = initial_fleet_mode {
        (initial, FleetModeSource::InitialSetting, false)
    } else {
        (CatalogFleetMode::Mixed, FleetModeSource::Default, true)
    };

    FleetModeSummary {
        mode,
        source,
        xs_count,
        xti_count,
        has_xti_51,
        needs_initial_mode_setup,
        initial_fleet_mode,
    }
}

fn parse_fleet_mode_setting(raw: &str) -> Option<CatalogFleetMode> {
    if let Ok(parsed) = serde_json::from_str::<CatalogFleetMode>(raw) {
        return Some(parsed);
    }
    match raw.trim().trim_matches('"') {
        "xs_only" => Some(CatalogFleetMode::XsOnly),
        "xti_only" => Some(CatalogFleetMode::XtiOnly),
        "mixed" => Some(CatalogFleetMode::Mixed),
        _ => None,
    }
}

impl OpenScaleApp {
    /// Returns the store-wide fleet mode summary used to adapt PLU forms, validations, and exports.
    pub async fn get_fleet_mode_summary(&self) -> Result<FleetModeSummary, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        let scales = self.scale_repo().list_active(self.store_id).await?;
        let initial_fleet_mode = self
            .settings_repo()
            .get_app_setting(CATALOG_INITIAL_FLEET_MODE_KEY)
            .await?
            .as_deref()
            .and_then(parse_fleet_mode_setting);
        Ok(compute_fleet_mode_summary(&scales, initial_fleet_mode))
    }

    /// Saves the initial catalog fleet mode selected during first-run setup (when 0 scales exist).
    pub async fn set_initial_fleet_mode(
        &self,
        mode: CatalogFleetMode,
    ) -> Result<FleetModeSummary, AppError> {
        self.authorize(Permission::ScaleSettings)?;
        let value_json = match mode {
            CatalogFleetMode::XsOnly => "\"xs_only\"",
            CatalogFleetMode::XtiOnly => "\"xti_only\"",
            CatalogFleetMode::Mixed => "\"mixed\"",
        };
        self.settings_repo()
            .set_app_setting(CATALOG_INITIAL_FLEET_MODE_KEY, value_json)
            .await?;
        self.record_audit(
            "set_initial_fleet_mode",
            "app_setting",
            Some(CATALOG_INITIAL_FLEET_MODE_KEY.to_string()),
            Some(json!({ "mode": mode })),
        )
        .await;
        self.get_fleet_mode_summary().await
    }

    /// Reads an application setting by key.
    pub async fn get_app_setting(&self, key: &str) -> Result<Option<String>, AppError> {
        self.authorize(Permission::ViewScales)?;
        Ok(self.settings_repo().get_app_setting(key).await?)
    }

    /// Saves the JSON-encoded value for an application setting.
    pub async fn set_app_setting(&self, key: &str, value_json: &str) -> Result<(), AppError> {
        self.authorize(Permission::ScaleSettings)?;
        self.settings_repo()
            .set_app_setting(key, value_json)
            .await?;
        self.record_audit(
            "set_app_setting",
            "app_setting",
            Some(key.to_string()),
            None,
        )
        .await;
        Ok(())
    }

    /// Retrieves a scale configuration profile by its scope, target, and family.
    pub async fn get_scale_config_profile(
        &self,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<Option<ScaleConfigProfile>, AppError> {
        self.authorize(Permission::ViewScales)?;
        Ok(self
            .settings_repo()
            .get_profile(self.store_id, scope, target_id, family)
            .await?)
    }

    /// Lists saved profiles, optionally restricted to one scale family.
    pub async fn list_scale_config_profiles(
        &self,
        family: Option<&str>,
    ) -> Result<Vec<ScaleConfigProfile>, AppError> {
        self.authorize(Permission::ViewScales)?;
        Ok(self
            .settings_repo()
            .list_profiles(self.store_id, family)
            .await?)
    }

    /// Saves a profile under this app's store ID, overriding any store ID on the input.
    pub async fn save_scale_config_profile(
        &self,
        mut profile: ScaleConfigProfile,
    ) -> Result<ScaleConfigProfile, AppError> {
        self.authorize(Permission::ScaleSettings)?;
        profile.store_id = self.store_id;
        self.settings_repo().upsert_profile(&profile).await?;
        self.record_audit(
            "save_scale_config_profile",
            "scale_config_profile",
            Some(format!(
                "{}:{}:{}",
                profile.scope, profile.target_id, profile.family
            )),
            Some(json!({ "scope": profile.scope, "family": profile.family })),
        )
        .await;
        Ok(profile)
    }

    /// Deletes the profile identified by its scope, target, and family.
    pub async fn delete_scale_config_profile(
        &self,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<bool, AppError> {
        self.authorize(Permission::ScaleSettings)?;
        let deleted = self
            .settings_repo()
            .delete_profile(self.store_id, scope, target_id, family)
            .await?;
        if deleted {
            self.record_audit(
                "delete_scale_config_profile",
                "scale_config_profile",
                Some(format!("{scope}:{target_id}:{family}")),
                None,
            )
            .await;
        }
        Ok(deleted)
    }
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use openscale_domain::{ScaleStatus, SyncMetadata, types::new_id};

    use super::*;

    fn mock_scale(
        family: ScaleFamily,
        proto: Option<&str>,
        fw: Option<&str>,
        deleted: bool,
    ) -> Scale {
        let mut meta = SyncMetadata::new(new_id());
        if deleted {
            meta.deleted_at = Some(Utc::now());
        }
        Scale {
            id: new_id(),
            branch_id: None,
            department_id: None,
            group_id: None,
            name: "Scale".to_string(),
            family,
            ip_address: "192.168.1.10".to_string(),
            data_port: 3001,
            service_port: None,
            serial_number: None,
            model: None,
            firmware_version: fw.map(ToOwned::to_owned),
            protocol_version: proto.map(ToOwned::to_owned),
            mac_address: None,
            status: ScaleStatus::Online,
            last_seen_at: None,
            meta,
        }
    }

    #[test]
    fn fleet_mode_summary_covers_empty_initial_single_and_mixed_fleets() {
        let empty = compute_fleet_mode_summary(&[], None);
        assert_eq!(empty.mode, CatalogFleetMode::Mixed);
        assert_eq!(empty.source, FleetModeSource::Default);
        assert!(empty.needs_initial_mode_setup);

        let with_init = compute_fleet_mode_summary(&[], Some(CatalogFleetMode::XtiOnly));
        assert_eq!(with_init.mode, CatalogFleetMode::XtiOnly);
        assert_eq!(with_init.source, FleetModeSource::InitialSetting);
        assert!(!with_init.needs_initial_mode_setup);

        let xs_only = compute_fleet_mode_summary(
            &[
                mock_scale(ScaleFamily::AveryBerkelXs, None, None, false),
                mock_scale(
                    ScaleFamily::AveryBerkelXti,
                    Some("5100"),
                    Some("5.1.4.270"),
                    true,
                ),
            ],
            Some(CatalogFleetMode::XtiOnly),
        );
        assert_eq!(xs_only.mode, CatalogFleetMode::XsOnly);
        assert_eq!(xs_only.source, FleetModeSource::Scales);
        assert_eq!(xs_only.xs_count, 1);
        assert_eq!(xs_only.xti_count, 0);
        assert!(!xs_only.has_xti_51);

        let mixed = compute_fleet_mode_summary(
            &[
                mock_scale(ScaleFamily::AveryBerkelXs, None, None, false),
                mock_scale(
                    ScaleFamily::AveryBerkelXti,
                    Some("5100"),
                    Some("5.1.4.270"),
                    false,
                ),
            ],
            None,
        );
        assert_eq!(mixed.mode, CatalogFleetMode::Mixed);
        assert_eq!(mixed.source, FleetModeSource::Scales);
        assert!(mixed.has_xti_51);
        assert!(!mixed.needs_initial_mode_setup);
    }
}
