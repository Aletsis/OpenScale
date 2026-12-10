use std::time::Duration;

use chrono::Utc;
use openscale_domain::{Permission, Scale};
use openscale_driver::DiscoveredScale;
use serde_json::json;
use uuid::Uuid;

use super::OpenScaleApp;
use crate::error::AppError;
use crate::health_monitor::{
    ScaleHealthCheckResult, check_all_scales_health as check_all_scales_health_impl,
    check_scale_health as check_scale_health_impl,
    start_health_monitor as start_health_monitor_impl,
};
use crate::identity::{DiscoveredScaleMatch, classify_discovered_scales};

impl OpenScaleApp {
    /// Discovers network-visible scales without comparing them to the registered inventory.
    pub async fn discover_scales(
        &self,
        timeout: Duration,
    ) -> Result<Vec<DiscoveredScale>, AppError> {
        self.authorize(Permission::ViewScales)?;
        Ok(self
            .scales
            .driver_factory()
            .discover_scales(timeout, &[], &[])
            .await?)
    }

    /// Discovers network-visible scales and classifies each against the registered inventory.
    pub async fn discover_scales_with_identity(
        &self,
        timeout: Duration,
    ) -> Result<Vec<DiscoveredScaleMatch>, AppError> {
        self.authorize(Permission::ViewScales)?;
        let found = self
            .scales
            .driver_factory()
            .discover_scales(timeout, &[], &[])
            .await?;
        let registered = self.list_scales().await?;
        Ok(classify_discovered_scales(&found, &registered))
    }

    /// Updates a scale's IP address (e.g. after DHCP change) while preserving its ID,
    /// history, and `scale_plu_checksums`, and restarts its TCP actor.
    pub async fn reassign_scale_ip(
        &self,
        scale_id: Uuid,
        new_ip: String,
    ) -> Result<Scale, AppError> {
        self.authorize(Permission::ManageScales)?;
        let mut scale = self
            .scale_repo()
            .get_by_id(self.store_id, scale_id)
            .await?
            .ok_or(AppError::ScaleNotRegistered(scale_id))?;
        let previous_ip = scale.ip_address.clone();
        scale.ip_address = new_ip.trim().to_string();
        scale.meta.updated_at = Utc::now();
        self.scale_repo().upsert(&scale).await?;
        self.scales.register_scale(&scale).await;
        self.record_audit(
            "reassign_scale_ip",
            "scale",
            Some(scale.id.to_string()),
            Some(json!({ "previous_ip": previous_ip, "new_ip": scale.ip_address })),
        )
        .await;
        Ok(scale)
    }

    /// Swaps two registered scales' IP addresses and restarts both scale actors.
    pub async fn swap_scale_ips(
        &self,
        scale_a_id: Uuid,
        scale_b_id: Uuid,
    ) -> Result<(Scale, Scale), AppError> {
        self.authorize(Permission::ManageScales)?;
        let mut a = self
            .scale_repo()
            .get_by_id(self.store_id, scale_a_id)
            .await?
            .ok_or(AppError::ScaleNotRegistered(scale_a_id))?;
        let mut b = self
            .scale_repo()
            .get_by_id(self.store_id, scale_b_id)
            .await?
            .ok_or(AppError::ScaleNotRegistered(scale_b_id))?;

        std::mem::swap(&mut a.ip_address, &mut b.ip_address);
        let now = Utc::now();
        a.meta.updated_at = now;
        b.meta.updated_at = now;

        self.scale_repo().upsert(&a).await?;
        self.scale_repo().upsert(&b).await?;
        self.scales.register_scale(&a).await;
        self.scales.register_scale(&b).await;
        self.record_audit(
            "swap_scale_ips",
            "scale",
            Some(format!("{scale_a_id}:{scale_b_id}")),
            Some(json!({
                "scale_a_id": scale_a_id.to_string(),
                "scale_a_ip": a.ip_address,
                "scale_b_id": scale_b_id.to_string(),
                "scale_b_ip": b.ip_address,
            })),
        )
        .await;
        Ok((a, b))
    }

    /// Lists active scales for this app's store.
    pub async fn list_scales(&self) -> Result<Vec<Scale>, AppError> {
        self.authorize(Permission::ViewScales)?;
        Ok(self.scale_repo().list_active(self.store_id).await?)
    }

    /// Persists a scale and registers or refreshes its serialized driver actor.
    pub async fn upsert_scale(&self, scale: Scale) -> Result<Scale, AppError> {
        self.authorize(Permission::ManageScales)?;
        self.scale_repo().upsert(&scale).await?;
        self.scales.register_scale(&scale).await;
        self.record_audit(
            "upsert_scale",
            "scale",
            Some(scale.id.to_string()),
            Some(json!({
                "name": scale.name,
                "ip_address": scale.ip_address,
                "family": format!("{:?}", scale.family),
            })),
        )
        .await;
        Ok(scale)
    }

    /// Soft-deletes a scale and unregisters its actor when deletion succeeds.
    pub async fn delete_scale(&self, scale_id: Uuid) -> Result<bool, AppError> {
        self.authorize(Permission::ManageScales)?;
        let deleted = self
            .scale_repo()
            .soft_delete(self.store_id, scale_id)
            .await?;
        if deleted {
            self.scales.unregister(scale_id).await;
            self.record_audit("delete_scale", "scale", Some(scale_id.to_string()), None)
                .await;
        }
        Ok(deleted)
    }

    /// Checks and persists connectivity and physical identity for one scale.
    pub async fn check_scale_health(
        &self,
        scale_id: Uuid,
    ) -> Result<ScaleHealthCheckResult, AppError> {
        self.authorize(Permission::ViewScales)?;
        check_scale_health_impl(self, scale_id).await
    }

    /// Checks the health of every active registered scale concurrently.
    pub async fn check_all_scales_health(&self) -> Result<Vec<ScaleHealthCheckResult>, AppError> {
        self.authorize(Permission::ViewScales)?;
        check_all_scales_health_impl(self).await
    }

    /// Starts a periodic background task that checks connectivity for every registered scale.
    pub fn start_health_monitor(&self, interval: Duration) -> tokio::task::JoinHandle<()> {
        start_health_monitor_impl(self.clone(), interval)
    }
}
