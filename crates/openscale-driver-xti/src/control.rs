//! XTi control & maintenance commands over `XtraDataPort` (TCP 3002):
//! - `DT:READONE` / `DT:WRITE` (real-time clock)
//! - `REB:WRITE` (remote reboot)
//! - `ASSET:READONE` (hardware/firmware XML inventory)
//! - `DIAG:READONE` (subsystem diagnostics)

use std::collections::BTreeMap;

use openscale_driver::{DriverError, ScaleDateTime};
use serde::{Deserialize, Serialize};

use crate::protocol::parse_xml_fields;

/// Remote reboot mode for `REB:WRITE` (`RT` field in `XMP5.1.0.0.DRI` / `XMP5.3.0.0.DRI`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[repr(u8)]
pub enum XtiRebootType {
    /// `RT = 0`: Warm / application restart.
    Warm = 0,
    /// `RT = 1`: Full system reboot.
    Cold = 1,
    /// `RT = 2`: Extended reset / power-cycle (firmware dependent).
    Extended = 2,
}

impl XtiRebootType {
    pub const fn wire_value(self) -> u8 {
        self as u8
    }
}

/// Optional clock parameters for `DT:WRITE` (`TSRC` and `TZOFF`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct XtiDateTimeOptions {
    /// `TSRC` (`0` = manual/host, `1` = external/NTP time source).
    pub time_source_control: u8,
    /// `TZOFF` (`-23..=23`, timezone offset in hours).
    pub tz_offset_hours: i8,
}

/// Parsed response from `ASSET:READONE` (`CLOB` XML payload).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct XtiAssetInfo {
    pub raw_xml: String,
    pub fields: BTreeMap<String, String>,
}

/// Parsed response from `DIAG:READONE`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct XtiDiagnostics {
    pub fields: BTreeMap<String, String>,
}

/// Formats a [`ScaleDateTime`] into the `XtraDataPort` `DateTime` wire format
/// (`yyyy-MM-dd'T'HH:mm:ss.SSSZ`, verified in `MxiComponents.jar` `ValueDateTime`).
pub fn format_xti_datetime(dt: ScaleDateTime, tz_offset_hours: i8) -> Result<String, DriverError> {
    if !(1..=12).contains(&dt.month)
        || !(1..=31).contains(&dt.day)
        || dt.hour > 23
        || dt.minute > 59
        || dt.second > 59
    {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "invalid ScaleDateTime: {:04}-{:02}-{:02} {:02}:{:02}:{:02}",
                dt.year, dt.month, dt.day, dt.hour, dt.minute, dt.second
            ),
        });
    }
    if !(-23..=23).contains(&tz_offset_hours) {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi TZOFF out of range (-23..=23): {tz_offset_hours}"),
        });
    }
    let sign = if tz_offset_hours < 0 { '-' } else { '+' };
    let abs_tz = tz_offset_hours.unsigned_abs();
    Ok(format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.000{}{:02}00",
        dt.year, dt.month, dt.day, dt.hour, dt.minute, dt.second, sign, abs_tz
    ))
}

/// Parses an XTi `DT` field value (`yyyy-MM-dd'T'HH:mm:ss.SSSZ` or ISO-like variants)
/// into a [`ScaleDateTime`].
pub fn parse_xti_datetime(raw: &str) -> Result<ScaleDateTime, DriverError> {
    let trimmed = raw.trim();
    // Accept both `YYYY-MM-DDTHH:MM:SS...` and `YYYY-MM-DD HH:MM:SS...`
    if trimmed.len() < 19 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("invalid XTi DT timestamp (too short): {trimmed:?}"),
        });
    }
    let bytes = trimmed.as_bytes();
    if bytes[4] != b'-'
        || bytes[7] != b'-'
        || (bytes[10] != b'T' && bytes[10] != b't' && bytes[10] != b' ')
        || bytes[13] != b':'
        || bytes[16] != b':'
    {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("invalid XTi DT timestamp format: {trimmed:?}"),
        });
    }

    let parse_part = |s: &str, label: &str| -> Result<u16, DriverError> {
        s.parse::<u16>().map_err(|_| DriverError::Protocol {
            code: None,
            message: format!("invalid XTi DT {label} in {trimmed:?}"),
        })
    };

    let year = parse_part(&trimmed[0..4], "year")?;
    let month = parse_part(&trimmed[5..7], "month")? as u8;
    let day = parse_part(&trimmed[8..10], "day")? as u8;
    let hour = parse_part(&trimmed[11..13], "hour")? as u8;
    let minute = parse_part(&trimmed[14..16], "minute")? as u8;
    let second = parse_part(&trimmed[17..19], "second")? as u8;

    if !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || hour > 23
        || minute > 59
        || second > 59
    {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("out-of-range XTi DT timestamp: {trimmed:?}"),
        });
    }

    Ok(ScaleDateTime {
        year,
        month,
        day,
        hour,
        minute,
        second,
    })
}

/// Builds the payload fields for `DT:WRITE`.
pub fn encode_datetime_write(
    dt: ScaleDateTime,
    options: XtiDateTimeOptions,
) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
    if options.time_source_control > 1 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "XTi TSRC must be 0 or 1, got {}",
                options.time_source_control
            ),
        });
    }
    let dt_str = format_xti_datetime(dt, options.tz_offset_hours)?;
    Ok(vec![
        ("DT".to_string(), dt_str.into_bytes()),
        (
            "TSRC".to_string(),
            options.time_source_control.to_string().into_bytes(),
        ),
        (
            "TZOFF".to_string(),
            options.tz_offset_hours.to_string().into_bytes(),
        ),
    ])
}

