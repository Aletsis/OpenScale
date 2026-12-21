//! Codecs for XTi master tables over `XtraDataPort` (TCP 3002):
//! - `DEPT` (Departments, `DID` `1..=999999`)
//! - `CONT` (Containers / Tares, `CID` `1..=39`)
//! - `TAX` (Tax Rates, `TXID` `1..=9`)
//! - `MSG` (Stored Texts / Messages, `STTID` `1..=9999`, `STRID` `1..=999999`)
//! - `BCODE` (Barcode Formats, `BID` `1..=32`, tagged JSON with `BFD` template)
//! - `LFMT` (Label Formats, `PFID` `1..=99`, XML `<SCALE_LABEL>` via `CLOB` + `CLOBFILE`)
//! - `MEDIA` (Media Assets, `MEID`, `BLOB`)

use std::collections::BTreeMap;

use openscale_domain::types::new_id;
use openscale_domain::{
    BarcodeFormat, Department, LabelFormat, MediaAsset, ScaleFamily, ScaleKeyboardSnapshot,
    StoredText, SyncMetadata, Tare, TaxRate,
};
use openscale_driver::DriverError;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Family discriminator tag embedded in XTi `BCODE` and `LFMT` JSON definitions
/// to prevent accidental cross-family writes between XS and XTi.
pub const XTI_FORMAT_FAMILY_TAG: &str = "avery_berkel_xti";

pub const XTI_MAX_DID: u32 = 999_999;
pub const XTI_DESC_MAX_BYTES: usize = 250;
pub const XTI_MEID_MAX_BYTES: usize = 256;
pub const XTI_MSG_MAX_BYTES: usize = 2500;
pub const XTI_MAX_TARE_GRAMS: u32 = 300_000;
pub const XTI_MAX_TAX_RATE_BPS: u32 = 99_999;

fn truncate_utf8_bytes(s: &str, max_bytes: usize) -> &[u8] {
    if s.len() <= max_bytes {
        return s.as_bytes();
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    &s.as_bytes()[..end]
}

fn default_xti_bmc() -> u8 {
    3 // Label only (MXBusiness BMC=3)
}

fn get_str(rec: &BTreeMap<String, Vec<u8>>, key: &str) -> Option<String> {
    rec.get(key)
        .map(|b| String::from_utf8_lossy(b).into_owned())
}

fn get_u32(rec: &BTreeMap<String, Vec<u8>>, key: &str) -> u32 {
    get_str(rec, key)
        .and_then(|s| s.trim().parse::<u32>().ok())
        .unwrap_or(0)
}

fn get_u16(rec: &BTreeMap<String, Vec<u8>>, key: &str) -> u16 {
    get_str(rec, key)
        .and_then(|s| s.trim().parse::<u16>().ok())
        .unwrap_or(0)
}

fn get_u8(rec: &BTreeMap<String, Vec<u8>>, key: &str) -> u8 {
    get_str(rec, key)
        .and_then(|s| s.trim().parse::<u8>().ok())
        .unwrap_or(0)
}

// ---------------------------------------------------------------------------
// DEPT — Departments (`DID` 1..=999999, `DESC`, optional `MEID`)
// ---------------------------------------------------------------------------

pub fn dept_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
    store_id: Uuid,
) -> Result<Department, DriverError> {
    let did = get_u32(rec, "DID");
    if did == 0 || did > XTI_MAX_DID {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi DEPT record without a valid DID (1..={XTI_MAX_DID})"),
        });
    }
    let name = get_str(rec, "DESC").unwrap_or_default();
    let media_id = get_str(rec, "MEID")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    Ok(Department {
        id: new_id(),
        did,
        name,
        media_id,
        meta: SyncMetadata::new(store_id),
    })
}

pub fn dept_to_xti_fields(dept: &Department) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
    if dept.did == 0 || dept.did > XTI_MAX_DID {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi DEPT DID must be in 1..=999999, got {}", dept.did),
        });
    }
    let meid = dept.media_id.as_deref().map(str::trim).unwrap_or("");
    if meid.len() > XTI_MEID_MAX_BYTES {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "XTi DEPT MEID exceeds {XTI_MEID_MAX_BYTES} bytes, got {}",
                meid.len()
            ),
        });
    }
    Ok(vec![
        ("DID".to_string(), dept.did.to_string().into_bytes()),
        (
            "DESC".to_string(),
            truncate_utf8_bytes(&dept.name, XTI_DESC_MAX_BYTES).to_vec(),
        ),
        ("MEID".to_string(), meid.as_bytes().to_vec()),
    ])
}

