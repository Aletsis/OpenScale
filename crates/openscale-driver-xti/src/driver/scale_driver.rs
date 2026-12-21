use std::collections::BTreeMap;

use async_trait::async_trait;
use openscale_domain::{
    BarcodeFormat, Department, DeptTotals, GrandTotals, GroupTotals, KeyboardDeployPayload,
    LabelFormat, MachTotals, MediaAsset, MoneyCents, OperatorTotals, Plu, PluKey, PluTotals,
    ScaleFamily, ScaleKeyboardSnapshot, ScaleOperatorRecord, StoredText, Tare, TaxRate,
};
use openscale_driver::{DriverCapabilities, DriverError, ScaleDateTime, ScaleDriver, ScaleInfo};
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;

use crate::codec::{plu_to_xti_fields_with_max_ft, xti_record_to_plu};
use crate::control::{XtiDateTimeOptions, XtiRebootType, parse_xti_datetime};
use crate::master_tables::{
    XTI_MAX_DID, barcode_from_xti_record, barcode_to_xti_fields, dept_from_xti_record,
    dept_to_xti_fields, keyboard_from_xti_record, label_from_xti_record, label_to_xti_fields,
    map_xti_text_table, media_from_xti_record, stored_text_from_xti_record,
    stored_text_to_xti_fields, tare_from_xti_record, tare_to_xti_fields, tax_from_xti_record,
    tax_to_xti_fields,
};
use crate::operators::{operator_from_xti_record, operator_to_xti_fields};
use crate::protocol::read_banner;
use crate::sales::{
    dept_totals_from_xti_record, grand_totals_from_xti_record, group_totals_from_xti_record,
    mach_totals_from_xti_record, operator_totals_from_xti_record, plu_totals_from_xti_record,
};

use super::XtiDriver;

/// Reads the fields to write from a flat `{field: value}` patch, or from a whole record as the
/// `read_*_json` methods return it (`{"fields": {field: value}}`), which is what backups hold.
fn config_patch_from_json(
    mut payload: serde_json::Value,
    what: &str,
) -> Result<BTreeMap<String, String>, DriverError> {
    let fields = match payload.get_mut("fields") {
        Some(fields) if fields.is_object() => fields.take(),
        _ => payload,
    };
    serde_json::from_value(fields).map_err(|e| DriverError::Protocol {
        code: None,
        message: format!("invalid {what}: {e}"),
    })
}

