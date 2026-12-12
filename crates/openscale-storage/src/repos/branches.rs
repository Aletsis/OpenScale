//! Persistencia de sucursales, asignaciones PLU y precios específicos.

use chrono::{DateTime, Utc};
use openscale_domain::{
    Branch, BranchCatalogMode, BranchPluPrice, MoneyCents, PluKey, SyncMetadata,
};
use sqlx::{Row, SqliteExecutor, SqlitePool};
use uuid::Uuid;

use crate::error::StorageError;

#[derive(Debug, Clone)]
/// Repositorio de sucursales y asignaciones locales de PLUs y precios.
pub struct BranchRepository {
    pool: SqlitePool,
}

impl BranchRepository {
    /// Construye el repositorio con el pool SQLite proporcionado.
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    /// Inserta o actualiza una sucursal y conserva su versión de sincronización.
    pub async fn upsert(&self, branch: &Branch) -> Result<(), StorageError> {
        let mode = catalog_mode_to_str(branch.catalog_mode);
        let updated_at = branch.meta.updated_at.to_rfc3339();
        let deleted_at = branch.meta.deleted_at.map(|dt| dt.to_rfc3339());

        sqlx::query(
            r#"
            INSERT INTO branches (
                id, store_id, code, name, address, notes, catalog_mode,
                sync_version, updated_at, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                code = excluded.code,
                name = excluded.name,
                address = excluded.address,
                notes = excluded.notes,
                catalog_mode = excluded.catalog_mode,
                sync_version = branches.sync_version + 1,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at
            "#,
        )
        .bind(branch.id.to_string())
        .bind(branch.meta.store_id.to_string())
        .bind(&branch.code)
        .bind(&branch.name)
        .bind(&branch.address)
        .bind(&branch.notes)
        .bind(mode)
        .bind(branch.meta.sync_version)
        .bind(updated_at)
        .bind(deleted_at)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Lista las sucursales activas de una tienda.
    pub async fn list_active(&self, store_id: Uuid) -> Result<Vec<Branch>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT
                id, store_id, code, name, address, notes, catalog_mode,
                sync_version, updated_at, deleted_at
            FROM branches
            WHERE store_id = ? AND deleted_at IS NULL
            ORDER BY name ASC
            "#,
        )
        .bind(store_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        rows.into_iter().map(row_to_branch).collect()
    }

    /// Busca una sucursal activa por identificador dentro de una tienda.
    pub async fn get_by_id(
        &self,
        store_id: Uuid,
        branch_id: Uuid,
    ) -> Result<Option<Branch>, StorageError> {
        let row = sqlx::query(
            r#"
            SELECT
                id, store_id, code, name, address, notes, catalog_mode,
                sync_version, updated_at, deleted_at
            FROM branches
            WHERE store_id = ? AND id = ? AND deleted_at IS NULL
            "#,
        )
        .bind(store_id.to_string())
        .bind(branch_id.to_string())
        .fetch_optional(&self.pool)
        .await?;

        row.map(row_to_branch).transpose()
    }

    /// Marca una sucursal como eliminada sin borrar físicamente su fila.
    pub async fn soft_delete(&self, store_id: Uuid, branch_id: Uuid) -> Result<bool, StorageError> {
        let now = Utc::now().to_rfc3339();
        let res = sqlx::query(
            r#"
            UPDATE branches
            SET deleted_at = ?, updated_at = ?, sync_version = sync_version + 1
            WHERE store_id = ? AND id = ? AND deleted_at IS NULL
            "#,
        )
        .bind(&now)
        .bind(&now)
        .bind(store_id.to_string())
        .bind(branch_id.to_string())
        .execute(&self.pool)
        .await?;

        Ok(res.rows_affected() > 0)
    }

    /// Lista las claves PLU asignadas a una sucursal.
    pub async fn list_plu_keys(&self, branch_id: Uuid) -> Result<Vec<PluKey>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT did, plu_number
            FROM branch_plus
            WHERE branch_id = ?
            ORDER BY did ASC, plu_number ASC
            "#,
        )
        .bind(branch_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        let mut keys = Vec::with_capacity(rows.len());
        for row in rows {
            let did: i64 = row.try_get("did")?;
            let plu: i64 = row.try_get("plu_number")?;
            if let Ok(key) = PluKey::new(did as u32, plu as u64) {
                keys.push(key);
            }
        }
        Ok(keys)
    }