// ---------------------------------------------------------------------------
// CONT — Containers / Tares (`CID` 1..=39, `DESC`, `CTV` in grams)
// ---------------------------------------------------------------------------

pub fn tare_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
    store_id: Uuid,
) -> Result<Tare, DriverError> {
    let cid = get_u16(rec, "CID");
    if cid == 0 {
        return Err(DriverError::Protocol {
            code: None,
            message: "XTi CONT record missing valid CID >= 1".to_string(),
        });
    }
    let name = get_str(rec, "DESC").unwrap_or_default();
    let weight_grams = get_u32(rec, "CTV");
    Ok(Tare {
        id: new_id(),
        cid,
        name,
        weight_grams,
        meta: SyncMetadata::new(store_id),
    })
}

pub fn tare_to_xti_fields(tare: &Tare) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
    if tare.cid == 0 || tare.cid > 39 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi CONT CID must be in 1..=39, got {}", tare.cid),
        });
    }
    if tare.weight_grams > XTI_MAX_TARE_GRAMS {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "XTi CONT CTV must be in 0..={XTI_MAX_TARE_GRAMS}, got {}",
                tare.weight_grams
            ),
        });
    }
    Ok(vec![
        ("CID".to_string(), tare.cid.to_string().into_bytes()),
        (
            "DESC".to_string(),
            truncate_utf8_bytes(&tare.name, XTI_DESC_MAX_BYTES).to_vec(),
        ),
        (
            "CTV".to_string(),
            tare.weight_grams.to_string().into_bytes(),
        ),
    ])
}

// ---------------------------------------------------------------------------
// TAX — Tax Rates (`TXID` 1..=9, `DESC`, `TR`)
// ---------------------------------------------------------------------------

pub fn tax_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
    store_id: Uuid,
) -> Result<TaxRate, DriverError> {
    let tax_id = get_u8(rec, "TXID");
    if tax_id == 0 {
        return Err(DriverError::Protocol {
            code: None,
            message: "XTi TAX record missing valid TXID >= 1".to_string(),
        });
    }
    let name = get_str(rec, "DESC").unwrap_or_default();
    let rate_basis_points = get_u32(rec, "TR");
    Ok(TaxRate {
        id: new_id(),
        tax_id,
        name,
        rate_basis_points,
        meta: SyncMetadata::new(store_id),
    })
}

pub fn tax_to_xti_fields(tax: &TaxRate) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
    if tax.tax_id == 0 || tax.tax_id > 9 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi TAX TXID must be in 1..=9, got {}", tax.tax_id),
        });
    }
    if tax.rate_basis_points > XTI_MAX_TAX_RATE_BPS {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "XTi TAX TR must be in 0..={XTI_MAX_TAX_RATE_BPS}, got {}",
                tax.rate_basis_points
            ),
        });
    }
    Ok(vec![
        ("TXID".to_string(), tax.tax_id.to_string().into_bytes()),
        (
            "DESC".to_string(),
            truncate_utf8_bytes(&tax.name, XTI_DESC_MAX_BYTES).to_vec(),
        ),
        (
            "TR".to_string(),
            tax.rate_basis_points.to_string().into_bytes(),
        ),
    ])
}

// ---------------------------------------------------------------------------
// MSG — Stored Texts (`STTID` 1..=9999, `STRID` 1..=999999, `ST1`)
// ---------------------------------------------------------------------------

/// Maps `table` (`0..` from XS callers) to XTi `STTID` (`>= 1`).
pub const fn map_xti_text_table(table: u8) -> u16 {
    if table == 0 { 1 } else { table as u16 }
}

pub fn stored_text_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
    store_id: Uuid,
) -> Result<StoredText, DriverError> {
    let text_id = get_u32(rec, "STRID");
    if text_id == 0 {
        return Err(DriverError::Protocol {
            code: None,
            message: "XTi MSG record missing valid STRID >= 1".to_string(),
        });
    }
    let sttid = get_u16(rec, "STTID").max(1);
    let content = get_str(rec, "ST1").unwrap_or_default();
    Ok(StoredText {
        id: new_id(),
        category_id: sttid,
        text_id,
        title: format!("STTID:{sttid} #{text_id}"),
        content,
        meta: SyncMetadata::new(store_id),
    })
}

