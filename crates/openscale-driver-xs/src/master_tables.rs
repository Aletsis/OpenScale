use encoding_rs::WINDOWS_1252;
use openscale_domain::types::new_id;
use openscale_domain::{
    BarcodeFormat, Department, MediaAsset, ScaleOperatorRecord, StoredText, SyncMetadata, Tare,
    TaxRate,
};
use openscale_driver::DriverError;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::protocol::{decode_cp1252_zstr, encode_cp1252_cstr};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct XsBarcodeFormatDef {
    pub bmc: u8,
    pub bt: u8,
    pub bpd: u8,
    pub subtype: u8,
    pub template: String,
}

pub const XS_DEPT_NAME_MAX_LEN: usize = 20;
pub const XS_STORED_TEXT_MAX_LEN: usize = 200;
pub const XS_MAX_TARE_GRAMS: u32 = 300_000;
pub const XS_MAX_TAX_RATE_BPS: u32 = 99_999;

fn encode_cp1252_cstr_truncated(input: &str, max_bytes: usize) -> Vec<u8> {
    let mut encoded = encode_cp1252_cstr(input);
    // `encode_cp1252_cstr` appends a trailing NUL.
    if encoded.len() > max_bytes + 1 {
        encoded.truncate(max_bytes);
        encoded.push(0);
    }
    encoded
}

pub fn encode_department_write(dept: &Department) -> Result<Vec<u8>, DriverError> {
    let did = u8::try_from(dept.did)
        .ok()
        .filter(|&d| d <= 99)
        .ok_or_else(|| DriverError::Protocol {
            code: None,
            message: format!("XS department DID {} out of range (0..=99)", dept.did),
        })?;
    let name_bytes = encode_cp1252_cstr_truncated(&dept.name, XS_DEPT_NAME_MAX_LEN);
    let mut out = Vec::with_capacity(1 + name_bytes.len());
    out.push(did);
    out.extend_from_slice(&name_bytes);
    Ok(out)
}

/// Encodes an XS department deletion payload matching MXBusiness `MosDeptNameMcash1::Format()`
/// (`#444 DEPT:DELETEONE` -> `CMD 39`, `ACTION='U'`, `CVN=11`, payload `[DID, 0x00]`).
pub fn encode_department_delete(did: u32) -> Result<[u8; 2], DriverError> {
    let did_u8 =
        u8::try_from(did)
            .ok()
            .filter(|&d| d <= 99)
            .ok_or_else(|| DriverError::Protocol {
                code: None,
                message: format!("XS department DID {did} out of range (0..=99)"),
            })?;
    Ok([did_u8, 0])
}

pub fn decode_department_read(payload: &[u8], store_id: Uuid) -> Result<Department, DriverError> {
    if payload.is_empty() {
        return Err(DriverError::Protocol {
            code: None,
            message: "DEPT_NAMES payload is empty".to_string(),
        });
    }
    Ok(Department {
        id: new_id(),
        did: u32::from(payload[0]),
        name: decode_cp1252_zstr(&payload[1..]),
        media_id: None,
        meta: SyncMetadata::new(store_id),
    })
}

pub fn encode_tare_read(cid: u16) -> Result<[u8; 5], DriverError> {
    let cid_u8 =
        u8::try_from(cid)
            .ok()
            .filter(|&c| c <= 39)
            .ok_or_else(|| DriverError::Protocol {
                code: None,
                message: format!("XS tare CID {cid} out of range (0..=39)"),
            })?;
    Ok([0, 0, 0, 0, cid_u8])
}

pub fn encode_tare_write(tare: &Tare) -> Result<[u8; 5], DriverError> {
    let cid_u8 = u8::try_from(tare.cid)
        .ok()
        .filter(|&c| c <= 39)
        .ok_or_else(|| DriverError::Protocol {
            code: None,
            message: format!("XS tare CID {} out of range (0..=39)", tare.cid),
        })?;
    if tare.weight_grams > XS_MAX_TARE_GRAMS {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "XS tare weight {}g out of range (0..={XS_MAX_TARE_GRAMS})",
                tare.weight_grams
            ),
        });
    }
    let mut out = [0u8; 5];
    out[0..4].copy_from_slice(&tare.weight_grams.to_be_bytes());
    out[4] = cid_u8;
    Ok(out)
}

