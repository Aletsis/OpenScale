//! Persistencia de ajustes globales y perfiles de configuración de básculas.

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::error::StorageError;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Perfil de parámetros de configuración aplicable a una parte de la jerarquía.
pub struct ScaleConfigProfile {
    /// Identificador único del perfil.
    pub id: Uuid,
    /// Tienda propietaria del perfil.
    pub store_id: Uuid,
    /// `"global"` | `"branch"` | `"department"` | `"branch_department"` | `"scale"`
    pub scope: String,
    /// `"global"` for global profile, UUID string for branch/department/scale, or `"{branch_id}:{department_id}"`
    pub target_id: String,
    /// `"avery_berkel_xs"` | `"avery_berkel_xti"`
    pub family: String,
    pub machine_params_json: Option<String>,
    #[serde(default)]
    pub network_params_json: Option<String>,
    #[serde(default)]
    pub printer_params_json: Option<String>,
    pub banks_748_json: Option<String>,
    /// JSON array of field keys explicitly overridden at this scope (e.g. `["print_mode", "banks_748"]`)
    pub overrides_json: String,
    pub updated_at: String,
}

#[derive(Debug, Clone)]
/// Repositorio de ajustes de aplicación y perfiles de configuración de básculas.
pub struct SettingsRepository {
    pool: SqlitePool,
}

impl SettingsRepository {
    /// Construye el repositorio con el pool SQLite proporcionado.
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    /// Obtiene el valor JSON asociado a una clave global de aplicación.
    pub async fn get_app_setting(&self, key: &str) -> Result<Option<String>, StorageError> {
        let row = sqlx::query("SELECT value_json FROM app_settings WHERE key = ?")
            .bind(key)
            .fetch_optional(&self.pool)
            .await?;
        Ok(row.map(|r| r.get::<String, _>("value_json")))
    }