pub fn stored_text_to_xti_fields(
    text: &StoredText,
    table: u8,
) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
    if text.text_id == 0 || text.text_id > 999_999 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi MSG STRID must be in 1..=999999, got {}", text.text_id),
        });
    }
    // Prefer the record's own `category_id` (`STTID` 1..=9999) when present; fall back to `table`.
    let sttid = if text.category_id >= 1 {
        text.category_id
    } else {
        map_xti_text_table(table)
    };
    if sttid == 0 || sttid > 9_999 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi MSG STTID must be in 1..=9999, got {sttid}"),
        });
    }
    Ok(vec![
        ("STTID".to_string(), sttid.to_string().into_bytes()),
        ("STRID".to_string(), text.text_id.to_string().into_bytes()),
        (
            "ST1".to_string(),
            truncate_utf8_bytes(&text.content, XTI_MSG_MAX_BYTES).to_vec(),
        ),
    ])
}

// ---------------------------------------------------------------------------
// BCODE — Barcode Formats (`BID` 1..=32, `DESC`, `BMC`, `BT`, `BPD`, `BFD`)
// ---------------------------------------------------------------------------

/// Tagged JSON envelope stored in `BarcodeFormat.definition_json` for XTi scales.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct XtiBarcodeDefinition {
    pub family: String,
    /// `BMC` — Barcode Media Control (`1`=receipt, `2`=talon, `3`=label, `4`=promo voucher).
    #[serde(default = "default_xti_bmc")]
    pub bmc: u8,
    /// `BT` — Barcode Type (`0..=3`, `5..=19`, matching MXBusiness `XMP5.3.0.0.DRI`).
    pub bt: u8,
    /// `BPD` — Barcode Price Divider (`1`, `10`, `100`).
    pub bpd: u16,
    /// `BFD` — Barcode Format Definition template expression (e.g. `02%%+.PLU_EAN...%%`).
    pub bfd: String,
}

impl XtiBarcodeDefinition {
    pub fn new(bt: u8, bpd: u16, bfd: impl Into<String>) -> Self {
        Self::with_bmc(default_xti_bmc(), bt, bpd, bfd)
    }

    pub fn with_bmc(bmc: u8, bt: u8, bpd: u16, bfd: impl Into<String>) -> Self {
        Self {
            family: XTI_FORMAT_FAMILY_TAG.to_string(),
            bmc,
            bt,
            bpd,
            bfd: bfd.into(),
        }
    }
}

pub fn barcode_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
    store_id: Uuid,
) -> Result<BarcodeFormat, DriverError> {
    let bid = get_u16(rec, "BID");
    if bid == 0 {
        return Err(DriverError::Protocol {
            code: None,
            message: "XTi BCODE record missing valid BID >= 1".to_string(),
        });
    }
    let name = get_str(rec, "DESC").unwrap_or_default();
    let bmc = match get_u8(rec, "BMC") {
        v @ 1..=4 => v,
        _ => default_xti_bmc(),
    };
    let bt = get_u8(rec, "BT");
    let bpd = get_u16(rec, "BPD").max(1);
    let bfd = get_str(rec, "BFD").unwrap_or_default();
    let def = XtiBarcodeDefinition::with_bmc(bmc, bt, bpd, bfd);
    let definition_json = serde_json::to_string(&def).map_err(|e| DriverError::Protocol {
        code: None,
        message: format!("serialize XTi BCODE definition: {e}"),
    })?;

    Ok(BarcodeFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXti,
        bid,
        name,
        definition_json,
        meta: SyncMetadata::new(store_id),
    })
}