pub fn decode_tare_read(payload: &[u8], store_id: Uuid) -> Result<Tare, DriverError> {
    if payload.len() < 5 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("STORED_TARE payload too short: {} bytes", payload.len()),
        });
    }
    let weight_grams = u32::from_be_bytes([payload[0], payload[1], payload[2], payload[3]]);
    let cid = u16::from(payload[4]);
    Ok(Tare {
        id: new_id(),
        cid,
        name: format!("Container {cid}"),
        weight_grams,
        meta: SyncMetadata::new(store_id),
    })
}

pub fn encode_tax_read(tax_id: u8) -> Result<[u8; 5], DriverError> {
    if tax_id > 9 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XS tax ID {tax_id} out of range (0..=9)"),
        });
    }
    Ok([0, 0, 0, 0, tax_id])
}

pub fn encode_tax_write(tax: &TaxRate) -> Result<[u8; 5], DriverError> {
    if tax.tax_id > 9 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XS tax ID {} out of range (0..=9)", tax.tax_id),
        });
    }
    if tax.rate_basis_points > XS_MAX_TAX_RATE_BPS {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "XS tax rate {} out of range (0..={XS_MAX_TAX_RATE_BPS})",
                tax.rate_basis_points
            ),
        });
    }
    let mut out = [0u8; 5];
    out[0..4].copy_from_slice(&tax.rate_basis_points.to_be_bytes());
    out[4] = tax.tax_id;
    Ok(out)
}

pub fn decode_tax_read(payload: &[u8], store_id: Uuid) -> Result<TaxRate, DriverError> {
    if payload.len() < 5 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("TAX_RATES payload too short: {} bytes", payload.len()),
        });
    }
    let rate_basis_points = u32::from_be_bytes([payload[0], payload[1], payload[2], payload[3]]);
    let tax_id = payload[4];
    Ok(TaxRate {
        id: new_id(),
        tax_id,
        name: format!("Tax {tax_id}"),
        rate_basis_points,
        meta: SyncMetadata::new(store_id),
    })
}

/// Encodes `SALES_MESSAGE` (`CMD = 6`, `CVN = 11`) matching MXBusiness `MosSalesMessMcash1::Format`:
/// `[id (u8)][CP1252 text truncated to 200 bytes][0x00]`.
///
/// Note: `CMD = 6` does NOT include a `table` byte on the wire (unlike XTi `MSG.STTID`).
pub fn encode_stored_text_write(text: &StoredText, _table: u8) -> Result<Vec<u8>, DriverError> {
    let id = u8::try_from(text.text_id).map_err(|_| DriverError::Protocol {
        code: None,
        message: format!("XS stored text ID {} out of range (0..=255)", text.text_id),
    })?;
    let content_bytes = encode_cp1252_cstr_truncated(&text.content, XS_STORED_TEXT_MAX_LEN);
    let mut out = Vec::with_capacity(1 + content_bytes.len());
    out.push(id);
    out.extend_from_slice(&content_bytes);
    Ok(out)
}

pub fn decode_stored_text_read(payload: &[u8], store_id: Uuid) -> Result<StoredText, DriverError> {
    if payload.is_empty() {
        return Err(DriverError::Protocol {
            code: None,
            message: "STORED_TEXT payload is empty".to_string(),
        });
    }
    let text_id = u32::from(payload[0]);
    Ok(StoredText {
        id: new_id(),
        category_id: 1,
        text_id,
        title: format!("Message {text_id}"),
        content: decode_cp1252_zstr(&payload[1..]),
        meta: SyncMetadata::new(store_id),
    })
}

pub fn encode_barcode_format_write(fmt: &BarcodeFormat) -> Result<Vec<u8>, DriverError> {
    let bid = u8::try_from(fmt.bid)
        .ok()
        .filter(|&b| (1..=32).contains(&b))
        .ok_or_else(|| DriverError::Protocol {
            code: None,
            message: format!("XS barcode BID {} out of range (1..=32)", fmt.bid),
        })?;
    let def: XsBarcodeFormatDef =
        serde_json::from_str(&fmt.definition_json).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!("invalid barcode definition JSON: {e}"),
        })?;
    // Match MXBusiness MosBarcodeFormatP5000::Format: BPD must be 1, 10, or 100 (default 1).
    let bpd = match def.bpd {
        10 | 100 => def.bpd,
        _ => 1,
    };
    let mut out = Vec::with_capacity(6 + def.template.len());
    out.push(bid);
    out.push(def.bmc);
    out.push(def.bt);
    out.push(bpd);
    out.push(if def.subtype == 0 { 0x03 } else { def.subtype });
    out.extend_from_slice(&encode_cp1252_cstr(&def.template));
    Ok(out)
}

