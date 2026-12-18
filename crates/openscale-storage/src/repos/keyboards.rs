//! Persistencia de diseños de teclado segregados por familia de báscula y sucursal.

use chrono::{DateTime, Utc};
use openscale_domain::{KeyboardDesign, ScaleFamily, SyncMetadata};
use sqlx::{Row, SqliteExecutor, SqlitePool, sqlite::SqliteRow};
use uuid::Uuid;

use crate::error::StorageError;

/// Repositorio SQLite para la tabla `keyboard_designs`.
#[derive(Debug, Clone)]
pub struct KeyboardDesignRepository {
    pool: SqlitePool,
}

impl KeyboardDesignRepository {
    /// Crea un repositorio usando el pool SQLite compartido.
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    /// Inserta o actualiza un diseño de teclado identificado por `id`.
    pub async fn upsert(&self, design: &KeyboardDesign) -> Result<(), StorageError> {
        Self::upsert_with(&self.pool, design).await
    }

    /// Inserta o actualiza un diseño de teclado usando una conexión o transacción explícita.
    pub(crate) async fn upsert_with(
        executor: impl SqliteExecutor<'_>,
        design: &KeyboardDesign,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT INTO keyboard_designs (
                id, store_id, family, branch_id, menu_id, name, capability_id,
                keyboard_type, definition_json, raw_xml, source_scale_id,
                sync_version, updated_at, deleted_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                family = excluded.family,
                branch_id = excluded.branch_id,
                menu_id = excluded.menu_id,
                name = excluded.name,
                capability_id = excluded.capability_id,
                keyboard_type = excluded.keyboard_type,
                definition_json = excluded.definition_json,
                raw_xml = excluded.raw_xml,
                source_scale_id = excluded.source_scale_id,
                sync_version = keyboard_designs.sync_version + 1,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at
            "#,
        )
        .bind(design.id.to_string())
        .bind(design.meta.store_id.to_string())
        .bind(family_to_str(design.family))
        .bind(design.branch_id.map(|id| id.to_string()))
        .bind(i64::from(design.menu_id))
        .bind(&design.name)
        .bind(&design.capability_id)
        .bind(i64::from(design.keyboard_type))
        .bind(&design.definition_json)
        .bind(design.raw_xml.as_deref())
        .bind(design.source_scale_id.map(|id| id.to_string()))
        .bind(design.meta.sync_version)
        .bind(design.meta.updated_at.to_rfc3339())
        .bind(design.meta.deleted_at.map(|d| d.to_rfc3339()))
        .execute(executor)
        .await?;
        Ok(())
    }

    /// Obtiene un diseño de teclado activo por su identificador único.
    pub async fn get_by_id(
        &self,
        store_id: Uuid,
        id: Uuid,
    ) -> Result<Option<KeyboardDesign>, StorageError> {
        let row = sqlx::query(
            r#"
            SELECT id, store_id, family, branch_id, menu_id, name, capability_id,
                   keyboard_type, definition_json, raw_xml, source_scale_id,
                   sync_version, updated_at, deleted_at
            FROM keyboard_designs
            WHERE store_id = ? AND id = ? AND deleted_at IS NULL
            "#,
        )
        .bind(store_id.to_string())
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;

        row.as_ref().map(parse_keyboard_design).transpose()
    }

