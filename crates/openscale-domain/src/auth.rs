//! Identidades, roles y permisos del dominio de OpenScale.
//!
//! Define la matriz de control de acceso utilizada tanto por la aplicación local
//! como por la API remota cuando la autenticación está habilitada.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::DomainError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
/// Roles disponibles para usuarios y claves API.
pub enum Role {
    /// Puede consultar básculas, catálogos e informes.
    Viewer,
    /// Además de consultar, puede modificar precios, importar catálogos y sincronizar.
    Operator,
    /// Puede administrar tablas maestras, básculas y usuarios.
    Admin,
    /// Puede operar herramientas de servicio y configuración técnica.
    Technician,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
/// Acciones protegidas por el control de acceso basado en roles.
pub enum Permission {
    /// Consultar el estado de las básculas.
    ViewScales,
    /// Consultar el catálogo maestro y los productos.
    ViewCatalog,
    /// Consultar informes y totales de ventas.
    ViewReports,
    /// Crear o modificar PLUs.
    EditPlu,
    /// Cambiar precios de productos.
    ChangePrice,
    /// Importar o exportar datos del catálogo.
    ImportExportCatalog,
    /// Ejecutar sincronizaciones con básculas.
    RunSync,
    /// Administrar departamentos, textos y tablas maestras.
    ManageMasterTables,
    /// Administrar básculas y grupos.
    ManageScales,
    /// Administrar usuarios y claves API.
    ManageUsersAndKeys,
    /// Acceder a la consola de servicio.
    ServiceConsole,
    /// Cambiar ajustes operativos de una báscula.
    ScaleSettings,
    /// Configurar red y conectividad.
    NetworkConfig,
    /// Controlar una báscula de forma remota.
    RemoteControl,
    /// Reiniciar una báscula.
    RebootScale,
}

impl Role {
    /// Indica si este rol incluye el permiso solicitado.
    pub fn has_permission(self, permission: Permission) -> bool {
        match self {
            Role::Viewer => matches!(
                permission,
                Permission::ViewScales | Permission::ViewCatalog | Permission::ViewReports
            ),
            Role::Operator => {
                Role::Viewer.has_permission(permission)
                    || matches!(
                        permission,
                        Permission::EditPlu
                            | Permission::ChangePrice
                            | Permission::ImportExportCatalog
                            | Permission::RunSync
                    )
            }
            Role::Admin => {
                Role::Operator.has_permission(permission)
                    || matches!(
                        permission,
                        Permission::ManageMasterTables
                            | Permission::ManageScales
                            | Permission::ManageUsersAndKeys
                    )
            }
            Role::Technician => {
                Role::Viewer.has_permission(permission)
                    || matches!(
                        permission,
                        Permission::ServiceConsole
                            | Permission::ScaleSettings
                            | Permission::NetworkConfig
                            | Permission::RemoteControl
                            | Permission::RebootScale
                    )
            }
        }
    }

    /// Devuelve un error de dominio cuando el rol no posee el permiso solicitado.
    pub fn require(self, permission: Permission) -> Result<(), DomainError> {
        if self.has_permission(permission) {
            Ok(())
        } else {
            Err(DomainError::PermissionDenied {
                role: format!("{self:?}"),
                permission: format!("{permission:?}"),
            })
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthMode {
    /// Modo local monousuario para escritorio; se deshabilita al exponer la API en red.
    #[default]
    SingleUserLocal,
    /// Autenticación completa basada en roles mediante JWT o clave API.
    Authenticated,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Usuario persistido dentro de una tienda.
pub struct User {
    /// Identificador único del usuario.
    pub id: Uuid,
    /// Tienda a la que pertenece.
    pub store_id: Uuid,
    /// Nombre utilizado para iniciar sesión.
    pub username: String,
    /// Nombre visible en auditorías e interfaces.
    pub display_name: String,
    /// Rol y permisos asociados.
    pub role: Role,
    /// Indica si el usuario puede autenticarse.
    pub is_active: bool,
    /// Fecha de creación.
    pub created_at: DateTime<Utc>,
    /// Fecha de la última modificación.
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Credencial persistida para autenticación automática de aplicaciones y servicios.
pub struct ApiKey {
    /// Identificador único de la clave.
    pub id: Uuid,
    /// Tienda propietaria de la clave.
    pub store_id: Uuid,
    /// Nombre descriptivo asignado por el administrador.
    pub name: String,
    /// Prefijo visible utilizado para identificar la clave sin mostrar su secreto.
    pub key_prefix: String,
    /// Rol que determina los permisos generales de la clave.
    pub role: Role,
    /// Alcances adicionales definidos por el sistema o la aplicación.
    pub scopes: Vec<String>,
    /// Fecha opcional en que expira la clave.
    pub expires_at: Option<DateTime<Utc>>,
    /// Fecha opcional del último uso registrado.
    pub last_used_at: Option<DateTime<Utc>>,
    /// Fecha de creación.
    pub created_at: DateTime<Utc>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rbac_matrix_enforces_least_privilege() {
        assert!(Role::Viewer.has_permission(Permission::ViewCatalog));
        assert!(!Role::Viewer.has_permission(Permission::EditPlu));

        assert!(Role::Operator.has_permission(Permission::ChangePrice));
        assert!(!Role::Operator.has_permission(Permission::ManageScales));

        assert!(Role::Admin.has_permission(Permission::ManageUsersAndKeys));
        assert!(!Role::Admin.has_permission(Permission::ServiceConsole));

        assert!(Role::Technician.has_permission(Permission::ServiceConsole));
        assert!(Role::Technician.has_permission(Permission::RebootScale));
        assert!(!Role::Technician.has_permission(Permission::ManageUsersAndKeys));

        assert!(Role::Admin.require(Permission::ManageScales).is_ok());
        assert!(matches!(
            Role::Viewer.require(Permission::EditPlu),
            Err(DomainError::PermissionDenied { .. })
        ));
    }
}
