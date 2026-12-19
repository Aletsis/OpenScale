use std::collections::HashSet;
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use chrono::Utc;
use openscale_domain::{Permission, Scale, ScaleFamily};
use openscale_driver::discovery::{DEFAULT_XS_DISCOVERY_PORT, DEFAULT_XTI_DISCOVERY_PORT};
use openscale_driver::{DiscoveredScale, DriverError};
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

const DEFAULT_XS_SERVICE_PORT: u16 = 28822;
const DEFAULT_XTI_DATA_PORT: u16 = 3002;

/// Builds deduplicated unicast UDP discovery targets from the registered scale inventory
/// so scales on routed subnets (outside the local L2 broadcast domain) are still probed.
fn registered_discovery_targets(registered: &[Scale]) -> (Vec<SocketAddr>, Vec<SocketAddr>) {
    let mut xs_targets = Vec::new();
    let mut xti_targets = Vec::new();
    let mut seen_xs = HashSet::new();
    let mut seen_xti = HashSet::new();

    for scale in registered {
        let Ok(ip) = scale.ip_address.trim().parse::<IpAddr>() else {
            continue;
        };
        match scale.family {
            ScaleFamily::AveryBerkelXs => {
                let target = SocketAddr::new(ip, DEFAULT_XS_DISCOVERY_PORT);
                if seen_xs.insert(target) {
                    xs_targets.push(target);
                }
            }
            ScaleFamily::AveryBerkelXti => {
                let target = SocketAddr::new(ip, DEFAULT_XTI_DISCOVERY_PORT);
                if seen_xti.insert(target) {
                    xti_targets.push(target);
                }
            }
        }
    }

    (xs_targets, xti_targets)
}

impl OpenScaleApp {
    /// Discovers network-visible scales without comparing them to the registered inventory.
    pub async fn discover_scales(
        &self,
        timeout: Duration,
    ) -> Result<Vec<DiscoveredScale>, AppError> {
        self.authorize(Permission::ViewScales)?;
        let registered = self.list_scales().await?;
        let (extra_xs, extra_xti) = registered_discovery_targets(&registered);
        Ok(self
            .scales
            .driver_factory()
            .discover_scales(timeout, &extra_xs, &extra_xti)
            .await?)
    }

    /// Discovers network-visible scales and classifies each against the registered inventory.
    pub async fn discover_scales_with_identity(
        &self,
        timeout: Duration,
    ) -> Result<Vec<DiscoveredScaleMatch>, AppError> {
        self.authorize(Permission::ViewScales)?;
        let registered = self.list_scales().await?;
        let (extra_xs, extra_xti) = registered_discovery_targets(&registered);
        let found = self
            .scales
            .driver_factory()
            .discover_scales(timeout, &extra_xs, &extra_xti)
            .await?;
        Ok(classify_discovered_scales(&found, &registered))
    }

