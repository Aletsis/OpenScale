use chrono::Utc;
use openscale_domain::{Branch, BranchPluPrice, MoneyCents, Permission, PluKey, ScalePluSyncState};
use serde_json::json;
use uuid::Uuid;

use super::OpenScaleApp;
use crate::error::AppError;

impl OpenScaleApp {
    /// Lists active branches belonging to this app's store.
    pub async fn list_branches(&self) -> Result<Vec<Branch>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self.branch_repo().list_active(self.store_id).await?)
    }

    /// Creates or updates a branch in the local catalog.
    pub async fn upsert_branch(&self, branch: Branch) -> Result<Branch, AppError> {
        self.authorize(Permission::ManageScales)?;
        self.branch_repo().upsert(&branch).await?;
        self.record_audit(
            "upsert_branch",
            "branch",
            Some(branch.id.to_string()),
            Some(json!({ "name": branch.name })),
        )
        .await;
        Ok(branch)
    }

    /// Soft-deletes a branch from the local catalog.
    pub async fn delete_branch(&self, branch_id: Uuid) -> Result<bool, AppError> {
        self.authorize(Permission::ManageScales)?;
        let deleted = self
            .branch_repo()
            .soft_delete(self.store_id, branch_id)
            .await?;
        if deleted {
            self.record_audit("delete_branch", "branch", Some(branch_id.to_string()), None)
                .await;
        }
        Ok(deleted)
    }

    /// Lists the PLU keys selected for a branch-specific catalog.
    pub async fn list_branch_plu_keys(&self, branch_id: Uuid) -> Result<Vec<PluKey>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        Ok(self.branch_repo().list_plu_keys(branch_id).await?)
    }

    /// Associates the provided PLU keys with a branch, replacing its current key selection.
    pub async fn set_branch_plu_keys(
        &self,
        branch_id: Uuid,
        keys: Vec<PluKey>,
    ) -> Result<usize, AppError> {
        self.authorize(Permission::EditPlu)?;
        let count = self.branch_repo().set_plu_keys(branch_id, &keys).await?;
        self.record_audit(
            "set_branch_plu_keys",
            "branch",
            Some(branch_id.to_string()),
            Some(json!({ "count": count })),
        )
        .await;
        Ok(count)
    }

    /// Lists branch-specific price overrides, or all overrides when no branch is specified.
    pub async fn list_branch_plu_prices(
        &self,
        branch_id: Option<Uuid>,
    ) -> Result<Vec<BranchPluPrice>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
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
        self.authorize(Permission::ChangePrice)?;
        let record = BranchPluPrice {
            branch_id,
            key,
            price_1,
            price_2,
            price_3,
            updated_at: Utc::now(),
        };
        self.branch_repo().upsert_plu_price(&record).await?;
        self.record_audit(
            "set_branch_plu_price",
            "branch_plu",
            Some(format!("{branch_id}:{}:{}", key.did, key.plu)),
            Some(json!({
                "price_1": price_1.0,
                "price_2": price_2.0,
                "price_3": price_3.0,
            })),
        )
        .await;
        Ok(record)
    }

    /// Removes an override so the branch uses the PLU's global catalog prices again.
    pub async fn delete_branch_plu_price(
        &self,
        branch_id: Uuid,
        key: PluKey,
    ) -> Result<bool, AppError> {
        self.authorize(Permission::ChangePrice)?;
        let deleted = self.branch_repo().delete_plu_price(branch_id, key).await?;
        if deleted {
            self.record_audit(
                "delete_branch_plu_price",
                "branch_plu",
                Some(format!("{branch_id}:{}:{}", key.did, key.plu)),
                None,
            )
            .await;
        }
        Ok(deleted)
    }

    /// Lists the persisted sync hashes and last-synced prices for active scales.
    pub async fn list_scale_plu_sync_states(&self) -> Result<Vec<ScalePluSyncState>, AppError> {
        self.authorize(Permission::ViewCatalog)?;
        self.sync.list_scale_plu_sync_states(self.store_id).await
    }
}