    /// Lista diseños activos filtrando opcionalmente por familia y/o sucursal.
    pub async fn list(
        &self,
        store_id: Uuid,
        family: Option<ScaleFamily>,
        branch_id: Option<Uuid>,
    ) -> Result<Vec<KeyboardDesign>, StorageError> {
        let rows = match (family, branch_id) {
            (Some(fam), Some(bid)) => {
                sqlx::query(
                    r#"
                    SELECT id, store_id, family, branch_id, menu_id, name, capability_id,
                           keyboard_type, definition_json, raw_xml, source_scale_id,
                           sync_version, updated_at, deleted_at
                    FROM keyboard_designs
                    WHERE store_id = ? AND family = ? AND branch_id = ? AND deleted_at IS NULL
                    ORDER BY menu_id ASC, name ASC
                    "#,
                )
                .bind(store_id.to_string())
                .bind(family_to_str(fam))
                .bind(bid.to_string())
                .fetch_all(&self.pool)
                .await?
            }
            (Some(fam), None) => {
                sqlx::query(
                    r#"
                    SELECT id, store_id, family, branch_id, menu_id, name, capability_id,
                           keyboard_type, definition_json, raw_xml, source_scale_id,
                           sync_version, updated_at, deleted_at
                    FROM keyboard_designs
                    WHERE store_id = ? AND family = ? AND deleted_at IS NULL
                    ORDER BY menu_id ASC, name ASC
                    "#,
                )
                .bind(store_id.to_string())
                .bind(family_to_str(fam))
                .fetch_all(&self.pool)
                .await?
            }
            (None, Some(bid)) => {
                sqlx::query(
                    r#"
                    SELECT id, store_id, family, branch_id, menu_id, name, capability_id,
                           keyboard_type, definition_json, raw_xml, source_scale_id,
                           sync_version, updated_at, deleted_at
                    FROM keyboard_designs
                    WHERE store_id = ? AND branch_id = ? AND deleted_at IS NULL
                    ORDER BY family ASC, menu_id ASC, name ASC
                    "#,
                )
                .bind(store_id.to_string())
                .bind(bid.to_string())
                .fetch_all(&self.pool)
                .await?
            }
            (None, None) => {
                sqlx::query(
                    r#"
                    SELECT id, store_id, family, branch_id, menu_id, name, capability_id,
                           keyboard_type, definition_json, raw_xml, source_scale_id,
                           sync_version, updated_at, deleted_at
                    FROM keyboard_designs
                    WHERE store_id = ? AND deleted_at IS NULL
                    ORDER BY family ASC, menu_id ASC, name ASC
                    "#,
                )
                .bind(store_id.to_string())
                .fetch_all(&self.pool)
                .await?
            }
        };

        rows.iter().map(parse_keyboard_design).collect()
    }

    /// Busca diseños activos por familia, sucursal exacta (`None` = global) y `menu_id`.
    pub async fn find_by_scope(
        &self,
        store_id: Uuid,
        family: ScaleFamily,
        branch_id: Option<Uuid>,
        menu_id: u32,
    ) -> Result<Vec<KeyboardDesign>, StorageError> {
        let rows = if let Some(bid) = branch_id {
            sqlx::query(
                r#"
                SELECT id, store_id, family, branch_id, menu_id, name, capability_id,
                       keyboard_type, definition_json, raw_xml, source_scale_id,
                       sync_version, updated_at, deleted_at
                FROM keyboard_designs
                WHERE store_id = ? AND family = ? AND branch_id = ? AND menu_id = ? AND deleted_at IS NULL
                ORDER BY updated_at DESC
                "#,
            )
            .bind(store_id.to_string())
            .bind(family_to_str(family))
            .bind(bid.to_string())
            .bind(i64::from(menu_id))
            .fetch_all(&self.pool)
            .await?
        } else {
            sqlx::query(
                r#"
                SELECT id, store_id, family, branch_id, menu_id, name, capability_id,
                       keyboard_type, definition_json, raw_xml, source_scale_id,
                       sync_version, updated_at, deleted_at
                FROM keyboard_designs
                WHERE store_id = ? AND family = ? AND branch_id IS NULL AND menu_id = ? AND deleted_at IS NULL
                ORDER BY updated_at DESC
                "#,
            )
            .bind(store_id.to_string())
            .bind(family_to_str(family))
            .bind(i64::from(menu_id))
            .fetch_all(&self.pool)
            .await?
        };

        rows.iter().map(parse_keyboard_design).collect()
    }

    /// Marca como eliminado lógicamente un diseño de teclado.
    pub async fn soft_delete(&self, store_id: Uuid, id: Uuid) -> Result<bool, StorageError> {
        let now = Utc::now().to_rfc3339();
        let res = sqlx::query(
            r#"
            UPDATE keyboard_designs
            SET deleted_at = ?, updated_at = ?, sync_version = sync_version + 1
            WHERE store_id = ? AND id = ? AND deleted_at IS NULL
            "#,
        )
        .bind(&now)
        .bind(&now)
        .bind(store_id.to_string())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(res.rows_affected() > 0)
    }
}