    /// Replaces the entire set of PLUs assigned to a branch atomically in a transaction.
    pub async fn set_plu_keys(
        &self,
        branch_id: Uuid,
        keys: &[PluKey],
    ) -> Result<usize, StorageError> {
        let mut tx = self.pool.begin().await?;
        let branch_str = branch_id.to_string();
        let now = Utc::now().to_rfc3339();

        sqlx::query("DELETE FROM branch_plus WHERE branch_id = ?")
            .bind(&branch_str)
            .execute(&mut *tx)
            .await?;

        for key in keys {
            sqlx::query(
                r#"
                INSERT OR IGNORE INTO branch_plus (branch_id, did, plu_number, created_at)
                VALUES (?, ?, ?, ?)
                "#,
            )
            .bind(&branch_str)
            .bind(i64::from(key.did))
            .bind(key.plu as i64)
            .bind(&now)
            .execute(&mut *tx)
            .await?;
        }

        tx.commit().await?;
        Ok(keys.len())
    }

    /// Lists per-branch PLU price overrides for a specific branch.
    /// Lista los precios específicos de una sucursal.
    pub async fn list_plu_prices(
        &self,
        branch_id: Uuid,
    ) -> Result<Vec<BranchPluPrice>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT branch_id, did, plu_number, price_1_cents, price_2_cents, price_3_cents, updated_at
            FROM branch_plu_prices
            WHERE branch_id = ?
            ORDER BY did ASC, plu_number ASC
            "#,
        )
        .bind(branch_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        rows.into_iter().map(row_to_branch_plu_price).collect()
    }

    /// Lists all per-branch PLU price overrides across all active branches of a store.
    /// Lista todos los precios específicos de sucursales para una tienda.
    pub async fn list_all_plu_prices(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<BranchPluPrice>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT p.branch_id, p.did, p.plu_number, p.price_1_cents, p.price_2_cents, p.price_3_cents, p.updated_at
            FROM branch_plu_prices p
            INNER JOIN branches b ON b.id = p.branch_id
            WHERE b.store_id = ? AND b.deleted_at IS NULL
            ORDER BY p.branch_id ASC, p.did ASC, p.plu_number ASC
            "#,
        )
        .bind(store_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        rows.into_iter().map(row_to_branch_plu_price).collect()
    }

    /// Inserts or updates a per-branch PLU price override.
    /// Inserta o actualiza el precio de un PLU dentro de una sucursal.
    pub async fn upsert_plu_price(&self, price: &BranchPluPrice) -> Result<(), StorageError> {
        Self::upsert_plu_price_with(&self.pool, price).await
    }

    /// Same as [`Self::upsert_plu_price`], on a caller-provided connection or transaction.
    pub(crate) async fn upsert_plu_price_with(
        executor: impl SqliteExecutor<'_>,
        price: &BranchPluPrice,
    ) -> Result<(), StorageError> {
        let updated_at = price.updated_at.to_rfc3339();
        sqlx::query(
            r#"
            INSERT INTO branch_plu_prices (
                branch_id, did, plu_number, price_1_cents, price_2_cents, price_3_cents, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(branch_id, did, plu_number) DO UPDATE SET
                price_1_cents = excluded.price_1_cents,
                price_2_cents = excluded.price_2_cents,
                price_3_cents = excluded.price_3_cents,
                updated_at = excluded.updated_at
            "#,
        )
        .bind(price.branch_id.to_string())
        .bind(i64::from(price.key.did))
        .bind(price.key.plu as i64)
        .bind(price.price_1.0)
        .bind(price.price_2.0)
        .bind(price.price_3.0)
        .bind(updated_at)
        .execute(executor)
        .await?;

        Ok(())
    }

    /// Removes a per-branch PLU price override so the branch inherits the Master Catalog price.
    /// Elimina un precio específico y devuelve si existía.
    pub async fn delete_plu_price(
        &self,
        branch_id: Uuid,
        key: PluKey,
    ) -> Result<bool, StorageError> {
        let res = sqlx::query(
            "DELETE FROM branch_plu_prices WHERE branch_id = ? AND did = ? AND plu_number = ?",
        )
        .bind(branch_id.to_string())
        .bind(i64::from(key.did))
        .bind(key.plu as i64)
        .execute(&self.pool)
        .await?;

        Ok(res.rows_affected() > 0)
    }
}

