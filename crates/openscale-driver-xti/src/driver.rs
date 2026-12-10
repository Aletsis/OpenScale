use std::collections::BTreeMap;
use std::time::Duration;

use async_trait::async_trait;
use openscale_domain::{
    BarcodeFormat, Department, DeptTotals, GrandTotals, GroupTotals, KeyboardDeployPayload,
    LabelFormat, MachTotals, MediaAsset, MoneyCents, OperatorTotals, Plu, PluKey, PluTotals,
    ScaleFamily, ScaleOperatorRecord, StoredText, Tare, TaxRate,
};
use openscale_driver::{DriverCapabilities, DriverError, ScaleDateTime, ScaleDriver, ScaleInfo};
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;
use uuid::Uuid;

use crate::codec::{plu_to_xti_fields, xti_record_to_plu};
use crate::control::{
    XtiAssetInfo, XtiDateTimeOptions, XtiDiagnostics, XtiRebootType, encode_datetime_write,
    parse_asset_record, parse_diagnostics_record, parse_xti_datetime,
};
use crate::machine_params::XtiMachineParams;
use crate::master_tables::{
    barcode_from_xti_record, barcode_to_xti_fields, dept_from_xti_record, dept_to_xti_fields,
    label_from_xti_record, label_to_xti_fields, map_xti_text_table, media_from_xti_record,
    stored_text_from_xti_record, stored_text_to_xti_fields, tare_from_xti_record,
    tare_to_xti_fields, tax_from_xti_record, tax_to_xti_fields,
};
use crate::network_params::XtiNetworkParams;
use crate::operators::{
    XtiOperatorRole, operator_from_xti_record, operator_to_xti_fields, role_from_xti_record,
};
use crate::printer_params::{XtiLocalPrinterConfig, XtiPrinterRecord};
use crate::protocol::{
    ResponseBatch, XTI_DATA_PORT, XtiBanner, encode_instruction, read_banner, read_response_batch,
};
use crate::sales::{
    dept_totals_from_xti_record, grand_totals_from_xti_record, group_totals_from_xti_record,
    mach_totals_from_xti_record, operator_totals_from_xti_record, plu_totals_from_xti_record,
};

const XTI_MAX_DID: u32 = 999_999;
const XTI_MAX_PLU_NUMBER: u64 = 99_999_999_999_999;

#[derive(Debug, Clone)]
pub struct XtiDriverConfig {
    pub host: String,
    pub port: u16,
    pub io_timeout: Duration,
    pub store_id: Uuid,
}

impl XtiDriverConfig {
    pub fn new(host: impl Into<String>, store_id: Uuid) -> Self {
        Self {
            host: host.into(),
            port: XTI_DATA_PORT,
            io_timeout: Duration::from_secs(5),
            store_id,
        }
    }
}

/// Persistent TCP driver for Avery Berkel XTi / XTRA scales (`XtraDataPort`).
pub struct XtiDriver {
    config: XtiDriverConfig,
    stream: Option<TcpStream>,
    banner: Option<XtiBanner>,
}

impl XtiDriver {
    pub fn new(config: XtiDriverConfig) -> Self {
        Self {
            config,
            stream: None,
            banner: None,
        }
    }

    pub fn banner(&self) -> Option<&XtiBanner> {
        self.banner.as_ref()
    }

    async fn send_instruction(
        &mut self,
        table_id: &str,
        action_id: &str,
        fields: &[(String, Vec<u8>)],
    ) -> Result<ResponseBatch, DriverError> {
        // Bulk table reads (e.g. PLU:READ with 700+ records) transfer the entire catalog
        // in one response batch and need a wider read deadline than single-record ops.
        let read_timeout = if action_id == "READ" {
            self.config.io_timeout.max(Duration::from_secs(30))
        } else {
            self.config.io_timeout
        };
        self.send_instruction_with_timeout(table_id, action_id, fields, read_timeout)
            .await
    }

    async fn send_instruction_with_timeout(
        &mut self,
        table_id: &str,
        action_id: &str,
        fields: &[(String, Vec<u8>)],
        read_timeout: Duration,
    ) -> Result<ResponseBatch, DriverError> {
        let payload = encode_instruction(table_id, action_id, fields);
        let write_timeout = self.config.io_timeout;

        let batch_res: Result<ResponseBatch, DriverError> = {
            let stream = self.stream.as_mut().ok_or(DriverError::NotConnected)?;
            async {
                tokio::time::timeout(write_timeout, stream.write_all(&payload))
                    .await
                    .map_err(|_| DriverError::Timeout)??;
                tokio::time::timeout(write_timeout, stream.flush())
                    .await
                    .map_err(|_| DriverError::Timeout)??;
                let batch = tokio::time::timeout(read_timeout, read_response_batch(stream))
                    .await
                    .map_err(|_| DriverError::Timeout)??;
                Ok(batch)
            }
            .await
        };

        let batch = match batch_res {
            Ok(batch) => batch,
            Err(err) => {
                tracing::warn!(
                    host = %self.config.host,
                    port = self.config.port,
                    table = table_id,
                    action = action_id,
                    error = %err,
                    "XTi instruction failed"
                );
                if matches!(err, DriverError::Io(_) | DriverError::Timeout) {
                    self.stream = None;
                    self.banner = None;
                }
                return Err(err);
            }
        };

        if !batch.is_ok() {
            tracing::warn!(
                host = %self.config.host,
                table = table_id,
                action = action_id,
                status = %batch.status(),
                message = ?batch.message(),
                "XTi instruction returned non-OK status"
            );
            return Err(DriverError::Protocol {
                code: batch.status().parse::<i32>().ok(),
                message: batch.message().map(ToOwned::to_owned).unwrap_or_else(|| {
                    format!(
                        "{table_id}:{action_id} failed with STATUS={}",
                        batch.status()
                    )
                }),
            });
        }

        tracing::debug!(
            host = %self.config.host,
            table = table_id,
            action = action_id,
            records = batch.records.len(),
            "XTi instruction completed"
        );
        Ok(batch)
    }