fn family_to_str(family: ScaleFamily) -> &'static str {
    match family {
        ScaleFamily::AveryBerkelXs => "avery_berkel_xs",
        ScaleFamily::AveryBerkelXti => "avery_berkel_xti",
    }
}

fn str_to_family(value: &str) -> Result<ScaleFamily, StorageError> {
    match value {
        "avery_berkel_xs" => Ok(ScaleFamily::AveryBerkelXs),
        "avery_berkel_xti" => Ok(ScaleFamily::AveryBerkelXti),
        other => Err(StorageError::InvalidEnumValue {
            column: "family",
            value: other.to_string(),
        }),
    }
}

fn parse_optional_uuid(raw: Option<String>) -> Result<Option<Uuid>, StorageError> {
    raw.map(|s| Uuid::parse_str(&s).map_err(StorageError::from))
        .transpose()
}

fn parse_keyboard_design(row: &SqliteRow) -> Result<KeyboardDesign, StorageError> {
    let id = Uuid::parse_str(&row.try_get::<String, _>("id")?)?;
    let store_id = Uuid::parse_str(&row.try_get::<String, _>("store_id")?)?;
    let fam_str: String = row.try_get("family")?;
    let branch_id = parse_optional_uuid(row.try_get::<Option<String>, _>("branch_id")?)?;
    let source_scale_id =
        parse_optional_uuid(row.try_get::<Option<String>, _>("source_scale_id")?)?;
    let updated_raw: String = row.try_get("updated_at")?;
    let deleted_raw: Option<String> = row.try_get("deleted_at")?;

    let updated_at = DateTime::parse_from_rfc3339(&updated_raw)?.with_timezone(&Utc);
    let deleted_at = deleted_raw
        .map(|s| DateTime::parse_from_rfc3339(&s).map(|dt| dt.with_timezone(&Utc)))
        .transpose()?;

    Ok(KeyboardDesign {
        id,
        family: str_to_family(&fam_str)?,
        branch_id,
        menu_id: row.try_get::<i64, _>("menu_id")? as u32,
        name: row.try_get("name")?,
        capability_id: row.try_get("capability_id")?,
        keyboard_type: row.try_get::<i64, _>("keyboard_type")? as u8,
        definition_json: row.try_get("definition_json")?,
        raw_xml: row.try_get("raw_xml")?,
        source_scale_id,
        meta: SyncMetadata {
            store_id,
            sync_version: row.try_get("sync_version")?,
            updated_at,
            deleted_at,
        },
    })
}

#[cfg(test)]
mod tests {
    use openscale_domain::{Branch, BranchCatalogMode, types::new_id};

    use super::*;
    use crate::pool::{DEFAULT_LOCAL_STORE_ID, Database};

    fn make_design(
        family: ScaleFamily,
        branch_id: Option<Uuid>,
        menu_id: u32,
        name: &str,
        raw_xml: Option<&str>,
    ) -> KeyboardDesign {
        KeyboardDesign {
            id: new_id(),
            family,
            branch_id,
            menu_id,
            name: name.to_string(),
            capability_id: match family {
                ScaleFamily::AveryBerkelXs => "xs_9100_58key".to_string(),
                ScaleFamily::AveryBerkelXti => "xm_5200_main_screen".to_string(),
            },
            keyboard_type: match family {
                ScaleFamily::AveryBerkelXs => 54,
                ScaleFamily::AveryBerkelXti => 60,
            },
            definition_json: "{}".to_string(),
            raw_xml: raw_xml.map(str::to_string),
            source_scale_id: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        }
    }