pub fn decode_barcode_format_read(
    payload: &[u8],
    store_id: Uuid,
) -> Result<BarcodeFormat, DriverError> {
    if payload.len() < 6 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("BARCODE_FORMATS payload too short: {} bytes", payload.len()),
        });
    }
    let bid = u16::from(payload[0]);
    let def = XsBarcodeFormatDef {
        bmc: payload[1],
        bt: payload[2],
        bpd: payload[3],
        subtype: payload[4],
        template: decode_cp1252_zstr(&payload[5..]),
    };
    let definition_json = serde_json::to_string(&def).map_err(|e| DriverError::Protocol {
        code: None,
        message: format!("failed to serialize barcode definition: {e}"),
    })?;

    Ok(BarcodeFormat {
        id: new_id(),
        family: openscale_domain::ScaleFamily::AveryBerkelXs,
        bid,
        name: format!("Barcode {bid}"),
        definition_json,
        meta: SyncMetadata::new(store_id),
    })
}

pub const XS_OPERATOR_RECORD_LEN: usize = 32;
pub const XS_OPERATOR_NAME_MAX_LEN: usize = 16;
pub const XS_OPERATOR_PIN_MAX_LEN: usize = 8;
pub const XS_OPERATOR_MAX_SECURITY_LEVEL: u8 = 9;
pub const XS_MIN_OPERATOR_ID: u8 = 1;
pub const XS_MAX_OPERATOR_ID: u8 = 99;

/// Decodes `OPERATORS` (`CMD = 60`, `CVN = 11`, 32-byte fixed record).
///
/// Layout validated against MXBusiness `MosOperatorMcash1::Format` and live on XS200:
/// - `byte[0]`: `OPID` (`1..=99`)
/// - `bytes[1..18]`: CP1252 operator name (up to 16 chars + NUL padding)
/// - `bytes[18..27]`: PIN (up to 8 ASCII digits, bit-reversed per byte + NUL terminator at `byte[26]`)
/// - `byte[27]`: training mode (`0x00` = Venta normal, `0x01` = Aprendizaje)
/// - `byte[28]`: logged on (`0x01` = Entra en sistema, `0x00` = Abandona sistema)
/// - `byte[29]`: security level (`0..=9`)
/// - `bytes[30..32]`: reserved (`0x00 0x00`, preserved on write)
pub fn decode_operator_read(payload: &[u8]) -> Result<ScaleOperatorRecord, DriverError> {
    if payload.len() < 18 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("OPERATORS payload too short: {} bytes", payload.len()),
        });
    }
    let operator_id = payload[0];
    if !(XS_MIN_OPERATOR_ID..=XS_MAX_OPERATOR_ID).contains(&operator_id) {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "XS operator ID {operator_id} out of range ({XS_MIN_OPERATOR_ID}..={XS_MAX_OPERATOR_ID})"
            ),
        });
    }
    let scale_name = decode_cp1252_zstr(&payload[1..18]);

    let (pin, training_mode, logged_on, security_level) = if payload.len() >= 30 {
        let mut pin_buf = String::with_capacity(XS_OPERATOR_PIN_MAX_LEN);
        for &raw_byte in &payload[18..26] {
            if raw_byte == 0 {
                break;
            }
            let decoded = raw_byte.reverse_bits();
            if decoded.is_ascii_digit() && pin_buf.len() < XS_OPERATOR_PIN_MAX_LEN {
                pin_buf.push(char::from(decoded));
            }
        }
        let training_mode = payload[27] != 0;
        let logged_on = payload[28] != 0;
        let security_level = payload[29].min(XS_OPERATOR_MAX_SECURITY_LEVEL);
        (pin_buf, training_mode, logged_on, security_level)
    } else {
        (String::new(), false, true, 0)
    };

    Ok(ScaleOperatorRecord {
        operator_id,
        scale_name,
        pin,
        security_level,
        training_mode,
        logged_on,
    })
}

