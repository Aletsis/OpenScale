//! Persistencia del estado incremental de sincronización por báscula.

use std::collections::HashMap;

use chrono::{DateTime, Utc};
use openscale_domain::{MoneyCents, PluKey, ScalePluSyncState};
use sqlx::{Row, SqliteExecutor, SqlitePool};
use uuid::Uuid;

use crate::error::StorageError;

#[derive(Debug, Clone)]
/// Repositorio del estado incremental de sincronización por báscula.
pub struct ScaleSyncStateRepository {
    pool: SqlitePool,
}

impl ScaleSyncStateRepository {
    /// Construye el repositorio con el pool SQLite proporcionado.
    pub fn new(pool: SqlitePool) -> Self {
        Self { pool }
    }

    /// Returns all recorded per-scale PLU sync states (hash + last synced prices) for active scales.
    pub async fn list_scale_plu_sync_states(
        &self,
        store_id: Uuid,
    ) -> Result<Vec<ScalePluSyncState>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT
                c.scale_id,
                c.did,
                c.plu_number,
                c.delta_hash,
                c.synced_price_1_cents,
                c.synced_price_2_cents,
                c.synced_price_3_cents,
                c.synced_at
            FROM scale_plu_checksums c
            INNER JOIN scales s ON s.id = c.scale_id
            WHERE s.store_id = ? AND s.deleted_at IS NULL
            ORDER BY c.scale_id ASC, c.did ASC, c.plu_number ASC
            "#,
        )
        .bind(store_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        let mut states = Vec::with_capacity(rows.len());
        for row in rows {
            let scale_id_str: String = row.try_get("scale_id")?;
            let did: i64 = row.try_get("did")?;
            let plu_number: i64 = row.try_get("plu_number")?;
            let delta_hash: String = row.try_get("delta_hash")?;
            let p1: Option<i64> = row.try_get("synced_price_1_cents")?;
            let p2: Option<i64> = row.try_get("synced_price_2_cents")?;
            let p3: Option<i64> = row.try_get("synced_price_3_cents")?;
            let synced_at_str: String = row.try_get("synced_at")?;

            let Ok(scale_id) = Uuid::parse_str(&scale_id_str) else {
                continue;
            };
            let Ok(key) = PluKey::new(did as u32, plu_number as u64) else {
                continue;
            };
            let Ok(synced_at) = DateTime::parse_from_rfc3339(&synced_at_str) else {
                continue;
            };

            states.push(ScalePluSyncState {
                scale_id,
                key,
                delta_hash,
                synced_price_1: p1.map(MoneyCents),
                synced_price_2: p2.map(MoneyCents),
                synced_price_3: p3.map(MoneyCents),
                synced_at: synced_at.with_timezone(&Utc),
            });
        }
        Ok(states)
    }

    /// Carga los hash de sincronización PLU conocidos para una báscula.
    pub async fn load_plu_checksums(
        &self,
        scale_id: Uuid,
    ) -> Result<HashMap<PluKey, String>, StorageError> {
        let rows = sqlx::query(
            "SELECT did, plu_number, delta_hash FROM scale_plu_checksums WHERE scale_id = ?",
        )
        .bind(scale_id.to_string())
        .fetch_all(&self.pool)
        .await?;

        let mut map = HashMap::with_capacity(rows.len());
        for row in rows {
            let did: i64 = row.try_get("did")?;
            let plu_number: i64 = row.try_get("plu_number")?;
            let delta_hash: String = row.try_get("delta_hash")?;
            if let Ok(key) = PluKey::new(did as u32, plu_number as u64) {
                map.insert(key, delta_hash);
            }
        }
        Ok(map)
    }

    /// Returns the hash and prices last recorded for one PLU on a scale.
    ///
    /// The prices are `None` when any of them was never recorded.
    pub async fn get_plu_checksum(
        &self,
        scale_id: Uuid,
        key: PluKey,
    ) -> Result<Option<(String, Option<(MoneyCents, MoneyCents, MoneyCents)>)>, StorageError> {
        let row = sqlx::query(
            r#"
            SELECT delta_hash, synced_price_1_cents, synced_price_2_cents, synced_price_3_cents
            FROM scale_plu_checksums
            WHERE scale_id = ? AND did = ? AND plu_number = ?
            "#,
        )
        .bind(scale_id.to_string())
        .bind(i64::from(key.did))
        .bind(key.plu as i64)
        .fetch_optional(&self.pool)
        .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let p1: Option<i64> = row.try_get("synced_price_1_cents")?;
        let p2: Option<i64> = row.try_get("synced_price_2_cents")?;
        let p3: Option<i64> = row.try_get("synced_price_3_cents")?;
        let prices = p1
            .zip(p2)
            .zip(p3)
            .map(|((a, b), c)| (MoneyCents(a), MoneyCents(b), MoneyCents(c)));
        Ok(Some((row.try_get("delta_hash")?, prices)))
    }

    /// Inserta o actualiza el estado de sincronización de un PLU en una báscula.
    pub async fn upsert_plu_checksum(
        &self,
        scale_id: Uuid,
        key: PluKey,
        delta_hash: &str,
        synced_prices: Option<(MoneyCents, MoneyCents, MoneyCents)>,
        synced_at: &str,
    ) -> Result<(), StorageError> {
        Self::upsert_plu_checksum_with(
            &self.pool,
            scale_id,
            key,
            delta_hash,
            synced_prices,
            synced_at,
        )
        .await
    }

    /// Same as [`Self::upsert_plu_checksum`], on a caller-provided connection or transaction.
    pub(crate) async fn upsert_plu_checksum_with(
        executor: impl SqliteExecutor<'_>,
        scale_id: Uuid,
        key: PluKey,
        delta_hash: &str,
        synced_prices: Option<(MoneyCents, MoneyCents, MoneyCents)>,
        synced_at: &str,
    ) -> Result<(), StorageError> {
        let (p1, p2, p3) = match synced_prices {
            Some((a, b, c)) => (Some(a.0), Some(b.0), Some(c.0)),
            None => (None, None, None),
        };
        sqlx::query(
            r#"
            INSERT INTO scale_plu_checksums (
                scale_id, did, plu_number, delta_hash,
                synced_price_1_cents, synced_price_2_cents, synced_price_3_cents,
                synced_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(scale_id, did, plu_number) DO UPDATE SET
                delta_hash = excluded.delta_hash,
                synced_price_1_cents = COALESCE(excluded.synced_price_1_cents, scale_plu_checksums.synced_price_1_cents),
                synced_price_2_cents = COALESCE(excluded.synced_price_2_cents, scale_plu_checksums.synced_price_2_cents),
                synced_price_3_cents = COALESCE(excluded.synced_price_3_cents, scale_plu_checksums.synced_price_3_cents),
                synced_at = excluded.synced_at
            "#,
        )
        .bind(scale_id.to_string())
        .bind(i64::from(key.did))
        .bind(key.plu as i64)
        .bind(delta_hash)
        .bind(p1)
        .bind(p2)
        .bind(p3)
        .bind(synced_at)
        .execute(executor)
        .await?;
        Ok(())
    }

    /// Marks what a scale holds for one PLU as unknown, so the next delta sync sends it again.
    ///
    /// The row is kept because the PLU may still be on the scale and need a later delete.
    pub async fn invalidate_plu_checksum(
        &self,
        scale_id: Uuid,
        key: PluKey,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            UPDATE scale_plu_checksums
            SET delta_hash = '',
                synced_price_1_cents = NULL,
                synced_price_2_cents = NULL,
                synced_price_3_cents = NULL
            WHERE scale_id = ? AND did = ? AND plu_number = ?
            "#,
        )
        .bind(scale_id.to_string())
        .bind(i64::from(key.did))
        .bind(key.plu as i64)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Same as [`Self::invalidate_plu_checksum`], for every PLU of every scale.
    pub async fn invalidate_all_plu_checksums(&self) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            UPDATE scale_plu_checksums
            SET delta_hash = '',
                synced_price_1_cents = NULL,
                synced_price_2_cents = NULL,
                synced_price_3_cents = NULL
            "#,
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Elimina el estado de sincronización de un PLU específico.
    pub async fn delete_plu_checksum(
        &self,
        scale_id: Uuid,
        key: PluKey,
    ) -> Result<(), StorageError> {
        sqlx::query(
            "DELETE FROM scale_plu_checksums WHERE scale_id = ? AND did = ? AND plu_number = ?",
        )
        .bind(scale_id.to_string())
        .bind(i64::from(key.did))
        .bind(key.plu as i64)
        .execute(&self.pool)
        .await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use openscale_domain::types::new_id;
    use openscale_domain::{Scale, ScaleFamily, ScaleStatus, SyncMetadata};

    use super::*;
    use crate::pool::{DEFAULT_LOCAL_STORE_ID, Database};
    use crate::repos::ScaleRepository;

    #[tokio::test]
    /// Comprueba que invalidar conserva la fila pero olvida el hash y los precios.
    async fn invalidated_checksums_keep_the_row_without_hash_or_prices() {
        let db = Database::connect_in_memory().await.unwrap();
        let repo = ScaleSyncStateRepository::new(db.pool().clone());
        let scale = Scale {
            id: new_id(),
            branch_id: None,
            department_id: None,
            group_id: None,
            name: "XS Test".to_string(),
            family: ScaleFamily::AveryBerkelXs,
            ip_address: "192.168.1.51".to_string(),
            data_port: 3001,
            service_port: None,
            serial_number: None,
            model: None,
            firmware_version: None,
            protocol_version: None,
            mac_address: None,
            status: ScaleStatus::Online,
            last_seen_at: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        ScaleRepository::new(db.pool().clone())
            .upsert(&scale)
            .await
            .unwrap();
        let now = Utc::now().to_rfc3339();
        let keys = [1, 2, 3].map(|plu| PluKey::new(1, plu).unwrap());
        for key in keys {
            let prices = Some((MoneyCents(1), MoneyCents(2), MoneyCents(3)));
            repo.upsert_plu_checksum(scale.id, key, "hash", prices, &now)
                .await
                .unwrap();
        }
        // For each PLU in order: whether its state is still known.
        let known = async || -> Vec<bool> {
            repo.list_scale_plu_sync_states(DEFAULT_LOCAL_STORE_ID)
                .await
                .unwrap()
                .into_iter()
                .map(|s| {
                    let prices = [s.synced_price_1, s.synced_price_2, s.synced_price_3];
                    let known = s.delta_hash == "hash";
                    assert!(known || s.delta_hash.is_empty());
                    assert!(prices.iter().all(|p| p.is_some() == known));
                    known
                })
                .collect()
        };

        repo.invalidate_plu_checksum(scale.id, keys[1])
            .await
            .unwrap();
        assert_eq!(known().await, [true, false, true]);

        repo.invalidate_all_plu_checksums().await.unwrap();
        assert_eq!(known().await, [false, false, false]);
    }

    #[tokio::test]
    /// Comprueba creación, actualización y eliminación de checksum con coalescencia de precios.
    async fn plu_checksum_lifecycle_and_price_coalesce() {
        let db = Database::connect_in_memory().await.unwrap();
        let scale_repo = ScaleRepository::new(db.pool().clone());
        let repo = ScaleSyncStateRepository::new(db.pool().clone());

        let scale = Scale {
            id: new_id(),
            branch_id: None,
            department_id: None,
            group_id: None,
            name: "XS Test".to_string(),
            family: ScaleFamily::AveryBerkelXs,
            ip_address: "192.168.1.50".to_string(),
            data_port: 3001,
            service_port: Some(28822),
            serial_number: None,
            model: None,
            firmware_version: None,
            protocol_version: None,
            mac_address: None,
            status: ScaleStatus::Online,
            last_seen_at: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        scale_repo.upsert(&scale).await.unwrap();

        let key = PluKey::new(1, 42).unwrap();
        let now = Utc::now().to_rfc3339();
        repo.upsert_plu_checksum(
            scale.id,
            key,
            "hash-v1",
            Some((MoneyCents(100), MoneyCents(200), MoneyCents(300))),
            &now,
        )
        .await
        .unwrap();

        // Updating without explicit prices preserves prior synced prices via COALESCE.
        repo.upsert_plu_checksum(scale.id, key, "hash-v2", None, &now)
            .await
            .unwrap();

        let map = repo.load_plu_checksums(scale.id).await.unwrap();
        assert_eq!(map.get(&key).map(String::as_str), Some("hash-v2"));

        let states = repo
            .list_scale_plu_sync_states(DEFAULT_LOCAL_STORE_ID)
            .await
            .unwrap();
        assert_eq!(states.len(), 1);
        assert_eq!(states[0].synced_price_1, Some(MoneyCents(100)));
        assert_eq!(states[0].synced_price_2, Some(MoneyCents(200)));
        assert_eq!(states[0].synced_price_3, Some(MoneyCents(300)));

        repo.delete_plu_checksum(scale.id, key).await.unwrap();
        assert!(repo.load_plu_checksums(scale.id).await.unwrap().is_empty());
    }

    #[tokio::test]
    /// Comprueba la lectura de un solo checksum, con y sin precios registrados.
    async fn get_plu_checksum_returns_hash_and_complete_prices() {
        let db = Database::connect_in_memory().await.unwrap();
        let repo = ScaleSyncStateRepository::new(db.pool().clone());
        let scale = Scale {
            id: new_id(),
            branch_id: None,
            department_id: None,
            group_id: None,
            name: "XS Test".to_string(),
            family: ScaleFamily::AveryBerkelXs,
            ip_address: "192.168.1.51".to_string(),
            data_port: 3001,
            service_port: None,
            serial_number: None,
            model: None,
            firmware_version: None,
            protocol_version: None,
            mac_address: None,
            status: ScaleStatus::Online,
            last_seen_at: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        ScaleRepository::new(db.pool().clone())
            .upsert(&scale)
            .await
            .unwrap();
        let now = Utc::now().to_rfc3339();
        let priced = PluKey::new(1, 1).unwrap();
        let unpriced = PluKey::new(1, 2).unwrap();
        let prices = Some((MoneyCents(100), MoneyCents(200), MoneyCents(300)));
        repo.upsert_plu_checksum(scale.id, priced, "hash-1", prices, &now)
            .await
            .unwrap();
        repo.upsert_plu_checksum(scale.id, unpriced, "hash-2", None, &now)
            .await
            .unwrap();

        assert_eq!(
            repo.get_plu_checksum(scale.id, priced).await.unwrap(),
            Some(("hash-1".to_string(), prices))
        );
        assert_eq!(
            repo.get_plu_checksum(scale.id, unpriced).await.unwrap(),
            Some(("hash-2".to_string(), None))
        );
        let missing = PluKey::new(1, 3).unwrap();
        assert_eq!(
            repo.get_plu_checksum(scale.id, missing).await.unwrap(),
            None
        );
    }
}
