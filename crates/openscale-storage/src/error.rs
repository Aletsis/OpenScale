use openscale_domain::DomainError;
use thiserror::Error;

/// Errores producidos por las operaciones de persistencia.
#[derive(Debug, Error)]
pub enum StorageError {
    /// Error producido por SQLx al ejecutar una operación o conectar.
    #[error("database error: {0}")]
    Sqlx(#[from] sqlx::Error),

    /// Error producido al aplicar o validar migraciones SQL.
    #[error("migration error: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),

    /// Error al serializar o deserializar datos JSON.
    #[error("serialization error: {0}")]
    Serde(#[from] serde_json::Error),

    /// Error al convertir un identificador UUID persistido.
    #[error("invalid uuid in database: {0}")]
    Uuid(#[from] uuid::Error),

    /// Error al convertir una fecha RFC 3339 persistida.
    #[error("invalid timestamp in database: {0}")]
    Timestamp(#[from] chrono::ParseError),

    /// Error propagado desde las reglas del dominio.
    #[error("domain error: {0}")]
    Domain(#[from] DomainError),

    /// Valor desconocido encontrado en una columna de enumeración.
    #[error("invalid enum value '{value}' for column '{column}'")]
    InvalidEnumValue { column: &'static str, value: String },

    /// Error de entrada/salida en el sistema de archivos.
    #[error("filesystem I/O error: {0}")]
    Io(#[from] std::io::Error),

    /// Error de integridad en la base de datos o en un respaldo.
    #[error("database integrity error: {0}")]
    Integrity(String),
}
