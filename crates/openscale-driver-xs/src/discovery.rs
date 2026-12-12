use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use openscale_domain::ScaleFamily;
use openscale_driver::discovery::discover_udp_scales;
use openscale_driver::{DiscoveredScale, DriverError};

use crate::protocol::{XS_DATA_PORT, XS_DISCOVERY_PORT, XS_SERVICE_PORT};

pub const XS_ENQ_PAYLOAD: &[u8] = b":AVERYBERKELENQ:";

/// Parses the 112-byte ASCII discovery reply from an XS / M-Series scale:
/// `Hello from X LPC1833 [ Xs Series ABR30-000403 APP. v4.1.7.0 ]  Scale Port = 25000  (192.168.9.113)  {ASSET_ID}`
pub fn parse_discovery_response(text: &str, fallback_ip: IpAddr) -> Option<DiscoveredScale> {
    if !text.contains("Hello from") {
        return None;
    }

    let bracket_content = text
        .split_once('[')
        .and_then(|(_, rest)| rest.split_once(']'))
        .map(|(inner, _)| inner.trim());

    let (model, firmware_version) = match bracket_content {
        Some(inner) => {
            if let Some((left, right)) = inner.split_once("APP.") {
                (
                    Some(left.trim().to_string()),
                    Some(format!("APP.{}", right.trim_end())),
                )
            } else {
                (Some(inner.to_string()), None)
            }
        }
        None => (None, None),
    };

    let ip_address = text
        .split_once('(')
        .and_then(|(_, rest)| rest.split_once(')'))
        .map(|(ip, _)| ip.trim().to_string())
        .filter(|ip| ip.parse::<IpAddr>().is_ok())
        .unwrap_or_else(|| fallback_ip.to_string());

    Some(DiscoveredScale {
        family: ScaleFamily::AveryBerkelXs,
        ip_address,
        data_port: XS_DATA_PORT,
        service_port: Some(XS_SERVICE_PORT),
        model,
        serial_number: None,
        mac_address: None,
        firmware_version,
    })
}

/// Discovers XS / M-Series scales on the LAN via UDP port 23452
/// (per-interface limited + directed broadcast, retry wave, and optional unicast targets).
pub async fn discover_xs_scales(
    timeout: Duration,
    extra_targets: &[SocketAddr],
) -> Result<Vec<DiscoveredScale>, DriverError> {
    discover_udp_scales(
        XS_DISCOVERY_PORT,
        XS_ENQ_PAYLOAD,
        timeout,
        extra_targets,
        |bytes, peer_ip| {
            let text = String::from_utf8_lossy(bytes);
            parse_discovery_response(&text, peer_ip)
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use std::net::Ipv4Addr;

    use super::*;

    #[test]
    fn parses_real_xs200_udp_response() {
        let raw = "Hello from X LPC1833 [ Xs Series ABR30-000403 APP. v4.1.7.0 ]  Scale Port = 25000  (192.168.9.113)  {ASSET_ID}";
        let parsed = parse_discovery_response(raw, IpAddr::V4(Ipv4Addr::new(192, 168, 9, 113)))
            .expect("should parse real XS response");

        assert_eq!(parsed.family, ScaleFamily::AveryBerkelXs);
        assert_eq!(parsed.ip_address, "192.168.9.113");
        assert_eq!(parsed.data_port, 3001);
        assert_eq!(parsed.service_port, Some(28822));
        assert_eq!(parsed.model.as_deref(), Some("Xs Series ABR30-000403"));
        assert_eq!(parsed.firmware_version.as_deref(), Some("APP. v4.1.7.0"));
    }

    #[test]
    fn ignores_non_xs_packets() {
        assert!(
            parse_discovery_response("random packet", IpAddr::V4(Ipv4Addr::LOCALHOST)).is_none()
        );
    }
}
