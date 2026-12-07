//! XTi individual machine configuration (`MACH` table over `XtraDataPort` TCP 3002).
//!
//! Verified against MXBusiness `XM Series_5.1.0.0.xml`, `XM Series_5.3.0.0.xml`,
//! `XMP5.1.0.0.DRI`, and `XMP5.3.0.0.DRI`.
//!
//! Uses a schema-resilient `BTreeMap<String, String>` backing store paired with
//! RO/RW metadata and typed accessors, supporting safe Read-Modify-Write updates
//! across both 5.1 (`PTM`/`MLM`/`POSM`/`CKMD` in `MACH`) and 5.3+ (`MOID`/`MODES`).

use std::collections::BTreeMap;

use openscale_driver::DriverError;
use serde::{Deserialize, Serialize};

/// Primary key column of the `MACH` table (`KEYPOS = "F1"`).
pub const MACH_PK_FIELD: &str = "MID";

/// Strictly read-only `MACH` fields that exist in `MACH:READ` / `MACH:READONE`
/// but are NOT accepted by `MACH:WRITE` in `XMP5.1.0.0.DRI` / `XMP5.3.0.0.DRI`
/// (metrological / service / computed fields). Always stripped before `MACH:WRITE`.
pub const MACH_WIRE_RO_FIELDS: &[&str] = &[
    "DESCC", "R76GRA", "CAP", "TS", "TD", "WFT", "PFPF", "DPPF", "DPSY", "CSY", "RTPR", "DWS",
    "BR", "BAPU", "LSBZ", "RZT", "MTC", "PINO", "MPW", "PAT", "NWMS", "USATP", "BCA", "RFS",
    "TLPR",
];

/// Network/identity `MACH` fields that MXBusiness marks `editable="false"` in the UI
/// (not patched by user config updates, though preserved from the `READ` snapshot
/// when encoding `MACH:WRITE`).
pub const MACH_IDENTITY_RO_FIELDS: &[&str] = &["MID", "NETID", "GRPID", "ISC", "IPAD", "MIDS"];

/// Fields that existed in `MACH` on Schema `5.1` and moved into `MODES` (`MOID`) on `5.3+`.
pub const MACH_SCHEMA_51_ONLY_FIELDS: &[&str] = &["CKMD", "MLM", "POSM", "PTM"];

/// Fields introduced in `MACH` starting on Schema `5.3+`.
pub const MACH_SCHEMA_53_ONLY_FIELDS: &[&str] = &["MOID"];

/// Access policy for a `MACH` or `SYS` field.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum XtiFieldAccess {
    PrimaryKey,
    ReadWrite,
    ReadOnly,
}

/// Returns `true` if the `MACH` field is read-only and must not be modified by patches.
pub fn is_mach_readonly(key: &str) -> bool {
    MACH_WIRE_RO_FIELDS.contains(&key) || MACH_IDENTITY_RO_FIELDS.contains(&key)
}

/// Returns `true` if the `MACH` field must never be sent on the wire in `MACH:WRITE`.
pub fn is_mach_wire_readonly(key: &str) -> bool {
    MACH_WIRE_RO_FIELDS.contains(&key)
}

/// Returns the access classification for a `MACH` field code.
pub fn mach_field_access(key: &str) -> XtiFieldAccess {
    if key == MACH_PK_FIELD {
        XtiFieldAccess::PrimaryKey
    } else if is_mach_readonly(key) {
        XtiFieldAccess::ReadOnly
    } else {
        XtiFieldAccess::ReadWrite
    }
}

/// Individual XTi machine configuration (`MACH` table).
///
/// Stores all key/value fields returned by `MACH:READ` / `MACH:READONE` so unknown
/// or future-firmware fields are preserved verbatim during Read-Modify-Write updates.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct XtiMachineParams {
    pub fields: BTreeMap<String, String>,
}

impl XtiMachineParams {
    pub fn new() -> Self {
        Self::default()
    }

    /// Parses a wire response record from `MACH:READ` / `MACH:READONE`.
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

    // --- Typed accessors for key MACH parameters ---

    pub fn machine_id(&self) -> Option<&str> {
        self.get("MID")
    }

    pub fn description(&self) -> Option<&str> {
        self.get("DESC")
    }

    pub fn set_description(&mut self, desc: impl Into<String>) {
        self.set("DESC", desc);
    }

    pub fn department_id(&self) -> Option<u32> {
        self.get_u32("DID")
    }

    pub fn set_department_id(&mut self, did: u32) {
        self.set("DID", did.to_string());
    }

    pub fn ip_address(&self) -> Option<&str> {
        self.get("IPAD")
    }

    pub fn default_barcode_format_id(&self) -> Option<u32> {
        self.get_u32("BIDLD")
    }

    pub fn set_default_barcode_format_id(&mut self, bid: u32) {
        self.set("BIDLD", bid.to_string());
    }

    pub fn default_label_format_id(&self) -> Option<u32> {
        self.get_u32("PFIDDP1")
    }

    pub fn set_default_label_format_id(&mut self, pfid: u32) {
        self.set("PFIDDP1", pfid.to_string());
    }

    pub fn default_receipt_format_id(&self) -> Option<u32> {
        self.get_u32("PFIDR")
    }

    pub fn set_default_receipt_format_id(&mut self, pfid: u32) {
        self.set("PFIDR", pfid.to_string());
    }

    /// `PTM` (Schema 5.1): `0` = On request, `1` = Immediate, `2` = Pre-pack.
    pub fn print_mode(&self) -> Option<u32> {
        self.get_u32("PTM")
    }

    pub fn set_print_mode(&mut self, mode: u32) {
        self.set("PTM", mode.to_string());
    }

