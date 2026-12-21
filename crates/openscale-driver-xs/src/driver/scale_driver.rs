use std::time::Duration;

use async_trait::async_trait;
use openscale_domain::types::new_id;
use openscale_domain::{
    BarcodeFormat, Department, DeptTotals, GrandTotals, GroupTotals, KeyboardDeployPayload,
    LabelFormat, MachTotals, MediaAsset, MoneyCents, OperatorTotals, Plu, PluKey, PluTotals,
    ScaleFamily, ScaleKeyboardSnapshot, ScaleOperatorRecord, StoredText, SyncMetadata, Tare,
    TaxRate,
};
use openscale_driver::{DriverCapabilities, DriverError, ScaleDateTime, ScaleDriver, ScaleInfo};
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;

use crate::codec::{
    XS_MAX_DID, XS_MAX_PLU_NUMBER, decode_asset_info, decode_datetime, decode_mach_net_config,
    decode_plu_read, decode_version_details, encode_change_price, encode_datetime,
    encode_plu_search_header, encode_plu_write,
};
use crate::keyboard::{
    KTY_XS_STANDARD, decode_key_program_payload, encode_key_program_payload,
    encode_key_read_request,
};
use crate::label_formats::LabelFormatRecord;
use crate::machine_params::MachineParameters;
use crate::master_tables::{
    XS_MAX_OPERATOR_ID, XS_MIN_OPERATOR_ID, XS_OPERATOR_RECORD_LEN, XsBarcodeFormatDef,
    decode_barcode_format_read, decode_department_read, decode_media_asset_read,
    decode_operator_read, decode_stored_text_read, decode_tare_read, decode_tax_read,
    encode_barcode_format_write, encode_department_delete, encode_department_write,
    encode_operator_write, encode_stored_text_write, encode_tare_read, encode_tare_write,
    encode_tax_read, encode_tax_write,
};
use crate::network_params::NetworkParameters;
use crate::protocol::{
    ACTION_CLEAR, ACTION_DOWNLOAD, ACTION_REQUEST, ACTION_UPDATE, CMD_ASSETINFO,
    CMD_BARCODE_FORMATS, CMD_CHANGE_PRICE, CMD_DATE_AND_TIME, CMD_DEPT_NAMES, CMD_DEPT_TOTALS,
    CMD_GRAND_TOTALS, CMD_GROUP_TOTALS, CMD_KEY_PROGRAM, CMD_MACH_TOTALS, CMD_MACHNETCONFIG,
    CMD_MEDIA, CMD_OPERATOR_TOTALS, CMD_OPERATORS, CMD_PLU_RECORD, CMD_PLU_TOTALS, CMD_STORED_TARE,
    CMD_STORED_TEXT, CMD_TAX_RATES, CMD_VERSION_DETAILS, CVN_ASSETINFO, CVN_BARCODE_FORMATS,
    CVN_CHANGE_PRICE, CVN_DATE_AND_TIME, CVN_DEPT_NAMES, CVN_KEY_PROGRAM, CVN_MACHNETCONFIG,
    CVN_MEDIA, CVN_OPERATORS, CVN_PLU_RECORD, CVN_PLU_TOTALS, CVN_STORED_TARE, CVN_STORED_TEXT,
    CVN_TAX_RATES, CVN_TOTALS_BASIC, CVN_VERSION_DETAILS, STATUS_NO_TOTALS_FOUND,
    STATUS_PLU_LAST_PLU, STATUS_PLU_NOT_FOUND, STATUS_SUCCESS,
};
use crate::sales::{
    decode_dept_totals, decode_grand_totals, decode_group_totals, decode_mach_totals,
    decode_operator_totals, decode_plu_totals,
};

use super::XsDriver;
use super::config::domain_label_format_to_record;

#[async_trait]
impl ScaleDriver for XsDriver {
    fn capabilities(&self) -> DriverCapabilities {
        DriverCapabilities::xs_default()
    }

    async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
        // Close any previous socket cleanly before opening a new one (XS only allows 1 active TCP slot).
        let _ = self.disconnect().await;

        let addr = format!("{}:{}", self.config.host, self.config.port);
        let retry_delays = [Duration::from_millis(400), Duration::from_millis(800)];
        let mut attempt = 0usize;