pub fn barcode_to_xti_fields(fmt: &BarcodeFormat) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
    if fmt.bid == 0 || fmt.bid > 32 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi BCODE BID must be in 1..=32, got {}", fmt.bid),
        });
    }
    let def: XtiBarcodeDefinition =
        serde_json::from_str(&fmt.definition_json).map_err(|e| DriverError::Protocol {
            code: None,
            message: format!(
                "BarcodeFormat BID={} does not contain a valid XTi BCODE JSON definition: {e}",
                fmt.bid
            ),
        })?;
    if def.family != XTI_FORMAT_FAMILY_TAG {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "refusing to send non-XTi BarcodeFormat (family={:?}) to XTi scale",
                def.family
            ),
        });
    }
    if !(1..=4).contains(&def.bmc) {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi BCODE BMC must be in 1..=4, got {}", def.bmc),
        });
    }
    if !matches!(def.bt, 0..=3 | 5..=19) {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi BCODE BT must be in 0..=3 or 5..=19, got {}", def.bt),
        });
    }
    if !matches!(def.bpd, 1 | 10 | 100) {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi BCODE BPD must be 1, 10, or 100, got {}", def.bpd),
        });
    }
    Ok(vec![
        ("BID".to_string(), fmt.bid.to_string().into_bytes()),
        (
            "DESC".to_string(),
            truncate_utf8_bytes(&fmt.name, XTI_DESC_MAX_BYTES).to_vec(),
        ),
        ("BMC".to_string(), def.bmc.to_string().into_bytes()),
        ("BT".to_string(), def.bt.to_string().into_bytes()),
        ("BPD".to_string(), def.bpd.to_string().into_bytes()),
        ("BFD".to_string(), def.bfd.into_bytes()),
    ])
}

// ---------------------------------------------------------------------------
// LFMT — Label Formats (`PFID`, `FT2`, `GAP`, `CLOB`, `CLOBFILE`)
// ---------------------------------------------------------------------------

/// Tagged JSON envelope stored in `LabelFormat.definition_json` for XTi scales.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct XtiLabelDefinition {
    pub family: String,
    #[serde(default)]
    pub ft2: u16,
    #[serde(default)]
    pub gap: u32,
    #[serde(default)]
    pub clobfile: String,
    pub xml: String,
}

impl XtiLabelDefinition {
    pub fn new(pfid: u16, ft2: u16, gap: u32, xml: impl Into<String>) -> Self {
        Self {
            family: XTI_FORMAT_FAMILY_TAG.to_string(),
            ft2,
            gap,
            clobfile: format!("label_{pfid}.awx"),
            xml: xml.into(),
        }
    }
}

fn extract_xml_tag_u16(xml: &str, tag: &str) -> Option<u16> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = start + xml[start..].find(&close)?;
    xml[start..end].trim().parse::<u16>().ok()
}

fn extract_xml_attr(xml: &str, attr: &str) -> Option<String> {
    let needle = format!("{attr}=\"");
    let start = xml.find(&needle)? + needle.len();
    let end = start + xml[start..].find('"')?;
    Some(xml[start..end].to_string())
}

fn extract_root_tag_attr(xml: &str, tag: &str, attr: &str) -> Option<String> {
    let open_prefix = format!("<{tag}");
    let tag_start = xml.find(&open_prefix)?;
    let after_name = &xml[tag_start + open_prefix.len()..];
    let tag_end = after_name.find('>')?;
    let attrs = &after_name[..tag_end];
    let needle = format!("{attr}=\"");
    let mut search_start = 0;
    while let Some(rel) = attrs[search_start..].find(&needle) {
        let pos = search_start + rel;
        let preceded_by_ws = pos == 0
            || attrs[..pos]
                .chars()
                .next_back()
                .is_some_and(char::is_whitespace);
        if preceded_by_ws {
            let val_start = pos + needle.len();
            let val_end = val_start + attrs[val_start..].find('"')?;
            return Some(attrs[val_start..val_end].to_string());
        }
        search_start = pos + needle.len();
    }
    None
}

