use std::path::PathBuf;
use std::str::FromStr;
use std::time::Duration;

use sqlx::SqlitePool;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use uuid::Uuid;

use crate::error::StorageError;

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
        sqlx::migrate!("./migrations")
            .run(&self.pool)
            .await
            .inspect_err(|err| {
                tracing::error!(error = %err, "SQLite database migration failed");
            })?;
        Ok(())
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
}