    /// Probes a single `ip_address:data_port` endpoint to verify that an Avery Berkel scale
    /// responds there and retrieves its full hardware metadata (family, model, serial, MAC, firmware).
    ///
    /// Returns `Ok(Some(discovered))` when a scale responds, `Ok(None)` when no scale could be
    /// reached or identified at the given `IP:Port`, or `Err(AppError::Validation(..))` when the
    /// supplied IP address or port is malformed.
    pub async fn probe_scale(
        &self,
        ip_address: &str,
        data_port: u16,
        timeout: Duration,
    ) -> Result<Option<DiscoveredScale>, AppError> {
        self.authorize(Permission::ViewScales)?;
        let trimmed_ip = ip_address.trim();
        let parsed_ip = trimmed_ip
            .parse::<IpAddr>()
            .map_err(|_| AppError::Validation(format!("Invalid IP address: '{trimmed_ip}'")))?;
        if data_port == 0 {
            return Err(AppError::Validation(
                "Port must be between 1 and 65535".to_string(),
            ));
        }

        let ip_str = parsed_ip.to_string();
        let families = if data_port == DEFAULT_XTI_DATA_PORT {
            [ScaleFamily::AveryBerkelXti, ScaleFamily::AveryBerkelXs]
        } else {
            [ScaleFamily::AveryBerkelXs, ScaleFamily::AveryBerkelXti]
        };

        for family in families {
            let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
                family,
                &ip_str,
                Some(data_port),
                timeout,
            );
            match driver.connect().await {
                Ok(info) => {
                    let _ = driver.disconnect().await;
                    let resolved_family = info.family;
                    let service_port = match resolved_family {
                        ScaleFamily::AveryBerkelXs => Some(DEFAULT_XS_SERVICE_PORT),
                        ScaleFamily::AveryBerkelXti => None,
                    };
                    return Ok(Some(DiscoveredScale {
                        family: resolved_family,
                        ip_address: ip_str,
                        data_port,
                        service_port,
                        model: (!info.model.trim().is_empty()).then_some(info.model),
                        serial_number: info.serial_number.filter(|s| !s.trim().is_empty()),
                        mac_address: info.mac_address.filter(|s| !s.trim().is_empty()),
                        firmware_version: (!info.firmware_version.trim().is_empty())
                            .then_some(info.firmware_version),
                    }));
                }
                Err(DriverError::ConnectionFailed(reason)) => {
                    tracing::debug!(
                        ip = %ip_str,
                        port = data_port,
                        ?family,
                        reason = %reason,
                        "probe_scale TCP connection failed; aborting remaining protocol probes"
                    );
                    return Ok(None);
                }
                Err(err) => {
                    tracing::debug!(
                        ip = %ip_str,
                        port = data_port,
                        ?family,
                        error = %err,
                        "probe_scale attempt failed"
                    );
                }
            }
        }

        Ok(None)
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

        // Atomic: a half-applied swap would leave both scales pointing at the same address.
        let mut unit = self.db.begin_unit_of_work().await?;
        unit.upsert_scale(&a).await?;
        unit.upsert_scale(&b).await?;
        unit.commit().await?;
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
        let previous = self.scale_repo().get_by_id(self.store_id, scale.id).await?;
        self.scale_repo().upsert(&scale).await?;
        // It may be another device, so its departments are compared before sending anything.
        if previous.is_none_or(|p| {
            p.family != scale.family || p.ip_address.trim() != scale.ip_address.trim()
        }) {
            self.sync.set_review_pending(scale.id, true).await?;
        }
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

#[cfg(test)]
mod tests {
    use std::net::{IpAddr, Ipv4Addr, SocketAddr};

    use openscale_domain::types::new_id;
    use openscale_domain::{Scale, ScaleFamily, ScaleStatus, SyncMetadata};

    use super::*;

    fn make_scale(name: &str, ip: &str, family: ScaleFamily) -> Scale {
        Scale {
            id: new_id(),
            branch_id: None,
            department_id: None,
            group_id: None,
            name: name.to_string(),
            family,
            ip_address: ip.to_string(),
            data_port: 3001,
            service_port: None,
            serial_number: None,
            model: None,
            firmware_version: None,
            protocol_version: None,
            mac_address: None,
            status: ScaleStatus::Online,
            last_seen_at: None,
            meta: SyncMetadata::new(new_id()),
        }
    }

    #[test]
    fn builds_deduplicated_unicast_targets_per_family() {
        let scales = vec![
            make_scale("XS-1", "10.10.20.11", ScaleFamily::AveryBerkelXs),
            make_scale("XS-dup", " 10.10.20.11 ", ScaleFamily::AveryBerkelXs),
            make_scale("XTi-1", "10.10.30.25", ScaleFamily::AveryBerkelXti),
            make_scale("Invalid", "not-an-ip", ScaleFamily::AveryBerkelXs),
        ];

        let (xs, xti) = registered_discovery_targets(&scales);
        assert_eq!(
            xs,
            vec![SocketAddr::new(
                IpAddr::V4(Ipv4Addr::new(10, 10, 20, 11)),
                DEFAULT_XS_DISCOVERY_PORT
            )]
        );
        assert_eq!(
            xti,
            vec![SocketAddr::new(
                IpAddr::V4(Ipv4Addr::new(10, 10, 30, 25)),
                DEFAULT_XTI_DISCOVERY_PORT
            )]
        );
    }
}
