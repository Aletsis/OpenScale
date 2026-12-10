use std::net::SocketAddr;
use std::time::Duration;

use async_trait::async_trait;
use openscale_domain::{Scale, ScaleFamily};
use openscale_driver::{
    DiscoveredScale, DriverError, ScaleDriver, ScaleDriverFactory, ScaleServiceSession,
};
use openscale_driver_xs::{XsDriver, XsDriverConfig, XsServiceClient, discover_xs_scales};
use openscale_driver_xti::{XtiDriver, XtiDriverConfig, discover_xti_scales};
use openscale_storage::DEFAULT_LOCAL_STORE_ID;
use tokio::task::JoinSet;

/// Concrete driver factory wired at the desktop composition root for Avery Berkel XS and XTi.
#[derive(Debug, Default, Clone, Copy)]
pub struct HardwareDriverFactory;

#[async_trait]
impl ScaleDriverFactory for HardwareDriverFactory {
    fn create_driver(&self, scale: &Scale, io_timeout: Duration) -> Box<dyn ScaleDriver> {
        match scale.family {
            ScaleFamily::AveryBerkelXs => {
                let mut cfg = XsDriverConfig::new(&scale.ip_address, scale.meta.store_id);
                cfg.port = scale.data_port;
                cfg.io_timeout = io_timeout;
                Box::new(XsDriver::new(cfg))
            }
            ScaleFamily::AveryBerkelXti => {
                let mut cfg = XtiDriverConfig::new(&scale.ip_address, scale.meta.store_id);
                cfg.port = scale.data_port;
                cfg.io_timeout = io_timeout;
                Box::new(XtiDriver::new(cfg))
            }
        }
    }

    fn create_driver_for_endpoint(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
        io_timeout: Duration,
    ) -> Box<dyn ScaleDriver> {
        match family {
            ScaleFamily::AveryBerkelXs => {
                let mut cfg = XsDriverConfig::new(host, DEFAULT_LOCAL_STORE_ID);
                if let Some(p) = port {
                    cfg.port = p;
                }
                cfg.io_timeout = io_timeout;
                Box::new(XsDriver::new(cfg))
            }
            ScaleFamily::AveryBerkelXti => {
                let mut cfg = XtiDriverConfig::new(host, DEFAULT_LOCAL_STORE_ID);
                if let Some(p) = port {
                    cfg.port = p;
                }
                cfg.io_timeout = io_timeout;
                Box::new(XtiDriver::new(cfg))
            }
        }
    }

    async fn connect_service_port(
        &self,
        host: &str,
        port: Option<u16>,
        timeout: Duration,
    ) -> Result<Box<dyn ScaleServiceSession>, DriverError> {
        let client = XsServiceClient::connect(host, port, timeout).await?;
        Ok(Box::new(client))
    }

    async fn discover_scales(
        &self,
        timeout: Duration,
        extra_xs_targets: &[SocketAddr],
        extra_xti_targets: &[SocketAddr],
    ) -> Result<Vec<DiscoveredScale>, DriverError> {
        let (xs_res, xti_res) = tokio::join!(
            discover_xs_scales(timeout, extra_xs_targets),
            discover_xti_scales(timeout, extra_xti_targets),
        );

        let mut found = Vec::new();
        if let Ok(xs) = xs_res {
            found.extend(xs);
        }
        if let Ok(xti) = xti_res {
            found.extend(xti);
        }

        // Concurrently enrich XS scales missing serial_number via a short TCP 3001 handshake.
        let mut join_set = JoinSet::new();
        for (idx, item) in found.iter().enumerate() {
            if item.family == ScaleFamily::AveryBerkelXs && item.serial_number.is_none() {
                let ip = item.ip_address.clone();
                let port = item.data_port;
                join_set.spawn(async move {
                    let mut cfg = XsDriverConfig::new(ip, DEFAULT_LOCAL_STORE_ID);
                    cfg.port = port;
                    cfg.io_timeout = Duration::from_millis(1500);
                    let mut driver = XsDriver::new(cfg);
                    let info = driver.connect().await.ok();
                    let _ = driver.disconnect().await;
                    (idx, info)
                });
            }
        }

        while let Some(joined) = join_set.join_next().await {
            if let Ok((idx, Some(info))) = joined
                && let Some(item) = found.get_mut(idx)
            {
                if info
                    .serial_number
                    .as_deref()
                    .is_some_and(|s| !s.trim().is_empty())
                {
                    item.serial_number = info.serial_number;
                }
                if info
                    .mac_address
                    .as_deref()
                    .is_some_and(|s| !s.trim().is_empty())
                {
                    item.mac_address = info.mac_address;
                }
                if !info.model.trim().is_empty() {
                    item.model = Some(info.model);
                }
                if !info.firmware_version.trim().is_empty() {
                    item.firmware_version = Some(info.firmware_version);
                }
            }
        }

        found.sort_by(|a, b| a.ip_address.cmp(&b.ip_address));
        Ok(found)
    }
}