    /// Lists PLUs with an optional `SQLW` WHERE clause filter (XTi native capability).
    pub async fn list_plus_filtered(
        &mut self,
        from: Option<PluKey>,
        to: Option<PluKey>,
        sql_where: Option<&str>,
    ) -> Result<Vec<Plu>, DriverError> {
        let from_key = from.unwrap_or(PluKey::new(1, 1)?);
        let to_key = to.unwrap_or(PluKey::new(XTI_MAX_DID, XTI_MAX_PLU_NUMBER)?);

        let mut fields = vec![
            ("F1".to_string(), from_key.did.to_string().into_bytes()),
            ("F2".to_string(), from_key.plu.to_string().into_bytes()),
            ("T1".to_string(), to_key.did.to_string().into_bytes()),
            ("T2".to_string(), to_key.plu.to_string().into_bytes()),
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
    pub async fn read_diagnostics(&mut self) -> Result<XtiDiagnostics, DriverError> {
        let batch = self.send_instruction("DIAG", "READONE", &[]).await?;
        let rec = batch.records.first().ok_or(DriverError::NotFound)?;
        Ok(parse_diagnostics_record(rec))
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
        let batch = self.send_instruction("LPC", "READONE", &fields).await?;
        Ok(batch
            .records
            .first()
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

#[async_trait]
impl ScaleDriver for XtiDriver {
    fn capabilities(&self) -> DriverCapabilities {
        DriverCapabilities::xti_default()
    }

    async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
        let addr = format!("{}:{}", self.config.host, self.config.port);
        let mut stream = tokio::time::timeout(self.config.io_timeout, TcpStream::connect(&addr))
            .await
            .map_err(|_| {
                tracing::error!(addr = %addr, "XTi TCP connection timed out");
                DriverError::Timeout
            })?
            .map_err(|e| {
                tracing::error!(addr = %addr, error = %e, "XTi TCP connection failed");
                DriverError::ConnectionFailed(format!("{addr}: {e}"))
            })?;

        // XTi sends its XML Banner immediately upon TCP connection
        let banner = tokio::time::timeout(self.config.io_timeout, read_banner(&mut stream))
            .await
            .map_err(|_| {
                tracing::error!(addr = %addr, "XTi banner read timed out");
                DriverError::Timeout
            })?
            .inspect_err(|err| {
                tracing::error!(addr = %addr, error = %err, "XTi banner read failed");
            })?;

        self.stream = Some(stream);
        self.banner = Some(banner);
        let info = self.get_info().await?;
        tracing::info!(
            addr = %addr,
            model = %info.model,
            serial = ?info.serial_number,
            firmware = %info.firmware_version,
            "Connected to Avery Berkel XTi scale"
        );
        Ok(info)
    }

    async fn disconnect(&mut self) -> Result<(), DriverError> {
        if let Some(mut stream) = self.stream.take() {
            tracing::debug!(
                host = %self.config.host,
                port = self.config.port,
                "Disconnecting from XTi scale"
            );
            let _ = stream.shutdown().await;
        }
        self.banner = None;
        Ok(())
    }

    async fn ping(&mut self) -> Result<(), DriverError> {
        // Real XTi firmware (e.g. 5.1.4.270) executes TABLE_ID directly against its internal
        // SQLite DB and does not have a "PING" table. A zero-row PLU query with SQLW="1=0"
        // verifies live DB + TCP roundtrip without transferring any PLU records.
        let fields = vec![("SQLW".to_string(), b"1=0".to_vec())];
        let _ = self.send_instruction("PLU", "READ", &fields).await?;
        Ok(())
    }

    async fn get_info(&mut self) -> Result<ScaleInfo, DriverError> {
        let banner = self.banner.as_ref().ok_or(DriverError::NotConnected)?;
        let model_prefix = banner
            .get("Model")
            .or_else(|| banner.get("ScaleType"))
            .unwrap_or("XTi");
        let model = match banner.get("ModelNumber") {
            Some(m) if !m.is_empty() && m.chars().all(|c| c.is_ascii_digit()) => {
                format!("{model_prefix}{m}")
            }
            Some(m) if !m.is_empty() => m.to_string(),
            _ => model_prefix.to_string(),
        };
        Ok(ScaleInfo {
            family: ScaleFamily::AveryBerkelXti,
            model,
            serial_number: banner.get("SerialNumber").map(ToOwned::to_owned),
            firmware_version: banner.get("ScaleVersion").unwrap_or_default().to_string(),
            protocol_version: banner.get("Schema Number").map(ToOwned::to_owned),
            mac_address: banner.get("MACAddress").map(ToOwned::to_owned),
            requires_auth: banner.requires_auth(),
        })
    }

    async fn get_datetime(&mut self) -> Result<ScaleDateTime, DriverError> {
        let batch = self.send_instruction("DT", "READONE", &[]).await?;
        let rec = batch.records.first().ok_or(DriverError::NotFound)?;
        let raw = rec
            .get("DT")
            .map(|b| String::from_utf8_lossy(b).into_owned())
            .ok_or_else(|| DriverError::Protocol {
                code: None,
                message: "DT:READONE response missing DT field".to_string(),
            })?;
        parse_xti_datetime(&raw)
    }

    async fn set_datetime(&mut self, dt: ScaleDateTime) -> Result<(), DriverError> {
        self.set_datetime_with_options(dt, XtiDateTimeOptions::default())
            .await
    }

    async fn read_plu(&mut self, key: PluKey) -> Result<Option<Plu>, DriverError> {
        let fields = vec![
            ("F1".to_string(), key.did.to_string().into_bytes()),
            ("F2".to_string(), key.plu.to_string().into_bytes()),
        ];
        let batch = self.send_instruction("PLU", "READONE", &fields).await?;
        match batch.records.first() {
            Some(rec) => Ok(Some(xti_record_to_plu(rec, self.config.store_id)?)),
            None => Ok(None),
        }
    }

    async fn list_plus(
        &mut self,
        from: Option<PluKey>,
        to: Option<PluKey>,
    ) -> Result<Vec<Plu>, DriverError> {
        self.list_plus_filtered(from, to, None).await
    }

    async fn count_plus(&mut self) -> Result<u64, DriverError> {
        let all = self.list_plus(None, None).await?;
        Ok(all.len() as u64)
    }

    async fn upsert_plu(&mut self, plu: &Plu) -> Result<(), DriverError> {
        let fields = plu_to_xti_fields(plu)?;
        let _ = self.send_instruction("PLU", "WRITE", &fields).await?;
        Ok(())
    }

    /// Safe XTi price change: `READONE` -> patch `P1` / `P2FS` -> `PLU:WRITE`.
    async fn change_price(
        &mut self,
        key: PluKey,
        price_1: MoneyCents,
        price_2: Option<MoneyCents>,
        _price_3: Option<MoneyCents>,
    ) -> Result<(), DriverError> {
        let mut plu = self.read_plu(key).await?.ok_or(DriverError::NotFound)?;
        plu.price_1 = price_1;
        if let Some(p2) = price_2 {
            plu.price_2 = p2;
        }
        self.upsert_plu(&plu).await
    }

    async fn delete_plu(&mut self, key: PluKey) -> Result<(), DriverError> {
        let fields = vec![
            ("F1".to_string(), key.did.to_string().into_bytes()),
            ("F2".to_string(), key.plu.to_string().into_bytes()),
        ];
        let _ = self.send_instruction("PLU", "DELETEONE", &fields).await?;
        Ok(())
    }

    async fn upload_keyboard_design(
        &mut self,
        payload: &KeyboardDeployPayload,
    ) -> Result<usize, DriverError> {
        let kid = payload.menu_id.max(1);
        let filename = format!("keyboard_{kid}.xml");
        let fields = vec![
            ("KID".to_string(), kid.to_string().into_bytes()),
            ("CLOB".to_string(), payload.xml.as_bytes().to_vec()),
            ("CLOBFILE".to_string(), filename.into_bytes()),
        ];
        let _ = self.send_instruction("DKYB", "WRITE", &fields).await?;
        Ok(payload.keys.len().max(1))
    }

    // --- Master Tables (`DEPT`, `CONT`, `TAX`, `MSG`, `BCODE`, `LFMT`, `MEDIA`) ---

    async fn read_department(&mut self, did: u32) -> Result<Option<Department>, DriverError> {
        if did == 0 {
            return Ok(None);
        }
        let fields = vec![("F1".to_string(), did.to_string().into_bytes())];
        let batch = self.send_instruction("DEPT", "READONE", &fields).await?;
        match batch.records.first() {
            Some(rec) => Ok(Some(dept_from_xti_record(rec, self.config.store_id)?)),
            None => Ok(None),
        }
    }

    async fn upsert_department(&mut self, dept: &Department) -> Result<(), DriverError> {
        let fields = dept_to_xti_fields(dept)?;
        let _ = self.send_instruction("DEPT", "WRITE", &fields).await?;
        Ok(())
    }

    async fn list_departments(&mut self) -> Result<Vec<Department>, DriverError> {
        let batch = self.send_instruction("DEPT", "READ", &[]).await?;
        batch
            .records
            .iter()
            .map(|r| dept_from_xti_record(r, self.config.store_id))
            .collect()
    }

    async fn read_tare(&mut self, cid: u16) -> Result<Option<Tare>, DriverError> {
        let fields = vec![("F1".to_string(), cid.to_string().into_bytes())];
        let batch = self.send_instruction("CONT", "READONE", &fields).await?;
        match batch.records.first() {
            Some(rec) => Ok(Some(tare_from_xti_record(rec, self.config.store_id)?)),
            None => Ok(None),
        }
    }

    async fn upsert_tare(&mut self, tare: &Tare) -> Result<(), DriverError> {
        let fields = tare_to_xti_fields(tare)?;
        let _ = self.send_instruction("CONT", "WRITE", &fields).await?;
        Ok(())
    }

    async fn list_tares(&mut self) -> Result<Vec<Tare>, DriverError> {
        let batch = self.send_instruction("CONT", "READ", &[]).await?;
        batch
            .records
            .iter()
            .map(|r| tare_from_xti_record(r, self.config.store_id))
            .collect()
    }

    async fn read_tax_rate(&mut self, tax_id: u8) -> Result<Option<TaxRate>, DriverError> {
        let fields = vec![("F1".to_string(), tax_id.to_string().into_bytes())];
        let batch = self.send_instruction("TAX", "READONE", &fields).await?;
        match batch.records.first() {
            Some(rec) => Ok(Some(tax_from_xti_record(rec, self.config.store_id)?)),
            None => Ok(None),
        }
    }

    async fn upsert_tax_rate(&mut self, tax: &TaxRate) -> Result<(), DriverError> {
        let fields = tax_to_xti_fields(tax)?;
        let _ = self.send_instruction("TAX", "WRITE", &fields).await?;
        Ok(())
    }

    async fn list_tax_rates(&mut self) -> Result<Vec<TaxRate>, DriverError> {
        let batch = self.send_instruction("TAX", "READ", &[]).await?;
        batch
            .records
            .iter()
            .map(|r| tax_from_xti_record(r, self.config.store_id))
            .collect()
    }

    async fn read_stored_text(
        &mut self,
        text_id: u32,
        table: u8,
    ) -> Result<Option<StoredText>, DriverError> {
        let sttid = map_xti_text_table(table);
        let fields = vec![
            ("F1".to_string(), sttid.to_string().into_bytes()),
            ("F2".to_string(), text_id.to_string().into_bytes()),
        ];
        let batch = self.send_instruction("MSG", "READONE", &fields).await?;
        match batch.records.first() {
            Some(rec) => Ok(Some(stored_text_from_xti_record(
                rec,
                self.config.store_id,
            )?)),
            None => Ok(None),
        }
    }

    async fn upsert_stored_text(
        &mut self,
        text: &StoredText,
        table: u8,
    ) -> Result<(), DriverError> {
        let fields = stored_text_to_xti_fields(text, table)?;
        let _ = self.send_instruction("MSG", "WRITE", &fields).await?;
        Ok(())
    }

    async fn list_stored_texts(&mut self) -> Result<Vec<StoredText>, DriverError> {
        let batch = self.send_instruction("MSG", "READ", &[]).await?;
        batch
            .records
            .iter()
            .map(|r| stored_text_from_xti_record(r, self.config.store_id))
            .collect()
    }

    async fn read_barcode_format(
        &mut self,
        bid: u16,
    ) -> Result<Option<BarcodeFormat>, DriverError> {
        let fields = vec![("F1".to_string(), bid.to_string().into_bytes())];
        let batch = self.send_instruction("BCODE", "READONE", &fields).await?;
        match batch.records.first() {
            Some(rec) => Ok(Some(barcode_from_xti_record(rec, self.config.store_id)?)),
            None => Ok(None),
        }
    }

    async fn upsert_barcode_format(&mut self, fmt: &BarcodeFormat) -> Result<(), DriverError> {
        let fields = barcode_to_xti_fields(fmt)?;
        let _ = self.send_instruction("BCODE", "WRITE", &fields).await?;
        Ok(())
    }

    async fn list_barcode_formats(&mut self) -> Result<Vec<BarcodeFormat>, DriverError> {
        let batch = self.send_instruction("BCODE", "READ", &[]).await?;
        batch
            .records
            .iter()
            .map(|r| barcode_from_xti_record(r, self.config.store_id))
            .collect()
    }

    async fn set_default_barcode_format(&mut self, bid: u16) -> Result<(), DriverError> {
        if bid > 32 {
            return Err(DriverError::Protocol {
                code: None,
                message: format!("XTi MACH.BIDLD must be in 0..=32, got {bid}"),
            });
        }
        let patch = BTreeMap::from([("BIDLD".to_string(), bid.to_string())]);
        let _ = self.write_machine_params(None, &patch).await?;
        Ok(())
    }

    async fn read_media_asset(&mut self, media_id: u32) -> Result<Option<MediaAsset>, DriverError> {
        let fields = vec![
            ("F1".to_string(), media_id.to_string().into_bytes()),
            ("RM".to_string(), b"1".to_vec()),
        ];
        let batch = self.send_instruction("MEDIA", "READONE", &fields).await?;
        Ok(batch
            .records
            .first()
            .map(|rec| media_from_xti_record(rec, media_id, self.config.store_id)))
    }

    async fn read_label_format(&mut self, pfid: u16) -> Result<Option<LabelFormat>, DriverError> {
        let fields = vec![("F1".to_string(), pfid.to_string().into_bytes())];
        let batch = self.send_instruction("LFMT", "READONE", &fields).await?;
        match batch.records.first() {
            Some(rec) => Ok(Some(label_from_xti_record(rec, self.config.store_id)?)),
            None => Ok(None),
        }
    }

    async fn upsert_label_format(&mut self, fmt: &LabelFormat) -> Result<(), DriverError> {
        let fields = label_to_xti_fields(fmt)?;
        let _ = self.send_instruction("LFMT", "WRITE", &fields).await?;
        Ok(())
    }

    async fn list_label_formats(&mut self) -> Result<Vec<LabelFormat>, DriverError> {
        let batch = self.send_instruction("LFMT", "READ", &[]).await?;
        batch
            .records
            .iter()
            .map(|r| label_from_xti_record(r, self.config.store_id))
            .collect()
    }

    // --- Operators (`OPR`) ---

    async fn read_operator(
        &mut self,
        operator_id: u8,
    ) -> Result<Option<ScaleOperatorRecord>, DriverError> {
        let fields = vec![("F1".to_string(), operator_id.to_string().into_bytes())];
        let batch = self.send_instruction("OPR", "READONE", &fields).await?;
        match batch.records.first() {
            Some(rec) => Ok(Some(operator_from_xti_record(rec)?)),
            None => Ok(None),
        }
    }

    async fn upsert_operator(&mut self, operator: &ScaleOperatorRecord) -> Result<(), DriverError> {
        let fields = operator_to_xti_fields(operator)?;
        let _ = self.send_instruction("OPR", "WRITE", &fields).await?;
        Ok(())
    }

    async fn list_operators(&mut self) -> Result<Vec<ScaleOperatorRecord>, DriverError> {
        let batch = self.send_instruction("OPR", "READ", &[]).await?;
        batch.records.iter().map(operator_from_xti_record).collect()
    }

    // --- Sales & Totals (`GTOT`, `DTOT`, `LGTOT`, `OTOT`, `MCTOT`, `PLUTOT`) ---

    async fn read_grand_totals(&mut self, period: u8) -> Result<Option<GrandTotals>, DriverError> {
        let fields = vec![("TTRC".to_string(), period.to_string().into_bytes())];
        let batch = self.send_instruction("GTOT", "READ", &fields).await?;
        Ok(batch
            .records
            .first()
            .map(|rec| grand_totals_from_xti_record(rec, period)))
    }

    async fn list_dept_totals(&mut self, period: u8) -> Result<Vec<DeptTotals>, DriverError> {
        let fields = vec![("TTRC".to_string(), period.to_string().into_bytes())];
        let batch = self.send_instruction("DTOT", "READ", &fields).await?;
        batch
            .records
            .iter()
            .map(|rec| dept_totals_from_xti_record(rec, period))
            .collect()
    }

    async fn read_group_totals(
        &mut self,
        period: u8,
        group_id: u32,
    ) -> Result<Option<GroupTotals>, DriverError> {
        let fields = vec![
            ("TTRC".to_string(), period.to_string().into_bytes()),
            ("F1".to_string(), group_id.to_string().into_bytes()),
            ("T1".to_string(), group_id.to_string().into_bytes()),
        ];
        let batch = self.send_instruction("LGTOT", "READ", &fields).await?;
        Ok(batch
            .records
            .first()
            .map(|rec| group_totals_from_xti_record(rec, period, group_id)))
    }

    async fn read_operator_totals(
        &mut self,
        period: u8,
        operator_id: u32,
    ) -> Result<Option<OperatorTotals>, DriverError> {
        let fields = vec![
            ("TTRC".to_string(), period.to_string().into_bytes()),
            ("F1".to_string(), operator_id.to_string().into_bytes()),
            ("T1".to_string(), operator_id.to_string().into_bytes()),
        ];
        let batch = self.send_instruction("OTOT", "READ", &fields).await?;
        Ok(batch
            .records
            .first()
            .map(|rec| operator_totals_from_xti_record(rec, period, operator_id)))
    }

    async fn read_mach_totals(&mut self, period: u8) -> Result<Option<MachTotals>, DriverError> {
        let fields = vec![("TTRC".to_string(), period.to_string().into_bytes())];
        let batch = self.send_instruction("MCTOT", "READ", &fields).await?;
        Ok(batch
            .records
            .first()
            .map(|rec| mach_totals_from_xti_record(rec, period)))
    }

    async fn list_plu_totals(&mut self, period: u8) -> Result<Vec<PluTotals>, DriverError> {
        let fields = vec![("TTRC".to_string(), period.to_string().into_bytes())];
        let batch = self.send_instruction("PLUTOT", "READ", &fields).await?;
        batch
            .records
            .iter()
            .map(|rec| plu_totals_from_xti_record(rec, period))
            .collect()
    }

    async fn read_machine_config_json(
        &mut self,
        machine_id: Option<&str>,
    ) -> Result<serde_json::Value, DriverError> {
        let params = Self::read_machine_params(self, machine_id).await?;
        serde_json::to_value(params).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XtiMachineParams: {e}"),
        })
    }

    async fn write_machine_config_json(
        &mut self,
        machine_id: Option<&str>,
        payload: serde_json::Value,
    ) -> Result<serde_json::Value, DriverError> {
        let patch: BTreeMap<String, String> =
            serde_json::from_value(payload).map_err(|e| DriverError::Protocol {
                code: None,
                message: format!("invalid XTi machine params patch: {e}"),
            })?;
        let updated = Self::write_machine_params(self, machine_id, &patch).await?;
        serde_json::to_value(updated).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XtiMachineParams: {e}"),
        })
    }

