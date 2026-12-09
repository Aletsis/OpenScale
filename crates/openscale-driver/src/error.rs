use openscale_domain::DomainError;
use thiserror::Error;

#[derive(Debug, Error)]
/// Errors returned by the shared scale-driver interface.
pub enum DriverError {
    /// The driver could not establish or maintain a connection.
    #[error("connection failed: {0}")]
    ConnectionFailed(String),

    /// An operation requiring a live connection was attempted while disconnected.
    #[error("not connected to scale")]
    NotConnected,

    /// An underlying operating-system or network I/O operation failed.
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),

    /// The scale did not respond before the configured timeout elapsed.
    #[error("timeout waiting for scale response")]
    Timeout,

    /// The scale returned a protocol-level failure, optionally with its code.
    #[error("protocol error (code {code:?}): {message}")]
    Protocol { code: Option<i32>, message: String },

    /// The scale requires credentials before the requested operation can proceed.
    #[error("authentication required by scale")]
    AuthenticationRequired,

    /// The selected driver does not implement the requested operation.
    #[error("unsupported operation for this driver: {0}")]
    Unsupported(&'static str),

    /// The requested record does not exist on the scale.
    #[error("record not found")]
    NotFound,

    /// A domain-level validation or data error occurred.
    #[error("domain error: {0}")]
    Domain(#[from] DomainError),
}
