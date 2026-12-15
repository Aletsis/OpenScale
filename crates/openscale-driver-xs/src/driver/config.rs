use openscale_domain::{LabelFormat, Plu, PluKey};
use openscale_driver::DriverError;

use crate::codec::{decode_mach_net_config, decode_plu_read, encode_plu_search_header};
use crate::label_formats::{LABEL_FORMAT_LEN, LabelField, LabelFormatRecord};
use crate::machine_params::{
    ADVERT_ASSIGN_LEN, ASSETINFO_DEPT_ID_OFFSET, DEPT_ASSIGN_LEN, MachineParameters,
};
use crate::network_params::NetworkParameters;
use crate::protocol::{
    ACTION_REQUEST, ACTION_UPDATE, CMD_ADVERT_ASSIGN, CMD_ASSETINFO, CMD_AUDIT_CONFIG,
    CMD_DEPT_ASSIGN, CMD_LABEL_FORMATS, CMD_MACHINE_PARAMETERS, CMD_MACHNETCONFIG,
    CMD_NETWORK_PARAMETERS, CMD_PLU_RECORD, CMD_SCALE_REPORT_HEADER, CVN_ADVERT_ASSIGN,
    CVN_ASSETINFO, CVN_AUDIT_CONFIG, CVN_DEPT_ASSIGN, CVN_LABEL_FORMATS, CVN_MACHINE_PARAMETERS,
    CVN_MACHNETCONFIG, CVN_NETWORK_PARAMETERS, CVN_PLU_RECORD, CVN_SCALE_REPORT_HEADER,
    STATUS_PLU_LAST_PLU, STATUS_PLU_NOT_FOUND, STATUS_SUCCESS,
};

use super::XsDriver;

impl XsDriver {
    async fn read_machine_slot(&mut self) -> usize {
        match self
            .send_command(CMD_MACHNETCONFIG, ACTION_REQUEST, CVN_MACHNETCONFIG, &[])
            .await
        {
            Ok((STATUS_SUCCESS, net_payload)) => decode_mach_net_config(&net_payload)
                .map(|cfg| usize::from(cfg.net_id).min(DEPT_ASSIGN_LEN - 1))
                .unwrap_or(0),
            _ => 0,
        }
    }

