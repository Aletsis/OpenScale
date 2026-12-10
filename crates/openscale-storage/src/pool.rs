use std::path::PathBuf;
use std::str::FromStr;
use std::time::Duration;

use sqlx::SqlitePool;
use sqlx::migrate::Migrator;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use uuid::Uuid;

use crate::error::StorageError;

static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

/// SHA-384 checksums of the comment-only revisions of migrations 1, 8, and 9
/// shipped in v0.24.2..v0.26.0 (commit `faf97ee`). Reconciling only these exact
/// checksums keeps both pre-v0.24.2 and v0.24.2..v0.26.0 databases compatible
/// while still rejecting any unexpected migration modification.
const LEGACY_DOC_ONLY_MIGRATION_CHECKSUMS: &[(i64, [u8; 48])] = &[
    (
        1,
        [
            0xee, 0x6a, 0xc2, 0x37, 0x88, 0x1b, 0xa3, 0x1b, 0xc8, 0xc5, 0x98, 0x10, 0x66, 0x41,
            0x54, 0xb0, 0xf6, 0x80, 0xcd, 0xd3, 0xe1, 0x9f, 0xff, 0xfc, 0xe9, 0x4e, 0xb6, 0x63,
            0x32, 0xe6, 0xd1, 0x60, 0x91, 0x9d, 0x52, 0xb2, 0x80, 0x1c, 0xff, 0xf4, 0x09, 0x7f,
            0x12, 0xdc, 0x5a, 0x6f, 0x5a, 0x07,
        ],
    ),
    (
        8,
        [
            0x7f, 0xce, 0x9e, 0x7f, 0xcb, 0x7a, 0x6a, 0x6f, 0x26, 0x0d, 0xb3, 0xf5, 0x86, 0x4a,
            0xc7, 0x86, 0xfa, 0xb2, 0x1f, 0x53, 0x50, 0xbe, 0xce, 0x23, 0x91, 0xf2, 0x87, 0x59,
            0x5a, 0x4d, 0x7f, 0x22, 0xf5, 0xf7, 0x44, 0x18, 0xd8, 0x22, 0x8f, 0xf2, 0x56, 0x04,
            0xdd, 0xac, 0x98, 0x77, 0x9b, 0xb2,
        ],
    ),
    (
        9,
        [
            0x47, 0xc7, 0xe3, 0x38, 0x5d, 0xd1, 0xa6, 0x2b, 0x20, 0x51, 0xc9, 0x1e, 0xab, 0xad,
            0xc0, 0xdd, 0x82, 0x4a, 0x1e, 0x22, 0x4d, 0xed, 0xdb, 0xdc, 0x30, 0x12, 0x19, 0xf2,
            0xf8, 0xd6, 0x43, 0xd6, 0x46, 0x9d, 0x2e, 0x69, 0xb5, 0x83, 0x9e, 0x64, 0x1d, 0xa0,
            0x65, 0x1a, 0x81, 0xa5, 0xa4, 0x24,
        ],
    ),
];

/// Default local store ID seeded by `0001_init.sql`.
pub const DEFAULT_LOCAL_STORE_ID: Uuid = Uuid::from_u128(0x0190_0000_0000_7000_8000_0000_0000_0001);

/// Default local branch ID seeded by `0002_branches_and_settings.sql`.
pub const DEFAULT_LOCAL_BRANCH_ID: Uuid =
    Uuid::from_u128(0x0190_0000_0000_7000_8000_0000_0000_0010);

#[derive(Debug, Clone)]
/// Configuración usada al abrir una base de datos SQLite.
pub struct StorageConfig {
    /// Ruta del archivo SQLite persistente.
    pub path: PathBuf,
    /// Número máximo de conexiones simultáneas del pool.
    pub max_connections: u32,
    /// Tiempo máximo que una operación esperará por un bloqueo de SQLite.
    pub busy_timeout: Duration,
}

impl StorageConfig {
    /// Crea una configuración con ocho conexiones y cinco segundos de espera.
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self {
            path: path.into(),
            max_connections: 8,
            busy_timeout: Duration::from_secs(5),
        }
    }
}

#[derive(Debug, Clone)]
/// Recurso de acceso a la base de datos y su pool de conexiones.
pub struct Database {
    pool: SqlitePool,
}

impl Database {
    /// Opens a persistent SQLite database configured with WAL mode and foreign keys.
    pub async fn connect(config: &StorageConfig) -> Result<Self, StorageError> {
        tracing::info!(
            path = %config.path.display(),
            max_connections = config.max_connections,
            busy_timeout_ms = config.busy_timeout.as_millis() as u64,
            "Connecting to SQLite database"
        );
        let options = SqliteConnectOptions::new()
            .filename(&config.path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Normal)
            .foreign_keys(true)
            .busy_timeout(config.busy_timeout);

        let pool = SqlitePoolOptions::new()
            .max_connections(config.max_connections)
            .connect_with(options)
            .await
            .inspect_err(|err| {
                tracing::error!(
                    path = %config.path.display(),
                    error = %err,
                    "Failed to open SQLite connection pool"
                );
            })?;

        let db = Self { pool };
        db.run_migrations().await?;
        tracing::info!(
            path = %config.path.display(),
            "SQLite database connected and migrations applied"
        );
        Ok(db)
    }

