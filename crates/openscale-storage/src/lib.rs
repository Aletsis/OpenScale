//! Capa de persistencia de OpenScale.
//!
//! Expone la conexión SQLite, los errores de almacenamiento y los repositorios
//! utilizados por el resto de la aplicación para leer y escribir entidades de dominio.

pub mod error;
pub mod pool;
pub mod repos;

pub use error::StorageError;
pub use pool::{DEFAULT_LOCAL_BRANCH_ID, DEFAULT_LOCAL_STORE_ID, Database, StorageConfig};