    /// Inserta o actualiza una clave global con su valor JSON.
    pub async fn set_app_setting(&self, key: &str, value_json: &str) -> Result<(), StorageError> {
        let now = Utc::now().to_rfc3339();
        sqlx::query(
            r#"
            INSERT INTO app_settings (key, value_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
                value_json = excluded.value_json,
                updated_at = excluded.updated_at
            "#,
        )
        .bind(key)
        .bind(value_json)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Busca el perfil que coincide con tienda, alcance, objetivo y familia.
    pub async fn get_profile(
        &self,
        store_id: Uuid,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<Option<ScaleConfigProfile>, StorageError> {
        let row = sqlx::query(
            r#"
            SELECT
                id, store_id, scope, target_id, family,
                machine_params_json, network_params_json, printer_params_json, banks_748_json, overrides_json, updated_at
            FROM scale_config_profiles
            WHERE store_id = ? AND scope = ? AND target_id = ? AND family = ?
            "#,
        )
        .bind(store_id.to_string())
        .bind(scope)
        .bind(target_id)
        .bind(family)
        .fetch_optional(&self.pool)
        .await?;

        row.map(row_to_profile).transpose()
    }

    /// Lista los perfiles de una tienda, opcionalmente filtrados por familia.
    pub async fn list_profiles(
        &self,
        store_id: Uuid,
        family: Option<&str>,
    ) -> Result<Vec<ScaleConfigProfile>, StorageError> {
        let rows = if let Some(fam) = family {
            sqlx::query(
                r#"
                SELECT
                    id, store_id, scope, target_id, family,
                    machine_params_json, network_params_json, printer_params_json, banks_748_json, overrides_json, updated_at
                FROM scale_config_profiles
                WHERE store_id = ? AND family = ?
                ORDER BY scope ASC, target_id ASC
                "#,
            )
            .bind(store_id.to_string())
            .bind(fam)
            .fetch_all(&self.pool)
            .await?
        } else {
            sqlx::query(
                r#"
                SELECT
                    id, store_id, scope, target_id, family,
                    machine_params_json, network_params_json, printer_params_json, banks_748_json, overrides_json, updated_at
                FROM scale_config_profiles
                WHERE store_id = ?
                ORDER BY scope ASC, target_id ASC
                "#,
            )
            .bind(store_id.to_string())
            .fetch_all(&self.pool)
            .await?
        };

        rows.into_iter().map(row_to_profile).collect()
    }

    /// Elimina el perfil identificado por su tienda, alcance, objetivo y familia.
    pub async fn delete_profile(
        &self,
        store_id: Uuid,
        scope: &str,
        target_id: &str,
        family: &str,
    ) -> Result<bool, StorageError> {
        let res = sqlx::query(
            r#"
            DELETE FROM scale_config_profiles
            WHERE store_id = ? AND scope = ? AND target_id = ? AND family = ?
            "#,
        )
        .bind(store_id.to_string())
        .bind(scope)
        .bind(target_id)
        .bind(family)
        .execute(&self.pool)
        .await?;

        Ok(res.rows_affected() > 0)
    }

    /// Inserta o actualiza un perfil de configuración y sus campos anulados.
    pub async fn upsert_profile(&self, profile: &ScaleConfigProfile) -> Result<(), StorageError> {
        let now = Utc::now().to_rfc3339();
        sqlx::query(
            r#"
            INSERT INTO scale_config_profiles (
                id, store_id, scope, target_id, family,
                machine_params_json, network_params_json, printer_params_json, banks_748_json, overrides_json, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(store_id, scope, target_id, family) DO UPDATE SET
                machine_params_json = excluded.machine_params_json,
                network_params_json = excluded.network_params_json,
                printer_params_json = excluded.printer_params_json,
                banks_748_json = excluded.banks_748_json,
                overrides_json = excluded.overrides_json,
                updated_at = excluded.updated_at
            "#,
        )
        .bind(profile.id.to_string())
        .bind(profile.store_id.to_string())
        .bind(&profile.scope)
        .bind(&profile.target_id)
        .bind(&profile.family)
        .bind(&profile.machine_params_json)
        .bind(&profile.network_params_json)
        .bind(&profile.printer_params_json)
        .bind(&profile.banks_748_json)
        .bind(&profile.overrides_json)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        Ok(())
    }
}

/// Reconstruye un perfil de configuración a partir de una fila SQLite.
fn row_to_profile(row: sqlx::sqlite::SqliteRow) -> Result<ScaleConfigProfile, StorageError> {
    let id_str: String = row.try_get("id")?;
    let store_id_str: String = row.try_get("store_id")?;
    Ok(ScaleConfigProfile {
        id: Uuid::parse_str(&id_str)?,
        store_id: Uuid::parse_str(&store_id_str)?,
        scope: row.try_get("scope")?,
        target_id: row.try_get("target_id")?,
        family: row.try_get("family")?,
        machine_params_json: row.try_get("machine_params_json")?,
        network_params_json: row.try_get("network_params_json")?,
        printer_params_json: row.try_get("printer_params_json")?,
        banks_748_json: row.try_get("banks_748_json")?,
        overrides_json: row.try_get("overrides_json")?,
        updated_at: row.try_get("updated_at")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{DEFAULT_LOCAL_STORE_ID, Database};
    use openscale_domain::types::new_id;

    #[tokio::test]
    /// Comprueba ajustes globales y perfiles de configuración en una ida y vuelta completa.
    async fn settings_and_scale_profiles_roundtrip() {
        let db = Database::connect_in_memory().await.unwrap();
        let repo = SettingsRepository::new(db.pool().clone());

        repo.set_app_setting("general", r#"{"health_interval_secs":15}"#)
            .await
            .unwrap();
        assert_eq!(
            repo.get_app_setting("general").await.unwrap().as_deref(),
            Some(r#"{"health_interval_secs":15}"#)
        );

        let profile = ScaleConfigProfile {
            id: new_id(),
            store_id: DEFAULT_LOCAL_STORE_ID,
            scope: "global".to_string(),
            target_id: "global".to_string(),
            family: "avery_berkel_xs".to_string(),
            machine_params_json: Some(r#"{"print_mode":2}"#.to_string()),
            network_params_json: Some(r#"{"operator_role_id":5}"#.to_string()),
            printer_params_json: None,
            banks_748_json: None,
            overrides_json: r#"["print_mode"]"#.to_string(),
            updated_at: Utc::now().to_rfc3339(),
        };
        repo.upsert_profile(&profile).await.unwrap();

        let loaded = repo
            .get_profile(
                DEFAULT_LOCAL_STORE_ID,
                "global",
                "global",
                "avery_berkel_xs",
            )
            .await
            .unwrap()
            .expect("profile should exist");
        assert_eq!(
            loaded.machine_params_json.as_deref(),
            Some(r#"{"print_mode":2}"#)
        );
        assert_eq!(
            loaded.network_params_json.as_deref(),
            Some(r#"{"operator_role_id":5}"#)
        );

        let all = repo
            .list_profiles(DEFAULT_LOCAL_STORE_ID, Some("avery_berkel_xs"))
            .await
            .unwrap();
        assert_eq!(all.len(), 1);
        assert!(
            repo.delete_profile(
                DEFAULT_LOCAL_STORE_ID,
                "global",
                "global",
                "avery_berkel_xs"
            )
            .await
            .unwrap()
        );
        assert!(
            repo.list_profiles(DEFAULT_LOCAL_STORE_ID, Some("avery_berkel_xs"))
                .await
                .unwrap()
                .is_empty()
        );
    }
}
