use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use openscale_domain::ScaleFamily;
use openscale_driver::discovery::discover_udp_scales;
use openscale_driver::{DiscoveredScale, DriverError};

use crate::protocol::{XTI_DATA_PORT, XTI_DISCOVERY_PORT, parse_xml_fields};

pub const XTI_ENQ_PAYLOAD: &[u8] = b":AVERYBERKELXTRAENQ:";

fn is_field_inactive(xml: &str, field_name: &str) -> bool {
    let needle = format!(r#"name="{field_name}""#);
    let Some(pos) = xml.find(&needle) else {
        return false;
    };
    let rest = &xml[pos..];
    let Some(end) = rest.find('>') else {
        return false;
    };
    let attrs = &rest[..end];
    attrs.contains(r#"active="No""#) || attrs.contains(r#"active='No'"#)
}

/// Parses the XML UDP discovery response from an XTi / XTRA scale.
pub fn parse_xti_discovery_xml(xml: &str, fallback_ip: IpAddr) -> Option<DiscoveredScale> {
    if !xml.contains("<Field") {
        return None;
    }
    let fields = parse_xml_fields(xml);
    if fields.is_empty() {
        return None;
    }

    let wired_ip = fields
        .get("IPAddress")
        .filter(|s| !s.is_empty())
        .filter(|_| !is_field_inactive(xml, "IPAddress"))
        .cloned();
    let wireless_ip = fields
        .get("WirelessIPAddress")
        .filter(|s| !s.is_empty())
        .cloned();

    let ip_address = if !fallback_ip.is_loopback() && !fallback_ip.is_unspecified() {
        fallback_ip.to_string()
    } else {
        wired_ip
            .or_else(|| wireless_ip.clone())
            .or_else(|| fields.get("IPAddress").filter(|s| !s.is_empty()).cloned())
            .unwrap_or_else(|| fallback_ip.to_string())
    };

    let mac_address = if wireless_ip.as_deref() == Some(ip_address.as_str()) {
        fields
            .get("WirelessMACAddress")
            .filter(|s| !s.is_empty())
            .cloned()
            .or_else(|| fields.get("MACAddress").cloned())
    } else {
        fields.get("MACAddress").cloned()
    };

    let model_prefix = fields
        .get("Model")
        .or_else(|| fields.get("ScaleType"))
        .map(String::as_str)
        .filter(|s| !s.is_empty());
    let model = match (model_prefix, fields.get("ModelNumber").map(String::as_str)) {
        (Some(prefix), Some(num))
            if !num.is_empty() && num.chars().all(|c| c.is_ascii_digit()) =>
        {
            Some(format!("{prefix}{num}"))
        }
        (_, Some(m)) if !m.is_empty() => Some(m.to_string()),
        (Some(prefix), _) => Some(prefix.to_string()),
        _ => None,
    };

    let data_port = fields
        .get("HostPort")
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(XTI_DATA_PORT);

    Some(DiscoveredScale {
        family: ScaleFamily::AveryBerkelXti,
        ip_address,
        data_port,
        service_port: None,
        model,
        serial_number: fields.get("SerialNumber").cloned(),
        mac_address,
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

    #[test]
    fn prefers_peer_and_wireless_ip_when_wired_ethernet_is_inactive() {
        let xml = r#"<Response>
            <Field name="ScaleType">XT</Field>
            <Field name="ModelNumber">200</Field>
            <Field name="Model">XTi</Field>
            <Field name="SerialNumber">23290161</Field>
            <Field name="ScaleVersion">5.1.4.270</Field>
            <Field name="IPAddress" active="No"  >192.168.0.1</Field>
            <Field name="MACAddress">00:10:F3:6C:82:72</Field>
            <Field name="WirelessPresent">Yes</Field>
            <Field name="WirelessIPAddress">192.168.10.115</Field>
            <Field name="WirelessMACAddress">3C:78:95:94:C0:26</Field>
            <Field name="HostPort">3002</Field>
        </Response>"#;

        let parsed = parse_xti_discovery_xml(xml, IpAddr::V4(Ipv4Addr::new(192, 168, 10, 115)))
            .unwrap();
        assert_eq!(parsed.ip_address, "192.168.10.115");
        assert_eq!(parsed.mac_address.as_deref(), Some("3C:78:95:94:C0:26"));
        assert_eq!(parsed.model.as_deref(), Some("XTi200"));

        // Even with loopback fallback (unit test), inactive wired IP falls back to WirelessIPAddress
        let parsed_local = parse_xti_discovery_xml(xml, IpAddr::V4(Ipv4Addr::LOCALHOST)).unwrap();
        assert_eq!(parsed_local.ip_address, "192.168.10.115");
        assert_eq!(
            parsed_local.mac_address.as_deref(),
            Some("3C:78:95:94:C0:26")
        );
    }
}
