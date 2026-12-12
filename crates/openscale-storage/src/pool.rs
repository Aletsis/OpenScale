use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::time::Duration;

use sqlx::SqlitePool;
use sqlx::migrate::Migrator;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use uuid::Uuid;

use crate::error::StorageError;

/// Suffix used for a validated SQLite database staged to replace the live database on next startup.
pub const PENDING_RESTORE_SUFFIX: &str = ".pending_restore";

/// Returns the staged pending-restore file path for a given SQLite database path.
pub fn pending_restore_path(db_path: &Path) -> PathBuf {
    let mut os = db_path.as_os_str().to_os_string();
    os.push(PENDING_RESTORE_SUFFIX);
    PathBuf::from(os)
}

/// Applies a staged pending database restore before the SQLite pool is opened.
///
/// Removes stale `-wal` and `-shm` sidecar files and atomically swaps the staged
/// file into `db_path`, rolling back if the swap fails.
pub fn apply_pending_restore(db_path: &Path) -> Result<bool, StorageError> {
    let pending = pending_restore_path(db_path);
    if !pending.exists() {
        return Ok(false);
    }

    let wal_path = sidecar_path(db_path, "-wal");
    let shm_path = sidecar_path(db_path, "-shm");
    let prev_path = sidecar_path(db_path, ".prev_restore");

    if wal_path.exists() {
        let _ = std::fs::remove_file(&wal_path);
    }
    if shm_path.exists() {
        let _ = std::fs::remove_file(&shm_path);
    }
    if prev_path.exists() {
        let _ = std::fs::remove_file(&prev_path);
    }

    let had_existing = db_path.exists();
    if had_existing {
        rename_with_retry(db_path, &prev_path)?;
    }

    if let Err(err) = rename_with_retry(&pending, db_path) {
        if had_existing && prev_path.exists() {
            let _ = rename_with_retry(&prev_path, db_path);
        }
        return Err(StorageError::Io(err));
    }

    if prev_path.exists() {
        let _ = std::fs::remove_file(&prev_path);
    }

    tracing::info!(
        db_path = %db_path.display(),
        "Applied staged SQLite database restore on startup"
    );
    Ok(true)
}

/// Bounds the wait for every connection to be released when closing: about 2 s in total.
const CLOSE_ATTEMPTS: u32 = 200;
const CLOSE_RETRY_DELAY: Duration = Duration::from_millis(10);

/// Retries `std::fs::rename` briefly on transient Windows file-sharing locks
/// (e.g. ERROR_SHARING_VIOLATION / os error 32 right after SQLite worker threads close).
fn rename_with_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut last_err = None;
    for attempt in 0..20 {
        match std::fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(err)
                if matches!(err.raw_os_error(), Some(5 | 32 | 33))
                    || err.kind() == std::io::ErrorKind::PermissionDenied =>
            {
                last_err = Some(err);
                if attempt + 1 < 20 {
                    std::thread::sleep(Duration::from_millis(25));
                }
            }
            Err(err) => return Err(err),
        }
    }
    Err(last_err.expect("rename_with_retry loop always sets last_err on failure"))
}

