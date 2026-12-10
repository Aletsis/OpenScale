//! Persistencia de la bitácora de auditoría.

use chrono::DateTime;
use openscale_domain::AuditLog;
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::error::StorageError;

#[derive(Debug, Clone)]
/// Repositorio encargado de registrar y consultar eventos de auditoría.
pub struct AuditRepository {
    pool: SqlitePool,
}

impl AuditRepository {
    /// Construye el repositorio con el pool de conexiones compartido.
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    /// Inserta un evento de auditoría sin modificar registros anteriores.
    pub async fn record(&self, entry: &AuditLog) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT INTO audit_logs (
                id, store_id, actor_id, actor_name, action, target_type, target_id, details_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(entry.id.to_string())
        .bind(entry.store_id.to_string())
        .bind(entry.actor_id.map(|id| id.to_string()))
        .bind(&entry.actor_name)
        .bind(&entry.action)
        .bind(&entry.target_type)
        .bind(&entry.target_id)
        .bind(&entry.details_json)
        .bind(entry.created_at.to_rfc3339())
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Lista los eventos de auditoría más recientes para una tienda.
    pub async fn list_recent(
        &self,
        store_id: Uuid,
        limit: i64,
    ) -> Result<Vec<AuditLog>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT id, store_id, actor_id, actor_name, action, target_type, target_id, details_json, created_at
            FROM audit_logs
            WHERE store_id = ?
            ORDER BY created_at DESC
            LIMIT ?
            "#,
        )
        .bind(store_id.to_string())
        .bind(limit.max(1))
        .fetch_all(&self.pool)
        .await?;

        let mut logs = Vec::with_capacity(rows.len());
        for row in rows {
            let id_str: String = row.try_get("id")?;
            let store_str: String = row.try_get("store_id")?;
            let actor_str: Option<String> = row.try_get("actor_id")?;
            let created_str: String = row.try_get("created_at")?;

            let id = Uuid::parse_str(&id_str)?;
            let store_id = Uuid::parse_str(&store_str)?;
            let actor_id = actor_str.as_deref().map(Uuid::parse_str).transpose()?;
            let created_at =
                DateTime::parse_from_rfc3339(&created_str)?.with_timezone(&chrono::Utc);

            logs.push(AuditLog {
                id,
                store_id,
                actor_id,
                actor_name: row.try_get("actor_name")?,
                action: row.try_get("action")?,
                target_type: row.try_get("target_type")?,
                target_id: row.try_get("target_id")?,
                details_json: row.try_get("details_json")?,
                created_at,
            });
        }

        Ok(logs)
    }
}
