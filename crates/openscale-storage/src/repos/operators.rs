//! Persistencia de operadores locales y sus asignaciones a sucursales.

use chrono::{DateTime, Utc};
use openscale_domain::types::new_id;
use openscale_domain::{BranchOperator, SyncMetadata};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::error::StorageError;

#[derive(Debug, Clone)]
/// Repositorio de operadores asignados a sucursales.
pub struct OperatorRepository {
    pool: SqlitePool,
}

impl OperatorRepository {
    /// Construye el repositorio con el pool SQLite proporcionado.
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    /// Lista los operadores activos asignados a una sucursal.
    pub async fn list_by_branch(
        &self,
        store_id: Uuid,
        branch_id: Uuid,
    ) -> Result<Vec<BranchOperator>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT
                id, store_id, branch_id, operator_id, payroll_number, name,
                pin, security_level, training_mode, logged_on,
                key_keyboard_type, key_position, xti_role_id,
                sync_version, updated_at, deleted_at
            FROM branch_operators
            WHERE store_id = ? AND branch_id = ? AND deleted_at IS NULL
            ORDER BY operator_id ASC
            "#,
        )
        .bind(store_id.to_string())
        .bind(branch_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        rows.into_iter().map(row_to_operator).collect()
    }

    /// Inserta o actualiza un operador dentro de una sucursal.
    pub async fn upsert(&self, op: &BranchOperator) -> Result<(), StorageError> {
        let updated_at = op.meta.updated_at.to_rfc3339();
        let deleted_at = op.meta.deleted_at.map(|dt| dt.to_rfc3339());

        sqlx::query(
            r#"
            INSERT INTO branch_operators (
                id, store_id, branch_id, operator_id, payroll_number, name,
                pin, security_level, training_mode, logged_on,
                key_keyboard_type, key_position, xti_role_id,
                sync_version, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(branch_id, operator_id) DO UPDATE SET
                payroll_number = excluded.payroll_number,
                name = excluded.name,
                pin = excluded.pin,
                security_level = excluded.security_level,
                training_mode = excluded.training_mode,
                logged_on = excluded.logged_on,
                key_keyboard_type = excluded.key_keyboard_type,
                key_position = excluded.key_position,
                xti_role_id = excluded.xti_role_id,
                sync_version = branch_operators.sync_version + 1,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at
            "#,
        )
        .bind(op.id.to_string())
        .bind(op.meta.store_id.to_string())
        .bind(op.branch_id.to_string())
        .bind(i64::from(op.operator_id))
        .bind(&op.payroll_number)
        .bind(&op.name)
        .bind(&op.pin)
        .bind(i64::from(op.security_level))
        .bind(i64::from(op.training_mode))
        .bind(i64::from(op.logged_on))
        .bind(op.key_keyboard_type.map(i64::from))
        .bind(op.key_position.map(i64::from))
        .bind(op.xti_role_id.map(i64::from))
        .bind(op.meta.sync_version)
        .bind(updated_at)
        .bind(deleted_at)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Inserta o actualiza varios operadores como una sola transacción.
    pub async fn upsert_batch(&self, operators: &[BranchOperator]) -> Result<usize, StorageError> {
        let mut tx = self.pool.begin().await?;
        for op in operators {
            let updated_at = op.meta.updated_at.to_rfc3339();
            let deleted_at = op.meta.deleted_at.map(|dt| dt.to_rfc3339());

            sqlx::query(
                r#"
                INSERT INTO branch_operators (
                    id, store_id, branch_id, operator_id, payroll_number, name,
                    pin, security_level, training_mode, logged_on,
                    key_keyboard_type, key_position, xti_role_id,
                    sync_version, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(branch_id, operator_id) DO UPDATE SET
                    payroll_number = excluded.payroll_number,
                    name = excluded.name,
                    pin = excluded.pin,
                    security_level = excluded.security_level,
                    training_mode = excluded.training_mode,
                    logged_on = excluded.logged_on,
                    key_keyboard_type = excluded.key_keyboard_type,
                    key_position = excluded.key_position,
                    xti_role_id = excluded.xti_role_id,
                    sync_version = branch_operators.sync_version + 1,
                    updated_at = excluded.updated_at,
                    deleted_at = excluded.deleted_at
                "#,
            )
            .bind(op.id.to_string())
            .bind(op.meta.store_id.to_string())
            .bind(op.branch_id.to_string())
            .bind(i64::from(op.operator_id))
            .bind(&op.payroll_number)
            .bind(&op.name)
            .bind(&op.pin)
            .bind(i64::from(op.security_level))
            .bind(i64::from(op.training_mode))
            .bind(i64::from(op.logged_on))
            .bind(op.key_keyboard_type.map(i64::from))
            .bind(op.key_position.map(i64::from))
            .bind(op.xti_role_id.map(i64::from))
            .bind(op.meta.sync_version)
            .bind(updated_at)
            .bind(deleted_at)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(operators.len())
    }

    /// Elimina físicamente un operador identificado por tienda y sucursal.
    pub async fn delete(
        &self,
        store_id: Uuid,
        branch_id: Uuid,
        operator_id: u8,
    ) -> Result<bool, StorageError> {
        let res = sqlx::query(
            r#"
            DELETE FROM branch_operators
            WHERE store_id = ? AND branch_id = ? AND operator_id = ?
            "#,
        )
        .bind(store_id.to_string())
        .bind(branch_id.to_string())
        .bind(i64::from(operator_id))
        .execute(&self.pool)
        .await?;

        Ok(res.rows_affected() > 0)
    }

    /// Copia los operadores de una sucursal a otra con nuevos identificadores internos.
    pub async fn copy_between_branches(
        &self,
        store_id: Uuid,
        from_branch_id: Uuid,
        to_branch_id: Uuid,
    ) -> Result<usize, StorageError> {
        let source = self.list_by_branch(store_id, from_branch_id).await?;
        let now = Utc::now();
        let copies: Vec<BranchOperator> = source
            .into_iter()
            .map(|op| BranchOperator {
                id: new_id(),
                branch_id: to_branch_id,
                operator_id: op.operator_id,
                payroll_number: op.payroll_number,
                name: op.name,
                pin: op.pin,
                security_level: op.security_level,
                training_mode: op.training_mode,
                logged_on: op.logged_on,
                key_keyboard_type: op.key_keyboard_type,
                key_position: op.key_position,
                xti_role_id: op.xti_role_id,
                meta: SyncMetadata {
                    store_id,
                    sync_version: 1,
                    updated_at: now,
                    deleted_at: None,
                },
            })
            .collect();
        self.upsert_batch(&copies).await
    }
}

/// Reconstruye un operador de sucursal a partir de una fila SQLite.
fn row_to_operator(row: sqlx::sqlite::SqliteRow) -> Result<BranchOperator, StorageError> {
    let id_str: String = row.try_get("id")?;
    let store_id_str: String = row.try_get("store_id")?;
    let branch_id_str: String = row.try_get("branch_id")?;
    let op_id: i64 = row.try_get("operator_id")?;
    let sec_level: i64 = row.try_get("security_level")?;
    let training_mode_i: i64 = row.try_get("training_mode")?;
    let logged_on_i: i64 = row.try_get("logged_on")?;
    let key_keyboard_type_i: Option<i64> = row.try_get("key_keyboard_type")?;
    let key_position_i: Option<i64> = row.try_get("key_position")?;
    let xti_role_id_i: Option<i64> = row.try_get("xti_role_id")?;
    let updated_at_str: String = row.try_get("updated_at")?;
    let deleted_at_str: Option<String> = row.try_get("deleted_at")?;

    let key_keyboard_type = key_keyboard_type_i
        .map(|v| {
            u8::try_from(v).map_err(|_| StorageError::InvalidEnumValue {
                column: "key_keyboard_type",
                value: v.to_string(),
            })
        })
        .transpose()?;
    let key_position = key_position_i
        .map(|v| {
            u16::try_from(v).map_err(|_| StorageError::InvalidEnumValue {
                column: "key_position",
                value: v.to_string(),
            })
        })
        .transpose()?;

    Ok(BranchOperator {
        id: Uuid::parse_str(&id_str)?,
        branch_id: Uuid::parse_str(&branch_id_str)?,
        operator_id: u8::try_from(op_id).map_err(|_| StorageError::InvalidEnumValue {
            column: "operator_id",
            value: op_id.to_string(),
        })?,
        payroll_number: row.try_get("payroll_number")?,
        name: row.try_get("name")?,
        pin: row.try_get("pin")?,
        security_level: u8::try_from(sec_level).map_err(|_| StorageError::InvalidEnumValue {
            column: "security_level",
            value: sec_level.to_string(),
        })?,
        training_mode: training_mode_i != 0,
        logged_on: logged_on_i != 0,
        key_keyboard_type,
        key_position,
        xti_role_id: xti_role_id_i
            .map(|v| {
                u32::try_from(v).map_err(|_| StorageError::InvalidEnumValue {
                    column: "xti_role_id",
                    value: v.to_string(),
                })
            })
            .transpose()?,
        meta: SyncMetadata {
            store_id: Uuid::parse_str(&store_id_str)?,
            sync_version: row.try_get("sync_version")?,
            updated_at: DateTime::parse_from_rfc3339(&updated_at_str)?.with_timezone(&Utc),
            deleted_at: deleted_at_str
                .as_deref()
                .map(|s| DateTime::parse_from_rfc3339(s).map(|dt| dt.with_timezone(&Utc)))
                .transpose()?,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repos::BranchRepository;
    use crate::{DEFAULT_LOCAL_BRANCH_ID, DEFAULT_LOCAL_STORE_ID, Database};
    use openscale_domain::{Branch, BranchCatalogMode};

    #[tokio::test]
    /// Comprueba CRUD por lotes y copia de operadores entre sucursales.
    async fn operator_crud_batch_and_copy_between_branches() {
        let db = Database::connect_in_memory().await.unwrap();
        let op_repo = OperatorRepository::new(db.pool().clone());
        let branch_repo = BranchRepository::new(db.pool().clone());

        let branch2 = Branch {
            id: new_id(),
            code: "SUC02".to_string(),
            name: "Sucursal Sur".to_string(),
            address: None,
            notes: None,
            catalog_mode: BranchCatalogMode::All,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        branch_repo.upsert(&branch2).await.unwrap();

        let op1 = BranchOperator {
            id: new_id(),
            branch_id: DEFAULT_LOCAL_BRANCH_ID,
            operator_id: 1,
            payroll_number: "10452".to_string(),
            name: "Juan Pérez".to_string(),
            pin: "4296".to_string(),
            security_level: 9,
            training_mode: false,
            logged_on: true,
            key_keyboard_type: Some(54),
            key_position: Some(12),
            xti_role_id: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        op_repo.upsert(&op1).await.unwrap();

        let list = op_repo
            .list_by_branch(DEFAULT_LOCAL_STORE_ID, DEFAULT_LOCAL_BRANCH_ID)
            .await
            .unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].payroll_number, "10452");
        assert_eq!(list[0].name, "Juan Pérez");
        assert_eq!(list[0].pin, "4296");
        assert_eq!(list[0].security_level, 9);
        assert!(!list[0].training_mode);
        assert!(list[0].logged_on);
        assert_eq!(list[0].key_keyboard_type, Some(54));
        assert_eq!(list[0].key_position, Some(12));

        // Upsert same (branch_id, operator_id) updates in place
        let mut op1_updated = op1.clone();
        op1_updated.payroll_number = "10999".to_string();
        op1_updated.name = "María López".to_string();
        op1_updated.pin = "1234567".to_string();
        op1_updated.security_level = 5;
        op1_updated.training_mode = true;
        op1_updated.logged_on = false;
        op1_updated.key_keyboard_type = Some(55);
        op1_updated.key_position = Some(72);
        op_repo.upsert(&op1_updated).await.unwrap();
        let list2 = op_repo
            .list_by_branch(DEFAULT_LOCAL_STORE_ID, DEFAULT_LOCAL_BRANCH_ID)
            .await
            .unwrap();
        assert_eq!(list2.len(), 1);
        assert_eq!(list2[0].payroll_number, "10999");
        assert_eq!(list2[0].pin, "1234567");
        assert_eq!(list2[0].security_level, 5);
        assert!(list2[0].training_mode);
        assert!(!list2[0].logged_on);
        assert_eq!(list2[0].key_keyboard_type, Some(55));
        assert_eq!(list2[0].key_position, Some(72));
        assert_eq!(list2[0].meta.sync_version, 2);

        // Copy to branch2
        let copied = op_repo
            .copy_between_branches(DEFAULT_LOCAL_STORE_ID, DEFAULT_LOCAL_BRANCH_ID, branch2.id)
            .await
            .unwrap();
        assert_eq!(copied, 1);
        let list_b2 = op_repo
            .list_by_branch(DEFAULT_LOCAL_STORE_ID, branch2.id)
            .await
            .unwrap();
        assert_eq!(list_b2.len(), 1);
        assert_eq!(list_b2[0].payroll_number, "10999");
        assert_eq!(list_b2[0].name, "María López");
        assert_eq!(list_b2[0].pin, "1234567");
        assert_eq!(list_b2[0].security_level, 5);
        assert!(list_b2[0].training_mode);
        assert!(!list_b2[0].logged_on);
        assert_eq!(list_b2[0].key_keyboard_type, Some(55));
        assert_eq!(list_b2[0].key_position, Some(72));

        // Delete
        assert!(
            op_repo
                .delete(DEFAULT_LOCAL_STORE_ID, branch2.id, 1)
                .await
                .unwrap()
        );
        assert!(
            op_repo
                .list_by_branch(DEFAULT_LOCAL_STORE_ID, branch2.id)
                .await
                .unwrap()
                .is_empty()
        );
    }
}
