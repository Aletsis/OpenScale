use openscale_storage::repos::ScaleConfigProfile;

use super::OpenScaleApp;
use crate::error::AppError;

impl OpenScaleApp {
    /// Reads an application setting by key.
    pub async fn get_app_setting(&self, key: &str) -> Result<Option<String>, AppError> {
        Ok(self.settings_repo().get_app_setting(key).await?)
    }

    /// Saves the JSON-encoded value for an application setting.
    pub async fn set_app_setting(&self, key: &str, value_json: &str) -> Result<(), AppError> {
        Ok(self
            .settings_repo()
            .set_app_setting(key, value_json)
            .await?)
    }

    /// Retrieves a scale configuration profile by its scope, target, and family.
    pub async fn get_scale_config_profile(
        &self,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<Option<ScaleConfigProfile>, AppError> {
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
        profile.store_id = self.store_id;
        self.settings_repo().upsert_profile(&profile).await?;
        Ok(profile)
    }

    /// Deletes the profile identified by its scope, target, and family.
    pub async fn delete_scale_config_profile(
        &self,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<bool, AppError> {
        Ok(self
            .settings_repo()
            .delete_profile(self.store_id, scope, target_id, family)
            .await?)
    }
}
