//! Persistencia de departamentos y demás tablas maestras configurables.

use chrono::{DateTime, Utc};
use openscale_domain::{
    BarcodeFormat, Department, LabelFormat, ScaleFamily, StoredText, SyncMetadata, Tare, TaxRate,
};
use sqlx::{Row, SqliteExecutor, SqlitePool};
use uuid::Uuid;

use crate::error::StorageError;

/// Convierte una familia de báscula al identificador persistido.
fn family_to_str(f: ScaleFamily) -> &'static str {
    match f {
        ScaleFamily::AveryBerkelXs => "avery_berkel_xs",
        ScaleFamily::AveryBerkelXti => "avery_berkel_xti",
    }
}

/// Convierte un identificador persistido a una familia de báscula.
fn str_to_family(s: &str) -> Result<ScaleFamily, StorageError> {
    match s {
        "avery_berkel_xs" => Ok(ScaleFamily::AveryBerkelXs),
        "avery_berkel_xti" => Ok(ScaleFamily::AveryBerkelXti),
        other => Err(StorageError::InvalidEnumValue {
            column: "family",
            value: other.to_string(),
        }),
    }
}

#[derive(Debug, Clone)]
/// Repositorio de tablas maestras compartidas por las tiendas.
pub struct MasterTablesRepository {
    pool: SqlitePool,
}

