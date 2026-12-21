use std::collections::BTreeMap;

use openscale_domain::{Plu, PluKey};
use openscale_driver::{DriverError, ScaleDateTime};

use crate::codec::xti_record_to_plu;
use crate::control::{
    XtiAssetInfo, XtiDateTimeOptions, XtiDiagnostics, XtiRebootType, encode_datetime_write,
    parse_asset_record, parse_diagnostics_record,
};
use crate::machine_params::XtiMachineParams;
use crate::master_tables::XTI_MAX_DID;
use crate::network_params::XtiNetworkParams;
use crate::operators::{XtiOperatorRole, role_from_xti_record};
use crate::printer_params::{XtiLocalPrinterConfig, XtiPrinterRecord};

const XTI_MAX_PLU_NUMBER: u64 = 99_999_999_999_999;

use super::XtiDriver;

impl XtiDriver {
    /// Encodes a `PluKey` for `PLU:READONE` / `PLU:DELETEONE`.
    ///
    /// Validated against physical XTi200 (`5.1.4.270`, Schema `5.1.0.0`): even though
    /// `XMP*.DRI` annotates `DID` as `F1` and `PLU` as `F2`, the scale's `XtraDataPort`
    /// server expects **`F1 = PLU`** and **`F2 = DID`**.
    pub(super) fn plu_key_fields(key: PluKey) -> Vec<(String, Vec<u8>)> {
        vec![
            ("F1".to_string(), key.plu.to_string().into_bytes()),
            ("F2".to_string(), key.did.to_string().into_bytes()),
        ]
    }

    pub async fn list_plus_filtered(
        &mut self,
        from: Option<PluKey>,
        to: Option<PluKey>,
        sql_where: Option<&str>,
    ) -> Result<Vec<Plu>, DriverError> {
        let from_key = from.unwrap_or(PluKey::new(1, 1)?);
        let to_key = to.unwrap_or(PluKey::new(XTI_MAX_DID, XTI_MAX_PLU_NUMBER)?);

        let mut fields = vec![
            ("F1".to_string(), from_key.plu.to_string().into_bytes()),
            ("F2".to_string(), from_key.did.to_string().into_bytes()),
            ("T1".to_string(), to_key.plu.to_string().into_bytes()),
            ("T2".to_string(), to_key.did.to_string().into_bytes()),
        ];
        if let Some(where_clause) = sql_where {
            fields.push(("SQLW".to_string(), where_clause.as_bytes().to_vec()));
        }

        let batch = self.send_instruction("PLU", "READ", &fields).await?;
        batch
            .records
            .iter()
            .map(|rec| xti_record_to_plu(rec, self.config.store_id))
            .collect()
    }

    /// Reads the raw wire field map for a single PLU (`PLU:READONE`).
    pub async fn read_plu_raw(
        &mut self,
        key: PluKey,
    ) -> Result<Option<BTreeMap<String, Vec<u8>>>, DriverError> {
        let fields = Self::plu_key_fields(key);
        self.send_read_one("PLU", &fields).await
    }

    /// Writes an arbitrary raw field map to `PLU:WRITE` (used for diagnostics and hardware probes).
    pub async fn write_plu_raw(&mut self, fields: &[(String, Vec<u8>)]) -> Result<(), DriverError> {
        let _ = self.send_instruction("PLU", "WRITE", fields).await?;
        Ok(())
    }

    /// Lists raw wire field maps for all departments (`DEPT:READ`).
    pub async fn list_departments_raw(
        &mut self,
    ) -> Result<Vec<BTreeMap<String, Vec<u8>>>, DriverError> {
        let batch = self.send_instruction("DEPT", "READ", &[]).await?;
        Ok(batch.records)
    }

    /// Reads the raw wire field map for a single department (`DEPT:READONE`).
    pub async fn read_department_raw(
        &mut self,
        did: u32,
    ) -> Result<Option<BTreeMap<String, Vec<u8>>>, DriverError> {
        if did == 0 {
            return Ok(None);
        }
        let fields = vec![("F1".to_string(), did.to_string().into_bytes())];
        self.send_read_one("DEPT", &fields).await
    }

    /// Writes an arbitrary raw field map to `DEPT:WRITE` (used for diagnostics and hardware probes).
    pub async fn write_department_raw(
        &mut self,
        fields: &[(String, Vec<u8>)],
    ) -> Result<(), DriverError> {
        let _ = self.send_instruction("DEPT", "WRITE", fields).await?;
        Ok(())
    }