    #[tokio::test]
    async fn keyboard_designs_coexist_by_family_and_branch_with_same_menu_id() {
        let db = Database::connect_in_memory().await.unwrap();
        let branches = crate::repos::BranchRepository::new(db.pool().clone());
        let repo = KeyboardDesignRepository::new(db.pool().clone());

        let b1 = Branch {
            id: new_id(),
            name: "Sucursal Norte".to_string(),
            code: "NORTE".to_string(),
            address: None,
            notes: None,
            catalog_mode: BranchCatalogMode::All,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        let b2 = Branch {
            id: new_id(),
            name: "Sucursal Sur".to_string(),
            code: "SUR".to_string(),
            address: None,
            notes: None,
            catalog_mode: BranchCatalogMode::All,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        branches.upsert(&b1).await.unwrap();
        branches.upsert(&b2).await.unwrap();

        // Same menu_id = 1 across two branches and two families + global template
        let xs_norte = make_design(ScaleFamily::AveryBerkelXs, Some(b1.id), 1, "XS Norte", None);
        let xs_sur = make_design(ScaleFamily::AveryBerkelXs, Some(b2.id), 1, "XS Sur", None);
        let xti_norte = make_design(
            ScaleFamily::AveryBerkelXti,
            Some(b1.id),
            1,
            "XTi Norte",
            Some("<menu id=\"1\"/>"),
        );
        let xs_global = make_design(ScaleFamily::AveryBerkelXs, None, 1, "XS Global", None);

        repo.upsert(&xs_norte).await.unwrap();
        repo.upsert(&xs_sur).await.unwrap();
        repo.upsert(&xti_norte).await.unwrap();
        repo.upsert(&xs_global).await.unwrap();

        // All 4 coexist
        assert_eq!(
            repo.list(DEFAULT_LOCAL_STORE_ID, None, None)
                .await
                .unwrap()
                .len(),
            4
        );

        // Filter by family
        assert_eq!(
            repo.list(
                DEFAULT_LOCAL_STORE_ID,
                Some(ScaleFamily::AveryBerkelXs),
                None
            )
            .await
            .unwrap()
            .len(),
            3
        );
        assert_eq!(
            repo.list(
                DEFAULT_LOCAL_STORE_ID,
                Some(ScaleFamily::AveryBerkelXti),
                None
            )
            .await
            .unwrap()
            .len(),
            1
        );

        // Filter by branch
        assert_eq!(
            repo.list(DEFAULT_LOCAL_STORE_ID, None, Some(b1.id))
                .await
                .unwrap()
                .len(),
            2
        );
        assert_eq!(
            repo.list(
                DEFAULT_LOCAL_STORE_ID,
                Some(ScaleFamily::AveryBerkelXs),
                Some(b1.id)
            )
            .await
            .unwrap()
            .len(),
            1
        );

        // Find by scope (exact family + branch + menu_id)
        let scoped_global = repo
            .find_by_scope(DEFAULT_LOCAL_STORE_ID, ScaleFamily::AveryBerkelXs, None, 1)
            .await
            .unwrap();
        assert_eq!(scoped_global.len(), 1);
        assert_eq!(scoped_global[0].id, xs_global.id);

        // Update bumps sync_version
        let mut updated = xti_norte.clone();
        updated.name = "XTi Norte v2".to_string();
        repo.upsert(&updated).await.unwrap();
        let fetched = repo
            .get_by_id(DEFAULT_LOCAL_STORE_ID, xti_norte.id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(fetched.name, "XTi Norte v2");
        assert_eq!(fetched.meta.sync_version, 2);
        assert_eq!(fetched.branch_id, Some(b1.id));
        assert_eq!(fetched.source_scale_id, None);
        assert_eq!(fetched.raw_xml.as_deref(), Some("<menu id=\"1\"/>"));

        // Soft delete hides from list and get_by_id
        assert!(
            repo.soft_delete(DEFAULT_LOCAL_STORE_ID, xs_sur.id)
                .await
                .unwrap()
        );
        assert!(
            !repo
                .soft_delete(DEFAULT_LOCAL_STORE_ID, xs_sur.id)
                .await
                .unwrap()
        );
        assert!(
            repo.get_by_id(DEFAULT_LOCAL_STORE_ID, xs_sur.id)
                .await
                .unwrap()
                .is_none()
        );
        assert_eq!(
            repo.list(DEFAULT_LOCAL_STORE_ID, None, None)
                .await
                .unwrap()
                .len(),
            3
        );
    }
}