fn sidecar_path(db_path: &Path, suffix: &str) -> PathBuf {
    let mut os = db_path.as_os_str().to_os_string();
    os.push(suffix);
    PathBuf::from(os)
}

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

    /// Creates a consistent, compacted, single-file SQLite snapshot using `VACUUM INTO`.
    pub async fn vacuum_into(&self, target_path: &Path) -> Result<(), StorageError> {
        if let Some(parent) = target_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        if target_path.exists() {
            std::fs::remove_file(target_path)?;
        }
        let target_str = target_path.to_str().ok_or_else(|| {
            StorageError::Integrity(format!(
                "backup target path is not valid UTF-8: {}",
                target_path.display()
            ))
        })?;
        sqlx::query("VACUUM INTO ?")
            .bind(target_str)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Runs `PRAGMA integrity_check` and verifies that SQLite reports `"ok"`.
    pub async fn integrity_check(&self) -> Result<(), StorageError> {
        let rows: Vec<String> = sqlx::query_scalar("PRAGMA integrity_check")
            .fetch_all(&self.pool)
            .await?;
        if rows.len() == 1 && rows[0].eq_ignore_ascii_case("ok") {
            Ok(())
        } else {
            Err(StorageError::Integrity(format!(
                "SQLite integrity check failed: {}",
                rows.join("; ")
            )))
        }
    }

    /// Returns the highest successfully applied SQLx migration version, if any.
    pub async fn schema_version(&self) -> Result<Option<i64>, StorageError> {
        let has_table: Option<i64> = sqlx::query_scalar(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
        )
        .fetch_optional(&self.pool)
        .await?;
        if has_table.is_none() {
            return Ok(None);
        }
        let version: Option<i64> =
            sqlx::query_scalar("SELECT MAX(version) FROM _sqlx_migrations WHERE success = 1")
                .fetch_one(&self.pool)
                .await?;
        Ok(version)
    }

    /// Flushes WAL changes into the main database file and closes the pool cleanly.
    pub async fn checkpoint_and_close(self) -> Result<(), StorageError> {
        let _ = sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
            .execute(&self.pool)
            .await;

        // `Pool::close` can return while a background task still holds a connection. The file then
        // stays open, and Windows refuses to rename or delete it. Closing again after yielding
        // lets that task finish and collects any connection it handed back.
        for _ in 0..CLOSE_ATTEMPTS {
            self.pool.close().await;
            if self.pool.size() == 0 {
                return Ok(());
            }
            tokio::time::sleep(CLOSE_RETRY_DELAY).await;
        }
        tracing::warn!(
            open_connections = self.pool.size(),
            "SQLite pool closed with connections still open"
        );
        Ok(())
    }

    /// Replaces the rows of the specified tables in-place from a validated source SQLite file.
    ///
    /// Executes atomically inside a single `BEGIN IMMEDIATE ... COMMIT` transaction using
    /// `ATTACH DATABASE`, copying only the intersection of columns present in both schemas.
    pub async fn restore_selected_tables(
        &self,
        source_db_path: &Path,
        tables: &[&str],
    ) -> Result<u64, StorageError> {
        if tables.is_empty() {
            return Ok(0);
        }
        for table in tables {
            if !is_safe_sql_identifier(table) {
                return Err(StorageError::Integrity(format!(
                    "unsafe table identifier: {table}"
                )));
            }
        }
        let source_str = source_db_path.to_str().ok_or_else(|| {
            StorageError::Integrity(format!(
                "restore source path is not valid UTF-8: {}",
                source_db_path.display()
            ))
        })?;

        let mut conn = self.pool.acquire().await?;
        sqlx::query("PRAGMA foreign_keys = OFF")
            .execute(&mut *conn)
            .await?;
        sqlx::query("ATTACH DATABASE ? AS restore_src")
            .bind(source_str)
            .execute(&mut *conn)
            .await?;

        let tx_result: Result<u64, StorageError> = async {
            sqlx::query("BEGIN IMMEDIATE").execute(&mut *conn).await?;

            let mut total_rows = 0u64;
            for table in tables {
                let target_cols: Vec<String> =
                    sqlx::query_scalar(&format!("SELECT name FROM pragma_table_info('{table}')"))
                        .fetch_all(&mut *conn)
                        .await?;
                let src_cols: HashSet<String> = sqlx::query_scalar(&format!(
                    "SELECT name FROM pragma_table_info('{table}', 'restore_src')"
                ))
                .fetch_all(&mut *conn)
                .await?
                .into_iter()
                .collect();

                if target_cols.is_empty() || src_cols.is_empty() {
                    continue;
                }

                let common_cols: Vec<String> = target_cols
                    .into_iter()
                    .filter(|c| src_cols.contains(c) && is_safe_sql_identifier(c))
                    .collect();

                if common_cols.is_empty() {
                    continue;
                }

                let col_list = common_cols
                    .iter()
                    .map(|c| format!("\"{c}\""))
                    .collect::<Vec<_>>()
                    .join(", ");

                sqlx::query(&format!("DELETE FROM main.\"{table}\""))
                    .execute(&mut *conn)
                    .await?;
                let res = sqlx::query(&format!(
                    "INSERT INTO main.\"{table}\" ({col_list}) SELECT {col_list} FROM restore_src.\"{table}\""
                ))
                .execute(&mut *conn)
                .await?;
                total_rows += res.rows_affected();
            }

            sqlx::query("COMMIT").execute(&mut *conn).await?;
            Ok(total_rows)
        }
        .await;

        if tx_result.is_err() {
            let _ = sqlx::query("ROLLBACK").execute(&mut *conn).await;
        }
        let _ = sqlx::query("DETACH DATABASE restore_src")
            .execute(&mut *conn)
            .await;
        let _ = sqlx::query("PRAGMA foreign_keys = ON")
            .execute(&mut *conn)
            .await;

        tx_result
    }

    /// Removes all rows from the specified tables and runs `VACUUM` to compact the file.
    ///
    /// Intended for preparing a partial database backup snapshot on an isolated copy.
    pub async fn clear_tables_and_vacuum(&self, tables: &[&str]) -> Result<(), StorageError> {
        if tables.is_empty() {
            return Ok(());
        }
        for table in tables {
            if !is_safe_sql_identifier(table) {
                return Err(StorageError::Integrity(format!(
                    "unsafe table identifier: {table}"
                )));
            }
        }
        let mut conn = self.pool.acquire().await?;
        sqlx::query("PRAGMA foreign_keys = OFF")
            .execute(&mut *conn)
            .await?;
        for table in tables {
            let exists: Option<i64> =
                sqlx::query_scalar("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
                    .bind(table)
                    .fetch_optional(&mut *conn)
                    .await?;
            if exists.is_some() {
                sqlx::query(&format!("DELETE FROM \"{table}\""))
                    .execute(&mut *conn)
                    .await?;
            }
        }
        let _ = sqlx::query("PRAGMA foreign_keys = ON")
            .execute(&mut *conn)
            .await;
        sqlx::query("VACUUM").execute(&mut *conn).await?;
        Ok(())
    }

    /// Counts rows across the main OpenScale tables for backup manifest summaries.
    pub async fn collect_table_counts(&self) -> Result<DatabaseTableCounts, StorageError> {
        let count_of = |table: &'static str| async move {
            let exists: Option<i64> =
                sqlx::query_scalar("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
                    .bind(table)
                    .fetch_optional(&self.pool)
                    .await?;
            if exists.is_none() {
                return Ok::<usize, StorageError>(0);
            }
            let n: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM \"{table}\""))
                .fetch_one(&self.pool)
                .await?;
            Ok(n.max(0) as usize)
        };

        Ok(DatabaseTableCounts {
            plus: count_of("plus").await?,
            departments: count_of("departments").await?,
            tares: count_of("tares").await?,
            tax_rates: count_of("tax_rates").await?,
            stored_texts: count_of("stored_texts").await?,
            barcode_formats: count_of("barcode_formats").await?,
            label_formats: count_of("label_formats").await?,
            scales: count_of("scales").await?,
            branches: count_of("branches").await?,
            operators: count_of("branch_operators").await?,
            config_profiles: count_of("scale_config_profiles").await?,
            sales_snapshots: count_of("sales_snapshots").await?,
            sync_jobs: count_of("sync_jobs").await?,
        })
    }
}