pub fn label_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
    store_id: Uuid,
) -> Result<LabelFormat, DriverError> {
    let xml = get_str(rec, "CLOB").unwrap_or_default();
    let pfid = match get_u16(rec, "PFID") {
        id if id >= 1 => id,
        _ => extract_root_tag_attr(&xml, "SCALE_LABEL", "label_id")
            .and_then(|s| s.trim().parse::<u16>().ok())
            .unwrap_or(0),
    };
    if pfid == 0 {
        return Err(DriverError::Protocol {
            code: None,
            message: "XTi LFMT record missing valid PFID >= 1".to_string(),
        });
    }
    let ft2 = get_u16(rec, "FT2");
    let gap = get_u32(rec, "GAP");
    let clobfile = get_str(rec, "CLOBFILE").unwrap_or_else(|| format!("label_{pfid}.awx"));

    let name = extract_root_tag_attr(&xml, "SCALE_LABEL", "name")
        .or_else(|| extract_xml_attr(&xml, "name"))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("XTi Label {pfid}"));
    // `.awx` stores ROLL_WIDTH / LABEL_HEIGHT in hundredths of mm (e.g. 4800 = 48.0mm = 480 tenths_mm)
    let width_tenths_mm = extract_xml_tag_u16(&xml, "ROLL_WIDTH")
        .map(|v| if v > 2000 { v / 10 } else { v })
        .unwrap_or(580);
    let height_tenths_mm = extract_xml_tag_u16(&xml, "LABEL_HEIGHT")
        .map(|v| if v > 2000 { v / 10 } else { v })
        .unwrap_or(400);

    let def = XtiLabelDefinition {
        family: XTI_FORMAT_FAMILY_TAG.to_string(),
        ft2,
        gap,
        clobfile,
        xml: xml.clone(),
    };
    let definition_json = serde_json::to_string(&def).map_err(|e| DriverError::Protocol {
        code: None,
        message: format!("serialize XTi LFMT definition: {e}"),
    })?;

    Ok(LabelFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXti,
        pfid,
        name,
        width_tenths_mm,
        height_tenths_mm,
        definition_json,
        raw_binary: None,
        raw_xml: Some(xml),
        meta: SyncMetadata::new(store_id),
    })
}

pub fn label_to_xti_fields(fmt: &LabelFormat) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
    if fmt.pfid == 0 || fmt.pfid > 99 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi LFMT PFID must be in 1..=99, got {}", fmt.pfid),
        });
    }
    let trimmed = fmt.definition_json.trim();
    let def = if trimmed.starts_with('<') {
        XtiLabelDefinition::new(fmt.pfid, 0, 0, trimmed.to_string())
    } else {
        let parsed: XtiLabelDefinition =
            serde_json::from_str(trimmed).map_err(|e| DriverError::Protocol {
                code: None,
                message: format!(
                    "LabelFormat PFID={} does not contain a valid XTi LFMT JSON/XML definition: {e}",
                    fmt.pfid
                ),
            })?;
        if parsed.family != XTI_FORMAT_FAMILY_TAG {
            return Err(DriverError::Protocol {
                code: None,
                message: format!(
                    "refusing to send non-XTi LabelFormat (family={:?}) to XTi scale",
                    parsed.family
                ),
            });
        }
        parsed
    };
    if def.ft2 > 999 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi LFMT FT2 must be in 0..=999, got {}", def.ft2),
        });
    }
    if def.gap > 99_999 {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi LFMT GAP must be in 0..=99999, got {}", def.gap),
        });
    }
    if def.xml.trim().is_empty() {
        return Err(DriverError::Protocol {
            code: None,
            message: format!("XTi LFMT PFID={} has empty XML CLOB", fmt.pfid),
        });
    }
    let clobfile = if def.clobfile.trim().is_empty() {
        format!("label_{}.awx", fmt.pfid)
    } else {
        def.clobfile
    };

    Ok(vec![
        ("PFID".to_string(), fmt.pfid.to_string().into_bytes()),
        ("FT2".to_string(), def.ft2.to_string().into_bytes()),
        ("GAP".to_string(), def.gap.to_string().into_bytes()),
        ("CLOB".to_string(), def.xml.into_bytes()),
        ("CLOBFILE".to_string(), clobfile.into_bytes()),
    ])
}

/// Parses an XTi `DKYB:READ` / `DKYB:READONE` record into a [`ScaleKeyboardSnapshot`].
///
/// Verified against `XMP5.1.0.0.DRI` / `XMP5.3.0.0.DRI` (`#708 DKYB:READONE`, `#908 DKYB:READ`)
/// and `KDE_Design.xsd`.
pub fn keyboard_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
) -> Result<ScaleKeyboardSnapshot, DriverError> {
    let xml = get_str(rec, "CLOB").unwrap_or_default();
    let kid = match get_u32(rec, "KID") {
        id if id >= 1 => id,
        _ => extract_root_tag_attr(&xml, "menu", "id")
            .and_then(|s| s.trim().parse::<u32>().ok())
            .unwrap_or(0),
    };
    if kid == 0 {
        return Err(DriverError::Protocol {
            code: None,
            message: "XTi DKYB record missing valid KID >= 1".to_string(),
        });
    }
    let clob_file = get_str(rec, "CLOBFILE").filter(|s| !s.trim().is_empty());

    let name = extract_root_tag_attr(&xml, "menu", "name")
        .or_else(|| extract_xml_attr(&xml, "name"))
        .filter(|s| !s.trim().is_empty())
        .or_else(|| get_str(rec, "DESC").filter(|s| !s.trim().is_empty()))
        .unwrap_or_else(|| format!("XTi Keyboard {kid}"));

    let keyboard_type = extract_root_tag_attr(&xml, "menu", "type")
        .or_else(|| extract_xml_attr(&xml, "type"))
        .and_then(|s| s.parse::<u8>().ok())
        .unwrap_or(60);

    Ok(ScaleKeyboardSnapshot {
        family: ScaleFamily::AveryBerkelXti,
        menu_id: kid,
        name,
        keyboard_type,
        keys: Vec::new(),
        raw_xml: if xml.trim().is_empty() {
            None
        } else {
            Some(xml)
        },
        clob_file,
    })
}

