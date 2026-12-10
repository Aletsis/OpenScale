use openscale_domain::Permission;
use openscale_storage::repos::ScaleConfigProfile;
use serde_json::json;

use super::OpenScaleApp;
use crate::error::AppError;

impl OpenScaleApp {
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
