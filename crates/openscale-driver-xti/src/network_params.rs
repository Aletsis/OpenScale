//! XTi global/network parameters (`SYS` table over `XtraDataPort` TCP 3002).
//!
//! Verified against MXBusiness `XM Series_5.1.0.0.xml` (107 cols) and
//! `XM Series_5.3.0.0.xml` (114 cols). `SYS` is a singleton table (no primary key)
//! whose fields use hierarchical dot-separated names (`XM.GENERAL.*`, `XM.NETWORK.*`,
//! `XM.REGIONAL.*`).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Strictly wire-read-only `SYS` fields (present in `SYS:READ` / `SYS:READONE`,
/// absent from `SYS:WRITE` in `XMP5.1.0.0.DRI` / `XMP5.3.0.0.DRI`).
pub const SYS_WIRE_RO_FIELDS: &[&str] = &["DB.SCHEMA.VERSION"];

/// All `SYS` fields marked read-only in MXBusiness (filtered during patch).
pub const SYS_RO_FIELDS: &[&str] = &["DB.SCHEMA.VERSION", "XM.GENERAL.LICENCE_URL"];

/// Returns `true` if the `SYS` parameter is read-only and must not be modified by patches.
pub fn is_sys_readonly(key: &str) -> bool {
    SYS_RO_FIELDS.contains(&key)
}

/// Returns `true` if the `SYS` parameter must never be sent in `SYS:WRITE`.
pub fn is_sys_wire_readonly(key: &str) -> bool {
    SYS_WIRE_RO_FIELDS.contains(&key)
}

/// Global/network XTi parameters (`SYS` singleton table).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct XtiNetworkParams {
    pub fields: BTreeMap<String, String>,
}

impl XtiNetworkParams {
    pub fn new() -> Self {
        Self::default()
    }

    /// Parses a wire response record from `SYS:READ` / `SYS:READONE`.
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

    pub fn get_u32(&self, key: &str) -> Option<u32> {
        self.get(key).and_then(|v| v.trim().parse::<u32>().ok())
    }

    pub fn get_bool(&self, key: &str) -> Option<bool> {
        self.get(key).and_then(|v| match v.trim() {
            "0" => Some(false),
            "1" => Some(true),
            _ => None,
        })
    }

    pub fn set(&mut self, key: impl Into<String>, value: impl Into<String>) {
        self.fields.insert(key.into(), value.into());
    }

    // --- Typed accessors for key SYS parameters ---

    pub fn schema_version(&self) -> Option<&str> {
        self.get("DB.SCHEMA.VERSION")
    }

    pub fn country(&self) -> Option<&str> {
        self.get("XM.REGIONAL.COUNTRY")
    }

    pub fn set_country(&mut self, country: impl Into<String>) {
        self.set("XM.REGIONAL.COUNTRY", country);
    }

    pub fn language(&self) -> Option<&str> {
        self.get("XM.REGIONAL.LANGUAGE")
    }

    pub fn set_language(&mut self, lang: impl Into<String>) {
        self.set("XM.REGIONAL.LANGUAGE", lang);
    }

    pub fn date_format_str(&self) -> Option<&str> {
        self.get("XM.GENERAL.DATE_FORMAT_STR")
    }

    pub fn set_date_format_str(&mut self, fmt: impl Into<String>) {
        self.set("XM.GENERAL.DATE_FORMAT_STR", fmt);
    }

    pub fn leading_zero_suppression(&self) -> Option<bool> {
        self.get_bool("XM.GENERAL.LEADING_ZERO_SUPPRESSION")
    }

    pub fn set_leading_zero_suppression(&mut self, enabled: bool) {
        self.set(
            "XM.GENERAL.LEADING_ZERO_SUPPRESSION",
            if enabled { "1" } else { "0" },
        );
    }

    pub fn bleep_behind_zero(&self) -> Option<bool> {
        self.get_bool("XM.GENERAL.BLEEP_BEHIND_ZERO")
    }

    pub fn set_bleep_behind_zero(&mut self, enabled: bool) {
        self.set(
            "XM.GENERAL.BLEEP_BEHIND_ZERO",
            if enabled { "1" } else { "0" },
        );
    }

    pub fn auto_recall_timeout(&self) -> Option<u32> {
        self.get_u32("XM.GENERAL.AUTO_RECALL_TIMEOUT")
    }