    pub async fn read_machine_parameters(&mut self) -> Result<MachineParameters, DriverError> {
        let (status, payload) = self
            .send_command(
                CMD_MACHINE_PARAMETERS,
                ACTION_REQUEST,
                CVN_MACHINE_PARAMETERS,
                &[],
            )
            .await?;
        if status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("MACHINE_PARAMETERS read failed with status {status}"),
            });
        }
        let mut params = MachineParameters::decode(&payload)?;
        let slot = self.read_machine_slot().await;

        // Default department ID (`DID`, 0..=99) is reported in `ASSETINFO` (`CMD=121, CVN=8000`)
        // at payload offset `0x87`, matching `XsMachineParamP8000` (`MACH:READONE` field 346525).
        if let Ok((STATUS_SUCCESS, asset_payload)) = self
            .send_command(CMD_ASSETINFO, ACTION_REQUEST, CVN_ASSETINFO, &[])
            .await
            && asset_payload.len() > ASSETINFO_DEPT_ID_OFFSET
        {
            params.department_id = asset_payload[ASSETINFO_DEPT_ID_OFFSET];
        } else if let Ok((STATUS_SUCCESS, mcda_payload)) = self
            .send_command(CMD_DEPT_ASSIGN, ACTION_REQUEST, CVN_DEPT_ASSIGN, &[])
            .await
            && let Some(&did) = mcda_payload.get(slot)
        {
            params.department_id = did;
        }

        // Default advert ID (`AID`, 0..=99) is stored in `ADVERT_ASSIGN` (`CMD=44, CVN=11`),
        // 32 machine slots indexed by `net_id` (0..=31).
        if let Ok((STATUS_SUCCESS, advert_payload)) = self
            .send_command(CMD_ADVERT_ASSIGN, ACTION_REQUEST, CVN_ADVERT_ASSIGN, &[])
            .await
            && let Some(&aid) = advert_payload.get(slot)
        {
            params.advert_id = aid;
        }

        Ok(params)
    }

    pub async fn write_machine_parameters(
        &mut self,
        params: &MachineParameters,
    ) -> Result<(), DriverError> {
        if params.department_id > 99 {
            return Err(DriverError::Protocol {
                code: None,
                message: format!(
                    "XS default department DID {} out of range (0..=99)",
                    params.department_id
                ),
            });
        }
        if params.advert_id > 99 {
            return Err(DriverError::Protocol {
                code: None,
                message: format!(
                    "XS default advert AID {} out of range (0..=99)",
                    params.advert_id
                ),
            });
        }

        let payload = params.encode()?;
        let (status, _) = self
            .send_command(
                CMD_MACHINE_PARAMETERS,
                ACTION_UPDATE,
                CVN_MACHINE_PARAMETERS,
                &payload,
            )
            .await?;
        if status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("MACHINE_PARAMETERS write failed with status {status}"),
            });
        }

        let slot = self.read_machine_slot().await;

        // Write default department ID via `MACHINE_DEPT_ASSIGN` (`CMD=40, CVN=11`, 32-byte table
        // indexed by machine `net_id` 0..=31), preserving all other slots via Read-Modify-Write.
        let mut dept_table = [0u8; DEPT_ASSIGN_LEN];
        if let Ok((STATUS_SUCCESS, existing)) = self
            .send_command(CMD_DEPT_ASSIGN, ACTION_REQUEST, CVN_DEPT_ASSIGN, &[])
            .await
        {
            let copy_len = existing.len().min(DEPT_ASSIGN_LEN);
            dept_table[..copy_len].copy_from_slice(&existing[..copy_len]);
        }
        dept_table[slot] = params.department_id;

        let (dept_status, _) = self
            .send_command(CMD_DEPT_ASSIGN, ACTION_UPDATE, CVN_DEPT_ASSIGN, &dept_table)
            .await?;
        if dept_status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(dept_status)),
                message: format!("MACHINE_DEPT_ASSIGN write failed with status {dept_status}"),
            });
        }

        // Write default advert ID via `ADVERT_ASSIGN` (`CMD=44, CVN=11`, 33-byte payload:
        // 32 machine slots + trailing `0x30` byte), preserving all other slots via Read-Modify-Write.
        let mut advert_table = [0u8; ADVERT_ASSIGN_LEN];
        advert_table[ADVERT_ASSIGN_LEN - 1] = b'0';
        if let Ok((STATUS_SUCCESS, existing)) = self
            .send_command(CMD_ADVERT_ASSIGN, ACTION_REQUEST, CVN_ADVERT_ASSIGN, &[])
            .await
        {
            let copy_len = existing.len().min(ADVERT_ASSIGN_LEN);
            advert_table[..copy_len].copy_from_slice(&existing[..copy_len]);
        }
        advert_table[slot] = params.advert_id;

        let (advert_status, _) = self
            .send_command(
                CMD_ADVERT_ASSIGN,
                ACTION_UPDATE,
                CVN_ADVERT_ASSIGN,
                &advert_table,
            )
            .await?;
        if advert_status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(advert_status)),
                message: format!("ADVERT_ASSIGN write failed with status {advert_status}"),
            });
        }

        Ok(())
    }

    /// Reads MXBusiness Network Parameters (`SYS`) across `CMD 86` (`CVN 7700`),
    /// `CMD 71` (`CVN 6200`, audit/transaction config), and `CMD 126` (`CVN 7200`, report header).
    pub async fn read_network_parameters(&mut self) -> Result<NetworkParameters, DriverError> {
        let (net_status, net_payload) = self
            .send_command(
                CMD_NETWORK_PARAMETERS,
                ACTION_REQUEST,
                CVN_NETWORK_PARAMETERS,
                &[],
            )
            .await?;
        if net_status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(net_status)),
                message: format!("NETWORK_PARAMETERS read failed with status {net_status}"),
            });
        }

        let (aud_status, aud_payload) = self
            .send_command(
                CMD_AUDIT_CONFIG,
                ACTION_REQUEST,
                CVN_AUDIT_CONFIG,
                &[0u8; 4],
            )
            .await?;
        if aud_status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(aud_status)),
                message: format!("AUDIT_CONFIG read failed with status {aud_status}"),
            });
        }

        let (hdr_status, hdr_payload) = self
            .send_command(
                CMD_SCALE_REPORT_HEADER,
                ACTION_REQUEST,
                CVN_SCALE_REPORT_HEADER,
                &[],
            )
            .await?;
        if hdr_status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(hdr_status)),
                message: format!("SCALE_REPORT_HEADER read failed with status {hdr_status}"),
            });
        }

        NetworkParameters::decode(&net_payload, &hdr_payload, &aud_payload)
    }

    /// Writes MXBusiness Network Parameters (`SYS`) across `CMD 86` (`CVN 7700`),
    /// `CMD 71` (`CVN 6200`), and `CMD 126` (`CVN 7200`).
    pub async fn write_network_parameters(
        &mut self,
        params: &NetworkParameters,
    ) -> Result<(), DriverError> {
        let net_payload = params.encode_network_payload();
        let (net_status, _) = self
            .send_command(
                CMD_NETWORK_PARAMETERS,
                ACTION_UPDATE,
                CVN_NETWORK_PARAMETERS,
                &net_payload,
            )
            .await?;
        if net_status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(net_status)),
                message: format!("NETWORK_PARAMETERS write failed with status {net_status}"),
            });
        }

        let aud_payload = params.encode_audit_payload();
        let (aud_status, _) = self
            .send_command(
                CMD_AUDIT_CONFIG,
                ACTION_UPDATE,
                CVN_AUDIT_CONFIG,
                &aud_payload,
            )
            .await?;
        if aud_status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(aud_status)),
                message: format!("AUDIT_CONFIG write failed with status {aud_status}"),
            });
        }

        let hdr_payload = params.encode_report_header_payload();
        let (hdr_status, _) = self
            .send_command(
                CMD_SCALE_REPORT_HEADER,
                ACTION_UPDATE,
                CVN_SCALE_REPORT_HEADER,
                &hdr_payload,
            )
            .await?;
        if hdr_status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(hdr_status)),
                message: format!("SCALE_REPORT_HEADER write failed with status {hdr_status}"),
            });
        }

        Ok(())
    }

    pub async fn read_label_format(&mut self, pfid: u8) -> Result<LabelFormatRecord, DriverError> {
        let (status, payload) = self
            .send_command(
                CMD_LABEL_FORMATS,
                ACTION_REQUEST,
                CVN_LABEL_FORMATS,
                &[pfid, 0],
            )
            .await?;
        if status != STATUS_SUCCESS {
            return Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!("LABEL_FORMATS read PFID {pfid} failed with status {status}"),
            });
        }
        LabelFormatRecord::decode(&payload)
    }

    pub async fn write_label_format(
        &mut self,
        record: &LabelFormatRecord,
    ) -> Result<(), DriverError> {
        let payload = record.encode();
        let (status, _) = self
            .send_command(
                CMD_LABEL_FORMATS,
                ACTION_UPDATE,
                CVN_LABEL_FORMATS,
                &payload,
            )
            .await?;
        if status == STATUS_SUCCESS {
            Ok(())
        } else {
            Err(DriverError::Protocol {
                code: Some(i32::from(status)),
                message: format!(
                    "LABEL_FORMATS write PFID {} failed with status {status}",
                    record.pfid
                ),
            })
        }
    }

    pub async fn list_label_format_records(
        &mut self,
    ) -> Result<Vec<LabelFormatRecord>, DriverError> {
        let mut records = Vec::new();
        for pfid in 0u8..=99 {
            match self.read_label_format(pfid).await {
                Ok(rec) => {
                    if is_populated_label_format(&rec) {
                        records.push(rec);
                    }
                }
                Err(DriverError::Protocol { .. }) => continue,
                Err(err) => return Err(err),
            }
        }
        Ok(records)
    }

    pub(super) async fn read_plu_with_flags(
        &mut self,
        key: PluKey,
    ) -> Result<Option<(Plu, [u8; 2])>, DriverError> {
        let req = encode_plu_search_header(key, key, 0, 0, false)?;
        let (status, payload) = self
            .send_command(CMD_PLU_RECORD, ACTION_REQUEST, CVN_PLU_RECORD, &req)
            .await?;

        match status {
            STATUS_SUCCESS => Ok(Some(decode_plu_read(&payload, self.config.store_id)?)),
            STATUS_PLU_NOT_FOUND | STATUS_PLU_LAST_PLU => Ok(None),
            code => Err(DriverError::Protocol {
                code: Some(i32::from(code)),
                message: format!("PLU:READONE failed with status {code}"),
            }),
        }
    }

    pub(super) async fn probe_plu_index(
        &mut self,
        from: PluKey,
        to: PluKey,
        index: u32,
    ) -> Result<bool, DriverError> {
        let req = encode_plu_search_header(from, to, 0, index, false)?;
        let (status, _) = self
            .send_command(CMD_PLU_RECORD, ACTION_REQUEST, CVN_PLU_RECORD, &req)
            .await?;

        match status {
            STATUS_SUCCESS => Ok(true),
            STATUS_PLU_NOT_FOUND | STATUS_PLU_LAST_PLU => Ok(false),
            code => Err(DriverError::Protocol {
                code: Some(i32::from(code)),
                message: format!("PLU:READ probe failed at index {index} with status {code}"),
            }),
        }
    }
}