/// Encodes `OPERATORS` (`CMD = 60`, `CVN = 11`, 32-byte fixed record).
///
/// When `existing_raw` is provided (from a prior read), reserved bytes (`26`, `30..32`)
/// are preserved intact while name, PIN, training mode, logged-on status, and security
/// level are updated.
pub fn encode_operator_write(
    op: &ScaleOperatorRecord,
    existing_raw: Option<&[u8]>,
) -> Result<[u8; XS_OPERATOR_RECORD_LEN], DriverError> {
    if !(XS_MIN_OPERATOR_ID..=XS_MAX_OPERATOR_ID).contains(&op.operator_id) {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "XS operator ID {} out of range ({XS_MIN_OPERATOR_ID}..={XS_MAX_OPERATOR_ID})",
                op.operator_id
            ),
        });
    }

    let trimmed_pin = op.pin.trim();
    if trimmed_pin.len() > XS_OPERATOR_PIN_MAX_LEN
        || !trimmed_pin.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XS operator PIN must be 0..={XS_OPERATOR_PIN_MAX_LEN} ASCII digits"),
        });
    }

    if op.security_level > XS_OPERATOR_MAX_SECURITY_LEVEL {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "XS operator security_level {} out of range (0..={XS_OPERATOR_MAX_SECURITY_LEVEL})",
                op.security_level
            ),
        });
    }

    let mut buf = [0u8; XS_OPERATOR_RECORD_LEN];
    if let Some(raw) = existing_raw
        && raw.len() >= XS_OPERATOR_RECORD_LEN
    {
        buf.copy_from_slice(&raw[..XS_OPERATOR_RECORD_LEN]);
    }

    buf[0] = op.operator_id;
    buf[1..18].fill(0);

    let trimmed = op.scale_name.trim();
    let (encoded, _, _) = WINDOWS_1252.encode(trimmed);
    let mut write_pos = 1usize;
    for &b in encoded.as_ref() {
        if b == 0 {
            continue;
        }
        if write_pos > XS_OPERATOR_NAME_MAX_LEN {
            break;
        }
        buf[write_pos] = b;
        write_pos += 1;
    }

    buf[18..27].fill(0);
    for (idx, b) in trimmed_pin.bytes().enumerate() {
        buf[18 + idx] = b.reverse_bits();
    }

    buf[27] = u8::from(op.training_mode);
    buf[28] = u8::from(op.logged_on);
    buf[29] = op.security_level;

    Ok(buf)
}

