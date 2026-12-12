//! Errors shared by application services and their callers.

use openscale_domain::DomainError;
use openscale_driver::DriverError;
use openscale_storage::StorageError;
use thiserror::Error;
use uuid::Uuid;

/// Errors raised while coordinating domain, driver, and storage operations.
#[derive(Debug, Error)]
pub enum AppError {
    /// The scale is not currently registered with the actor pool.
    #[error("scale {0} is not registered in ScaleManager")]
    ScaleNotRegistered(Uuid),

    /// The scale actor stopped before replying to a command.
    #[error("scale actor channel closed")]
    ActorUnavailable,

    /// A domain operation rejected its input or state.
    #[error("domain error: {0}")]
    Domain(#[from] DomainError),

    /// Communication with a scale driver failed.
    #[error("driver error: {0}")]
    Driver(#[from] DriverError),

    /// Access to persisted application data failed.
    #[error("storage error: {0}")]
    Storage(#[from] StorageError),

    /// Application-level validation failed.
    #[error("validation error: {0}")]
    Validation(String),

    /// Filesystem I/O error (e.g. reading or writing backup files).
    #[error("filesystem error: {0}")]
    Io(#[from] std::io::Error),
}