        let stream = loop {
            match tokio::time::timeout(self.config.io_timeout, TcpStream::connect(&addr)).await {
                Ok(Ok(stream)) => break stream,
                Ok(Err(e))
                    if e.kind() == std::io::ErrorKind::ConnectionRefused
                        && attempt < retry_delays.len() =>
                {
                    tracing::warn!(
                        addr = %addr,
                        attempt = attempt + 1,
                        delay_ms = retry_delays[attempt].as_millis() as u64,
                        "XS TCP connection refused; retrying"
                    );
                    tokio::time::sleep(retry_delays[attempt]).await;
                    attempt += 1;
                }
                Ok(Err(e)) => {
                    tracing::error!(addr = %addr, error = %e, "XS TCP connection failed");
                    return Err(DriverError::ConnectionFailed(format!("{addr}: {e}")));
                }
                Err(_) => {
                    tracing::error!(addr = %addr, "XS TCP connection timed out");
                    return Err(DriverError::Timeout);
                }
            }
        };

        // Critical XS rule: TCP_NODELAY = true (paired with atomic write_all)
        stream.set_nodelay(true)?;
        self.stream = Some(stream);
        match self.get_info().await {
            Ok(info) => {
                tracing::info!(
                    addr = %addr,
                    model = %info.model,
                    serial = ?info.serial_number,
                    firmware = %info.firmware_version,
                    "Connected to Avery Berkel XS scale"
                );
                Ok(info)
            }
            Err(err) => {
                tracing::error!(addr = %addr, error = %err, "XS handshake/get_info failed");
                self.stream = None;
                Err(err)
            }
        }
    }

    async fn disconnect(&mut self) -> Result<(), DriverError> {
        if let Some(mut stream) = self.stream.take() {
            tracing::debug!(
                host = %self.config.host,
                port = self.config.port,
                "Disconnecting from XS scale"
            );
            let _ = stream.shutdown().await;
        }
        Ok(())
    }

    async fn ping(&mut self) -> Result<(), DriverError> {
        let (status, _) = self
            .send_command(
                CMD_VERSION_DETAILS,
                ACTION_REQUEST,
                CVN_VERSION_DETAILS,
                &[],
            )
            .await?;
        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("VERSION_DETAILS failed with status {status}"),
            })
        }
    }

    async fn get_info(&mut self) -> Result<ScaleInfo, DriverError> {
        let (status, ver_payload) = self
            .send_command(
                CMD_VERSION_DETAILS,
                ACTION_REQUEST,
                CVN_VERSION_DETAILS,
                &[],
            )
            .await?;
        if status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("VERSION_DETAILS failed with status {status}"),
            });
        }
        let version = decode_version_details(&ver_payload);

        let asset = match self
            .send_command(CMD_ASSETINFO, ACTION_REQUEST, CVN_ASSETINFO, &[])
            .await
        {
            Ok((STATUS_SUCCESS, data)) => decode_asset_info(&data).ok(),
            _ => None,
        };

        let net = match self
            .send_command(CMD_MACHNETCONFIG, ACTION_REQUEST, CVN_MACHNETCONFIG, &[])
            .await
        {
            Ok((STATUS_SUCCESS, data)) => decode_mach_net_config(&data).ok(),
            _ => None,
        };

        Ok(ScaleInfo {
            family: ScaleFamily::AveryBerkelXs,
            model: asset
                .as_ref()
                .map(|a| a.model.clone())
                .filter(|m| !m.is_empty())
                .unwrap_or(version.product),
            serial_number: asset.as_ref().map(|a| a.serial_number.clone()),
            firmware_version: asset
                .as_ref()
                .map(|a| a.app_version.clone())
                .filter(|v| !v.is_empty())
                .unwrap_or(version.version),
            protocol_version: asset.map(|a| a.protocol),
            mac_address: net.map(|n| n.mac_address),
            requires_auth: false,
        })
    }

    async fn get_datetime(&mut self) -> Result<ScaleDateTime, DriverError> {
        let (status, payload) = self
            .send_command(CMD_DATE_AND_TIME, ACTION_REQUEST, CVN_DATE_AND_TIME, &[])
            .await?;
        if status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("DATE_AND_TIME read failed with status {status}"),
            });
        }
        decode_datetime(&payload)
    }

    async fn set_datetime(&mut self, dt: ScaleDateTime) -> Result<(), DriverError> {
        let payload = encode_datetime(dt);
        let (status, _) = self
            .send_command(
                CMD_DATE_AND_TIME,
                ACTION_UPDATE,
                CVN_DATE_AND_TIME,
                &payload,
            )
            .await?;
        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("DATE_AND_TIME write failed with status {status}"),
            })
        }
    }

    async fn read_plu(&mut self, key: PluKey) -> Result<Option<Plu>, DriverError> {
        Ok(self.read_plu_with_flags(key).await?.map(|(plu, _)| plu))
    }

    async fn list_plus(
        &mut self,
        from: Option<PluKey>,
        to: Option<PluKey>,
    ) -> Result<Vec<Plu>, DriverError> {
        let from_key = from.unwrap_or(PluKey::new(0, 1)?);
        let to_key = to.unwrap_or(PluKey::new(XS_MAX_DID, XS_MAX_PLU_NUMBER)?);

        let mut plus = Vec::new();
        let mut index: u32 = 0;

        loop {
            let req = encode_plu_search_header(from_key, to_key, 0, index, false)?;
            let (status, payload) = self
                .send_command(CMD_PLU_RECORD, ACTION_REQUEST, CVN_PLU_RECORD, &req)
                .await?;

            match status {
                STATUS_SUCCESS => {
                    let (plu, _) = decode_plu_read(&payload, self.config.store_id)?;
                    plus.push(plu);
                    index = index.saturating_add(1);
                }
                STATUS_PLU_NOT_FOUND | STATUS_PLU_LAST_PLU => break,
                code => {
                    return Err(DriverError::Protocol {
                        code: Some(i32::from(code)),
                        message: format!("PLU:READ failed at index {index} with status {code}"),
                    });
                }
            }
        }

        Ok(plus)
    }

    /// O(log N) count using exponential + binary search on `SearchIndex`.
    async fn count_plus(&mut self) -> Result<u64, DriverError> {
        let from = PluKey::new(0, 1)?;
        let to = PluKey::new(XS_MAX_DID, XS_MAX_PLU_NUMBER)?;

        if !self.probe_plu_index(from, to, 0).await? {
            return Ok(0);
        }

        let mut low: u32 = 0;
        let mut high: u32 = 1;
        while self.probe_plu_index(from, to, high).await? {
            low = high;
            high = high.saturating_mul(2);
            if high == u32::MAX {
                break;
            }
        }

        while low + 1 < high {
            let mid = low + (high - low) / 2;
            if self.probe_plu_index(from, to, mid).await? {
                low = mid;
            } else {
                high = mid;
            }
        }

        Ok(u64::from(low) + 1)
    }

    async fn upsert_plu(&mut self, plu: &Plu) -> Result<(), DriverError> {
        // Preserve internal scale flags (rec[0x4F..0x51]) when editing an existing PLU
        let existing_flags = self
            .read_plu_with_flags(plu.key)
            .await?
            .map(|(_, flags)| flags);

        let payload = encode_plu_write(plu, existing_flags)?;
        let (status, _) = self
            .send_command(CMD_PLU_RECORD, ACTION_UPDATE, CVN_PLU_RECORD, &payload)
            .await?;

        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("PLU:WRITE failed with status {status}"),
            })
        }
    }

    async fn change_price(
        &mut self,
        key: PluKey,
        price_1: MoneyCents,
        price_2: Option<MoneyCents>,
        price_3: Option<MoneyCents>,
    ) -> Result<(), DriverError> {
        let payload = encode_change_price(
            key,
            price_1,
            price_2.unwrap_or(MoneyCents(0)),
            price_3.unwrap_or(MoneyCents(0)),
        )?;
        let (status, _) = self
            .send_command(CMD_CHANGE_PRICE, ACTION_UPDATE, CVN_CHANGE_PRICE, &payload)
            .await?;

        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("CHANGE_PRICE failed with status {status}"),
            })
        }
    }

    async fn delete_plu(&mut self, key: PluKey) -> Result<(), DriverError> {
        let req = encode_plu_search_header(key, key, 0, 0, false)?;
        let (status, _) = self
            .send_command(CMD_PLU_RECORD, ACTION_CLEAR, CVN_PLU_RECORD, &req)
            .await?;

        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("PLU:DELETEONE failed with status {status}"),
            })
        }
    }

    async fn read_department(&mut self, did: u32) -> Result<Option<Department>, DriverError> {
        let did_u8 = u8::try_from(did).map_err(|_| DriverError::Protocol {
            code: None,
            message: format!("XS department DID {did} out of range"),
        })?;
        let (status, payload) = self
            .send_command(CMD_DEPT_NAMES, ACTION_REQUEST, CVN_DEPT_NAMES, &[did_u8])
            .await?;
        if status == STATUS_SUCCESS {
            Ok(Some(decode_department_read(
                &payload,
                self.config.store_id,
            )?))
        } else {
            Ok(None)
        }
    }

    async fn upsert_department(&mut self, dept: &Department) -> Result<(), DriverError> {
        let payload = encode_department_write(dept)?;
        let (status, _) = self
            .send_command(CMD_DEPT_NAMES, ACTION_UPDATE, CVN_DEPT_NAMES, &payload)
            .await?;
        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("DEPT_NAMES write failed with status {status}"),
            })
        }
    }

    async fn delete_department(&mut self, did: u32) -> Result<(), DriverError> {
        let payload = encode_department_delete(did)?;
        let (status, _) = self
            .send_command(CMD_DEPT_NAMES, ACTION_UPDATE, CVN_DEPT_NAMES, &payload)
            .await?;
        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("DEPT_NAMES delete failed with status {status}"),
            })
        }
    }

    async fn read_tare(&mut self, cid: u16) -> Result<Option<Tare>, DriverError> {
        let req = encode_tare_read(cid)?;
        let (status, payload) = self
            .send_command(CMD_STORED_TARE, ACTION_REQUEST, CVN_STORED_TARE, &req)
            .await?;
        if status == STATUS_SUCCESS {
            Ok(Some(decode_tare_read(&payload, self.config.store_id)?))
        } else {
            Ok(None)
        }
    }

    async fn upsert_tare(&mut self, tare: &Tare) -> Result<(), DriverError> {
        let payload = encode_tare_write(tare)?;
        let (status, _) = self
            .send_command(CMD_STORED_TARE, ACTION_UPDATE, CVN_STORED_TARE, &payload)
            .await?;
        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("STORED_TARE write failed with status {status}"),
            })
        }
    }

    async fn read_tax_rate(&mut self, tax_id: u8) -> Result<Option<TaxRate>, DriverError> {
        let req = encode_tax_read(tax_id)?;
        let (status, payload) = self
            .send_command(CMD_TAX_RATES, ACTION_REQUEST, CVN_TAX_RATES, &req)
            .await?;
        if status == STATUS_SUCCESS {
            Ok(Some(decode_tax_read(&payload, self.config.store_id)?))
        } else {
            Ok(None)
        }
    }

    async fn upsert_tax_rate(&mut self, tax: &TaxRate) -> Result<(), DriverError> {
        let payload = encode_tax_write(tax)?;
        let (status, _) = self
            .send_command(CMD_TAX_RATES, ACTION_UPDATE, CVN_TAX_RATES, &payload)
            .await?;
        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("TAX_RATES write failed with status {status}"),
            })
        }
    }

    async fn read_stored_text(
        &mut self,
        text_id: u32,
        _table: u8,
    ) -> Result<Option<StoredText>, DriverError> {
        let id_u8 = u8::try_from(text_id).map_err(|_| DriverError::Protocol {
            code: None,
            message: format!("XS stored text ID {text_id} out of range"),
        })?;
        // MXBusiness MosSalesMessMcash1::Format sends [id, 0x00] for ACTION_REQUEST.
        let (status, payload) = self
            .send_command(
                CMD_STORED_TEXT,
                ACTION_REQUEST,
                CVN_STORED_TEXT,
                &[id_u8, 0],
            )
            .await?;
        if status == STATUS_SUCCESS {
            Ok(Some(decode_stored_text_read(
                &payload,
                self.config.store_id,
            )?))
        } else {
            Ok(None)
        }
    }

    async fn upsert_stored_text(
        &mut self,
        text: &StoredText,
        table: u8,
    ) -> Result<(), DriverError> {
        let payload = encode_stored_text_write(text, table)?;
        let (status, _) = self
            .send_command(CMD_STORED_TEXT, ACTION_UPDATE, CVN_STORED_TEXT, &payload)
            .await?;
        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("STORED_TEXT write failed with status {status}"),
            })
        }
    }

    async fn read_barcode_format(
        &mut self,
        bid: u16,
    ) -> Result<Option<BarcodeFormat>, DriverError> {
        let bid_u8 = u8::try_from(bid).map_err(|_| DriverError::Protocol {
            code: None,
            message: format!("XS barcode BID {bid} out of range"),
        })?;
        let (status, payload) = self
            .send_command(
                CMD_BARCODE_FORMATS,
                ACTION_REQUEST,
                CVN_BARCODE_FORMATS,
                &[bid_u8],
            )
            .await?;
        if status == STATUS_SUCCESS {
            Ok(Some(decode_barcode_format_read(
                &payload,
                self.config.store_id,
            )?))
        } else {
            Ok(None)
        }
    }

    async fn upsert_barcode_format(&mut self, fmt: &BarcodeFormat) -> Result<(), DriverError> {
        let payload = encode_barcode_format_write(fmt)?;
        let (status, _) = self
            .send_command(
                CMD_BARCODE_FORMATS,
                ACTION_UPDATE,
                CVN_BARCODE_FORMATS,
                &payload,
            )
            .await?;
        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("BARCODE_FORMATS write failed with status {status}"),
            })
        }
    }

    async fn set_default_barcode_format(&mut self, bid: u16) -> Result<(), DriverError> {
        let bid_u8 = u8::try_from(bid)
            .ok()
            .filter(|&b| (1..=32).contains(&b))
            .ok_or_else(|| DriverError::Protocol {
                code: None,
                message: format!("XS barcode BID {bid} out of range (1..=32)"),
            })?;
        let mut params = self.read_machine_parameters().await?;
        params.default_barcode_id = bid_u8;
        self.write_machine_parameters(&params).await
    }

    async fn read_media_asset(&mut self, media_id: u32) -> Result<Option<MediaAsset>, DriverError> {
        let meid = u8::try_from(media_id).map_err(|_| DriverError::Protocol {
            code: None,
            message: format!("XS media ID {media_id} out of range"),
        })?;
        let (status, payload) = self
            .send_command(CMD_MEDIA, ACTION_REQUEST, CVN_MEDIA, &[meid])
            .await?;
        if status == STATUS_SUCCESS {
            Ok(Some(decode_media_asset_read(
                media_id,
                &payload,
                self.config.store_id,
            )?))
        } else {
            Ok(None)
        }
    }

    async fn read_label_format(&mut self, pfid: u16) -> Result<Option<LabelFormat>, DriverError> {
        let pfid_u8 = u8::try_from(pfid).map_err(|_| DriverError::Protocol {
            code: None,
            message: format!("XS label format PFID {pfid} out of range (0..=99)"),
        })?;
        match Self::read_label_format(self, pfid_u8).await {
            Ok(rec) => {
                if !rec.active && rec.name.trim().is_empty() && rec.fields.is_empty() {
                    return Ok(None);
                }
                let definition_json = serde_json::to_string(&serde_json::json!({
                    "orientation": rec.orientation,
                    "active": rec.active,
                    "width_hundredths_mm": rec.width_hundredths_mm,
                    "fields": rec.fields,
                }))
                .map_err(|e| DriverError::Protocol {
                    code: None,
                    message: format!("failed to serialize label format definition: {e}"),
                })?;
                Ok(Some(LabelFormat {
                    id: new_id(),
                    family: ScaleFamily::AveryBerkelXs,
                    pfid: u16::from(rec.pfid),
                    name: if rec.name.trim().is_empty() {
                        format!("Label {pfid}")
                    } else {
                        rec.name
                    },
                    width_tenths_mm: rec.width_hundredths_mm / 10,
                    height_tenths_mm: 0,
                    definition_json,
                    raw_binary: Some(rec.raw),
                    raw_xml: None,
                    meta: SyncMetadata::new(self.config.store_id),
                }))
            }
            Err(DriverError::Protocol { .. }) => Ok(None),
            Err(err) => Err(err),
        }
    }

    async fn upsert_label_format(&mut self, fmt: &LabelFormat) -> Result<(), DriverError> {
        let rec = domain_label_format_to_record(fmt)?;
        Self::write_label_format(self, &rec).await
    }

    async fn upload_keyboard_design(
        &mut self,
        payload: &KeyboardDeployPayload,
    ) -> Result<usize, DriverError> {
        let mut written = 0usize;
        for key in &payload.keys {
            let wire = encode_key_program_payload(key)?;
            let (status, _) = self
                .send_command(CMD_KEY_PROGRAM, ACTION_DOWNLOAD, CVN_KEY_PROGRAM, &wire)
                .await?;
            if status != STATUS_SUCCESS {
                return Err(DriverError::Protocol {
                    code: Some(i32::from(status)),
                    message: format!(
                        "KEY:WRITE failed for key {} (status {status})",
                        key.key_position
                    ),
                });
            }
            written += 1;
        }
        Ok(written)
    }

    async fn read_keyboard_design(
        &mut self,
        menu_id: u32,
    ) -> Result<Option<ScaleKeyboardSnapshot>, DriverError> {
        let kid = menu_id.max(1);
        let keyboard_type = KTY_XS_STANDARD;
        let max_positions: u16 = 58;
        let mut keys = Vec::new();

        for kp in 1..=max_positions {
            let req = encode_key_read_request(kid, keyboard_type, kp)?;
            let (status, resp) = self
                .send_command(CMD_KEY_PROGRAM, ACTION_REQUEST, CVN_KEY_PROGRAM, &req)
                .await?;
            if status != STATUS_SUCCESS {
                continue;
            }
            if let Ok(decoded) = decode_key_program_payload(&resp, keyboard_type)
                && decoded.active
                && (decoded.operation_id != 0 || decoded.xs_scale_code.is_some())
            {
                keys.push(decoded);
            }
        }

        if keys.is_empty() {
            return Ok(None);
        }

        Ok(Some(ScaleKeyboardSnapshot {
            family: ScaleFamily::AveryBerkelXs,
            menu_id: kid,
            name: format!("XS 58 Teclas (KID {kid})"),
            keyboard_type,
            keys,
            raw_xml: None,
            clob_file: None,
        }))
    }

    async fn list_keyboard_designs(&mut self) -> Result<Vec<ScaleKeyboardSnapshot>, DriverError> {
        match self.read_keyboard_design(1).await? {
            Some(snapshot) => Ok(vec![snapshot]),
            None => Ok(Vec::new()),
        }
    }

    async fn list_departments(&mut self) -> Result<Vec<Department>, DriverError> {
        let mut items = Vec::new();
        for did in 0u32..=99 {
            if let Some(dept) = self.read_department(did).await?
                && !dept.name.trim().is_empty()
            {
                items.push(dept);
            }
        }
        Ok(items)
    }

    async fn list_tares(&mut self) -> Result<Vec<Tare>, DriverError> {
        let mut items = Vec::new();
        for cid in 0u16..=39 {
            if let Some(tare) = self.read_tare(cid).await?
                && tare.weight_grams > 0
            {
                items.push(tare);
            }
        }
        Ok(items)
    }

    async fn list_tax_rates(&mut self) -> Result<Vec<TaxRate>, DriverError> {
        let mut items = Vec::new();
        for tax_id in 0u8..=9 {
            if let Some(tax) = self.read_tax_rate(tax_id).await?
                && tax.rate_basis_points > 0
            {
                items.push(tax);
            }
        }
        Ok(items)
    }

    async fn list_stored_texts(&mut self) -> Result<Vec<StoredText>, DriverError> {
        let mut items = Vec::new();
        for text_id in 0u32..=99 {
            if let Some(text) = self.read_stored_text(text_id, 0).await?
                && !text.content.trim().is_empty()
            {
                items.push(text);
            }
        }
        Ok(items)
    }

    async fn list_barcode_formats(&mut self) -> Result<Vec<BarcodeFormat>, DriverError> {
        let mut items = Vec::new();
        for bid in 1u16..=32 {
            if let Some(fmt) = self.read_barcode_format(bid).await? {
                let has_template = serde_json::from_str::<XsBarcodeFormatDef>(&fmt.definition_json)
                    .map(|def| !def.template.trim().is_empty())
                    .unwrap_or(false);
                if has_template {
                    items.push(fmt);
                }
            }
        }
        Ok(items)
    }

    async fn list_label_formats(&mut self) -> Result<Vec<LabelFormat>, DriverError> {
        let mut items = Vec::new();
        for pfid in 0u16..=99 {
            if let Some(fmt) = ScaleDriver::read_label_format(self, pfid).await? {
                items.push(fmt);
            }
        }
        Ok(items)
    }

    async fn read_operator(
        &mut self,
        operator_id: u8,
    ) -> Result<Option<ScaleOperatorRecord>, DriverError> {
        if !(XS_MIN_OPERATOR_ID..=XS_MAX_OPERATOR_ID).contains(&operator_id) {
            return Err(DriverError::Protocol {
                code: None,
                message: format!(
                    "XS operator ID {operator_id} out of range ({XS_MIN_OPERATOR_ID}..={XS_MAX_OPERATOR_ID})"
                ),
            });
        }
        let (status, payload) = self
            .send_command(CMD_OPERATORS, ACTION_REQUEST, CVN_OPERATORS, &[operator_id])
            .await?;
        if status == STATUS_SUCCESS {
            Ok(Some(decode_operator_read(&payload)?))
        } else {
            Ok(None)
        }
    }

    async fn upsert_operator(&mut self, operator: &ScaleOperatorRecord) -> Result<(), DriverError> {
        if !(XS_MIN_OPERATOR_ID..=XS_MAX_OPERATOR_ID).contains(&operator.operator_id) {
            return Err(DriverError::Protocol {
                code: None,
                message: format!(
                    "XS operator ID {} out of range ({XS_MIN_OPERATOR_ID}..={XS_MAX_OPERATOR_ID})",
                    operator.operator_id
                ),
            });
        }

        // Read existing 32-byte record first to preserve internal scale flags/settings (bytes 18..32).
        let existing_raw = match self
            .send_command(
                CMD_OPERATORS,
                ACTION_REQUEST,
                CVN_OPERATORS,
                &[operator.operator_id],
            )
            .await
        {
            Ok((STATUS_SUCCESS, payload)) if payload.len() >= XS_OPERATOR_RECORD_LEN => {
                Some(payload)
            }
            _ => None,
        };

        let payload = encode_operator_write(operator, existing_raw.as_deref())?;
        let (status, _) = self
            .send_command(CMD_OPERATORS, ACTION_UPDATE, CVN_OPERATORS, &payload)
            .await?;
        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("OPERATORS write failed with status {status}"),
            })
        }
    }

    async fn list_operators(&mut self) -> Result<Vec<ScaleOperatorRecord>, DriverError> {
        let mut items = Vec::with_capacity(usize::from(XS_MAX_OPERATOR_ID));
        for operator_id in XS_MIN_OPERATOR_ID..=XS_MAX_OPERATOR_ID {
            if let Some(op) = self.read_operator(operator_id).await? {
                items.push(op);
            }
        }
        Ok(items)
    }

    async fn read_grand_totals(&mut self, period: u8) -> Result<Option<GrandTotals>, DriverError> {
        let (status, payload) = self
            .send_command(
                CMD_GRAND_TOTALS,
                ACTION_REQUEST,
                CVN_TOTALS_BASIC,
                &[period],
            )
            .await?;
        match status {
            STATUS_SUCCESS => Ok(Some(decode_grand_totals(period, &payload)?)),
            STATUS_NO_TOTALS_FOUND => Ok(None),
            code => Err(DriverError::Protocol {
                code: Some(i32::from(code)),
                message: format!("GRAND_TOTALS failed with status {code}"),
            }),
        }
    }

    async fn list_dept_totals(&mut self, period: u8) -> Result<Vec<DeptTotals>, DriverError> {
        let mut results = Vec::new();
        let mut start_did: u8 = 0;

        loop {
            let (status, payload) = self
                .send_command(
                    CMD_DEPT_TOTALS,
                    ACTION_REQUEST,
                    CVN_TOTALS_BASIC,
                    &[period, start_did, 1],
                )
                .await?;

            match status {
                STATUS_SUCCESS => {
                    let item = decode_dept_totals(period, &payload)?;
                    let next = (item.did as u8).saturating_add(1);
                    results.push(item);
                    if next <= start_did || next > 99 {
                        break;
                    }
                    start_did = next;
                }
                STATUS_NO_TOTALS_FOUND | STATUS_PLU_LAST_PLU | STATUS_PLU_NOT_FOUND => break,
                code => {
                    return Err(DriverError::Protocol {
                        code: Some(i32::from(code)),
                        message: format!("DEPT_TOTALS failed with status {code}"),
                    });
                }
            }
        }

        Ok(results)
    }

    async fn read_group_totals(
        &mut self,
        period: u8,
        group_id: u32,
    ) -> Result<Option<GroupTotals>, DriverError> {
        let gid = u8::try_from(group_id).unwrap_or(0);
        let (status, payload) = self
            .send_command(
                CMD_GROUP_TOTALS,
                ACTION_REQUEST,
                CVN_TOTALS_BASIC,
                &[period, gid, 0],
            )
            .await?;
        match status {
            STATUS_SUCCESS => Ok(Some(decode_group_totals(period, group_id, &payload)?)),
            STATUS_NO_TOTALS_FOUND => Ok(None),
            code => Err(DriverError::Protocol {
                code: Some(i32::from(code)),
                message: format!("GROUP_TOTALS failed with status {code}"),
            }),
        }
    }

    async fn read_operator_totals(
        &mut self,
        period: u8,
        operator_id: u32,
    ) -> Result<Option<OperatorTotals>, DriverError> {
        let opid = u8::try_from(operator_id).unwrap_or(0);
        let (status, payload) = self
            .send_command(
                CMD_OPERATOR_TOTALS,
                ACTION_REQUEST,
                CVN_TOTALS_BASIC,
                &[period, opid, 0],
            )
            .await?;
        match status {
            STATUS_SUCCESS => Ok(Some(decode_operator_totals(period, operator_id, &payload)?)),
            STATUS_NO_TOTALS_FOUND => Ok(None),
            code => Err(DriverError::Protocol {
                code: Some(i32::from(code)),
                message: format!("OPERATOR_TOTALS failed with status {code}"),
            }),
        }
    }

    async fn read_mach_totals(&mut self, period: u8) -> Result<Option<MachTotals>, DriverError> {
        let (status, payload) = self
            .send_command(CMD_MACH_TOTALS, ACTION_REQUEST, CVN_TOTALS_BASIC, &[period])
            .await?;
        match status {
            STATUS_SUCCESS => Ok(Some(decode_mach_totals(period, &payload)?)),
            STATUS_NO_TOTALS_FOUND => Ok(None),
            code => Err(DriverError::Protocol {
                code: Some(i32::from(code)),
                message: format!("MACH_TOTALS failed with status {code}"),
            }),
        }
    }

    async fn list_plu_totals(&mut self, period: u8) -> Result<Vec<PluTotals>, DriverError> {
        let from_key = PluKey::new(0, 1)?;
        let to_key = PluKey::new(XS_MAX_DID, XS_MAX_PLU_NUMBER)?;
        let mut results = Vec::new();
        let mut index: u32 = 0;

        loop {
            let search = encode_plu_search_header(from_key, to_key, 0, index, false)?;
            let mut req = Vec::with_capacity(42);
            req.push(period);
            req.extend_from_slice(&search);

            let (status, payload) = self
                .send_command(CMD_PLU_TOTALS, ACTION_REQUEST, CVN_PLU_TOTALS, &req)
                .await?;

            match status {
                STATUS_SUCCESS => {
                    results.push(decode_plu_totals(period, &payload)?);
                    index = index.saturating_add(1);
                }
                STATUS_NO_TOTALS_FOUND | STATUS_PLU_LAST_PLU | STATUS_PLU_NOT_FOUND => break,
                code => {
                    return Err(DriverError::Protocol {
                        code: Some(i32::from(code)),
                        message: format!("PLU_TOTALS failed at index {index} with status {code}"),
                    });
                }
            }
        }

        Ok(results)
    }

    async fn read_machine_config_json(
        &mut self,
        _machine_id: Option<&str>,
    ) -> Result<serde_json::Value, DriverError> {
        let params = Self::read_machine_parameters(self).await?;
        serde_json::to_value(params).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XS MachineParameters: {e}"),
        })
    }

    async fn write_machine_config_json(
        &mut self,
        _machine_id: Option<&str>,
        payload: serde_json::Value,
    ) -> Result<serde_json::Value, DriverError> {
        let params: MachineParameters =
            serde_json::from_value(payload).map_err(|e| DriverError::Protocol {
                code: None,
                message: format!("invalid XS MachineParameters payload: {e}"),
            })?;
        Self::write_machine_parameters(self, &params).await?;
        Ok(serde_json::Value::Null)
    }

    async fn read_network_config_json(&mut self) -> Result<serde_json::Value, DriverError> {
        let params = Self::read_network_parameters(self).await?;
        serde_json::to_value(params).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XS NetworkParameters: {e}"),
        })
    }

    async fn write_network_config_json(
        &mut self,
        payload: serde_json::Value,
    ) -> Result<serde_json::Value, DriverError> {
        let params: NetworkParameters =
            serde_json::from_value(payload).map_err(|e| DriverError::Protocol {
                code: None,
                message: format!("invalid XS NetworkParameters payload: {e}"),
            })?;
        Self::write_network_parameters(self, &params).await?;
        Ok(serde_json::Value::Null)
    }

    async fn list_label_format_records_json(&mut self) -> Result<serde_json::Value, DriverError> {
        let records = Self::list_label_format_records(self).await?;
        serde_json::to_value(records).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XS LabelFormatRecord list: {e}"),
        })
    }

    async fn read_label_format_record_json(
        &mut self,
        pfid: u8,
    ) -> Result<serde_json::Value, DriverError> {
        let record = Self::read_label_format(self, pfid).await?;
        serde_json::to_value(record).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("failed to serialize XS LabelFormatRecord: {e}"),
        })
    }

    async fn write_label_format_record_json(
        &mut self,
        payload: serde_json::Value,
    ) -> Result<(), DriverError> {
        let record: LabelFormatRecord =
            serde_json::from_value(payload).map_err(|e| DriverError::Protocol {
                code: None,
                message: format!("invalid XS LabelFormatRecord payload: {e}"),
            })?;
        Self::write_label_format(self, &record).await
    }
}