pub fn decode_media_asset_read(
    media_id: u32,
    payload: &[u8],
    store_id: Uuid,
) -> Result<MediaAsset, DriverError> {
    if payload.len() <= 33 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("MEDIA payload too short: {} bytes", payload.len()),
        });
    }
    let name = decode_cp1252_zstr(&payload[2..32]);
    let data = payload[33..].to_vec();
    Ok(MediaAsset {
        id: new_id(),
        media_id,
        name,
        mime_type: "image/bmp".to_string(),
        data,
        meta: SyncMetadata::new(store_id),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn master_table_codecs_roundtrip() {
        let store_id = new_id();

        // Department
        let dept = Department {
            id: new_id(),
            did: 1,
            name: "CARNICERÍA".to_string(),
            media_id: Some("ignored_by_xs".to_string()),
            meta: SyncMetadata::new(store_id),
        };
        let dept_bytes = encode_department_write(&dept).unwrap();
        let dept_dec = decode_department_read(&dept_bytes, store_id).unwrap();
        assert_eq!(dept_dec.did, 1);
        assert_eq!(dept_dec.name, "CARNICERÍA");

        // Tare
        let tare = Tare {
            id: new_id(),
            cid: 5,
            name: "Charola".to_string(),
            weight_grams: 25,
            meta: SyncMetadata::new(store_id),
        };
        let tare_bytes = encode_tare_write(&tare).unwrap();
        assert_eq!(tare_bytes, [0, 0, 0, 25, 5]);
        let tare_dec = decode_tare_read(&tare_bytes, store_id).unwrap();
        assert_eq!(tare_dec.cid, 5);
        assert_eq!(tare_dec.weight_grams, 25);

        // Tax Rate (16.00% = 1600)
        let tax = TaxRate {
            id: new_id(),
            tax_id: 1,
            name: "IVA 16%".to_string(),
            rate_basis_points: 1600,
            meta: SyncMetadata::new(store_id),
        };
        let tax_bytes = encode_tax_write(&tax).unwrap();
        let tax_dec = decode_tax_read(&tax_bytes, store_id).unwrap();
        assert_eq!(tax_dec.tax_id, 1);
        assert_eq!(tax_dec.rate_basis_points, 1600);

        // Barcode Format
        let bf = BarcodeFormat {
            id: new_id(),
            family: openscale_domain::ScaleFamily::AveryBerkelXs,
            bid: 1,
            name: "EAN-13 Weight".to_string(),
            definition_json: serde_json::to_string(&XsBarcodeFormatDef {
                bmc: 0,
                bt: 3,
                bpd: 1,
                subtype: 3,
                template: "2NNAAAAWWWWWC".to_string(),
            })
            .unwrap(),
            meta: SyncMetadata::new(store_id),
        };
        let bf_bytes = encode_barcode_format_write(&bf).unwrap();
        let bf_dec = decode_barcode_format_read(&bf_bytes, store_id).unwrap();
        assert_eq!(bf_dec.bid, 1);
        let def_dec: XsBarcodeFormatDef = serde_json::from_str(&bf_dec.definition_json).unwrap();
        assert_eq!(def_dec.template, "2NNAAAAWWWWWC");

        // Media BMP
        let mut media_payload = vec![0u8; 40];
        media_payload[2..9].copy_from_slice(b"calimax");
        media_payload[33..35].copy_from_slice(b"BM");
        let media = decode_media_asset_read(0, &media_payload, store_id).unwrap();
        assert_eq!(media.name, "calimax");
        assert_eq!(&media.data[0..2], b"BM");

        // Stored text & read helpers
        assert_eq!(encode_tare_read(5).unwrap(), [0, 0, 0, 0, 5]);
        assert_eq!(encode_tax_read(2).unwrap(), [0, 0, 0, 0, 2]);
        let st = StoredText {
            id: new_id(),
            category_id: 1,
            text_id: 3,
            title: "Promo".to_string(),
            content: "GRACIAS POR SU COMPRA".to_string(),
            meta: SyncMetadata::new(store_id),
        };
        let st_bytes = encode_stored_text_write(&st, 0).unwrap();
        assert_eq!(st_bytes[0], 3);
        assert_eq!(st_bytes[1], b'G'); // No spurious table byte before content!
        let st_dec = decode_stored_text_read(&st_bytes, store_id).unwrap();
        assert_eq!(st_dec.text_id, 3);
        assert_eq!(st_dec.content, "GRACIAS POR SU COMPRA");

        // Stored text truncated to 200 bytes + NUL
        let long_st = StoredText {
            content: "A".repeat(250),
            ..st
        };
        let long_st_bytes = encode_stored_text_write(&long_st, 0).unwrap();
        assert_eq!(long_st_bytes.len(), 1 + XS_STORED_TEXT_MAX_LEN + 1);
        assert_eq!(*long_st_bytes.last().unwrap(), 0);

        // Department name truncated to 20 bytes + NUL
        let long_dept = Department {
            name: "DEPARTAMENTO MUY LARGO PARA XS".to_string(),
            ..dept
        };
        let long_dept_bytes = encode_department_write(&long_dept).unwrap();
        assert_eq!(long_dept_bytes.len(), 1 + XS_DEPT_NAME_MAX_LEN + 1);
        assert_eq!(*long_dept_bytes.last().unwrap(), 0);

        // Operator (CMD=60, CVN=11, 32-byte record with PIN bit-reversal, flags, security level)
        let mut raw_op = [0u8; XS_OPERATOR_RECORD_LEN];
        raw_op[0] = 7;
        raw_op[1..11].copy_from_slice(b"Operator 7");
        raw_op[18..22].copy_from_slice(&[0x2C, 0x4C, 0x9C, 0x6C]); // "4296"
        raw_op[27] = 0x00; // Venta normal
        raw_op[28] = 0x01; // Entra en sistema
        raw_op[29] = 0x09; // Nivel 9
        raw_op[30..32].copy_from_slice(&[0xAA, 0x55]); // reserved bytes preserved
        let op_dec = decode_operator_read(&raw_op).unwrap();
        assert_eq!(op_dec.operator_id, 7);
        assert_eq!(op_dec.scale_name, "Operator 7");
        assert_eq!(op_dec.pin, "4296");
        assert_eq!(op_dec.security_level, 9);
        assert!(!op_dec.training_mode);
        assert!(op_dec.logged_on);

        let updated = ScaleOperatorRecord {
            operator_id: 7,
            scale_name: "EMP-12345".to_string(),
            pin: "1234567".to_string(),
            security_level: 5,
            training_mode: true,
            logged_on: false,
        };
        let encoded_op = encode_operator_write(&updated, Some(&raw_op)).unwrap();
        assert_eq!(encoded_op[0], 7);
        assert_eq!(
            &encoded_op[18..26],
            &[0x8C, 0x4C, 0xCC, 0x2C, 0xAC, 0x6C, 0xEC, 0x00]
        );
        assert_eq!(encoded_op[27], 0x01);
        assert_eq!(encoded_op[28], 0x00);
        assert_eq!(encoded_op[29], 0x05);
        assert_eq!(&encoded_op[30..32], &[0xAA, 0x55]);
        let op_roundtrip = decode_operator_read(&encoded_op).unwrap();
        assert_eq!(op_roundtrip, updated);

        // 8-digit PIN is valid (matches MXBusiness MosOperatorMcash1)
        let mut pin8 = updated.clone();
        pin8.pin = "12345678".to_string();
        let encoded_pin8 = encode_operator_write(&pin8, None).unwrap();
        assert_eq!(encoded_pin8[26], 0x00); // NUL terminator
        assert_eq!(decode_operator_read(&encoded_pin8).unwrap().pin, "12345678");

        // Reject invalid PIN (>8 digits or non-digit) / security_level
        let mut bad_pin = updated.clone();
        bad_pin.pin = "123456789".to_string();
        assert!(encode_operator_write(&bad_pin, None).is_err());
        bad_pin.pin = "12A4".to_string();
        assert!(encode_operator_write(&bad_pin, None).is_err());
        let mut bad_sec = updated.clone();
        bad_sec.security_level = 10;
        assert!(encode_operator_write(&bad_sec, None).is_err());
    }

    #[test]
    fn master_table_codecs_reject_invalid_inputs() {
        let store_id = new_id();
        assert!(decode_department_read(&[], store_id).is_err());
        assert!(encode_tare_read(40).is_err());
        assert!(encode_tare_read(300).is_err());
        assert!(encode_tax_read(10).is_err());
        assert!(decode_tare_read(&[0u8; 3], store_id).is_err());
        assert!(decode_tax_read(&[0u8; 3], store_id).is_err());
        assert!(decode_stored_text_read(&[], store_id).is_err());
        assert!(decode_barcode_format_read(&[0u8; 3], store_id).is_err());
        assert!(decode_media_asset_read(0, &[0u8; 10], store_id).is_err());

        let bad_dept = Department {
            id: new_id(),
            did: 100,
            name: "X".to_string(),
            media_id: None,
            meta: SyncMetadata::new(store_id),
        };
        assert!(encode_department_write(&bad_dept).is_err());

        let bad_tare = Tare {
            id: new_id(),
            cid: 40,
            name: "X".to_string(),
            weight_grams: 10,
            meta: SyncMetadata::new(store_id),
        };
        assert!(encode_tare_write(&bad_tare).is_err());
        let heavy_tare = Tare {
            cid: 1,
            weight_grams: 300_001,
            ..bad_tare
        };
        assert!(encode_tare_write(&heavy_tare).is_err());

        let bad_tax = TaxRate {
            id: new_id(),
            tax_id: 10,
            name: "X".to_string(),
            rate_basis_points: 1600,
            meta: SyncMetadata::new(store_id),
        };
        assert!(encode_tax_write(&bad_tax).is_err());
        let huge_tax = TaxRate {
            tax_id: 1,
            rate_basis_points: 100_000,
            ..bad_tax
        };
        assert!(encode_tax_write(&huge_tax).is_err());

        let bad_bf_bid = BarcodeFormat {
            id: new_id(),
            family: openscale_domain::ScaleFamily::AveryBerkelXs,
            bid: 0,
            name: "Bad BID".to_string(),
            definition_json: "{}".to_string(),
            meta: SyncMetadata::new(store_id),
        };
        assert!(encode_barcode_format_write(&bad_bf_bid).is_err());
        assert!(
            encode_barcode_format_write(&BarcodeFormat {
                bid: 33,
                ..bad_bf_bid
            })
            .is_err()
        );

        let bad_bf = BarcodeFormat {
            id: new_id(),
            family: openscale_domain::ScaleFamily::AveryBerkelXs,
            bid: 1,
            name: "Bad".to_string(),
            definition_json: "not-json".to_string(),
            meta: SyncMetadata::new(store_id),
        };
        assert!(encode_barcode_format_write(&bad_bf).is_err());
    }
}
