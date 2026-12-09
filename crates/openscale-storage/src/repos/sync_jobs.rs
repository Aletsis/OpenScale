//! Persistencia de trabajos de sincronización y su cola de resultados.

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::error::StorageError;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Registro persistente del progreso general de un trabajo de sincronización.
pub struct SyncJobRecord {
    /// Identificador único del trabajo.
    pub id: Uuid,
    /// Tienda para la que se ejecuta el trabajo.
    pub store_id: Uuid,
    pub mode: String,
    pub status: String,
    pub total_items: i64,
    pub processed_items: i64,
    pub failed_items: i64,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Resultado persistido de un elemento individual dentro de un trabajo de sincronización.
pub struct SyncJobItemRecord {
    /// Identificador único del resultado.
    pub id: Uuid,
    pub job_id: Uuid,
    pub scale_id: Uuid,
    pub entity_type: String,
    pub entity_key: String,
    pub action: String,
    pub status: String,
    pub error_message: Option<String>,
    pub error_kind: Option<String>,
    pub retryable: bool,
    pub retry_count: i64,
    pub updated_at: String,
}

#[derive(Debug, Clone)]
/// Repositorio de trabajos y elementos pendientes de sincronización.
pub struct SyncJobRepository {
    pool: SqlitePool,
}

impl SyncJobRepository {
    /// Construye el repositorio con el pool SQLite proporcionado.
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    /// Registra la creación inicial de un trabajo de sincronización.
    pub async fn create_job(&self, job: &SyncJobRecord) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT INTO sync_jobs (
                id, store_id, mode, status, total_items, processed_items, failed_items,
                started_at, finished_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(job.id.to_string())
        .bind(job.store_id.to_string())
        .bind(&job.mode)
        .bind(&job.status)
        .bind(job.total_items)
        .bind(job.processed_items)
        .bind(job.failed_items)
        .bind(&job.started_at)
        .bind(&job.finished_at)
        .bind(&job.created_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Actualiza el estado final y los contadores de un trabajo.
    pub async fn finish_job(
        &self,
        job_id: Uuid,
        status: &str,
        total_items: i64,
        processed_items: i64,
        failed_items: i64,
    ) -> Result<(), StorageError> {
        let now = Utc::now().to_rfc3339();
        sqlx::query(
            r#"
            UPDATE sync_jobs
            SET status = ?,
                total_items = ?,
                processed_items = ?,
                failed_items = ?,
                finished_at = ?
            WHERE id = ?
            "#,
        )
        .bind(status)
        .bind(total_items)
        .bind(processed_items)
        .bind(failed_items)
        .bind(&now)
        .bind(job_id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Inserts a sync job item record. When recording a new unresolved failure for
    /// `(scale_id, entity_type, entity_key)`, supersedes any older unresolved entry for
    /// the same target so the pending outbox never accumulates duplicates.
    pub async fn record_item(&self, item: &SyncJobItemRecord) -> Result<(), StorageError> {
        if item.status == "failed_retryable"
            || item.status == "rejected"
            || item.status == "pending"
        {
            sqlx::query(
                r#"
                UPDATE sync_job_items
                SET status = 'superseded', retryable = 0, updated_at = ?
                WHERE scale_id = ?
                  AND entity_type = ?
                  AND entity_key = ?
                  AND status IN ('pending', 'failed_retryable', 'rejected')
                "#,
            )
            .bind(&item.updated_at)
            .bind(item.scale_id.to_string())
            .bind(&item.entity_type)
            .bind(&item.entity_key)
            .execute(&self.pool)
            .await?;
        }

        sqlx::query(
            r#"
            INSERT INTO sync_job_items (
                id, job_id, scale_id, entity_type, entity_key, action, status,
                error_message, error_kind, retryable, retry_count, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(item.id.to_string())
        .bind(item.job_id.to_string())
        .bind(item.scale_id.to_string())
        .bind(&item.entity_type)
        .bind(&item.entity_key)
        .bind(&item.action)
        .bind(&item.status)
        .bind(&item.error_message)
        .bind(&item.error_kind)
        .bind(i64::from(item.retryable))
        .bind(item.retry_count)
        .bind(&item.updated_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Marks any unresolved outbox items for `(scale_id, entity_type, entity_key)` as `sent`.
    pub async fn mark_scale_entity_resolved(
        &self,
        scale_id: Uuid,
        entity_type: &str,
        entity_key: &str,
    ) -> Result<u64, StorageError> {
        let now = Utc::now().to_rfc3339();
        let res = sqlx::query(
            r#"
            UPDATE sync_job_items
            SET status = 'sent',
                error_message = NULL,
                error_kind = NULL,
                retryable = 0,
                updated_at = ?
            WHERE scale_id = ?
              AND entity_type = ?
              AND entity_key = ?
              AND status IN ('pending', 'failed_retryable', 'rejected')
            "#,
        )
        .bind(&now)
        .bind(scale_id.to_string())
        .bind(entity_type)
        .bind(entity_key)
        .execute(&self.pool)
        .await?;
        Ok(res.rows_affected())
    }

    /// Actualiza el resultado de un reintento y conserva la trazabilidad del error.
    pub async fn update_item_retry_result(
        &self,
        item_id: Uuid,
        status: &str,
        error_message: Option<&str>,
        error_kind: Option<&str>,
        retryable: bool,
    ) -> Result<(), StorageError> {
        let now = Utc::now().to_rfc3339();
        sqlx::query(
            r#"
            UPDATE sync_job_items
            SET status = ?,
                error_message = ?,
                error_kind = ?,
                retryable = ?,
                retry_count = retry_count + 1,
                updated_at = ?
            WHERE id = ?
            "#,
        )
        .bind(status)
        .bind(error_message)
        .bind(error_kind)
        .bind(i64::from(retryable))
        .bind(&now)
        .bind(item_id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Descarta un elemento y devuelve si existía una fila pendiente.
    pub async fn dismiss_item(&self, item_id: Uuid) -> Result<bool, StorageError> {
        let now = Utc::now().to_rfc3339();
        let res = sqlx::query(
            r#"
            UPDATE sync_job_items
            SET status = 'dismissed',
                retryable = 0,
                updated_at = ?
            WHERE id = ?
              AND status IN ('pending', 'failed_retryable', 'rejected')
            "#,
        )
        .bind(&now)
        .bind(item_id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(res.rows_affected() > 0)
    }

    /// Lista los trabajos recientes de una tienda.
    pub async fn list_recent_jobs(
        &self,
        store_id: Uuid,
        limit: i64,
    ) -> Result<Vec<SyncJobRecord>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT id, store_id, mode, status, total_items, processed_items, failed_items,
                   started_at, finished_at, created_at
            FROM sync_jobs
            WHERE store_id = ?
            ORDER BY created_at DESC
            LIMIT ?
            "#,
        )
        .bind(store_id.to_string())
        .bind(limit.max(1))
        .fetch_all(&self.pool)
        .await?;

        let mut out = Vec::with_capacity(rows.len());
        for row in rows {
            out.push(SyncJobRecord {
                id: parse_uuid(&row.try_get::<String, _>("id")?)?,
                store_id: parse_uuid(&row.try_get::<String, _>("store_id")?)?,
                mode: row.try_get("mode")?,
                status: row.try_get("status")?,
                total_items: row.try_get("total_items")?,
                processed_items: row.try_get("processed_items")?,
                failed_items: row.try_get("failed_items")?,
                started_at: row.try_get("started_at")?,
                finished_at: row.try_get("finished_at")?,
                created_at: row.try_get("created_at")?,
            });
        }
        Ok(out)
    }

    /// Lista elementos pendientes o fallidos con reintento.
    pub async fn list_pending_items(
        &self,
        store_id: Uuid,
        scale_id: Option<Uuid>,
    ) -> Result<Vec<SyncJobItemRecord>, StorageError> {
        let rows = if let Some(sid) = scale_id {
            sqlx::query(
                r#"
                SELECT i.id, i.job_id, i.scale_id, i.entity_type, i.entity_key, i.action,
                       i.status, i.error_message, i.error_kind, i.retryable, i.retry_count,
                       i.updated_at
                FROM sync_job_items i
                INNER JOIN scales s ON s.id = i.scale_id
                WHERE s.store_id = ?
                  AND s.deleted_at IS NULL
                  AND i.scale_id = ?
                  AND i.status IN ('pending', 'failed_retryable', 'rejected')
                ORDER BY i.updated_at DESC
                "#,
            )
            .bind(store_id.to_string())
            .bind(sid.to_string())
            .fetch_all(&self.pool)
            .await?
        } else {
            sqlx::query(
                r#"
                SELECT i.id, i.job_id, i.scale_id, i.entity_type, i.entity_key, i.action,
                       i.status, i.error_message, i.error_kind, i.retryable, i.retry_count,
                       i.updated_at
                FROM sync_job_items i
                INNER JOIN scales s ON s.id = i.scale_id
                WHERE s.store_id = ?
                  AND s.deleted_at IS NULL
                  AND i.status IN ('pending', 'failed_retryable', 'rejected')
                ORDER BY i.updated_at DESC
                "#,
            )
            .bind(store_id.to_string())
            .fetch_all(&self.pool)
            .await?
        };

        rows.into_iter().map(row_to_item).collect()
    }

    /// Lista los elementos reintentables asociados a una báscula.
    pub async fn list_retryable_items_for_scale(
        &self,
        scale_id: Uuid,
        include_rejected: bool,
    ) -> Result<Vec<SyncJobItemRecord>, StorageError> {
        let rows = if include_rejected {
            sqlx::query(
                r#"
                SELECT id, job_id, scale_id, entity_type, entity_key, action,
                       status, error_message, error_kind, retryable, retry_count, updated_at
                FROM sync_job_items
                WHERE scale_id = ?
                  AND status IN ('pending', 'failed_retryable', 'rejected')
                ORDER BY updated_at ASC
                "#,
            )
            .bind(scale_id.to_string())
            .fetch_all(&self.pool)
            .await?
        } else {
            sqlx::query(
                r#"
                SELECT id, job_id, scale_id, entity_type, entity_key, action,
                       status, error_message, error_kind, retryable, retry_count, updated_at
                FROM sync_job_items
                WHERE scale_id = ?
                  AND status IN ('pending', 'failed_retryable')
                  AND retryable = 1
                ORDER BY updated_at ASC
                "#,
            )
            .bind(scale_id.to_string())
            .fetch_all(&self.pool)
            .await?
        };

        rows.into_iter().map(row_to_item).collect()
    }
}

/// Reconstruye un elemento de trabajo de sincronización desde SQLite.
fn row_to_item(row: sqlx::sqlite::SqliteRow) -> Result<SyncJobItemRecord, StorageError> {
    let retryable_int: i64 = row.try_get("retryable")?;
    Ok(SyncJobItemRecord {
        id: parse_uuid(&row.try_get::<String, _>("id")?)?,
        job_id: parse_uuid(&row.try_get::<String, _>("job_id")?)?,
        scale_id: parse_uuid(&row.try_get::<String, _>("scale_id")?)?,
        entity_type: row.try_get("entity_type")?,
        entity_key: row.try_get("entity_key")?,
        action: row.try_get("action")?,
        status: row.try_get("status")?,
        error_message: row.try_get("error_message")?,
        error_kind: row.try_get("error_kind")?,
        retryable: retryable_int != 0,
        retry_count: row.try_get("retry_count")?,
        updated_at: row.try_get("updated_at")?,
    })
}

/// Valida y convierte una cadena UUID almacenada en la base de datos.
fn parse_uuid(s: &str) -> Result<Uuid, StorageError> {
    Ok(Uuid::parse_str(s)?)
}
