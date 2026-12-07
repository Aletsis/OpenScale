//! XTi local printer configuration (`LPC`) and printer records (`PTR`)
//! over `XtraDataPort` (TCP 3002).
//!
//! Verified against MXBusiness `XM Series_5.1.0.0.xml`, `XM Series_5.3.0.0.xml`,
//! and `XMP5.1.0.0.DRI`.

use std::collections::BTreeMap;

use openscale_driver::DriverError;
use serde::{Deserialize, Serialize};

/// Primary key column for `LPC` and `PTR` (`KEYPOS = "F1"`).
pub const PRINTER_PK_FIELD: &str = "PID";

/// Local printer configuration record (`LPC` table).
///
/// Key fields:
/// - `PID`: Printer ID (`1..=999999`)
/// - `LDT`: Label Detect (`0` = Off, `1` = On)
/// - `LTYCSM`: Label Type (`0` = Separate/Die-cut, `1` = Continuous)
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct XtiLocalPrinterConfig {
    pub fields: BTreeMap<String, String>,
}

impl XtiLocalPrinterConfig {
    pub fn new(printer_id: u32) -> Self {
        let mut fields = BTreeMap::new();
        fields.insert(PRINTER_PK_FIELD.to_string(), printer_id.to_string());
        Self { fields }
    }

    pub fn from_wire_record(rec: &BTreeMap<String, Vec<u8>>) -> Self {
        let fields = rec
            .iter()
            .map(|(k, v)| (k.clone(), String::from_utf8_lossy(v).into_owned()))
            .collect();
        Self { fields }
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        self.fields.get(key).map(String::as_str)
    }

    pub fn set(&mut self, key: impl Into<String>, value: impl Into<String>) {
        self.fields.insert(key.into(), value.into());
    }

    pub fn printer_id(&self) -> Option<u32> {
        self.get("PID").and_then(|v| v.trim().parse::<u32>().ok())
    }

    /// `LDT`: Label detection sensor (`true` = On, `false` = Off).
    pub fn label_detect(&self) -> Option<bool> {
        self.get("LDT").and_then(|v| match v.trim() {
            "0" => Some(false),
            "1" => Some(true),
            _ => None,
        })
    }

    pub fn set_label_detect(&mut self, enabled: bool) {
        self.set("LDT", if enabled { "1" } else { "0" });
    }

    /// `LTYCSM`: `0` = Separate labels, `1` = Continuous media.
    pub fn label_type_continuous(&self) -> Option<bool> {
        self.get("LTYCSM").and_then(|v| match v.trim() {
            "0" => Some(false),
            "1" => Some(true),
            _ => None,
        })
    }

    pub fn set_label_type_continuous(&mut self, continuous: bool) {
        self.set("LTYCSM", if continuous { "1" } else { "0" });
    }

    /// Applies a patch onto this `LPC` record, keeping `PID` immutable.
    pub fn apply_patch(&mut self, patch: &BTreeMap<String, String>) {
        for (k, v) in patch {
            if k == PRINTER_PK_FIELD {
                tracing::warn!("Ignoring primary key PID in XTi LPC patch");
                continue;
            }
            self.fields.insert(k.clone(), v.clone());
        }
    }

    pub fn to_wire_write_fields(&self) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
        let pid = self
            .printer_id()
            .filter(|&id| id >= 1)
            .ok_or_else(|| DriverError::Protocol {
                code: None,
                message: "XTi LPC:WRITE requires PID >= 1".to_string(),
            })?;
        let mut out = Vec::with_capacity(self.fields.len());
        out.push((PRINTER_PK_FIELD.to_string(), pid.to_string().into_bytes()));
        for (k, v) in &self.fields {
            if k == PRINTER_PK_FIELD {
                continue;
            }
            out.push((k.clone(), v.as_bytes().to_vec()));
        }
        Ok(out)
    }
}

/// Printer registry record (`PTR` table: `PID`, `PD`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct XtiPrinterRecord {
    pub fields: BTreeMap<String, String>,
}

impl XtiPrinterRecord {
    pub fn from_wire_record(rec: &BTreeMap<String, Vec<u8>>) -> Self {
        let fields = rec
            .iter()
            .map(|(k, v)| (k.clone(), String::from_utf8_lossy(v).into_owned()))
            .collect();
        Self { fields }
    }

    pub fn printer_id(&self) -> Option<u32> {
        self.fields
            .get("PID")
            .and_then(|v| v.trim().parse::<u32>().ok())
    }

    pub fn description(&self) -> Option<&str> {
        self.fields.get("PD").map(String::as_str)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lpc_patch_and_wire_serialization() {
        let mut lpc = XtiLocalPrinterConfig::new(1);
        lpc.set_label_detect(true);
        lpc.set_label_type_continuous(false);

        let mut patch = BTreeMap::new();
        patch.insert("PID".to_string(), "99".to_string());
        patch.insert("LTYCSM".to_string(), "1".to_string());
        lpc.apply_patch(&patch);

        assert_eq!(lpc.printer_id(), Some(1));
        assert_eq!(lpc.label_detect(), Some(true));
        assert_eq!(lpc.label_type_continuous(), Some(true));

        let wire = lpc.to_wire_write_fields().unwrap();
        assert!(wire.iter().any(|(k, v)| k == "PID" && v == b"1"));
        assert!(wire.iter().any(|(k, v)| k == "LTYCSM" && v == b"1"));
    }
}