pub(super) fn is_populated_label_format(rec: &LabelFormatRecord) -> bool {
    rec.active || !rec.name.trim().is_empty() || !rec.fields.is_empty()
}

pub(super) fn domain_label_format_to_record(
    fmt: &LabelFormat,
) -> Result<LabelFormatRecord, DriverError> {
    let pfid_u8 = u8::try_from(fmt.pfid).map_err(|_| DriverError::Protocol {
        code: None,
        message: format!("XS label format PFID {} out of range (0..=99)", fmt.pfid),
    })?;
    let mut rec = match fmt.raw_binary.as_ref() {
        Some(raw) if raw.len() >= LABEL_FORMAT_LEN => LabelFormatRecord::decode(raw)?,
        _ => LabelFormatRecord {
            pfid: pfid_u8,
            orientation: 0,
            active: true,
            width_hundredths_mm: fmt.width_tenths_mm.saturating_mul(10),
            name: fmt.name.clone(),
            fields: Vec::new(),
            raw: vec![0u8; LABEL_FORMAT_LEN],
        },
    };
    rec.pfid = pfid_u8;
    rec.name = fmt.name.clone();

    if let Ok(def) = serde_json::from_str::<serde_json::Value>(&fmt.definition_json) {
        if let Some(orientation) = def.get("orientation").and_then(serde_json::Value::as_u64) {
            rec.orientation = orientation as u8;
        }
        if let Some(active) = def.get("active").and_then(serde_json::Value::as_bool) {
            rec.active = active;
        }
        if let Some(width_hmm) = def
            .get("width_hundredths_mm")
            .and_then(serde_json::Value::as_u64)
        {
            rec.width_hundredths_mm = width_hmm as u16;
        } else if fmt.width_tenths_mm > 0 {
            rec.width_hundredths_mm = fmt.width_tenths_mm.saturating_mul(10);
        }
        if let Some(fields_val) = def.get("fields")
            && let Ok(fields) = serde_json::from_value::<Vec<LabelField>>(fields_val.clone())
        {
            rec.fields = fields;
        }
    } else if fmt.width_tenths_mm > 0 {
        rec.width_hundredths_mm = fmt.width_tenths_mm.saturating_mul(10);
    }

    Ok(rec)
}
