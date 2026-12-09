//! Errores canónicos de validación y autorización del dominio.

use thiserror::Error;

#[derive(Debug, Error, Clone, PartialEq, Eq)]
/// Errores compartidos que pueden producirse al construir o autorizar modelos de dominio.
pub enum DomainError {
    /// El identificador de departamento está fuera del rango admitido.
    #[error("invalid department id: {0}")]
    InvalidDepartmentId(u32),

    /// El número de PLU está vacío o supera el límite admitido.
    #[error("invalid PLU number: {0}")]
    InvalidPluNumber(u64),

    /// Se recibió un precio negativo o no representable.
    #[error("invalid price in cents: {0}")]
    InvalidPrice(i64),

    /// El rol activo no tiene el permiso requerido.
    #[error("permission denied: role {role:?} lacks {permission:?}")]
    PermissionDenied { role: String, permission: String },

    /// El modelo no supera una validación específica de su caso de uso.
    #[error("validation error: {0}")]
    Validation(String),
}
