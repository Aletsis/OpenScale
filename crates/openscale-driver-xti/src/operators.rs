//! XTi operators (`OPR`) and operator roles (`ORL`) over `XtraDataPort` (TCP 3002).
//!
//! Maps `ScaleOperatorRecord` deterministically:
//! - `security_level 0 -> ORID 1` (Standard Operator)
//! - `security_level 1 -> ORID 2` (Manager)
//! - `security_level 2..=3 -> ORID 3` (Supervisor / Admin)
//! - `logged_on <-> OS` (`1` = Active, `0` = Inactive)
//! - `training_mode <-> OTM` (`1` = Training, `0` = Normal)

use std::collections::BTreeMap;

use openscale_domain::ScaleOperatorRecord;
use openscale_driver::DriverError;
use serde::{Deserialize, Serialize};

/// Role record from `ORL:READ` (`ORID`, `DESC`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct XtiOperatorRole {
    pub role_id: u32,
    pub description: String,
}

/// Maps XS-style `security_level` (`0..=3`) to default XTi `ORID` (`1..=3`).
pub const fn security_level_to_orid(security_level: u8) -> u32 {
    match security_level {
        0 => 1,
        1 => 2,
        _ => 3,
    }
}

/// Maps XTi `ORID` (`1..`) back to XS-style `security_level` (`0..=2`).
pub const fn orid_to_security_level(orid: u32) -> u8 {
    match orid {
        0 | 1 => 0,
        2 => 1,
        _ => 2,
    }
}

fn get_str(rec: &BTreeMap<String, Vec<u8>>, key: &str) -> Option<String> {
    rec.get(key)
        .map(|b| String::from_utf8_lossy(b).into_owned())
}

pub fn operator_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
) -> Result<ScaleOperatorRecord, DriverError> {
    let operator_id = get_str(rec, "OPID")
        .and_then(|s| s.trim().parse::<u8>().ok())
        .filter(|&id| (1..=99).contains(&id))
        .ok_or_else(|| DriverError::Protocol {
            code: None,
            message: "XTi OPR record missing valid OPID (1..=99)".to_string(),
        })?;
    let scale_name = get_str(rec, "ONM").unwrap_or_default();
    let pin = get_str(rec, "OPIN").unwrap_or_default();
    let orid = get_str(rec, "ORID")
        .and_then(|s| s.trim().parse::<u32>().ok())
        .unwrap_or(1);
    let logged_on = get_str(rec, "OS").is_none_or(|v| v.trim() != "0");
    let training_mode = get_str(rec, "OTM").is_some_and(|v| v.trim() == "1");

    Ok(ScaleOperatorRecord {
        operator_id,
        scale_name,
        pin,
        security_level: orid_to_security_level(orid),
        training_mode,
        logged_on,
    })
}

pub fn operator_to_xti_fields(
    op: &ScaleOperatorRecord,
) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
    if !(1..=99).contains(&op.operator_id) {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi OPR OPID must be in 1..=99, got {}", op.operator_id),
        });
    }
    let trimmed_pin = op.pin.trim();
    if trimmed_pin.len() > 8 || !trimmed_pin.bytes().all(|b| b.is_ascii_digit()) {
        return Err(DriverError::Protocol {
            code: None,
            message: "XTi OPR OPIN must be 0..=8 ASCII digits".to_string(),
        });
    }
    let orid = security_level_to_orid(op.security_level);
    // Always include `OPIN` (even when empty) so clearing a PIN overwrites any previous value.
    let fields = vec![
        ("OPID".to_string(), op.operator_id.to_string().into_bytes()),
        ("ONM".to_string(), op.scale_name.as_bytes().to_vec()),
        ("ORID".to_string(), orid.to_string().into_bytes()),
        (
            "OS".to_string(),
            (if op.logged_on { "1" } else { "0" }).as_bytes().to_vec(),
        ),
        (
            "OTM".to_string(),
            (if op.training_mode { "1" } else { "0" })
                .as_bytes()
                .to_vec(),
        ),
        ("OPIN".to_string(), trimmed_pin.as_bytes().to_vec()),
    ];
    Ok(fields)
}

pub fn role_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
) -> Result<XtiOperatorRole, DriverError> {
    let role_id = get_str(rec, "ORID")
        .and_then(|s| s.trim().parse::<u32>().ok())
        .filter(|&id| id >= 1)
        .ok_or_else(|| DriverError::Protocol {
            code: None,
            message: "XTi ORL record missing valid ORID >= 1".to_string(),
        })?;
    let description = get_str(rec, "DESC").unwrap_or_default();
    Ok(XtiOperatorRole {
        role_id,
        description,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn operator_roundtrip_and_role_mapping() {
        assert_eq!(security_level_to_orid(0), 1);
        assert_eq!(security_level_to_orid(1), 2);
        assert_eq!(security_level_to_orid(2), 3);
        assert_eq!(security_level_to_orid(3), 3);

        let op = ScaleOperatorRecord {
            operator_id: 5,
            scale_name: "Ana Lopez".to_string(),
            pin: "4296".to_string(),
            security_level: 1,
            training_mode: true,
            logged_on: true,
        };
        let wire = operator_to_xti_fields(&op).unwrap();
        let rec: BTreeMap<String, Vec<u8>> = wire.into_iter().collect();
        assert_eq!(rec.get("ORID").unwrap(), b"2");
        let decoded = operator_from_xti_record(&rec).unwrap();
        assert_eq!(decoded, op);
    }
}
