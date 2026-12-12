use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use openscale_domain::ScaleFamily;
use openscale_driver::discovery::discover_udp_scales;
use openscale_driver::{DiscoveredScale, DriverError};

use crate::protocol::{XTI_DATA_PORT, XTI_DISCOVERY_PORT, parse_xml_fields};

pub const XTI_ENQ_PAYLOAD: &[u8] = b":AVERYBERKELXTRAENQ:";

/// Parses the XML UDP discovery response from an XTi / XTRA scale.
pub fn parse_xti_discovery_xml(xml: &str, fallback_ip: IpAddr) -> Option<DiscoveredScale> {
    if !xml.contains("<Field") {
        return None;
    }
    let fields = parse_xml_fields(xml);
    if fields.is_empty() {
        return None;
    }

    let ip_address = fields
        .get("IPAddress")
        .filter(|s| !s.is_empty())
        .cloned()
        .unwrap_or_else(|| fallback_ip.to_string());

    let data_port = fields
        .get("HostPort")
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(XTI_DATA_PORT);

    Some(DiscoveredScale {
        family: ScaleFamily::AveryBerkelXti,
        ip_address,
        data_port,
        service_port: None,
        model: fields.get("ModelNumber").cloned(),
        serial_number: fields.get("SerialNumber").cloned(),
        mac_address: fields.get("MACAddress").cloned(),
        firmware_version: fields.get("ScaleVersion").cloned(),
    })
}

/// Discovers XTi / XTRA scales on the LAN via UDP port 23453
/// (per-interface limited + directed broadcast, retry wave, and optional unicast targets).
pub async fn discover_xti_scales(
    timeout: Duration,
    extra_targets: &[SocketAddr],
) -> Result<Vec<DiscoveredScale>, DriverError> {
    discover_udp_scales(
        XTI_DISCOVERY_PORT,
        XTI_ENQ_PAYLOAD,
        timeout,
        extra_targets,
        |bytes, peer_ip| {
            let xml = String::from_utf8_lossy(bytes);
            parse_xti_discovery_xml(&xml, peer_ip)
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use std::net::Ipv4Addr;

    use super::*;

    #[test]
    fn parses_xti_xml_udp_reply() {
        let xml = r#"<Response>
            <Field name="ScaleType">XT</Field>
            <Field name="ModelNumber">XTi400</Field>
            <Field name="SerialNumber">12345678</Field>
            <Field name="IPAddress">192.168.9.120</Field>
            <Field name="MACAddress">00:E0:8A:11:22:33</Field>
            <Field name="HostPort">3002</Field>
            <Field name="ScaleVersion">5.3.0.0</Field>
        </Response>"#;

        let parsed = parse_xti_discovery_xml(xml, IpAddr::V4(Ipv4Addr::LOCALHOST)).unwrap();
        assert_eq!(parsed.family, ScaleFamily::AveryBerkelXti);
        assert_eq!(parsed.ip_address, "192.168.9.120");
        assert_eq!(parsed.data_port, 3002);
        assert_eq!(parsed.model.as_deref(), Some("XTi400"));
        assert_eq!(parsed.serial_number.as_deref(), Some("12345678"));
        assert_eq!(parsed.mac_address.as_deref(), Some("00:E0:8A:11:22:33"));
    }
}