    pub fn set_auto_recall_timeout(&mut self, timeout: u32) {
        self.set("XM.GENERAL.AUTO_RECALL_TIMEOUT", timeout.to_string());
    }

    pub fn receipt_barcode_on(&self) -> Option<bool> {
        self.get_bool("XM.GENERAL.RECEIPT_BARCODE_ON")
    }

    pub fn set_receipt_barcode_on(&mut self, enabled: bool) {
        self.set(
            "XM.GENERAL.RECEIPT_BARCODE_ON",
            if enabled { "1" } else { "0" },
        );
    }

    pub fn receipt_barcode_format(&self) -> Option<u32> {
        self.get_u32("XM.GENERAL.RECEIPT_BARCODE")
    }

    pub fn set_receipt_barcode_format(&mut self, bid: u32) {
        self.set("XM.GENERAL.RECEIPT_BARCODE", bid.to_string());
    }

    pub fn receipt_tax_printing(&self) -> Option<u32> {
        self.get_u32("XM.GENERAL.RECEIPT_TAX_PRINTING")
    }

    pub fn set_receipt_tax_printing(&mut self, mode: u32) {
        self.set("XM.GENERAL.RECEIPT_TAX_PRINTING", mode.to_string());
    }

    pub fn host_port(&self) -> Option<u32> {
        self.get_u32("XM.NETWORK.HOST_PORT")
    }

    pub fn speaker_volume(&self) -> Option<u32> {
        self.get_u32("XM.GENERAL.SPEAKER_VOLUME")
    }

    pub fn set_speaker_volume(&mut self, vol: u32) {
        self.set("XM.GENERAL.SPEAKER_VOLUME", vol.to_string());
    }

    /// Applies a patch onto this `SYS` snapshot (Read-Modify-Write), automatically
    /// filtering out read-only fields and logging a warning for each skipped field.
    /// Returns the list of skipped read-only field codes.
    pub fn apply_patch(&mut self, patch: &BTreeMap<String, String>) -> Vec<String> {
        let mut skipped = Vec::new();
        for (k, v) in patch {
            if is_sys_readonly(k) {
                tracing::warn!(
                    field = %k,
                    "Ignoring read-only XTi SYS field during patch"
                );
                skipped.push(k.clone());
                continue;
            }
            self.fields.insert(k.clone(), v.clone());
        }
        skipped
    }

    /// Serializes this `SYS` record for `SYS:WRITE`, stripping wire-RO fields.
    pub fn to_wire_write_fields(&self) -> Vec<(String, Vec<u8>)> {
        self.fields
            .iter()
            .filter(|(k, _)| !is_sys_wire_readonly(k))
            .map(|(k, v)| (k.clone(), v.as_bytes().to_vec()))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sys_apply_patch_filters_readonly_and_strips_schema_version() {
        let mut sys = XtiNetworkParams::new();
        sys.set("DB.SCHEMA.VERSION", "5.1.0.0");
        sys.set("XM.REGIONAL.COUNTRY", "Mexico");
        sys.set("XM.GENERAL.BLEEP_BEHIND_ZERO", "0");

        let mut patch = BTreeMap::new();
        patch.insert(
            "DB.SCHEMA.VERSION".to_string(),
            "9.9.9.9".to_string(),
        );
        patch.insert(
            "XM.GENERAL.LICENCE_URL".to_string(),
            "http://bad".to_string(),
        );
        patch.insert("XM.GENERAL.BLEEP_BEHIND_ZERO".to_string(), "1".to_string());

        let skipped = sys.apply_patch(&patch);
        assert_eq!(skipped.len(), 2);
        assert_eq!(sys.schema_version(), Some("5.1.0.0"));
        assert_eq!(sys.bleep_behind_zero(), Some(true));

        let wire = sys.to_wire_write_fields();
        let wire_map: BTreeMap<String, String> = wire
            .into_iter()
            .map(|(k, v)| (k, String::from_utf8(v).unwrap()))
            .collect();
        assert!(!wire_map.contains_key("DB.SCHEMA.VERSION"));
        assert_eq!(
            wire_map.get("XM.GENERAL.BLEEP_BEHIND_ZERO").map(String::as_str),
            Some("1")
        );
        assert_eq!(
            wire_map.get("XM.REGIONAL.COUNTRY").map(String::as_str),
            Some("Mexico")
        );
    }
}