/// Summary of row counts across OpenScale SQLite tables.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct DatabaseTableCounts {
    pub plus: usize,
    pub departments: usize,
    pub tares: usize,
    pub tax_rates: usize,
    pub stored_texts: usize,
    pub barcode_formats: usize,
    pub label_formats: usize,
    pub scales: usize,
    pub branches: usize,
    pub operators: usize,
    pub config_profiles: usize,
    pub sales_snapshots: usize,
    pub sync_jobs: usize,
}

fn is_safe_sql_identifier(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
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
    /// Comprueba que al cerrar no queda ninguna conexión abierta, ni siquiera las recién usadas.
    async fn close_waits_until_every_connection_is_released() {
        let dir = std::env::temp_dir().join(format!("openscale-close-{}", Uuid::now_v7()));
        std::fs::create_dir_all(&dir).unwrap();
        for i in 0..40 {
            let path = dir.join(format!("{i}.db"));
            let db = Database::connect(&StorageConfig::new(&path)).await.unwrap();
            let pool = db.pool().clone();
            let (a, b) = tokio::join!(db.schema_version(), db.schema_version());
            a.unwrap();
            b.unwrap();

            db.checkpoint_and_close().await.unwrap();
            assert_eq!(pool.size(), 0, "connection left open on iteration {i}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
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