/// Returns true when XTi firmware (e.g. 5.1.4.270) rejects `READONE` with `STATUS=5`
/// (`Unknown ACTION_ID 'READONE'`), as happens for `LFMT` and `DKYB`.
fn is_unsupported_readone(err: &DriverError) -> bool {
    matches!(err, DriverError::Protocol { code: Some(5), .. })
        || matches!(err, DriverError::Protocol { message, .. } if message.contains("Unknown ACTION_ID"))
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
        // Real XTi firmware (e.g. 5.1.4.270) does not have a "PING" table and ignores
        // `SQLW="1=0"` on `PLU:READ` (streaming the full PLU catalog, e.g. 7,000+ rows).
        // `DT:READONE` verifies live TCP + scale roundtrip in ~90 ms with a single tiny row.
        let _ = self.send_instruction("DT", "READONE", &[]).await?;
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
        let fields = Self::plu_key_fields(key);
        match self.send_read_one("PLU", &fields).await? {
            Some(rec) => Ok(Some(xti_record_to_plu(&rec, self.config.store_id)?)),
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
        let max_ft = self
            .banner
            .as_ref()
            .map_or(4, crate::protocol::XtiBanner::max_forced_tare);
        let fields = plu_to_xti_fields_with_max_ft(plu, max_ft)?;
        let _ = self.send_instruction("PLU", "WRITE", &fields).await?;
        Ok(())
    }

    /// Safe XTi price change: raw `PLU:READONE` -> patch `P1` / `P2FS` -> `PLU:WRITE`,
    /// preserving all other XTi fields on the scale without round-tripping through domain `Plu`.
    async fn change_price(
        &mut self,
        key: PluKey,
        price_1: MoneyCents,
        price_2: Option<MoneyCents>,
        _price_3: Option<MoneyCents>,
    ) -> Result<(), DriverError> {
        if key.did == 0 {
            return Err(DriverError::Protocol {
                code: None,
                message: "XTi requires DID >= 1 (department 0 is not supported on XTRA)"
                    .to_string(),
            });
        }
        let read_fields = Self::plu_key_fields(key);
        let mut raw = self
            .send_read_one("PLU", &read_fields)
            .await?
            .ok_or(DriverError::NotFound)?;

        raw.entry("DID".to_string())
            .or_insert_with(|| key.did.to_string().into_bytes());
        raw.entry("PLU".to_string())
            .or_insert_with(|| key.plu.to_string().into_bytes());
        raw.insert(
            "P1".to_string(),
            price_1
                .as_i64()
                .clamp(0, 99_999_999)
                .to_string()
                .into_bytes(),
        );
        if let Some(p2) = price_2 {
            raw.insert(
                "P2FS".to_string(),
                p2.as_i64().clamp(0, 99_999_999).to_string().into_bytes(),
            );
        }

        let write_fields: Vec<(String, Vec<u8>)> = raw.into_iter().collect();
        let _ = self.send_instruction("PLU", "WRITE", &write_fields).await?;
        Ok(())
    }

    async fn delete_plu(&mut self, key: PluKey) -> Result<(), DriverError> {
        let fields = Self::plu_key_fields(key);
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

    async fn read_keyboard_design(
        &mut self,
        menu_id: u32,
    ) -> Result<Option<ScaleKeyboardSnapshot>, DriverError> {
        let kid = menu_id.max(1);
        let fields = vec![("F1".to_string(), kid.to_string().into_bytes())];
        match self.send_read_one("DKYB", &fields).await {
            Ok(Some(rec)) => Ok(Some(keyboard_from_xti_record(&rec)?)),
            Ok(None) => Ok(None),
            Err(err) if is_unsupported_readone(&err) => Ok(self
                .list_keyboard_designs()
                .await?
                .into_iter()
                .find(|kb| kb.menu_id == kid)),
            Err(err) => Err(err),
        }
    }

    async fn list_keyboard_designs(&mut self) -> Result<Vec<ScaleKeyboardSnapshot>, DriverError> {
        let batch = self.send_instruction("DKYB", "READ", &[]).await?;
        let mut out = Vec::with_capacity(batch.records.len());
        for rec in &batch.records {
            let mut snapshot = keyboard_from_xti_record(rec)?;
            if snapshot.raw_xml.is_none()
                && let Some(full) = self.read_keyboard_design(snapshot.menu_id).await?
            {
                snapshot.raw_xml = full.raw_xml;
                if snapshot.name.starts_with("XTi Keyboard ") {
                    snapshot.name = full.name;
                }
                snapshot.keyboard_type = full.keyboard_type;
            }
            out.push(snapshot);
        }
        Ok(out)
    }

    // --- Master Tables (`DEPT`, `CONT`, `TAX`, `MSG`, `BCODE`, `LFMT`, `MEDIA`) ---

    async fn read_department(&mut self, did: u32) -> Result<Option<Department>, DriverError> {
        if did == 0 {
            return Ok(None);
        }
        let fields = vec![("F1".to_string(), did.to_string().into_bytes())];
        match self.send_read_one("DEPT", &fields).await? {
            Some(rec) => Ok(Some(dept_from_xti_record(&rec, self.config.store_id)?)),
            None => Ok(None),
        }
    }

    async fn upsert_department(&mut self, dept: &Department) -> Result<(), DriverError> {
        let mut fields = dept_to_xti_fields(dept)?;
        // On XTi firmware (verified on XTi200 5.1.4.270), omitting `MEID` in `DEPT:WRITE`
        // clears any icon already assigned on the scale. Preserve it via READONE first.
        if let Some(existing) = self.read_department_raw(dept.did).await?
            && let Some(meid) = existing.get("MEID").filter(|v| !v.is_empty())
        {
            fields.push(("MEID".to_string(), meid.clone()));
        }
        let _ = self.send_instruction("DEPT", "WRITE", &fields).await?;
        Ok(())
    }

    async fn delete_department(&mut self, did: u32) -> Result<(), DriverError> {
        if did == 0 || did > XTI_MAX_DID {
            return Err(DriverError::Protocol {
                code: None,
                message: format!("XTi DEPT DID must be in 1..={XTI_MAX_DID}, got {did}"),
            });
        }
        let fields = vec![("F1".to_string(), did.to_string().into_bytes())];
        let _ = self.send_instruction("DEPT", "DELETEONE", &fields).await?;
        Ok(())
    }

    async fn list_departments(&mut self) -> Result<Vec<Department>, DriverError> {
        let batch = self.send_instruction("DEPT", "READ", &[]).await?;
        // One malformed record must not hide the rest of the table.
        let departments: Vec<Department> = batch
            .records
            .iter()
            .filter_map(|r| dept_from_xti_record(r, self.config.store_id).ok())
            .collect();
        let skipped = batch.records.len() - departments.len();
        if skipped > 0 {
            tracing::warn!(
                host = %self.config.host,
                skipped,
                "Skipped XTi DEPT records without a valid DID"
            );
        }
        Ok(departments)
    }

    async fn read_tare(&mut self, cid: u16) -> Result<Option<Tare>, DriverError> {
        let fields = vec![("F1".to_string(), cid.to_string().into_bytes())];
        match self.send_read_one("CONT", &fields).await? {
            Some(rec) => Ok(Some(tare_from_xti_record(&rec, self.config.store_id)?)),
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
        match self.send_read_one("TAX", &fields).await? {
            Some(rec) => Ok(Some(tax_from_xti_record(&rec, self.config.store_id)?)),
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
        match self.send_read_one("MSG", &fields).await? {
            Some(rec) => Ok(Some(stored_text_from_xti_record(
                &rec,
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
        match self.send_read_one("BCODE", &fields).await? {
            Some(rec) => Ok(Some(barcode_from_xti_record(&rec, self.config.store_id)?)),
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
        Ok(self
            .send_read_one("MEDIA", &fields)
            .await?
            .map(|rec| media_from_xti_record(&rec, media_id, self.config.store_id)))
    }

    async fn read_label_format(&mut self, pfid: u16) -> Result<Option<LabelFormat>, DriverError> {
        let fields = vec![("F1".to_string(), pfid.to_string().into_bytes())];
        match self.send_read_one("LFMT", &fields).await {
            Ok(Some(rec)) => Ok(Some(label_from_xti_record(&rec, self.config.store_id)?)),
            Ok(None) => Ok(None),
            Err(err) if is_unsupported_readone(&err) => Ok(self
                .list_label_formats()
                .await?
                .into_iter()
                .find(|fmt| fmt.pfid == pfid)),
            Err(err) => Err(err),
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
        match self.send_read_one("OPR", &fields).await? {
            Some(rec) => Ok(Some(operator_from_xti_record(&rec)?)),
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
        let patch = config_patch_from_json(payload, "XTi machine params patch")?;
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
        let patch = config_patch_from_json(payload, "XTi network params patch")?;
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
        let patch = config_patch_from_json(payload, "XTi local printer patch")?;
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
