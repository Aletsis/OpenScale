use std::net::SocketAddr;
use std::time::Duration;

use async_trait::async_trait;
use openscale_domain::Scale;

use crate::error::DriverError;
use crate::events::DiscoveredScale;
use crate::trait_def::ScaleDriver;

/// Hexagonal output port for instantiating protocol-specific drivers and running
/// multi-family LAN discovery without coupling `openscale-app` to concrete drivers.
#[async_trait]
pub trait ScaleDriverFactory: Send + Sync {
    /// Instantiates an unbound driver configured for the given registered scale.
    fn create_driver(&self, scale: &Scale, io_timeout: Duration) -> Box<dyn ScaleDriver>;

    /// Discovers scales reachable on the LAN across all supported protocol families.
    async fn discover_scales(
        &self,
        timeout: Duration,
        extra_xs_targets: &[SocketAddr],
        extra_xti_targets: &[SocketAddr],
    ) -> Result<Vec<DiscoveredScale>, DriverError>;
}