    /// Opens an ephemeral in-memory SQLite database (ideal for unit & integration tests).
    pub async fn connect_in_memory() -> Result<Self, StorageError> {
        let options = SqliteConnectOptions::from_str("sqlite::memory:")?
            .foreign_keys(true)
            .busy_timeout(Duration::from_secs(5));

        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await?;

        let db = Self { pool };
        db.run_migrations().await?;
        Ok(db)
    }

    /// Ejecuta todas las migraciones SQL incorporadas en la biblioteca.
    pub async fn run_migrations(&self) -> Result<(), StorageError> {
        tracing::debug!("Running SQLite database migrations");
        self.reconcile_legacy_doc_migration_checksums().await?;
        MIGRATOR.run(&self.pool).await.inspect_err(|err| {
            tracing::error!(error = %err, "SQLite database migration failed");
        })?;
        Ok(())
    }

    async fn reconcile_legacy_doc_migration_checksums(&self) -> Result<u64, StorageError> {
        let has_migrations_table: Option<i64> = sqlx::query_scalar(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
        )
        .fetch_optional(&self.pool)
        .await?;

        if has_migrations_table.is_none() {
            return Ok(0);
        }

        let mut reconciled = 0u64;
        for (version, legacy_checksum) in LEGACY_DOC_ONLY_MIGRATION_CHECKSUMS {
            let Some(current) = MIGRATOR.iter().find(|m| m.version == *version) else {
                continue;
            };
            let result = sqlx::query(
                "UPDATE _sqlx_migrations SET checksum = ? WHERE version = ? AND checksum = ?",
            )
            .bind(current.checksum.as_ref())
            .bind(*version)
            .bind(legacy_checksum.as_slice())
            .execute(&self.pool)
            .await?;

            if result.rows_affected() == 0 {
                continue;
            }
            reconciled += result.rows_affected();
            tracing::info!(
                version = *version,
                "Reconciled legacy comment-only SQLx migration checksum"
            );
        }

        Ok(reconciled)
    }

    /// Devuelve el pool SQLite compartido por los repositorios.
    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    /// Comprueba que la migración inicial crea la tienda local predeterminada.
    async fn migrations_create_default_local_store() {
        let db = Database::connect_in_memory().await.unwrap();
        let row: (String, String) = sqlx::query_as("SELECT id, code FROM stores WHERE id = ?")
            .bind(DEFAULT_LOCAL_STORE_ID.to_string())
            .fetch_one(db.pool())
            .await
            .unwrap();

        assert_eq!(row.0, DEFAULT_LOCAL_STORE_ID.to_string());
        assert_eq!(row.1, "LOCAL");
    }

    #[tokio::test]
    /// Comprueba que los checksums de las migraciones con comentarios de v0.24.2..v0.26.0 se reconcilian.
    async fn migrations_reconcile_legacy_doc_only_checksums() {
        let db = Database::connect_in_memory().await.unwrap();

        for (version, legacy_checksum) in LEGACY_DOC_ONLY_MIGRATION_CHECKSUMS {
            sqlx::query("UPDATE _sqlx_migrations SET checksum = ? WHERE version = ?")
                .bind(legacy_checksum.as_slice())
                .bind(*version)
                .execute(db.pool())
                .await
                .unwrap();
        }

        db.run_migrations().await.unwrap();

        for (version, _) in LEGACY_DOC_ONLY_MIGRATION_CHECKSUMS {
            let expected = MIGRATOR
                .iter()
                .find(|m| m.version == *version)
                .unwrap()
                .checksum
                .as_ref();
            let stored: Vec<u8> =
                sqlx::query_scalar("SELECT checksum FROM _sqlx_migrations WHERE version = ?")
                    .bind(*version)
                    .fetch_one(db.pool())
                    .await
                    .unwrap();
            assert_eq!(stored.as_slice(), expected);
        }
    }

    #[tokio::test]
    /// Comprueba que una alteración desconocida del checksum sigue siendo rechazada.
    async fn migrations_reject_unknown_checksum_modification() {
        let db = Database::connect_in_memory().await.unwrap();
        sqlx::query("UPDATE _sqlx_migrations SET checksum = ? WHERE version = 1")
            .bind([0u8; 48].as_slice())
            .execute(db.pool())
            .await
            .unwrap();

        let err = db.run_migrations().await.unwrap_err();
        assert!(matches!(
            err,
            StorageError::Migrate(sqlx::migrate::MigrateError::VersionMismatch(1))
        ));
    }

    #[tokio::test]
    /// Comprueba que la reconciliación devuelve el conteo exacto de checksums actualizados.
    async fn reconcile_reports_updated_legacy_checksum_count() {
        let db = Database::connect_in_memory().await.unwrap();
        assert_eq!(
            db.reconcile_legacy_doc_migration_checksums().await.unwrap(),
            0
        );

        for (version, legacy_checksum) in LEGACY_DOC_ONLY_MIGRATION_CHECKSUMS {
            sqlx::query("UPDATE _sqlx_migrations SET checksum = ? WHERE version = ?")
                .bind(legacy_checksum.as_slice())
                .bind(*version)
                .execute(db.pool())
                .await
                .unwrap();
        }

        assert_eq!(
            db.reconcile_legacy_doc_migration_checksums().await.unwrap(),
            LEGACY_DOC_ONLY_MIGRATION_CHECKSUMS.len() as u64
        );
        assert_eq!(
            db.reconcile_legacy_doc_migration_checksums().await.unwrap(),
            0
        );
    }
}
