//! Atomic multi-entity writes.

use openscale_domain::{
    BarcodeFormat, BranchPluPrice, Department, LabelFormat, MoneyCents, Plu, PluKey, Scale,
    ScaleFamily, StoredText, Tare, TaxRate,
};
use sqlx::{Sqlite, SqliteConnection, Transaction};
use uuid::Uuid;

use crate::error::StorageError;
use crate::pool::Database;
use crate::repos::{
    BranchRepository, MasterTablesRepository, PluRepository, ScaleRepository,
    ScaleSyncStateRepository, SyncJobRecord, SyncJobRepository,
};

/// Groups writes to several entities so that either all of them persist or none do.
///
/// Nothing is visible to other readers until [`Self::commit`]; dropping the unit without
/// committing rolls every write back.
///
/// SQLite allows a single writer, so do reads and device I/O *before* opening a unit of work,
/// and do not use the pool-backed repositories while one is open.
pub struct UnitOfWork {
    tx: Transaction<'static, Sqlite>,
}

impl Database {
    /// Starts an atomic group of writes.
    pub async fn begin_unit_of_work(&self) -> Result<UnitOfWork, StorageError> {
        Ok(UnitOfWork {
            tx: self.pool().begin().await?,
        })
    }
}

impl UnitOfWork {
    /// Persists every write made through this unit.
    pub async fn commit(self) -> Result<(), StorageError> {
        Ok(self.tx.commit().await?)
    }

    /// Connection of this unit, for writes that have no method of their own here.
    pub fn connection(&mut self) -> &mut SqliteConnection {
        &mut self.tx
    }

    /// Remembers that the user leaves a department out of a scale family.
    pub async fn exclude_department(
        &mut self,
        store_id: Uuid,
        family: ScaleFamily,
        did: u32,
    ) -> Result<(), StorageError> {
        MasterTablesRepository::exclude_department_with(&mut *self.tx, store_id, family, did).await
    }

    pub async fn upsert_plu(&mut self, plu: &Plu) -> Result<(), StorageError> {
        PluRepository::upsert_with(&mut *self.tx, plu).await
    }

    pub async fn upsert_branch_plu_price(
        &mut self,
        price: &BranchPluPrice,
    ) -> Result<(), StorageError> {
        BranchRepository::upsert_plu_price_with(&mut *self.tx, price).await
    }

    pub async fn create_sync_job(&mut self, job: &SyncJobRecord) -> Result<(), StorageError> {
        SyncJobRepository::create_job_with(&mut *self.tx, job).await
    }

    pub async fn upsert_scale(&mut self, scale: &Scale) -> Result<(), StorageError> {
        ScaleRepository::upsert_with(&mut *self.tx, scale).await
    }

    pub async fn upsert_plu_checksum(
        &mut self,
        scale_id: Uuid,
        key: PluKey,
        delta_hash: &str,
        synced_prices: Option<(MoneyCents, MoneyCents, MoneyCents)>,
        synced_at: &str,
    ) -> Result<(), StorageError> {
        ScaleSyncStateRepository::upsert_plu_checksum_with(
            &mut *self.tx,
            scale_id,
            key,
            delta_hash,
            synced_prices,
            synced_at,
        )
        .await
    }

    pub async fn upsert_department(
        &mut self,
        dept: &Department,
    ) -> Result<Department, StorageError> {
        MasterTablesRepository::upsert_department_with(&mut *self.tx, dept).await
    }

    pub async fn upsert_tare(&mut self, tare: &Tare) -> Result<(), StorageError> {
        MasterTablesRepository::upsert_tare_with(&mut *self.tx, tare).await
    }

    pub async fn upsert_tax_rate(&mut self, tax: &TaxRate) -> Result<(), StorageError> {
        MasterTablesRepository::upsert_tax_rate_with(&mut *self.tx, tax).await
    }

    pub async fn upsert_stored_text(&mut self, text: &StoredText) -> Result<(), StorageError> {
        MasterTablesRepository::upsert_stored_text_with(&mut *self.tx, text).await
    }

    pub async fn upsert_barcode_format(&mut self, fmt: &BarcodeFormat) -> Result<(), StorageError> {
        MasterTablesRepository::upsert_barcode_format_with(&mut *self.tx, fmt).await
    }

    pub async fn upsert_label_format(&mut self, fmt: &LabelFormat) -> Result<(), StorageError> {
        MasterTablesRepository::upsert_label_format_with(&mut *self.tx, fmt).await
    }
}