/// Convierte una fila SQLite en un precio específico de sucursal.
fn row_to_branch_plu_price(row: sqlx::sqlite::SqliteRow) -> Result<BranchPluPrice, StorageError> {
    let branch_id_str: String = row.try_get("branch_id")?;
    let did: i64 = row.try_get("did")?;
    let plu_number: i64 = row.try_get("plu_number")?;
    let price_1_cents: i64 = row.try_get("price_1_cents")?;
    let price_2_cents: i64 = row.try_get("price_2_cents")?;
    let price_3_cents: i64 = row.try_get("price_3_cents")?;
    let updated_at_str: String = row.try_get("updated_at")?;

    let key =
        PluKey::new(did as u32, plu_number as u64).map_err(|_| StorageError::InvalidEnumValue {
            column: "plu_number",
            value: format!("{did}:{plu_number}"),
        })?;

    Ok(BranchPluPrice {
        branch_id: Uuid::parse_str(&branch_id_str)?,
        key,
        price_1: MoneyCents(price_1_cents),
        price_2: MoneyCents(price_2_cents),
        price_3: MoneyCents(price_3_cents),
        updated_at: DateTime::parse_from_rfc3339(&updated_at_str)?.with_timezone(&Utc),
    })
}

/// Convierte el modo de catálogo de dominio a su representación persistida.
fn catalog_mode_to_str(mode: BranchCatalogMode) -> &'static str {
    match mode {
        BranchCatalogMode::All => "all",
        BranchCatalogMode::Selected => "selected",
    }
}

/// Convierte el modo persistido al valor de dominio, validando su contenido.
fn str_to_catalog_mode(value: &str) -> Result<BranchCatalogMode, StorageError> {
    match value {
        "all" => Ok(BranchCatalogMode::All),
        "selected" => Ok(BranchCatalogMode::Selected),
        other => Err(StorageError::InvalidEnumValue {
            column: "catalog_mode",
            value: other.to_string(),
        }),
    }
}

/// Convierte una fila SQLite en una entidad de sucursal.
fn row_to_branch(row: sqlx::sqlite::SqliteRow) -> Result<Branch, StorageError> {
    let id_str: String = row.try_get("id")?;
    let store_id_str: String = row.try_get("store_id")?;
    let mode_str: String = row.try_get("catalog_mode")?;
    let updated_at_str: String = row.try_get("updated_at")?;
    let deleted_at_str: Option<String> = row.try_get("deleted_at")?;

    Ok(Branch {
        id: Uuid::parse_str(&id_str)?,
        code: row.try_get("code")?,
        name: row.try_get("name")?,
        address: row.try_get("address")?,
        notes: row.try_get("notes")?,
        catalog_mode: str_to_catalog_mode(&mode_str)?,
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
    use crate::{DEFAULT_LOCAL_BRANCH_ID, DEFAULT_LOCAL_STORE_ID, Database};
    use openscale_domain::types::new_id;

    #[tokio::test]
    /// Comprueba CRUD de sucursales y asignación reversible de claves PLU.
    async fn branch_crud_and_plu_assignment_roundtrip() {
        let db = Database::connect_in_memory().await.unwrap();
        let repo = BranchRepository::new(db.pool().clone());

        let seeded = repo.list_active(DEFAULT_LOCAL_STORE_ID).await.unwrap();
        assert_eq!(seeded.len(), 1);
        assert_eq!(seeded[0].id, DEFAULT_LOCAL_BRANCH_ID);
        assert_eq!(seeded[0].catalog_mode, BranchCatalogMode::All);

        let branch = Branch {
            id: new_id(),
            code: "SUC02".to_string(),
            name: "Sucursal Norte".to_string(),
            address: Some("Av. Reforma 123".to_string()),
            notes: None,
            catalog_mode: BranchCatalogMode::Selected,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        repo.upsert(&branch).await.unwrap();

        let keys = vec![PluKey::new(1, 100).unwrap(), PluKey::new(2, 200).unwrap()];
        assert_eq!(repo.set_plu_keys(branch.id, &keys).await.unwrap(), 2);
        assert_eq!(repo.list_plu_keys(branch.id).await.unwrap(), keys);

        let override_price = BranchPluPrice {
            branch_id: branch.id,
            key: keys[0],
            price_1: MoneyCents(9950),
            price_2: MoneyCents(8950),
            price_3: MoneyCents(0),
            updated_at: Utc::now(),
        };
        repo.upsert_plu_price(&override_price).await.unwrap();
        let listed_prices = repo.list_plu_prices(branch.id).await.unwrap();
        assert_eq!(listed_prices.len(), 1);
        assert_eq!(listed_prices[0].price_1, MoneyCents(9950));
        assert_eq!(listed_prices[0].price_2, MoneyCents(8950));
        assert_eq!(
            repo.list_all_plu_prices(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );
        assert!(repo.delete_plu_price(branch.id, keys[0]).await.unwrap());
        assert!(repo.list_plu_prices(branch.id).await.unwrap().is_empty());

        assert!(
            repo.soft_delete(DEFAULT_LOCAL_STORE_ID, branch.id)
                .await
                .unwrap()
        );
        assert_eq!(
            repo.list_active(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );
    }
}