    async fn read_network_config_json(&mut self) -> Result<serde_json::Value, DriverError> {
        let params = Self::read_network_params(self).await?;
        serde_json::to_value(params).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XtiNetworkParams: {e}"),
        })
    }

    async fn write_network_config_json(
        &mut self,
        payload: serde_json::Value,
    ) -> Result<serde_json::Value, DriverError> {
        let patch: BTreeMap<String, String> =
            serde_json::from_value(payload).map_err(|e| DriverError::Protocol {
                code: None,
                message: format!("invalid XTi network params patch: {e}"),
            })?;
        let updated = Self::write_network_params(self, &patch).await?;
        serde_json::to_value(updated).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XtiNetworkParams: {e}"),
        })
    }

    async fn list_local_printers_json(&mut self) -> Result<serde_json::Value, DriverError> {
        let printers = Self::list_local_printers(self).await?;
        serde_json::to_value(printers).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XtiLocalPrinterConfig list: {e}"),
        })
    }

    async fn write_local_printer_json(
        &mut self,
        printer_id: u32,
        payload: serde_json::Value,
    ) -> Result<serde_json::Value, DriverError> {
        let patch: BTreeMap<String, String> =
            serde_json::from_value(payload).map_err(|e| DriverError::Protocol {
                code: None,
                message: format!("invalid XTi local printer patch: {e}"),
            })?;
        let updated = Self::write_local_printer(self, printer_id, &patch).await?;
        serde_json::to_value(updated).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XtiLocalPrinterConfig: {e}"),
        })
    }

    async fn list_printers_json(&mut self) -> Result<serde_json::Value, DriverError> {
        let printers = Self::list_printers(self).await?;
        serde_json::to_value(printers).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XtiPrinterRecord list: {e}"),
        })
    }

    async fn read_asset_info_json(&mut self) -> Result<serde_json::Value, DriverError> {
        let info = Self::read_asset_info(self).await?;
        serde_json::to_value(info).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XtiAssetInfo: {e}"),
        })
    }

    async fn read_diagnostics_json(&mut self) -> Result<serde_json::Value, DriverError> {
        let diag = Self::read_diagnostics(self).await?;
        serde_json::to_value(diag).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XtiDiagnostics: {e}"),
        })
    }

    async fn reboot_scale(&mut self, mode: &str) -> Result<(), DriverError> {
        let reboot_type = match mode {
            "warm" => XtiRebootType::Warm,
            "cold" => XtiRebootType::Cold,
            "extended" => XtiRebootType::Extended,
            other => {
                return Err(DriverError::Protocol {
                    code: None,
                    message: format!("unknown XTi reboot type: {other}"),
                });
            }
        };
        Self::reboot(self, reboot_type).await
    }

    async fn list_operator_roles_json(&mut self) -> Result<serde_json::Value, DriverError> {
        let roles = Self::list_operator_roles(self).await?;
        serde_json::to_value(roles).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XtiOperatorRole list: {e}"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{encode_bytes, encode_map, read_bytes, read_map};
    use openscale_domain::types::new_id;
    use openscale_domain::{ProductType, SyncMetadata};
    use std::collections::BTreeMap;
    use tokio::net::TcpListener;

    type FieldPairs = Vec<(String, Vec<u8>)>;

    async fn send_response(socket: &mut TcpStream, status: &str, records: &[FieldPairs]) {
        let mut out = Vec::new();
        let meta = vec![("STATUS".to_string(), status.as_bytes().to_vec())];
        encode_map(&mut out, &meta);
        out.extend_from_slice(&(records.len() as u64).to_le_bytes());
        for rec in records {
            encode_map(&mut out, rec);
        }
        socket.write_all(&out).await.unwrap();
    }

    async fn spawn_mock_xti_server() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();

        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();

            // Send Banner XML immediately upon accept
            let banner = r#"<Banner>
                <Field name="ScaleType">XT</Field>
                <Field name="ModelNumber">XTi400</Field>
                <Field name="SerialNumber">12345678</Field>
                <Field name="ScaleVersion">5.3.0.0</Field>
                <Field name="Schema Number">5300</Field>
                <Field name="MACAddress">00:11:22:33:44:55</Field>
                <Field name="Authenticate">No</Field>
            </Banner>"#;
            let mut banner_buf = Vec::new();
            encode_bytes(&mut banner_buf, banner.as_bytes());
            socket.write_all(&banner_buf).await.unwrap();

            let mut store: BTreeMap<(u32, u64), FieldPairs> = BTreeMap::new();
            let mut current_dt = "2026-12-06T23:30:00.000-0600".to_string();
            let mut mach_store: BTreeMap<String, String> = BTreeMap::from([
                ("MID".to_string(), "12345678".to_string()),
                ("DESC".to_string(), "XTi Carniceria".to_string()),
                ("IPAD".to_string(), "127.0.0.1".to_string()),
                ("CAP".to_string(), "8".to_string()),
                ("DESCC".to_string(), "XTI-HOST".to_string()),
                ("BIDLD".to_string(), "1".to_string()),
                ("PTM".to_string(), "0".to_string()),
            ]);
            let mut sys_store: BTreeMap<String, String> = BTreeMap::from([
                ("DB.SCHEMA.VERSION".to_string(), "5.1.0.0".to_string()),
                ("XM.REGIONAL.COUNTRY".to_string(), "Mexico".to_string()),
                ("XM.GENERAL.BLEEP_BEHIND_ZERO".to_string(), "0".to_string()),
                ("XM.GENERAL.SPEAKER_VOLUME".to_string(), "5".to_string()),
            ]);
            let mut lpc_store: BTreeMap<u32, BTreeMap<String, String>> = BTreeMap::from([(
                1,
                BTreeMap::from([
                    ("PID".to_string(), "1".to_string()),
                    ("LDT".to_string(), "1".to_string()),
                    ("LTYCSM".to_string(), "0".to_string()),
                ]),
            )]);
            let mut dept_store: BTreeMap<u32, FieldPairs> = BTreeMap::new();
            let mut cont_store: BTreeMap<u16, FieldPairs> = BTreeMap::new();
            let mut tax_store: BTreeMap<u8, FieldPairs> = BTreeMap::new();
            let mut msg_store: BTreeMap<(u16, u32), FieldPairs> = BTreeMap::new();
            let mut bcode_store: BTreeMap<u16, FieldPairs> = BTreeMap::new();
            let mut lfmt_store: BTreeMap<u16, FieldPairs> = BTreeMap::new();
            let mut opr_store: BTreeMap<u8, FieldPairs> = BTreeMap::new();

            while let Ok(meta) = read_map(&mut socket).await {
                let inner_bytes = read_bytes(&mut socket).await.unwrap();
                let mut cursor = std::io::Cursor::new(inner_bytes);
                let payload = read_map(&mut cursor).await.unwrap();

                let table = String::from_utf8_lossy(meta.get("TABLE_ID").unwrap()).into_owned();
                let action = String::from_utf8_lossy(meta.get("ACTION_ID").unwrap()).into_owned();

                match (table.as_str(), action.as_str()) {
                    ("PING", "READ") => send_response(&mut socket, "0", &[]).await,
                    ("PLU", "WRITE") => {
                        let did: u32 = String::from_utf8_lossy(payload.get("DID").unwrap())
                            .parse()
                            .unwrap();
                        let plu: u64 = String::from_utf8_lossy(payload.get("PLU").unwrap())
                            .parse()
                            .unwrap();
                        store.insert((did, plu), payload.into_iter().collect());
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("PLU", "READONE") => {
                        let did: u32 = String::from_utf8_lossy(payload.get("F1").unwrap())
                            .parse()
                            .unwrap();
                        let plu: u64 = String::from_utf8_lossy(payload.get("F2").unwrap())
                            .parse()
                            .unwrap();
                        if let Some(rec) = store.get(&(did, plu)) {
                            send_response(&mut socket, "0", std::slice::from_ref(rec)).await;
                        } else {
                            send_response(&mut socket, "0", &[]).await;
                        }
                    }
                    ("PLU", "READ") => {
                        let all: Vec<FieldPairs> = store.values().cloned().collect();
                        send_response(&mut socket, "0", &all).await;
                    }
                    ("PLU", "DELETEONE") => {
                        let did: u32 = String::from_utf8_lossy(payload.get("F1").unwrap())
                            .parse()
                            .unwrap();
                        let plu: u64 = String::from_utf8_lossy(payload.get("F2").unwrap())
                            .parse()
                            .unwrap();
                        store.remove(&(did, plu));
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("DKYB", "WRITE") => {
                        assert!(payload.contains_key("KID"));
                        assert!(payload.contains_key("CLOB"));
                        assert!(payload.contains_key("CLOBFILE"));
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("DT", "READONE") => {
                        let rec = vec![("DT".to_string(), current_dt.clone().into_bytes())];
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("DT", "WRITE") => {
                        assert!(payload.contains_key("TSRC"));
                        assert!(payload.contains_key("TZOFF"));
                        current_dt =
                            String::from_utf8_lossy(payload.get("DT").unwrap()).into_owned();
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("REB", "WRITE") => {
                        assert!(payload.contains_key("RT"));
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("ASSET", "READONE") => {
                        let xml = r#"<Asset><Field name="Board">XTi-Rev2</Field><Field name="Printer">Thermal-2in</Field></Asset>"#;
                        let rec = vec![("CLOB".to_string(), xml.as_bytes().to_vec())];
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("DIAG", "READONE") => {
                        let rec = vec![("STATUS_OK".to_string(), b"1".to_vec())];
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("MACH", "READ") => {
                        let rec: FieldPairs = mach_store
                            .iter()
                            .map(|(k, v)| (k.clone(), v.as_bytes().to_vec()))
                            .collect();
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("MACH", "READONE") => {
                        let f1 = String::from_utf8_lossy(payload.get("F1").unwrap());
                        if mach_store.get("MID").map(String::as_str) == Some(f1.as_ref()) {
                            let rec: FieldPairs = mach_store
                                .iter()
                                .map(|(k, v)| (k.clone(), v.as_bytes().to_vec()))
                                .collect();
                            send_response(&mut socket, "0", &[rec]).await;
                        } else {
                            send_response(&mut socket, "0", &[]).await;
                        }
                    }
                    ("MACH", "WRITE") => {
                        // Wire-RO metrological fields MUST NOT be sent in MACH:WRITE
                        assert!(!payload.contains_key("CAP"));
                        assert!(!payload.contains_key("DESCC"));
                        assert!(payload.contains_key("MID"));
                        for (k, v) in payload {
                            mach_store.insert(k, String::from_utf8_lossy(&v).into_owned());
                        }
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("SYS", "READ") => {
                        let rec: FieldPairs = sys_store
                            .iter()
                            .map(|(k, v)| (k.clone(), v.as_bytes().to_vec()))
                            .collect();
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("SYS", "WRITE") => {
                        // Wire-RO DB.SCHEMA.VERSION MUST NOT be sent in SYS:WRITE
                        assert!(!payload.contains_key("DB.SCHEMA.VERSION"));
                        for (k, v) in payload {
                            sys_store.insert(k, String::from_utf8_lossy(&v).into_owned());
                        }
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("LPC", "READ") => {
                        let recs: Vec<FieldPairs> = lpc_store
                            .values()
                            .map(|m| {
                                m.iter()
                                    .map(|(k, v)| (k.clone(), v.as_bytes().to_vec()))
                                    .collect()
                            })
                            .collect();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("LPC", "READONE") => {
                        let pid: u32 = String::from_utf8_lossy(payload.get("F1").unwrap())
                            .parse()
                            .unwrap();
                        if let Some(m) = lpc_store.get(&pid) {
                            let rec: FieldPairs = m
                                .iter()
                                .map(|(k, v)| (k.clone(), v.as_bytes().to_vec()))
                                .collect();
                            send_response(&mut socket, "0", &[rec]).await;
                        } else {
                            send_response(&mut socket, "0", &[]).await;
                        }
                    }
                    ("LPC", "WRITE") => {
                        let pid: u32 = String::from_utf8_lossy(payload.get("PID").unwrap())
                            .parse()
                            .unwrap();
                        let map: BTreeMap<String, String> = payload
                            .into_iter()
                            .map(|(k, v)| (k, String::from_utf8_lossy(&v).into_owned()))
                            .collect();
                        lpc_store.insert(pid, map);
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("PTR", "READ") => {
                        let rec = vec![
                            ("PID".to_string(), b"1".to_vec()),
                            ("PD".to_string(), b"Local Thermal Printer".to_vec()),
                        ];
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("DEPT", "WRITE") => {
                        let did: u32 = String::from_utf8_lossy(payload.get("DID").unwrap())
                            .parse()
                            .unwrap();
                        dept_store.insert(did, payload.into_iter().collect());
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("DEPT", "READONE") => {
                        let did: u32 = String::from_utf8_lossy(payload.get("F1").unwrap())
                            .parse()
                            .unwrap();
                        let recs = dept_store
                            .get(&did)
                            .cloned()
                            .into_iter()
                            .collect::<Vec<_>>();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("DEPT", "READ") => {
                        let recs: Vec<FieldPairs> = dept_store.values().cloned().collect();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("CONT", "WRITE") => {
                        let cid: u16 = String::from_utf8_lossy(payload.get("CID").unwrap())
                            .parse()
                            .unwrap();
                        cont_store.insert(cid, payload.into_iter().collect());
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("CONT", "READONE") => {
                        let cid: u16 = String::from_utf8_lossy(payload.get("F1").unwrap())
                            .parse()
                            .unwrap();
                        let recs = cont_store
                            .get(&cid)
                            .cloned()
                            .into_iter()
                            .collect::<Vec<_>>();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("CONT", "READ") => {
                        let recs: Vec<FieldPairs> = cont_store.values().cloned().collect();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("TAX", "WRITE") => {
                        let txid: u8 = String::from_utf8_lossy(payload.get("TXID").unwrap())
                            .parse()
                            .unwrap();
                        tax_store.insert(txid, payload.into_iter().collect());
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("TAX", "READONE") => {
                        let txid: u8 = String::from_utf8_lossy(payload.get("F1").unwrap())
                            .parse()
                            .unwrap();
                        let recs = tax_store
                            .get(&txid)
                            .cloned()
                            .into_iter()
                            .collect::<Vec<_>>();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("TAX", "READ") => {
                        let recs: Vec<FieldPairs> = tax_store.values().cloned().collect();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("MSG", "WRITE") => {
                        let sttid: u16 = String::from_utf8_lossy(payload.get("STTID").unwrap())
                            .parse()
                            .unwrap();
                        let strid: u32 = String::from_utf8_lossy(payload.get("STRID").unwrap())
                            .parse()
                            .unwrap();
                        msg_store.insert((sttid, strid), payload.into_iter().collect());
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("MSG", "READONE") => {
                        let sttid: u16 = String::from_utf8_lossy(payload.get("F1").unwrap())
                            .parse()
                            .unwrap();
                        let strid: u32 = String::from_utf8_lossy(payload.get("F2").unwrap())
                            .parse()
                            .unwrap();
                        let recs = msg_store
                            .get(&(sttid, strid))
                            .cloned()
                            .into_iter()
                            .collect::<Vec<_>>();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("MSG", "READ") => {
                        let recs: Vec<FieldPairs> = msg_store.values().cloned().collect();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("BCODE", "WRITE") => {
                        let bid: u16 = String::from_utf8_lossy(payload.get("BID").unwrap())
                            .parse()
                            .unwrap();
                        bcode_store.insert(bid, payload.into_iter().collect());
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("BCODE", "READONE") => {
                        let bid: u16 = String::from_utf8_lossy(payload.get("F1").unwrap())
                            .parse()
                            .unwrap();
                        let recs = bcode_store
                            .get(&bid)
                            .cloned()
                            .into_iter()
                            .collect::<Vec<_>>();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("BCODE", "READ") => {
                        let recs: Vec<FieldPairs> = bcode_store.values().cloned().collect();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("LFMT", "WRITE") => {
                        let pfid: u16 = String::from_utf8_lossy(payload.get("PFID").unwrap())
                            .parse()
                            .unwrap();
                        lfmt_store.insert(pfid, payload.into_iter().collect());
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("LFMT", "READONE") => {
                        let pfid: u16 = String::from_utf8_lossy(payload.get("F1").unwrap())
                            .parse()
                            .unwrap();
                        let recs = lfmt_store
                            .get(&pfid)
                            .cloned()
                            .into_iter()
                            .collect::<Vec<_>>();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("LFMT", "READ") => {
                        let recs: Vec<FieldPairs> = lfmt_store.values().cloned().collect();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("MEDIA", "READONE") => {
                        let rec = vec![
                            ("MEID".to_string(), b"7".to_vec()),
                            ("DESC".to_string(), b"Logo Tienda".to_vec()),
                            ("MFE".to_string(), b"png".to_vec()),
                            ("BLOB".to_string(), vec![0x89, b'P', b'N', b'G']),
                        ];
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("OPR", "WRITE") => {
                        let opid: u8 = String::from_utf8_lossy(payload.get("OPID").unwrap())
                            .parse()
                            .unwrap();
                        opr_store.insert(opid, payload.into_iter().collect());
                        send_response(&mut socket, "0", &[]).await;
                    }
                    ("OPR", "READONE") => {
                        let opid: u8 = String::from_utf8_lossy(payload.get("F1").unwrap())
                            .parse()
                            .unwrap();
                        let recs = opr_store
                            .get(&opid)
                            .cloned()
                            .into_iter()
                            .collect::<Vec<_>>();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("OPR", "READ") => {
                        let recs: Vec<FieldPairs> = opr_store.values().cloned().collect();
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("ORL", "READ") => {
                        let recs = vec![
                            vec![
                                ("ORID".to_string(), b"1".to_vec()),
                                ("DESC".to_string(), b"std operator".to_vec()),
                            ],
                            vec![
                                ("ORID".to_string(), b"2".to_vec()),
                                ("DESC".to_string(), b"Manager".to_vec()),
                            ],
                        ];
                        send_response(&mut socket, "0", &recs).await;
                    }
                    ("GTOT", "READ") => {
                        let rec = vec![
                            ("CAG".to_string(), b"15000".to_vec()),
                            ("PPAG".to_string(), b"5000".to_vec()),
                            ("TCG".to_string(), b"10".to_vec()),
                            ("SAG".to_string(), b"20000".to_vec()),
                        ];
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("DTOT", "READ") => {
                        let rec = vec![
                            ("DID".to_string(), b"1".to_vec()),
                            ("CAG".to_string(), b"15000".to_vec()),
                            ("PPAG".to_string(), b"5000".to_vec()),
                            ("TCG".to_string(), b"10".to_vec()),
                        ];
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("LGTOT", "READ") => {
                        let rec = vec![
                            ("LGID".to_string(), b"2".to_vec()),
                            ("CAG".to_string(), b"4000".to_vec()),
                            ("PPAG".to_string(), b"1000".to_vec()),
                            ("TCG".to_string(), b"3".to_vec()),
                        ];
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("OTOT", "READ") => {
                        let rec = vec![
                            ("OPID".to_string(), b"1".to_vec()),
                            ("CAG".to_string(), b"9000".to_vec()),
                            ("PPAG".to_string(), b"0".to_vec()),
                            ("TCG".to_string(), b"6".to_vec()),
                        ];
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("MCTOT", "READ") => {
                        let rec = vec![
                            ("CAG".to_string(), b"15000".to_vec()),
                            ("PPAG".to_string(), b"5000".to_vec()),
                            ("TCG".to_string(), b"10".to_vec()),
                            ("SAG".to_string(), b"20000".to_vec()),
                        ];
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    ("PLUTOT", "READ") => {
                        let rec = vec![
                            ("DID".to_string(), b"1".to_vec()),
                            ("PLU".to_string(), b"100".to_vec()),
                            ("CAGX".to_string(), b"4500".to_vec()),
                            ("CWIGX".to_string(), b"1000".to_vec()),
                            ("PPAGX".to_string(), b"0".to_vec()),
                            ("PPWIGX".to_string(), b"0".to_vec()),
                            ("TCGX".to_string(), b"2".to_vec()),
                        ];
                        send_response(&mut socket, "0", &[rec]).await;
                    }
                    _ => send_response(&mut socket, "1", &[]).await,
                }
            }
        });

        port
    }

    #[tokio::test]
    async fn xti_driver_full_lifecycle_against_mock_tcp() {
        let port = spawn_mock_xti_server().await;
        let store_id = new_id();
        let mut cfg = XtiDriverConfig::new("127.0.0.1", store_id);
        cfg.port = port;

        let mut driver = XtiDriver::new(cfg);
        let info = driver.connect().await.unwrap();
        assert_eq!(info.model, "XTi400");
        assert_eq!(info.serial_number.as_deref(), Some("12345678"));
        assert!(!info.requires_auth);

        driver.ping().await.unwrap();

        let key = PluKey::new(1, 100).unwrap();
        let plu = Plu {
            id: new_id(),
            key,
            description: "POLLO FRESCO".to_string(),
            button_text: Some("Pollo".to_string()),
            price_1: MoneyCents(4500),
            price_2: MoneyCents(4200),
            price_3: MoneyCents(0),
            product_type: ProductType::ByWeight,
            ean: Some("2000100000000".to_string()),
            sku: Some("SKU-100".to_string()),
            group_id: 1,
            barcode_format_id: 1,
            label_format_id: 1,
            tare_id: None,
            tare_grams: Some(20),
            date_offset_1: 5,
            date_print_control_1: 1,
            date_offset_2: 0,
            date_print_control_2: 0,
            tax_rate_id_1: 0,
            tax_rate_id_2: 0,
            text_areas: vec!["Fresco".to_string()],
            extended: Default::default(),
            delta_hash: String::new(),
            meta: SyncMetadata::new(store_id),
        };

        driver.upsert_plu(&plu).await.unwrap();
        assert_eq!(driver.count_plus().await.unwrap(), 1);

        // Safe change_price uses READONE + WRITE, preserving button_text & tare_grams
        driver
            .change_price(key, MoneyCents(4900), Some(MoneyCents(4600)), None)
            .await
            .unwrap();
        let updated = driver.read_plu(key).await.unwrap().unwrap();
        assert_eq!(updated.price_1, MoneyCents(4900));
        assert_eq!(updated.price_2, MoneyCents(4600));
        assert_eq!(updated.button_text.as_deref(), Some("Pollo"));
        assert_eq!(updated.tare_grams, Some(20));

        let kb_payload = KeyboardDeployPayload {
            design_id: "d1".to_string(),
            design_name: "Test".to_string(),
            menu_id: 2,
            keyboard_type: 54,
            xml: "<keyboard/>".to_string(),
            keys: vec![
                openscale_domain::KeyboardKeyProgram {
                    keyboard_id: 2,
                    keyboard_type: 54,
                    key_position: 1,
                    operation_id: 300,
                    xs_scale_code: None,
                    reference1: 1,
                    reference2: 100,
                    active: true,
                },
                openscale_domain::KeyboardKeyProgram {
                    keyboard_id: 2,
                    keyboard_type: 54,
                    key_position: 2,
                    operation_id: 300,
                    xs_scale_code: None,
                    reference1: 1,
                    reference2: 101,
                    active: true,
                },
            ],
        };
        assert_eq!(driver.upload_keyboard_design(&kb_payload).await.unwrap(), 2);

        driver.delete_plu(key).await.unwrap();
        assert!(driver.read_plu(key).await.unwrap().is_none());
        driver.disconnect().await.unwrap();
    }

    #[tokio::test]
    async fn xti_driver_fase1_control_and_configs_against_mock_tcp() {
        let port = spawn_mock_xti_server().await;
        let store_id = new_id();
        let mut cfg = XtiDriverConfig::new("127.0.0.1", store_id);
        cfg.port = port;

        let mut driver = XtiDriver::new(cfg);
        driver.connect().await.unwrap();

        // 1. DateTime (DT:READONE / DT:WRITE)
        let dt = driver.get_datetime().await.unwrap();
        assert_eq!(dt.year, 2026);
        assert_eq!(dt.month, 12);
        assert_eq!(dt.hour, 23);

        let new_dt = ScaleDateTime {
            year: 2026,
            month: 12,
            day: 7,
            hour: 8,
            minute: 15,
            second: 30,
        };
        driver
            .set_datetime_with_options(
                new_dt,
                XtiDateTimeOptions {
                    time_source_control: 0,
                    tz_offset_hours: -6,
                },
            )
            .await
            .unwrap();
        assert_eq!(driver.get_datetime().await.unwrap(), new_dt);

        // 2. Asset, Diagnostics & Reboot
        let asset = driver.read_asset_info().await.unwrap();
        assert_eq!(
            asset.fields.get("Board").map(String::as_str),
            Some("XTi-Rev2")
        );
        let diag = driver.read_diagnostics().await.unwrap();
        assert_eq!(diag.fields.get("STATUS_OK").map(String::as_str), Some("1"));
        driver.reboot(XtiRebootType::Warm).await.unwrap();

        // 3. MACH Read-Modify-Write (RO fields skipped, wire-RO stripped)
        let mach = driver.read_machine_params(None).await.unwrap();
        assert_eq!(mach.machine_id(), Some("12345678"));
        assert_eq!(mach.get("CAP"), Some("8"));

        let mut mach_patch = BTreeMap::new();
        mach_patch.insert("DESC".to_string(), "XTi Salchichoneria".to_string());
        mach_patch.insert("BIDLD".to_string(), "5".to_string());
        mach_patch.insert("CAP".to_string(), "99".to_string()); // RO -> ignored
        mach_patch.insert("MID".to_string(), "BAD".to_string()); // PK -> ignored

        let updated_mach = driver
            .write_machine_params(None, &mach_patch)
            .await
            .unwrap();
        assert_eq!(updated_mach.description(), Some("XTi Salchichoneria"));
        assert_eq!(updated_mach.default_barcode_format_id(), Some(5));
        assert_eq!(updated_mach.machine_id(), Some("12345678"));
        assert_eq!(updated_mach.get("CAP"), Some("8"));

        // Verify persisted on server via MACH:READONE
        let re_read_mach = driver.read_machine_params(Some("12345678")).await.unwrap();
        assert_eq!(re_read_mach.description(), Some("XTi Salchichoneria"));
        assert_eq!(re_read_mach.default_barcode_format_id(), Some(5));

        // 4. SYS Read-Modify-Write (DB.SCHEMA.VERSION skipped & stripped on wire)
        let sys = driver.read_network_params().await.unwrap();
        assert_eq!(sys.schema_version(), Some("5.1.0.0"));
        assert_eq!(sys.bleep_behind_zero(), Some(false));

        let mut sys_patch = BTreeMap::new();
        sys_patch.insert("DB.SCHEMA.VERSION".to_string(), "0.0.0.0".to_string()); // RO
        sys_patch.insert("XM.GENERAL.BLEEP_BEHIND_ZERO".to_string(), "1".to_string());
        sys_patch.insert("XM.GENERAL.SPEAKER_VOLUME".to_string(), "8".to_string());

        let updated_sys = driver.write_network_params(&sys_patch).await.unwrap();
        assert_eq!(updated_sys.schema_version(), Some("5.1.0.0"));
        assert_eq!(updated_sys.bleep_behind_zero(), Some(true));
        assert_eq!(updated_sys.speaker_volume(), Some(8));

        // 5. LPC & PTR
        let printers = driver.list_printers().await.unwrap();
        assert_eq!(printers.len(), 1);
        assert_eq!(printers[0].description(), Some("Local Thermal Printer"));

        let lpc_list = driver.list_local_printers().await.unwrap();
        assert_eq!(lpc_list.len(), 1);
        assert_eq!(lpc_list[0].label_type_continuous(), Some(false));

        let mut lpc_patch = BTreeMap::new();
        lpc_patch.insert("LTYCSM".to_string(), "1".to_string());
        let updated_lpc = driver.write_local_printer(1, &lpc_patch).await.unwrap();
        assert_eq!(updated_lpc.label_type_continuous(), Some(true));
        assert_eq!(updated_lpc.label_detect(), Some(true));

        driver.disconnect().await.unwrap();
    }

    #[tokio::test]
    async fn xti_driver_fase2_master_tables_operators_and_sales_against_mock_tcp() {
        use crate::master_tables::{XtiBarcodeDefinition, XtiLabelDefinition};

        let port = spawn_mock_xti_server().await;
        let store_id = new_id();
        let mut cfg = XtiDriverConfig::new("127.0.0.1", store_id);
        cfg.port = port;

        let mut driver = XtiDriver::new(cfg);
        driver.connect().await.unwrap();

        // 1. DEPT
        let dept = Department {
            id: new_id(),
            did: 1,
            name: "Carniceria".to_string(),
            meta: SyncMetadata::new(store_id),
        };
        driver.upsert_department(&dept).await.unwrap();
        assert_eq!(
            driver.read_department(1).await.unwrap().unwrap().name,
            "Carniceria"
        );
        assert_eq!(driver.list_departments().await.unwrap().len(), 1);

        // 2. CONT (Tares)
        let tare = Tare {
            id: new_id(),
            cid: 2,
            name: "Charola Mediana".to_string(),
            weight_grams: 15,
            meta: SyncMetadata::new(store_id),
        };
        driver.upsert_tare(&tare).await.unwrap();
        let read_tare = driver.read_tare(2).await.unwrap().unwrap();
        assert_eq!(read_tare.weight_grams, 15);
        assert_eq!(driver.list_tares().await.unwrap().len(), 1);

        // 3. TAX
        let tax = TaxRate {
            id: new_id(),
            tax_id: 1,
            name: "IVA 16%".to_string(),
            rate_basis_points: 1600,
            meta: SyncMetadata::new(store_id),
        };
        driver.upsert_tax_rate(&tax).await.unwrap();
        assert_eq!(
            driver
                .read_tax_rate(1)
                .await
                .unwrap()
                .unwrap()
                .rate_basis_points,
            1600
        );
        assert_eq!(driver.list_tax_rates().await.unwrap().len(), 1);

        // 4. MSG (table=0 maps to STTID=1)
        let msg = StoredText {
            id: new_id(),
            category_id: 1,
            text_id: 10,
            title: "Aviso".to_string(),
            content: "Conservar en refrigeracion".to_string(),
            meta: SyncMetadata::new(store_id),
        };
        driver.upsert_stored_text(&msg, 0).await.unwrap();
        let read_msg = driver.read_stored_text(10, 0).await.unwrap().unwrap();
        assert_eq!(read_msg.content, "Conservar en refrigeracion");
        assert_eq!(driver.list_stored_texts().await.unwrap().len(), 1);

        // 5. BCODE + set_default_barcode_format (updates MACH.BIDLD)
        let bcode_def = XtiBarcodeDefinition::new(
            2,
            1,
            "02%%+.PLU_EAN!X2,4!T4!AR,4,0%%%%+.TRNLN_TP!T5!AR,5,0!FB!PV%%",
        );
        let bcode = BarcodeFormat {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXti,
            bid: 3,
            name: "EAN13 Precio".to_string(),
            definition_json: serde_json::to_string(&bcode_def).unwrap(),
            meta: SyncMetadata::new(store_id),
        };
        driver.upsert_barcode_format(&bcode).await.unwrap();
        assert_eq!(
            driver.read_barcode_format(3).await.unwrap().unwrap().name,
            "EAN13 Precio"
        );
        assert_eq!(driver.list_barcode_formats().await.unwrap().len(), 1);
        driver.set_default_barcode_format(3).await.unwrap();
        assert_eq!(
            driver
                .read_machine_params(None)
                .await
                .unwrap()
                .default_barcode_format_id(),
            Some(3)
        );

        // 6. LFMT (XML CLOB)
        let lfmt_def = XtiLabelDefinition::new(
            40,
            0,
            0,
            r#"<SCALE_LABEL name="Etiqueta XTi"><STATIONERY><ROLL_WIDTH>4800</ROLL_WIDTH><LABEL_HEIGHT>4000</LABEL_HEIGHT></STATIONERY></SCALE_LABEL>"#,
        );
        let lfmt = LabelFormat {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXti,
            pfid: 40,
            name: "Etiqueta XTi".to_string(),
            width_tenths_mm: 480,
            height_tenths_mm: 400,
            definition_json: serde_json::to_string(&lfmt_def).unwrap(),
            raw_binary: None,
            raw_xml: Some(lfmt_def.xml.clone()),
            meta: SyncMetadata::new(store_id),
        };
        driver.upsert_label_format(&lfmt).await.unwrap();
        let read_lfmt = driver.read_label_format(40).await.unwrap().unwrap();
        assert_eq!(read_lfmt.name, "Etiqueta XTi");
        assert_eq!(driver.list_label_formats().await.unwrap().len(), 1);

        // 7. MEDIA
        let media = driver.read_media_asset(7).await.unwrap().unwrap();
        assert_eq!(media.mime_type, "image/png");
        assert_eq!(media.data, vec![0x89, b'P', b'N', b'G']);

        // 8. OPR + ORL
        let op = ScaleOperatorRecord {
            operator_id: 1,
            scale_name: "Carlos".to_string(),
            pin: "1234".to_string(),
            security_level: 1,
            training_mode: false,
            logged_on: true,
        };
        driver.upsert_operator(&op).await.unwrap();
        assert_eq!(driver.read_operator(1).await.unwrap().unwrap(), op);
        assert_eq!(driver.list_operators().await.unwrap().len(), 1);
        let roles = driver.list_operator_roles().await.unwrap();
        assert_eq!(roles.len(), 2);
        assert_eq!(roles[1].description, "Manager");

        // 9. Sales & Totals
        let gtot = driver.read_grand_totals(0).await.unwrap().unwrap();
        assert_eq!(gtot.gross_total, MoneyCents(20000));
        assert_eq!(driver.list_dept_totals(0).await.unwrap().len(), 1);
        let lgtot = driver.read_group_totals(0, 2).await.unwrap().unwrap();
        assert_eq!(lgtot.counter_sales, MoneyCents(4000));
        let otot = driver.read_operator_totals(0, 1).await.unwrap().unwrap();
        assert_eq!(otot.transactions, 6);
        let mctot = driver.read_mach_totals(0).await.unwrap().unwrap();
        assert_eq!(mctot.gross_total, MoneyCents(20000));
        let plutots = driver.list_plu_totals(0).await.unwrap();
        assert_eq!(plutots.len(), 1);
        assert_eq!(plutots[0].key, PluKey::new(1, 100).unwrap());

        driver.disconnect().await.unwrap();
    }
}