    // --- Control & Maintenance (`DT`, `REB`, `ASSET`, `DIAG`) ---

    /// Updates the scale's real-time clock (`DT:WRITE`) with explicit `TSRC` and `TZOFF`.
    pub async fn set_datetime_with_options(
        &mut self,
        dt: ScaleDateTime,
        options: XtiDateTimeOptions,
    ) -> Result<(), DriverError> {
        let fields = encode_datetime_write(dt, options)?;
        let _ = self.send_instruction("DT", "WRITE", &fields).await?;
        Ok(())
    }

    /// Triggers a remote reboot on the XTi scale (`REB:WRITE`).
    pub async fn reboot(&mut self, reboot_type: XtiRebootType) -> Result<(), DriverError> {
        let fields = vec![(
            "RT".to_string(),
            reboot_type.wire_value().to_string().into_bytes(),
        )];
        let _ = self.send_instruction("REB", "WRITE", &fields).await?;
        Ok(())
    }

    /// Reads hardware/firmware XML asset inventory (`ASSET:READONE`).
    pub async fn read_asset_info(&mut self) -> Result<XtiAssetInfo, DriverError> {
        let batch = self.send_instruction("ASSET", "READONE", &[]).await?;
        let rec = batch.records.first().ok_or(DriverError::NotFound)?;
        Ok(parse_asset_record(rec))
    }

    /// Reads subsystem diagnostics (`DIAG:READONE`).
    ///
    /// Some XTi firmwares (e.g. `5.1.4.270`) respond with `STATUS=0` and zero records when
    /// no active diagnostics exist; in that case an empty [`XtiDiagnostics`] is returned.
    pub async fn read_diagnostics(&mut self) -> Result<XtiDiagnostics, DriverError> {
        Ok(self
            .send_read_one("DIAG", &[])
            .await?
            .as_ref()
            .map(parse_diagnostics_record)
            .unwrap_or_else(|| XtiDiagnostics {
                fields: BTreeMap::new(),
            }))
    }

    // --- Individual Machine Configuration (`MACH`) ---

    /// Reads all machine rows visible on the XTi scale (`MACH:READ`).
    pub async fn list_machine_params(&mut self) -> Result<Vec<XtiMachineParams>, DriverError> {
        let batch = self.send_instruction("MACH", "READ", &[]).await?;
        Ok(batch
            .records
            .iter()
            .map(XtiMachineParams::from_wire_record)
            .collect())
    }

    /// Reads the target XTi machine configuration.
    ///
    /// - When `machine_id` is `Some(mid)`, queries `MACH:READONE` with `F1 = mid`.
    /// - When `None`, queries `MACH:READ` and prefers the row matching this driver's
    ///   configured IP address (`IPAD`) or banner `SerialNumber`, falling back to the first row.
    pub async fn read_machine_params(
        &mut self,
        machine_id: Option<&str>,
    ) -> Result<XtiMachineParams, DriverError> {
        if let Some(mid) = machine_id {
            let fields = vec![("F1".to_string(), mid.as_bytes().to_vec())];
            let batch = self.send_instruction("MACH", "READONE", &fields).await?;
            let rec = batch.records.first().ok_or(DriverError::NotFound)?;
            return Ok(XtiMachineParams::from_wire_record(rec));
        }

        let rows = self.list_machine_params().await?;
        if rows.is_empty() {
            return Err(DriverError::NotFound);
        }
        if let Some(found) = rows
            .iter()
            .find(|m| m.ip_address() == Some(self.config.host.as_str()))
        {
            return Ok(found.clone());
        }
        if let Some(serial) = self.banner.as_ref().and_then(|b| b.get("SerialNumber"))
            && let Some(found) = rows.iter().find(|m| m.machine_id() == Some(serial))
        {
            return Ok(found.clone());
        }
        if let Some(banner) = self.banner.as_ref() {
            for mac_key in ["MACAddress", "WirelessMACAddress"] {
                if let Some(mac) = banner.get(mac_key).filter(|s| !s.is_empty())
                    && let Some(found) = rows.iter().find(|m| {
                        m.machine_id()
                            .is_some_and(|mid| mid.eq_ignore_ascii_case(mac))
                    })
                {
                    return Ok(found.clone());
                }
            }
        }
        if let Some(found) = rows
            .iter()
            .find(|m| m.machine_id().is_some_and(|mid| !mid.trim().is_empty()))
        {
            return Ok(found.clone());
        }
        rows.into_iter().next().ok_or(DriverError::NotFound)
    }

