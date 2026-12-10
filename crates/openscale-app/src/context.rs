//! Execution context carrying authentication mode, caller role, and actor identity.
//!
//! Enforces domain RBAC (`Role::require`) when running in [`AuthMode::Authenticated`]
//! while preserving seamless local desktop operation in [`AuthMode::SingleUserLocal`].

use openscale_domain::{AuthMode, Permission, Role};
use uuid::Uuid;

use crate::error::AppError;

/// Caller identity and authorization context for application-layer use cases.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExecutionContext {
    pub auth_mode: AuthMode,
    pub role: Role,
    pub actor_id: Option<Uuid>,
    pub actor_name: String,
}

impl Default for ExecutionContext {
    fn default() -> Self {
        Self::local_desktop()
    }
}

impl ExecutionContext {
    /// Default single-user local desktop context (full local access, attributed to `"local-desktop"`).
    pub fn local_desktop() -> Self {
        Self {
            auth_mode: AuthMode::SingleUserLocal,
            role: Role::Admin,
            actor_id: None,
            actor_name: "local-desktop".to_string(),
        }
    }

    /// Authenticated multi-user or API caller context enforcing strict domain RBAC.
    pub fn authenticated(
        role: Role,
        actor_id: Option<Uuid>,
        actor_name: impl Into<String>,
    ) -> Self {
        Self {
            auth_mode: AuthMode::Authenticated,
            role,
            actor_id,
            actor_name: actor_name.into(),
        }
    }

    /// Checks whether the caller is authorized for `permission`.
    ///
    /// - [`AuthMode::SingleUserLocal`]: always permitted (local desktop owner).
    /// - [`AuthMode::Authenticated`]: delegates to [`Role::require`].
    pub fn authorize(&self, permission: Permission) -> Result<(), AppError> {
        match self.auth_mode {
            AuthMode::SingleUserLocal => Ok(()),
            AuthMode::Authenticated => self.role.require(permission).map_err(AppError::from),
        }
    }
}

#[cfg(test)]
mod tests {
    use openscale_domain::DomainError;

    use super::*;

    #[test]
    fn local_desktop_allows_all_permissions() {
        let ctx = ExecutionContext::local_desktop();
        assert!(ctx.authorize(Permission::ViewCatalog).is_ok());
        assert!(ctx.authorize(Permission::ManageScales).is_ok());
        assert!(ctx.authorize(Permission::ServiceConsole).is_ok());
        assert!(ctx.authorize(Permission::RebootScale).is_ok());
    }

    #[test]
    fn authenticated_enforces_domain_rbac() {
        let viewer = ExecutionContext::authenticated(Role::Viewer, None, "viewer-1");
        assert!(viewer.authorize(Permission::ViewCatalog).is_ok());
        assert!(matches!(
            viewer.authorize(Permission::EditPlu),
            Err(AppError::Domain(DomainError::PermissionDenied { .. }))
        ));

        let operator = ExecutionContext::authenticated(Role::Operator, None, "op-1");
        assert!(operator.authorize(Permission::ChangePrice).is_ok());
        assert!(matches!(
            operator.authorize(Permission::ManageScales),
            Err(AppError::Domain(DomainError::PermissionDenied { .. }))
        ));

        let admin = ExecutionContext::authenticated(Role::Admin, None, "admin-1");
        assert!(admin.authorize(Permission::ManageScales).is_ok());
        assert!(matches!(
            admin.authorize(Permission::RebootScale),
            Err(AppError::Domain(DomainError::PermissionDenied { .. }))
        ));

        let tech = ExecutionContext::authenticated(Role::Technician, None, "tech-1");
        assert!(tech.authorize(Permission::RebootScale).is_ok());
        assert!(tech.authorize(Permission::ServiceConsole).is_ok());
        assert!(matches!(
            tech.authorize(Permission::EditPlu),
            Err(AppError::Domain(DomainError::PermissionDenied { .. }))
        ));
    }
}