    /// `MLM` (Schema 5.1): `0` = Receipt, `1` = Operator label, `2` = No-op label, `3` = Add, `4` = Stock, `5` = Stored receipt, `6` = Self-service.
    pub fn machine_label_mode(&self) -> Option<u32> {
        self.get_u32("MLM")
    }

    pub fn set_machine_label_mode(&mut self, mode: u32) {
        self.set("MLM", mode.to_string());
    }

    /// `RPM`: `0` = None, `1` = Single, `2` = Duplicate, `3` = Single + Talon.
    pub fn receipt_print_mode(&self) -> Option<u32> {
        self.get_u32("RPM")
    }

    pub fn set_receipt_print_mode(&mut self, mode: u32) {
        self.set("RPM", mode.to_string());
    }

    /// `FT`: `0` = No restriction, `1` = Always required, `2` = Manual not overridable.
    pub fn forced_tare(&self) -> Option<u32> {
        self.get_u32("FT")
    }

    pub fn set_forced_tare(&mut self, mode: u32) {
        self.set("FT", mode.to_string());
    }

    /// `USAGE`: `1` = Receipt, `2` = Label, `3` = Receipt & Label.
    pub fn usage(&self) -> Option<u32> {
        self.get_u32("USAGE")
    }

    pub fn set_usage(&mut self, usage: u32) {
        self.set("USAGE", usage.to_string());
    }

    /// `MOID` (Schema 5.3+): Operating Mode ID (`1..=99`).
    pub fn operating_mode_id(&self) -> Option<u32> {
        self.get_u32("MOID")
    }

    pub fn set_operating_mode_id(&mut self, moid: u32) {
        self.set("MOID", moid.to_string());
    }

    pub fn drawer_alarm(&self) -> Option<bool> {
        self.get_bool("DAL")
    }

    pub fn set_drawer_alarm(&mut self, enabled: bool) {
        self.set("DAL", if enabled { "1" } else { "0" });
    }

    pub fn product_keyboard_id(&self) -> Option<u32> {
        self.get_u32("KIDP")
    }

    pub fn set_product_keyboard_id(&mut self, kid: u32) {
        self.set("KIDP", kid.to_string());
    }

    /// Applies a patch onto this `MACH` snapshot (Read-Modify-Write), automatically
    /// filtering out any read-only fields and logging a warning for each skipped field.
    /// Returns the list of skipped read-only field codes.
    pub fn apply_patch(&mut self, patch: &BTreeMap<String, String>) -> Vec<String> {
        let mut skipped = Vec::new();
        for (k, v) in patch {
            if is_mach_readonly(k) {
                tracing::warn!(
                    field = %k,
                    "Ignoring read-only XTi MACH field during patch"
                );
                skipped.push(k.clone());
                continue;
            }
            self.fields.insert(k.clone(), v.clone());
        }
        skipped
    }

    /// Serializes this `MACH` record for `MACH:WRITE`, stripping all strictly
    /// wire-read-only metrological/computed fields while preserving `MID` (PK).
    pub fn to_wire_write_fields(&self) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
        let mid = self
            .machine_id()
            .filter(|m| !m.trim().is_empty())
            .ok_or_else(|| DriverError::Protocol {
                code: None,
                message: "XTi MACH:WRITE requires non-empty MID".to_string(),
            })?;

        let mut out = Vec::with_capacity(self.fields.len());
        out.push((MACH_PK_FIELD.to_string(), mid.as_bytes().to_vec()));
        for (k, v) in &self.fields {
            if k == MACH_PK_FIELD {
                continue;
            }
            if is_mach_wire_readonly(k) {
                continue;
            }
            out.push((k.clone(), v.as_bytes().to_vec()));
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mach_apply_patch_filters_readonly_and_strips_wire_ro() {
        let mut mach = XtiMachineParams::new();
        mach.set("MID", "SCALE-01");
        mach.set("DESC", "Carniceria 1");
        mach.set("CAP", "8"); // wire-RO metrological
        mach.set("IPAD", "192.168.9.115"); // identity-RO (preserved on wire)
        mach.set("BIDLD", "1");

        let mut patch = BTreeMap::new();
        patch.insert("DESC".to_string(), "Carniceria Principal".to_string());
        patch.insert("BIDLD".to_string(), "4".to_string());
        patch.insert("CAP".to_string(), "9".to_string()); // should be skipped
        patch.insert("MID".to_string(), "HACKED".to_string()); // should be skipped
        patch.insert("IPAD".to_string(), "10.0.0.1".to_string()); // should be skipped

        let skipped = mach.apply_patch(&patch);
        assert_eq!(skipped.len(), 3);
        assert_eq!(mach.machine_id(), Some("SCALE-01"));
        assert_eq!(mach.description(), Some("Carniceria Principal"));
        assert_eq!(mach.default_barcode_format_id(), Some(4));
        assert_eq!(mach.get("CAP"), Some("8"));
        assert_eq!(mach.ip_address(), Some("192.168.9.115"));

        let wire = mach.to_wire_write_fields().unwrap();
        let wire_map: BTreeMap<String, String> = wire
            .into_iter()
            .map(|(k, v)| (k, String::from_utf8(v).unwrap()))
            .collect();
        assert_eq!(wire_map.get("MID").map(String::as_str), Some("SCALE-01"));
        assert_eq!(
            wire_map.get("DESC").map(String::as_str),
            Some("Carniceria Principal")
        );
        assert_eq!(
            wire_map.get("IPAD").map(String::as_str),
            Some("192.168.9.115")
        );
        assert!(!wire_map.contains_key("CAP"));
    }

    #[test]
    fn mach_to_wire_requires_mid() {
        let mach = XtiMachineParams::new();
        assert!(mach.to_wire_write_fields().is_err());
    }
}