    /// Safe Read-Modify-Write update for `MACH`:
    /// reads the current record, applies `patch` (filtering out all RO fields with a warning),
    /// strips wire-RO fields, and writes back with `MACH:WRITE`.
    pub async fn write_machine_params(
        &mut self,
        machine_id: Option<&str>,
        patch: &BTreeMap<String, String>,
    ) -> Result<XtiMachineParams, DriverError> {
        let mut current = self.read_machine_params(machine_id).await?;
        let _ = current.apply_patch(patch);
        let wire = current.to_wire_write_fields()?;
        let _ = self.send_instruction("MACH", "WRITE", &wire).await?;
        Ok(current)
    }

    // --- Global / Network Parameters (`SYS`) ---

    /// Reads the singleton `SYS` global/network parameters (`SYS:READ`).
    pub async fn read_network_params(&mut self) -> Result<XtiNetworkParams, DriverError> {
        let batch = self.send_instruction("SYS", "READ", &[]).await?;
        let rec = batch.records.first().ok_or(DriverError::NotFound)?;
        Ok(XtiNetworkParams::from_wire_record(rec))
    }

    /// Safe Read-Modify-Write update for `SYS`:
    /// reads the current singleton record, applies `patch` (filtering out RO fields with a warning),
    /// strips wire-RO fields (`DB.SCHEMA.VERSION`), and writes back with `SYS:WRITE`.
    pub async fn write_network_params(
        &mut self,
        patch: &BTreeMap<String, String>,
    ) -> Result<XtiNetworkParams, DriverError> {
        let mut current = self.read_network_params().await?;
        let _ = current.apply_patch(patch);
        let wire = current.to_wire_write_fields();
        let _ = self.send_instruction("SYS", "WRITE", &wire).await?;
        Ok(current)
    }

    // --- Local Printer Configuration (`LPC`) & Printer Registry (`PTR`) ---

    /// Lists all local printer configuration records (`LPC:READ`).
    pub async fn list_local_printers(&mut self) -> Result<Vec<XtiLocalPrinterConfig>, DriverError> {
        let batch = self.send_instruction("LPC", "READ", &[]).await?;
        Ok(batch
            .records
            .iter()
            .map(XtiLocalPrinterConfig::from_wire_record)
            .collect())
    }

    /// Reads a single local printer configuration by `PID` (`LPC:READONE`).
    pub async fn read_local_printer(
        &mut self,
        printer_id: u32,
    ) -> Result<Option<XtiLocalPrinterConfig>, DriverError> {
        let fields = vec![("F1".to_string(), printer_id.to_string().into_bytes())];
        Ok(self
            .send_read_one("LPC", &fields)
            .await?
            .as_ref()
            .map(XtiLocalPrinterConfig::from_wire_record))
    }

    /// Safe Read-Modify-Write update for `LPC:WRITE`.
    pub async fn write_local_printer(
        &mut self,
        printer_id: u32,
        patch: &BTreeMap<String, String>,
    ) -> Result<XtiLocalPrinterConfig, DriverError> {
        let mut current = self
            .read_local_printer(printer_id)
            .await?
            .unwrap_or_else(|| XtiLocalPrinterConfig::new(printer_id));
        current.apply_patch(patch);
        let wire = current.to_wire_write_fields()?;
        let _ = self.send_instruction("LPC", "WRITE", &wire).await?;
        Ok(current)
    }

    /// Lists printer registry records (`PTR:READ`).
    pub async fn list_printers(&mut self) -> Result<Vec<XtiPrinterRecord>, DriverError> {
        let batch = self.send_instruction("PTR", "READ", &[]).await?;
        Ok(batch
            .records
            .iter()
            .map(XtiPrinterRecord::from_wire_record)
            .collect())
    }

    /// Lists operator security roles defined on the XTi scale (`ORL:READ`).
    pub async fn list_operator_roles(&mut self) -> Result<Vec<XtiOperatorRole>, DriverError> {
        let batch = self.send_instruction("ORL", "READ", &[]).await?;
        batch.records.iter().map(role_from_xti_record).collect()
    }
}