impl MasterTablesRepository {
    /// Construye el repositorio con el pool SQLite proporcionado.
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    /// Lista los departamentos que el usuario decidió dejar fuera de una familia de básculas.
    pub async fn list_department_exclusions(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<(ScaleFamily, u32)>, StorageError> {
        let rows: Vec<(String, i64)> = sqlx::query_as(
            "SELECT family, did FROM department_family_exclusions \
             WHERE store_id = ? ORDER BY family, did",
        )
        .bind(store_id.to_string())
        .fetch_all(&self.pool)
        .await?;
        rows.into_iter()
            .map(|(family, did)| Ok((str_to_family(&family)?, did as u32)))
            .collect()
    }

    pub(crate) async fn exclude_department_with(
        executor: impl SqliteExecutor<'_>,
        store_id: Uuid,
        family: ScaleFamily,
        did: u32,
    ) -> Result<(), StorageError> {
        sqlx::query(
            "INSERT OR IGNORE INTO department_family_exclusions \
             (store_id, family, did, created_at) VALUES (?, ?, ?, ?)",
        )
        .bind(store_id.to_string())
        .bind(family_to_str(family))
        .bind(i64::from(did))
        .bind(Utc::now().to_rfc3339())
        .execute(executor)
        .await?;
        Ok(())
    }

    /// Recuerda u olvida que un departamento queda fuera de una familia de básculas.
    pub async fn set_department_exclusion(
        &self,
        store_id: Uuid,
        family: ScaleFamily,
        did: u32,
        excluded: bool,
    ) -> Result<(), StorageError> {
        if excluded {
            return Self::exclude_department_with(&self.pool, store_id, family, did).await;
        }
        sqlx::query(
            "DELETE FROM department_family_exclusions \
             WHERE store_id = ? AND family = ? AND did = ?",
        )
        .bind(store_id.to_string())
        .bind(family_to_str(family))
        .bind(i64::from(did))
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Inserta o actualiza un departamento maestro y devuelve el registro persistido
    /// (conservando el `id` original cuando el `did` ya existía en la tienda).
    pub async fn upsert_department(&self, dept: &Department) -> Result<Department, StorageError> {
        Self::upsert_department_with(&self.pool, dept).await
    }

    /// Same as [`Self::upsert_department`], on a caller-provided connection or transaction.
    pub(crate) async fn upsert_department_with(
        executor: impl SqliteExecutor<'_>,
        dept: &Department,
    ) -> Result<Department, StorageError> {
        let normalized_media_id = dept
            .media_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let row = sqlx::query(
            r#"
            INSERT INTO departments (id, store_id, did, name, media_id, sync_version, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(store_id, did) DO UPDATE SET
                name = excluded.name,
                media_id = excluded.media_id,
                sync_version = departments.sync_version + 1,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at
            RETURNING id, store_id, did, name, media_id, sync_version, updated_at, deleted_at
            "#,
        )
        .bind(dept.id.to_string())
        .bind(dept.meta.store_id.to_string())
        .bind(i64::from(dept.did))
        .bind(&dept.name)
        .bind(normalized_media_id)
        .bind(dept.meta.sync_version)
        .bind(dept.meta.updated_at.to_rfc3339())
        .bind(dept.meta.deleted_at.map(|d| d.to_rfc3339()))
        .fetch_one(executor)
        .await?;
        parse_department_row(&row)
    }

    /// Obtiene un departamento activo por su número `DID`.
    pub async fn get_department_by_did(
        &self,
        store_id: Uuid,
        did: u32,
    ) -> Result<Option<Department>, StorageError> {
        let row = sqlx::query(
            "SELECT id, store_id, did, name, media_id, sync_version, updated_at, deleted_at FROM departments WHERE store_id = ? AND did = ? AND deleted_at IS NULL",
        )
        .bind(store_id.to_string())
        .bind(i64::from(did))
        .fetch_optional(&self.pool)
        .await?;

        row.as_ref().map(parse_department_row).transpose()
    }

    /// Lista los departamentos activos de una tienda.
    pub async fn list_departments(&self, store_id: Uuid) -> Result<Vec<Department>, StorageError> {
        let rows = sqlx::query(
            "SELECT id, store_id, did, name, media_id, sync_version, updated_at, deleted_at FROM departments WHERE store_id = ? AND deleted_at IS NULL ORDER BY did ASC",
        )
        .bind(store_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        rows.iter().map(parse_department_row).collect()
    }

    /// Lista los departamentos marcados como eliminados (`deleted_at IS NOT NULL`) de una tienda.
    pub async fn list_deleted_departments(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<Department>, StorageError> {
        let rows = sqlx::query(
            "SELECT id, store_id, did, name, media_id, sync_version, updated_at, deleted_at FROM departments WHERE store_id = ? AND deleted_at IS NOT NULL ORDER BY did ASC",
        )
        .bind(store_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        rows.iter().map(parse_department_row).collect()
    }

    /// Inserta o actualiza una tara maestra.
    pub async fn upsert_tare(&self, tare: &Tare) -> Result<(), StorageError> {
        Self::upsert_tare_with(&self.pool, tare).await
    }

    /// Same as [`Self::upsert_tare`], on a caller-provided connection or transaction.
    pub(crate) async fn upsert_tare_with(
        executor: impl SqliteExecutor<'_>,
        tare: &Tare,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT INTO tares (id, store_id, cid, name, weight_grams, sync_version, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(store_id, cid) DO UPDATE SET
                name = excluded.name,
                weight_grams = excluded.weight_grams,
                sync_version = tares.sync_version + 1,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at
            "#,
        )
        .bind(tare.id.to_string())
        .bind(tare.meta.store_id.to_string())
        .bind(i64::from(tare.cid))
        .bind(&tare.name)
        .bind(i64::from(tare.weight_grams))
        .bind(tare.meta.sync_version)
        .bind(tare.meta.updated_at.to_rfc3339())
        .bind(tare.meta.deleted_at.map(|d| d.to_rfc3339()))
        .execute(executor)
        .await?;
        Ok(())
    }

    /// Lista las taras activas de una tienda.
    pub async fn list_tares(&self, store_id: Uuid) -> Result<Vec<Tare>, StorageError> {
        let rows = sqlx::query(
            "SELECT id, store_id, cid, name, weight_grams, sync_version, updated_at, deleted_at FROM tares WHERE store_id = ? AND deleted_at IS NULL ORDER BY cid ASC",
        )
        .bind(store_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        rows.into_iter()
            .map(|row| {
                Ok(Tare {
                    id: Uuid::parse_str(&row.try_get::<String, _>("id")?)?,
                    cid: row.try_get::<i64, _>("cid")? as u16,
                    name: row.try_get("name")?,
                    weight_grams: row.try_get::<i64, _>("weight_grams")? as u32,
                    meta: parse_meta(&row)?,
                })
            })
            .collect()
    }

    /// Inserta o actualiza una tasa impositiva maestra.
    pub async fn upsert_tax_rate(&self, tax: &TaxRate) -> Result<(), StorageError> {
        Self::upsert_tax_rate_with(&self.pool, tax).await
    }

    /// Same as [`Self::upsert_tax_rate`], on a caller-provided connection or transaction.
    pub(crate) async fn upsert_tax_rate_with(
        executor: impl SqliteExecutor<'_>,
        tax: &TaxRate,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT INTO tax_rates (id, store_id, tax_id, name, rate_basis_points, sync_version, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(store_id, tax_id) DO UPDATE SET
                name = excluded.name,
                rate_basis_points = excluded.rate_basis_points,
                sync_version = tax_rates.sync_version + 1,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at
            "#,
        )
        .bind(tax.id.to_string())
        .bind(tax.meta.store_id.to_string())
        .bind(i64::from(tax.tax_id))
        .bind(&tax.name)
        .bind(i64::from(tax.rate_basis_points))
        .bind(tax.meta.sync_version)
        .bind(tax.meta.updated_at.to_rfc3339())
        .bind(tax.meta.deleted_at.map(|d| d.to_rfc3339()))
        .execute(executor)
        .await?;
        Ok(())
    }

    /// Lista las tasas impositivas activas de una tienda.
    pub async fn list_tax_rates(&self, store_id: Uuid) -> Result<Vec<TaxRate>, StorageError> {
        let rows = sqlx::query(
            "SELECT id, store_id, tax_id, name, rate_basis_points, sync_version, updated_at, deleted_at FROM tax_rates WHERE store_id = ? AND deleted_at IS NULL ORDER BY tax_id ASC",
        )
        .bind(store_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        rows.into_iter()
            .map(|row| {
                Ok(TaxRate {
                    id: Uuid::parse_str(&row.try_get::<String, _>("id")?)?,
                    tax_id: row.try_get::<i64, _>("tax_id")? as u8,
                    name: row.try_get("name")?,
                    rate_basis_points: row.try_get::<i64, _>("rate_basis_points")? as u32,
                    meta: parse_meta(&row)?,
                })
            })
            .collect()
    }

    /// Inserta o actualiza un texto almacenado por categoría e identificador.
    pub async fn upsert_stored_text(&self, text: &StoredText) -> Result<(), StorageError> {
        Self::upsert_stored_text_with(&self.pool, text).await
    }

    /// Same as [`Self::upsert_stored_text`], on a caller-provided connection or transaction.
    pub(crate) async fn upsert_stored_text_with(
        executor: impl SqliteExecutor<'_>,
        text: &StoredText,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT INTO stored_texts (id, store_id, category_id, text_id, title, content, sync_version, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(store_id, text_id) DO UPDATE SET
                category_id = excluded.category_id,
                title = excluded.title,
                content = excluded.content,
                sync_version = stored_texts.sync_version + 1,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at
            "#,
        )
        .bind(text.id.to_string())
        .bind(text.meta.store_id.to_string())
        .bind(i64::from(text.category_id))
        .bind(i64::from(text.text_id))
        .bind(&text.title)
        .bind(&text.content)
        .bind(text.meta.sync_version)
        .bind(text.meta.updated_at.to_rfc3339())
        .bind(text.meta.deleted_at.map(|d| d.to_rfc3339()))
        .execute(executor)
        .await?;
        Ok(())
    }

    /// Lista los textos almacenados activos de una tienda.
    pub async fn list_stored_texts(&self, store_id: Uuid) -> Result<Vec<StoredText>, StorageError> {
        let rows = sqlx::query(
            "SELECT id, store_id, category_id, text_id, title, content, sync_version, updated_at, deleted_at FROM stored_texts WHERE store_id = ? AND deleted_at IS NULL ORDER BY category_id ASC, text_id ASC",
        )
        .bind(store_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        rows.into_iter()
            .map(|row| {
                Ok(StoredText {
                    id: Uuid::parse_str(&row.try_get::<String, _>("id")?)?,
                    category_id: row.try_get::<i64, _>("category_id")? as u16,
                    text_id: row.try_get::<i64, _>("text_id")? as u32,
                    title: row.try_get("title")?,
                    content: row.try_get("content")?,
                    meta: parse_meta(&row)?,
                })
            })
            .collect()
    }

    /// Inserta o actualiza un formato de código de barras.
    pub async fn upsert_barcode_format(&self, fmt: &BarcodeFormat) -> Result<(), StorageError> {
        Self::upsert_barcode_format_with(&self.pool, fmt).await
    }

    /// Same as [`Self::upsert_barcode_format`], on a caller-provided connection or transaction.
    pub(crate) async fn upsert_barcode_format_with(
        executor: impl SqliteExecutor<'_>,
        fmt: &BarcodeFormat,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT INTO barcode_formats (id, store_id, family, bid, name, definition_json, sync_version, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(store_id, family, bid) DO UPDATE SET
                name = excluded.name,
                definition_json = excluded.definition_json,
                sync_version = barcode_formats.sync_version + 1,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at
            "#,
        )
        .bind(fmt.id.to_string())
        .bind(fmt.meta.store_id.to_string())
        .bind(family_to_str(fmt.family))
        .bind(i64::from(fmt.bid))
        .bind(&fmt.name)
        .bind(&fmt.definition_json)
        .bind(fmt.meta.sync_version)
        .bind(fmt.meta.updated_at.to_rfc3339())
        .bind(fmt.meta.deleted_at.map(|d| d.to_rfc3339()))
        .execute(executor)
        .await?;
        Ok(())
    }

    /// Lista los formatos de código de barras activos de una tienda.
    pub async fn list_barcode_formats(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<BarcodeFormat>, StorageError> {
        self.list_barcode_formats_by_family(store_id, None).await
    }

    /// Lista formatos de código de barras compatibles con una familia de báscula.
    pub async fn list_barcode_formats_by_family(
        &self,
        store_id: Uuid,
        family: Option<ScaleFamily>,
    ) -> Result<Vec<BarcodeFormat>, StorageError> {
        let rows = if let Some(fam) = family {
            sqlx::query(
                "SELECT id, store_id, family, bid, name, definition_json, sync_version, updated_at, deleted_at FROM barcode_formats WHERE store_id = ? AND family = ? AND deleted_at IS NULL ORDER BY bid ASC",
            )
            .bind(store_id.to_string())
            .bind(family_to_str(fam))
            .fetch_all(&self.pool)
            .await?
        } else {
            sqlx::query(
                "SELECT id, store_id, family, bid, name, definition_json, sync_version, updated_at, deleted_at FROM barcode_formats WHERE store_id = ? AND deleted_at IS NULL ORDER BY family ASC, bid ASC",
            )
            .bind(store_id.to_string())
            .fetch_all(&self.pool)
            .await?
        };

        rows.into_iter()
            .map(|row| {
                let fam_str: String = row.try_get("family")?;
                Ok(BarcodeFormat {
                    id: Uuid::parse_str(&row.try_get::<String, _>("id")?)?,
                    family: str_to_family(&fam_str)?,
                    bid: row.try_get::<i64, _>("bid")? as u16,
                    name: row.try_get("name")?,
                    definition_json: row.try_get("definition_json")?,
                    meta: parse_meta(&row)?,
                })
            })
            .collect()
    }

    /// Inserta o actualiza un formato de etiqueta.
    pub async fn upsert_label_format(&self, fmt: &LabelFormat) -> Result<(), StorageError> {
        Self::upsert_label_format_with(&self.pool, fmt).await
    }

    /// Same as [`Self::upsert_label_format`], on a caller-provided connection or transaction.
    pub(crate) async fn upsert_label_format_with(
        executor: impl SqliteExecutor<'_>,
        fmt: &LabelFormat,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT INTO label_formats (id, store_id, family, pfid, name, width_tenths_mm, height_tenths_mm, definition_json, raw_binary, raw_xml, sync_version, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(store_id, family, pfid) DO UPDATE SET
                name = excluded.name,
                width_tenths_mm = excluded.width_tenths_mm,
                height_tenths_mm = excluded.height_tenths_mm,
                definition_json = excluded.definition_json,
                raw_binary = excluded.raw_binary,
                raw_xml = excluded.raw_xml,
                sync_version = label_formats.sync_version + 1,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at
            "#,
        )
        .bind(fmt.id.to_string())
        .bind(fmt.meta.store_id.to_string())
        .bind(family_to_str(fmt.family))
        .bind(i64::from(fmt.pfid))
        .bind(&fmt.name)
        .bind(i64::from(fmt.width_tenths_mm))
        .bind(i64::from(fmt.height_tenths_mm))
        .bind(&fmt.definition_json)
        .bind(fmt.raw_binary.as_deref())
        .bind(fmt.raw_xml.as_deref())
        .bind(fmt.meta.sync_version)
        .bind(fmt.meta.updated_at.to_rfc3339())
        .bind(fmt.meta.deleted_at.map(|d| d.to_rfc3339()))
        .execute(executor)
        .await?;
        Ok(())
    }

    /// Obtiene un formato de etiqueta activo por su identificador persistido.
    pub async fn get_label_format(
        &self,
        store_id: Uuid,
        id: Uuid,
    ) -> Result<Option<LabelFormat>, StorageError> {
        let row = sqlx::query(
            "SELECT id, store_id, family, pfid, name, width_tenths_mm, height_tenths_mm, definition_json, raw_binary, raw_xml, sync_version, updated_at, deleted_at FROM label_formats WHERE store_id = ? AND id = ? AND deleted_at IS NULL",
        )
        .bind(store_id.to_string())
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;

        row.as_ref().map(parse_label_format).transpose()
    }

    /// Obtiene un formato de etiqueta activo por familia y PFID.
    pub async fn get_label_format_by_pfid(
        &self,
        store_id: Uuid,
        family: ScaleFamily,
        pfid: u16,
    ) -> Result<Option<LabelFormat>, StorageError> {
        let row = sqlx::query(
            "SELECT id, store_id, family, pfid, name, width_tenths_mm, height_tenths_mm, definition_json, raw_binary, raw_xml, sync_version, updated_at, deleted_at FROM label_formats WHERE store_id = ? AND family = ? AND pfid = ? AND deleted_at IS NULL",
        )
        .bind(store_id.to_string())
        .bind(family_to_str(family))
        .bind(i64::from(pfid))
        .fetch_optional(&self.pool)
        .await?;

        row.as_ref().map(parse_label_format).transpose()
    }

    /// Marca como eliminado (soft-delete) un formato de etiqueta por su identificador.
    pub async fn soft_delete_label_format(
        &self,
        store_id: Uuid,
        id: Uuid,
    ) -> Result<bool, StorageError> {
        let now = Utc::now().to_rfc3339();
        let res = sqlx::query(
            r#"
            UPDATE label_formats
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

    /// Lista los formatos de etiqueta activos de una tienda.
    pub async fn list_label_formats(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<LabelFormat>, StorageError> {
        self.list_label_formats_by_family(store_id, None).await
    }

    /// Lista formatos de etiqueta compatibles con una familia de báscula.
    pub async fn list_label_formats_by_family(
        &self,
        store_id: Uuid,
        family: Option<ScaleFamily>,
    ) -> Result<Vec<LabelFormat>, StorageError> {
        let rows = if let Some(fam) = family {
            sqlx::query(
                "SELECT id, store_id, family, pfid, name, width_tenths_mm, height_tenths_mm, definition_json, raw_binary, raw_xml, sync_version, updated_at, deleted_at FROM label_formats WHERE store_id = ? AND family = ? AND deleted_at IS NULL ORDER BY pfid ASC",
            )
            .bind(store_id.to_string())
            .bind(family_to_str(fam))
            .fetch_all(&self.pool)
            .await?
        } else {
            sqlx::query(
                "SELECT id, store_id, family, pfid, name, width_tenths_mm, height_tenths_mm, definition_json, raw_binary, raw_xml, sync_version, updated_at, deleted_at FROM label_formats WHERE store_id = ? AND deleted_at IS NULL ORDER BY family ASC, pfid ASC",
            )
            .bind(store_id.to_string())
            .fetch_all(&self.pool)
            .await?
        };

        rows.iter().map(parse_label_format).collect()
    }
}

/// Convierte una fila SQLite de `departments` en el modelo de dominio [`Department`].
fn parse_department_row(row: &sqlx::sqlite::SqliteRow) -> Result<Department, StorageError> {
    Ok(Department {
        id: Uuid::parse_str(&row.try_get::<String, _>("id")?)?,
        did: row.try_get::<i64, _>("did")? as u32,
        name: row.try_get("name")?,
        media_id: row.try_get("media_id")?,
        meta: parse_meta(row)?,
    })
}

/// Convierte una fila SQLite de `label_formats` en el modelo de dominio [`LabelFormat`].
fn parse_label_format(row: &sqlx::sqlite::SqliteRow) -> Result<LabelFormat, StorageError> {
    let fam_str: String = row.try_get("family")?;
    Ok(LabelFormat {
        id: Uuid::parse_str(&row.try_get::<String, _>("id")?)?,
        family: str_to_family(&fam_str)?,
        pfid: row.try_get::<i64, _>("pfid")? as u16,
        name: row.try_get("name")?,
        width_tenths_mm: row.try_get::<i64, _>("width_tenths_mm")? as u16,
        height_tenths_mm: row.try_get::<i64, _>("height_tenths_mm")? as u16,
        definition_json: row.try_get("definition_json")?,
        raw_binary: row.try_get("raw_binary")?,
        raw_xml: row.try_get("raw_xml")?,
        meta: parse_meta(row)?,
    })
}

/// Extrae y valida los metadatos de sincronización compartidos por las tablas maestras.
fn parse_meta(row: &sqlx::sqlite::SqliteRow) -> Result<SyncMetadata, StorageError> {
    let store_id: String = row.try_get("store_id")?;
    let updated_at: String = row.try_get("updated_at")?;
    let deleted_at: Option<String> = row.try_get("deleted_at")?;
    Ok(SyncMetadata {
        store_id: Uuid::parse_str(&store_id)?,
        sync_version: row.try_get("sync_version")?,
        updated_at: DateTime::parse_from_rfc3339(&updated_at)?.with_timezone(&Utc),
        deleted_at: deleted_at
            .as_deref()
            .map(|s| DateTime::parse_from_rfc3339(s).map(|dt| dt.with_timezone(&Utc)))
            .transpose()?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{DEFAULT_LOCAL_STORE_ID, Database};
    use openscale_domain::types::new_id;

    #[tokio::test]
    /// Comprueba persistencia y lectura de las tablas maestras de una tienda.
    async fn master_tables_crud_roundtrip() {
        let db = Database::connect_in_memory().await.unwrap();
        let repo = MasterTablesRepository::new(db.pool().clone());

        let first_id = new_id();
        let inserted = repo
            .upsert_department(&Department {
                id: first_id,
                did: 1,
                name: "CARNICERÍA".to_string(),
                media_id: Some("12".to_string()),
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
        assert_eq!(inserted.id, first_id);
        assert_eq!(inserted.media_id.as_deref(), Some("12"));

        // Updating by DID with a different caller UUID must preserve the persisted UUID.
        let updated = repo
            .upsert_department(&Department {
                id: new_id(),
                did: 1,
                name: "CARNICERÍA SELECTA".to_string(),
                media_id: None,
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
        assert_eq!(updated.id, first_id);
        assert_eq!(updated.name, "CARNICERÍA SELECTA");
        assert_eq!(updated.media_id, None);
        assert_eq!(updated.meta.sync_version, 2);
        assert_eq!(
            repo.get_department_by_did(DEFAULT_LOCAL_STORE_ID, 1)
                .await
                .unwrap()
                .unwrap()
                .id,
            first_id
        );
        assert_eq!(
            repo.list_departments(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );

        repo.upsert_tare(&Tare {
            id: new_id(),
            cid: 1,
            name: "Charola chica".to_string(),
            weight_grams: 15,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
        assert_eq!(
            repo.list_tares(DEFAULT_LOCAL_STORE_ID).await.unwrap().len(),
            1
        );

        repo.upsert_tax_rate(&TaxRate {
            id: new_id(),
            tax_id: 1,
            name: "IVA 16%".to_string(),
            rate_basis_points: 1600,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
        assert_eq!(
            repo.list_tax_rates(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );

        repo.upsert_stored_text(&StoredText {
            id: new_id(),
            category_id: 1,
            text_id: 1,
            title: "Encabezado".to_string(),
            content: "CARNICERIA LA BLANQUITA".to_string(),
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
        assert_eq!(
            repo.list_stored_texts(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            1
        );

        repo.upsert_barcode_format(&BarcodeFormat {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXs,
            bid: 1,
            name: "EAN-13".to_string(),
            definition_json: r#"{"bmc":0,"bt":3,"bpd":1,"subtype":3,"template":"2NNAAAAWWWWWC"}"#
                .to_string(),
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
        // Same BID=1 for XTi coexists cleanly without overwriting XS!
        repo.upsert_barcode_format(&BarcodeFormat {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXti,
            bid: 1,
            name: "XTi EAN-13".to_string(),
            definition_json: r#"{"family":"avery_berkel_xti","bt":2,"bpd":1,"bfd":"02"}"#
                .to_string(),
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
        assert_eq!(
            repo.list_barcode_formats(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            2
        );
        assert_eq!(
            repo.list_barcode_formats_by_family(
                DEFAULT_LOCAL_STORE_ID,
                Some(ScaleFamily::AveryBerkelXs)
            )
            .await
            .unwrap()
            .len(),
            1
        );
        assert_eq!(
            repo.list_barcode_formats_by_family(
                DEFAULT_LOCAL_STORE_ID,
                Some(ScaleFamily::AveryBerkelXti)
            )
            .await
            .unwrap()
            .len(),
            1
        );
    }

    #[tokio::test]
    async fn label_formats_crud_coexistence_and_resurrection() {
        let db = Database::connect_in_memory().await.unwrap();
        let repo = MasterTablesRepository::new(db.pool().clone());

        let xs_id = new_id();
        let xti_id = new_id();

        let xs_fmt = LabelFormat {
            id: xs_id,
            family: ScaleFamily::AveryBerkelXs,
            pfid: 10,
            name: "Carnicería XS".to_string(),
            width_tenths_mm: 590,
            height_tenths_mm: 400,
            definition_json: r#"{"fields":[]}"#.to_string(),
            raw_binary: Some(vec![1, 2, 3]),
            raw_xml: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        let xti_fmt = LabelFormat {
            id: xti_id,
            family: ScaleFamily::AveryBerkelXti,
            pfid: 10,
            name: "Carnicería XTi".to_string(),
            width_tenths_mm: 580,
            height_tenths_mm: 400,
            definition_json: r#"{"family":"avery_berkel_xti"}"#.to_string(),
            raw_binary: None,
            raw_xml: Some("<AWLabel/>".to_string()),
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };

        repo.upsert_label_format(&xs_fmt).await.unwrap();
        repo.upsert_label_format(&xti_fmt).await.unwrap();

        // Both families coexist on the same PFID=10
        assert_eq!(
            repo.list_label_formats(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .len(),
            2
        );
        let fetched_xs = repo
            .get_label_format(DEFAULT_LOCAL_STORE_ID, xs_id)
            .await
            .unwrap()
            .expect("XS format should exist");
        assert_eq!(fetched_xs.name, "Carnicería XS");
        assert_eq!(fetched_xs.meta.sync_version, 1);

        // Update via ON CONFLICT(store_id, family, pfid) preserves original id and increments sync_version
        let mut updated_xs = xs_fmt.clone();
        updated_xs.id = new_id();
        updated_xs.name = "Carnicería XS v2".to_string();
        repo.upsert_label_format(&updated_xs).await.unwrap();

        let after_update = repo
            .get_label_format_by_pfid(DEFAULT_LOCAL_STORE_ID, ScaleFamily::AveryBerkelXs, 10)
            .await
            .unwrap()
            .expect("updated XS format should exist");
        assert_eq!(after_update.id, xs_id);
        assert_eq!(after_update.name, "Carnicería XS v2");
        assert_eq!(after_update.meta.sync_version, 2);

        // Soft-delete hides it from get/list and returns false on second delete
        assert!(
            repo.soft_delete_label_format(DEFAULT_LOCAL_STORE_ID, xs_id)
                .await
                .unwrap()
        );
        assert!(
            !repo
                .soft_delete_label_format(DEFAULT_LOCAL_STORE_ID, xs_id)
                .await
                .unwrap()
        );
        assert!(
            repo.get_label_format(DEFAULT_LOCAL_STORE_ID, xs_id)
                .await
                .unwrap()
                .is_none()
        );
        assert_eq!(
            repo.list_label_formats_by_family(
                DEFAULT_LOCAL_STORE_ID,
                Some(ScaleFamily::AveryBerkelXs)
            )
            .await
            .unwrap()
            .len(),
            0
        );
        // XTi on same PFID remains untouched
        assert!(
            repo.get_label_format(DEFAULT_LOCAL_STORE_ID, xti_id)
                .await
                .unwrap()
                .is_some()
        );

        // Re-upserting same (store_id, family, pfid) resurrects the soft-deleted row
        let mut resurrected = xs_fmt.clone();
        resurrected.id = new_id();
        resurrected.name = "Carnicería XS v3".to_string();
        repo.upsert_label_format(&resurrected).await.unwrap();

        let after_resurrect = repo
            .get_label_format_by_pfid(DEFAULT_LOCAL_STORE_ID, ScaleFamily::AveryBerkelXs, 10)
            .await
            .unwrap()
            .expect("resurrected XS format should be active again");
        assert_eq!(after_resurrect.id, xs_id);
        assert_eq!(after_resurrect.name, "Carnicería XS v3");
        assert!(after_resurrect.meta.deleted_at.is_none());
        assert_eq!(after_resurrect.meta.sync_version, 4);
    }
}