/// Parses an `ASSET:READONE` record into [`XtiAssetInfo`].
///
/// Supports both `<Field name="Key">Value</Field>` and the real XTi200 XML schema
/// (`<scale><details><model_number>...</model_number>...` + `<field name="cpu">...</field>`).
pub fn parse_asset_record(rec: &BTreeMap<String, Vec<u8>>) -> XtiAssetInfo {
    let raw_xml = rec
        .get("CLOB")
        .map(|b| String::from_utf8_lossy(b).into_owned())
        .unwrap_or_default();
    let mut fields = parse_xml_fields(&raw_xml);

    // Real XTi200 firmware uses lowercase `<field name="...">...</field>` inside `<hardware>`.
    let mut rest = raw_xml.as_str();
    while let Some(start) = rest.find("<field") {
        rest = &rest[start + 6..];
        let Some(tag_end) = rest.find('>') else {
            break;
        };
        let attrs = &rest[..tag_end];
        rest = &rest[tag_end + 1..];
        let Some(close_idx) = rest.find("</field>") else {
            break;
        };
        let value = rest[..close_idx].trim().to_string();
        rest = &rest[close_idx + 8..];

        if let Some(name_start) = attrs.find("name=\"") {
            let after = &attrs[name_start + 6..];
            if let Some(name_end) = after.find('"') {
                let name = after[..name_end].trim();
                if !name.is_empty() && !value.is_empty() {
                    fields.entry(name.to_string()).or_insert(value);
                }
            }
        }
    }

    // Extract top-level `<scale><details>` leaf tags when present.
    if let Some(det_start) = raw_xml.find("<details>")
        && let Some(det_rel_end) = raw_xml[det_start + 9..].find("</details>")
    {
        let details = &raw_xml[det_start + 9..det_start + 9 + det_rel_end];
        for tag in [
            "type",
            "model_number",
            "model",
            "serial_number",
            "asset_id",
            "version",
        ] {
            let open = format!("<{tag}>");
            let close = format!("</{tag}>");
            if let Some(s) = details.find(&open) {
                let after = &details[s + open.len()..];
                if let Some(e) = after.find(&close) {
                    let val = after[..e].trim();
                    if !val.is_empty() {
                        fields
                            .entry(tag.to_string())
                            .or_insert_with(|| val.to_string());
                    }
                }
            }
        }
    }

    XtiAssetInfo { raw_xml, fields }
}

/// Parses a `DIAG:READONE` record into [`XtiDiagnostics`].
pub fn parse_diagnostics_record(rec: &BTreeMap<String, Vec<u8>>) -> XtiDiagnostics {
    let fields = rec
        .iter()
        .map(|(k, v)| (k.clone(), String::from_utf8_lossy(v).into_owned()))
        .collect();
    XtiDiagnostics { fields }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn datetime_roundtrip_and_variants() {
        let dt = ScaleDateTime {
            year: 2026,
            month: 12,
            day: 6,
            hour: 23,
            minute: 45,
            second: 12,
        };
        let encoded = format_xti_datetime(dt, -6).unwrap();
        assert_eq!(encoded, "2026-12-06T23:45:12.000-0600");
        assert_eq!(parse_xti_datetime(&encoded).unwrap(), dt);
        assert_eq!(parse_xti_datetime("2026-12-06T23:45:12Z").unwrap(), dt);
        assert_eq!(parse_xti_datetime("2026-12-06 23:45:12").unwrap(), dt);
    }

    #[test]
    fn datetime_validation_rejects_invalid_values() {
        let bad_dt = ScaleDateTime {
            year: 2026,
            month: 13,
            day: 1,
            hour: 0,
            minute: 0,
            second: 0,
        };
        assert!(format_xti_datetime(bad_dt, 0).is_err());
        assert!(
            format_xti_datetime(
                ScaleDateTime {
                    year: 2026,
                    month: 1,
                    day: 1,
                    hour: 0,
                    minute: 0,
                    second: 0
                },
                24
            )
            .is_err()
        );
        assert!(parse_xti_datetime("not-a-date").is_err());
    }

    #[test]
    fn parse_asset_record_extracts_xti200_details_and_lowercase_fields() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<scale>
  <details>
    <type>Xtra</type>
    <model_number>XT 200</model_number>
    <model>XTi</model>
    <serial_number>23290161</serial_number>
    <version>5.1.4.270</version>
  </details>
  <hardware>
    <device type="main board">
      <details>
        <field name="os">Linux OpenSuse 13.2</field>
        <field name="cpu">Intel(R) Atom(TM) CPU  E3826  </field>
      </details>
    </device>
  </hardware>
</scale>"#;
        let rec = BTreeMap::from([("CLOB".to_string(), xml.as_bytes().to_vec())]);
        let info = parse_asset_record(&rec);
        assert_eq!(
            info.fields.get("model_number").map(String::as_str),
            Some("XT 200")
        );
        assert_eq!(
            info.fields.get("serial_number").map(String::as_str),
            Some("23290161")
        );
        assert_eq!(
            info.fields.get("version").map(String::as_str),
            Some("5.1.4.270")
        );
        assert_eq!(
            info.fields.get("os").map(String::as_str),
            Some("Linux OpenSuse 13.2")
        );
        assert_eq!(
            info.fields.get("cpu").map(String::as_str),
            Some("Intel(R) Atom(TM) CPU  E3826")
        );
    }
}
