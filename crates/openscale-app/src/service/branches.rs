use chrono::Utc;
use openscale_domain::{Branch, BranchPluPrice, MoneyCents, PluKey, ScalePluSyncState};
use uuid::Uuid;

use super::OpenScaleApp;
use crate::error::AppError;

impl OpenScaleApp {
    /// Lists active branches belonging to this app's store.
    pub async fn list_branches(&self) -> Result<Vec<Branch>, AppError> {
        Ok(self.branch_repo().list_active(self.store_id).await?)
    }

    /// Creates or updates a branch in the local catalog.
    pub async fn upsert_branch(&self, branch: Branch) -> Result<Branch, AppError> {
        self.branch_repo().upsert(&branch).await?;
        Ok(branch)
    }

    /// Soft-deletes a branch from the local catalog.
    pub async fn delete_branch(&self, branch_id: Uuid) -> Result<bool, AppError> {
        Ok(self
            .branch_repo()
            .soft_delete(self.store_id, branch_id)
            .await?)
    }

    /// Lists the PLU keys selected for a branch-specific catalog.
    pub async fn list_branch_plu_keys(&self, branch_id: Uuid) -> Result<Vec<PluKey>, AppError> {
        Ok(self.branch_repo().list_plu_keys(branch_id).await?)
    }

    /// Associates the provided PLU keys with a branch, replacing its current key selection.
    pub async fn set_branch_plu_keys(
        &self,
        branch_id: Uuid,
        keys: Vec<PluKey>,
    ) -> Result<usize, AppError> {
        Ok(self.branch_repo().set_plu_keys(branch_id, &keys).await?)
    }

    /// Lists branch-specific price overrides, or all overrides when no branch is specified.
    pub async fn list_branch_plu_prices(
        &self,
        branch_id: Option<Uuid>,
    ) -> Result<Vec<BranchPluPrice>, AppError> {
        let repo = self.branch_repo();
        match branch_id {
            Some(bid) => Ok(repo.list_plu_prices(bid).await?),
            None => Ok(repo.list_all_plu_prices(self.store_id).await?),
        }
    }

    /// Adds or updates the branch-specific prices used when building that branch's scale catalog.
    pub async fn set_branch_plu_price(
        &self,
        branch_id: Uuid,
        key: PluKey,
        price_1: MoneyCents,
        price_2: MoneyCents,
        price_3: MoneyCents,
    ) -> Result<BranchPluPrice, AppError> {
        let record = BranchPluPrice {
            branch_id,
            key,
            price_1,
            price_2,
            price_3,
            updated_at: Utc::now(),
        };
        self.branch_repo().upsert_plu_price(&record).await?;
        Ok(record)
    }

    /// Removes an override so the branch uses the PLU's global catalog prices again.
    pub async fn delete_branch_plu_price(
        &self,
        branch_id: Uuid,
        key: PluKey,
    ) -> Result<bool, AppError> {
        Ok(self.branch_repo().delete_plu_price(branch_id, key).await?)
    }

    /// Lists the persisted sync hashes and last-synced prices for active scales.
    pub async fn list_scale_plu_sync_states(&self) -> Result<Vec<ScalePluSyncState>, AppError> {
        self.sync.list_scale_plu_sync_states(self.store_id).await
    }
}