// ---------------------------------------------------------------------------
// MEDIA — Media Assets (`MEID`, `DESC`, `BLOB`, `MFE`)
// ---------------------------------------------------------------------------

pub fn media_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
    fallback_id: u32,
    store_id: Uuid,
) -> MediaAsset {
    let media_id = get_str(rec, "MEID")
        .and_then(|s| s.trim().parse::<u32>().ok())
        .unwrap_or(fallback_id);
    let name = get_str(rec, "DESC")
        .filter(|s| !s.trim().is_empty())
        .or_else(|| get_str(rec, "MSFNAME"))
        .unwrap_or_else(|| format!("media_{media_id}"));
    let ext = get_str(rec, "MFE").unwrap_or_default().to_ascii_lowercase();
    let mime_type = match ext.trim_start_matches('.') {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "bmp" => "image/bmp",
        "gif" => "image/gif",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    }
    .to_string();
    let data = rec.get("BLOB").cloned().unwrap_or_default();

    MediaAsset {
        id: new_id(),
        media_id,
        name,
        mime_type,
        data,
        meta: SyncMetadata::new(store_id),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bcode_rejects_xs_json_and_roundtrips_xti() {
        let store_id = new_id();
        let def = XtiBarcodeDefinition::new(
            2,
            1,
            "02%%+.PLU_EAN!X2,4!T4!AR,4,0%%%%+.TRNLN_TP!T5!AR,5,0!FB!PV%%",
        );
        let fmt = BarcodeFormat {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXti,
            bid: 1,
            name: "Label 4 Art, 5 Price".to_string(),
            definition_json: serde_json::to_string(&def).unwrap(),
            meta: SyncMetadata::new(store_id),
        };
        let wire = barcode_to_xti_fields(&fmt).unwrap();
        let rec: BTreeMap<String, Vec<u8>> = wire.into_iter().collect();
        let decoded = barcode_from_xti_record(&rec, store_id).unwrap();
        assert_eq!(decoded.bid, 1);
        assert_eq!(decoded.name, "Label 4 Art, 5 Price");
        let parsed: XtiBarcodeDefinition = serde_json::from_str(&decoded.definition_json).unwrap();
        assert_eq!(parsed, def);

        // Reject XS-tagged or untagged JSON
        let bad = BarcodeFormat {
            definition_json: r#"{"family":"avery_berkel_xs","bt":2,"bpd":1,"bfd":"02"}"#
                .to_string(),
            ..fmt
        };
        assert!(barcode_to_xti_fields(&bad).is_err());
    }

    #[test]
    fn lfmt_accepts_tagged_json_and_raw_xml_and_rejects_xs() {
        let store_id = new_id();
        let xml = r#"<SCALE_LABEL name="Basic Nutri"><STATIONERY><ROLL_WIDTH>4800</ROLL_WIDTH><LABEL_HEIGHT>4000</LABEL_HEIGHT></STATIONERY></SCALE_LABEL>"#;
        let fmt = LabelFormat {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXti,
            pfid: 40,
            name: "Basic Nutri".to_string(),
            width_tenths_mm: 480,
            height_tenths_mm: 400,
            definition_json: xml.to_string(),
            raw_binary: None,
            raw_xml: Some(xml.to_string()),
            meta: SyncMetadata::new(store_id),
        };
        let wire = label_to_xti_fields(&fmt).unwrap();
        let rec: BTreeMap<String, Vec<u8>> = wire.into_iter().collect();
        let decoded = label_from_xti_record(&rec, store_id).unwrap();
        assert_eq!(decoded.pfid, 40);
        assert_eq!(decoded.name, "Basic Nutri");
        assert_eq!(decoded.width_tenths_mm, 480);
        assert_eq!(decoded.height_tenths_mm, 400);

        // Reject XS JSON without XTi family tag
        let bad = LabelFormat {
            definition_json: r#"{"fields":[]}"#.to_string(),
            ..fmt
        };
        assert!(label_to_xti_fields(&bad).is_err());
    }

    #[test]
    fn msg_maps_table_zero_to_sttid_one_and_preserves_category_id() {
        assert_eq!(map_xti_text_table(0), 1);
        assert_eq!(map_xti_text_table(3), 3);

        let store_id = new_id();
        let allergen = StoredText {
            id: new_id(),
            category_id: 36, // Allergens in MXBusiness XM Series
            text_id: 7,
            title: "Allergen".to_string(),
            content: "Contiene gluten".to_string(),
            meta: SyncMetadata::new(store_id),
        };
        let wire = stored_text_to_xti_fields(&allergen, 0).unwrap();
        let rec: BTreeMap<String, Vec<u8>> = wire.into_iter().collect();
        assert_eq!(rec.get("STTID").unwrap(), b"36");
        assert_eq!(rec.get("STRID").unwrap(), b"7");
    }

    #[test]
    fn bcode_includes_bmc_and_validates_bt_range() {
        let store_id = new_id();
        let def = XtiBarcodeDefinition::with_bmc(3, 19, 1, "02");
        let fmt = BarcodeFormat {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXti,
            bid: 5,
            name: "Data Matrix".to_string(),
            definition_json: serde_json::to_string(&def).unwrap(),
            meta: SyncMetadata::new(store_id),
        };
        let wire = barcode_to_xti_fields(&fmt).unwrap();
        let rec: BTreeMap<String, Vec<u8>> = wire.into_iter().collect();
        assert_eq!(rec.get("BMC").unwrap(), b"3");
        assert_eq!(rec.get("BT").unwrap(), b"19");

        // Invalid BT=4 and BMC=0 must be rejected
        let bad_bt = BarcodeFormat {
            definition_json: serde_json::to_string(&XtiBarcodeDefinition::new(4, 1, "02")).unwrap(),
            ..fmt.clone()
        };
        assert!(barcode_to_xti_fields(&bad_bt).is_err());

        let bad_bmc = BarcodeFormat {
            definition_json: serde_json::to_string(&XtiBarcodeDefinition::with_bmc(0, 0, 1, "02"))
                .unwrap(),
            ..fmt
        };
        assert!(barcode_to_xti_fields(&bad_bmc).is_err());
    }

    #[test]
    fn lfmt_clob_only_extracts_label_id_from_scale_label_tag() {
        let store_id = new_id();
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<SCALE_LABEL name="Basic Nutri Label" units="0.1mm" valid_label="true" label_id="40">
  <STATIONERY continuous="false" name="4800 x 4000">
    <ROLL_WIDTH>4800</ROLL_WIDTH>
    <LABEL_HEIGHT>4000</LABEL_HEIGHT>
  </STATIONERY>
</SCALE_LABEL>"#;
        let rec = BTreeMap::from([("CLOB".to_string(), xml.as_bytes().to_vec())]);
        let decoded = label_from_xti_record(&rec, store_id).unwrap();
        assert_eq!(decoded.pfid, 40);
        assert_eq!(decoded.name, "Basic Nutri Label");
        assert_eq!(decoded.width_tenths_mm, 480);
        assert_eq!(decoded.height_tenths_mm, 400);
    }

    #[test]
    fn dkyb_clob_only_extracts_menu_id_name_and_type_from_menu_tag() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<menu name="Product" id="1" type="60" pages="0">
  <keyboard name="PLU keys" reference="1" unassigned="false">
    <properties><property type="grid" name="rows">4</property></properties>
  </keyboard>
</menu>"#;
        let rec = BTreeMap::from([("CLOB".to_string(), xml.as_bytes().to_vec())]);
        let decoded = keyboard_from_xti_record(&rec).unwrap();
        assert_eq!(decoded.menu_id, 1);
        assert_eq!(decoded.name, "Product");
        assert_eq!(decoded.keyboard_type, 60);
        assert!(decoded.raw_xml.as_deref().unwrap().contains("<menu"));
    }
}
