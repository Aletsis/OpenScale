use std::net::SocketAddr;
use std::time::Duration;

use async_trait::async_trait;
use openscale_domain::{Scale, ScaleFamily};

use crate::error::DriverError;
use crate::events::DiscoveredScale;
use crate::service_port::ScaleServiceSession;
use crate::trait_def::ScaleDriver;

/// Hexagonal output port for instantiating protocol-specific drivers, service sessions,
/// and running multi-family LAN discovery without coupling `openscale-app` to concrete drivers.
#[async_trait]
pub trait ScaleDriverFactory: Send + Sync {
    /// Instantiates an unbound driver configured for the given registered scale.
    ///
    /// `io_timeout` is the maximum duration allowed for individual I/O
    /// operations performed by the returned driver.
    fn create_driver(&self, scale: &Scale, io_timeout: Duration) -> Box<dyn ScaleDriver>;

    /// Instantiates an unbound driver for a direct `(family, host, port)` endpoint.
    fn create_driver_for_endpoint(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
        io_timeout: Duration,
    ) -> Box<dyn ScaleDriver>;

    /// Opens a service-port session (e.g. XS `28822`) for diagnostics, live weight, LCD, and `#748`.
    async fn connect_service_port(
        &self,
        _host: &str,
        _port: Option<u16>,
        _timeout: Duration,
    ) -> Result<Box<dyn ScaleServiceSession>, DriverError> {
        Err(DriverError::Unsupported("connect_service_port"))
    }

    /// Discovers scales reachable on the LAN across all supported protocol families.
    ///
    /// The extra target lists let callers include known endpoints in addition
    /// to each protocol's normal discovery mechanism.
    async fn discover_scales(
        &self,
        timeout: Duration,
        extra_xs_targets: &[SocketAddr],
        extra_xti_targets: &[SocketAddr],
    ) -> Result<Vec<DiscoveredScale>, DriverError>;
}
