use std::collections::BTreeMap;

use openscale_domain::types::new_id;
use openscale_domain::{MoneyCents, Plu, PluExtended, PluKey, ProductType, SyncMetadata};
use openscale_driver::DriverError;
use uuid::Uuid;

pub const XTI_MAX_DID: u32 = 999_999;
pub const XTI_MAX_PLU_NUMBER: u64 = 99_999_999_999_999;
pub const XTI_MAX_TARE_GRAMS: u32 = 300_000;
pub const XTI_MAX_PRICE_CENTS: i64 = 99_999_999;
pub const XTI_TEXT_AREA_COUNT: usize = 12;
const XTI_DYT_MAX_BYTES: usize = 2000;
const XTI_DBT_MAX_BYTES: usize = 250;
const XTI_GPTA_MAX_BYTES: usize = 2500;
const XTI_EAN_SKU_MAX_CHARS: usize = 14;

fn truncate_utf8_bytes(s: &str, max_bytes: usize) -> Vec<u8> {
    if s.len() <= max_bytes {
        return s.as_bytes().to_vec();
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    s.as_bytes()[..end].to_vec()
}

fn truncate_chars(s: &str, max_chars: usize) -> Vec<u8> {
    s.chars().take(max_chars).collect::<String>().into_bytes()
}

pub fn product_type_to_xti_flag(pt: ProductType) -> &'static str {
    match pt {
        ProductType::ByCount | ProductType::NegativeByCount => "1",
        ProductType::FixedWeight => "4",
        ProductType::ByVolume => "6",
        ProductType::ByWeight | ProductType::FixedPrice | ProductType::ManualWeight => "0",
    }
}

pub fn xti_flag_to_product_type(flag: &str) -> ProductType {
    match flag.trim() {
        "1" => ProductType::ByCount,
        "4" => ProductType::FixedWeight,
        "6" => ProductType::ByVolume,
        _ => ProductType::ByWeight,
    }
}

fn normalize_xti_promo_type(promo_type: u8) -> u8 {
    match promo_type {
        0 | 2 | 3 | 4 | 11 => promo_type,
        _ => 0,
    }
}

fn normalize_xti_price_base(price_base: u8) -> u8 {
    match price_base {
        4 | 10 => price_base,
        _ => 1,
    }
}

fn normalize_xti_osm(osm: u8) -> u8 {
    match osm {
        0 | 25 | 33 | 34 => osm,
        _ => 34,
    }
}

/// Converts a domain `Plu` into `XtraDataPort` `PLU:WRITE` key/value fields.
///
/// Only emits fields present in both `XMP5.1.0.0.DRI` and `XMP5.3.0.0.DRI` so writes stay
/// compatible across XTi firmware generations (5.1.x and 5.3.x).
pub fn plu_to_xti_fields(plu: &Plu) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
    plu_to_xti_fields_with_max_ft(plu, 4)
}

/// Same as [`plu_to_xti_fields`], clamping `FT` (Forced Tare) to `max_forced_tare`
/// (`2` for XMP 5.0/5.1 schemas, `4` for XMP 5.2/5.3 schemas).
pub fn plu_to_xti_fields_with_max_ft(
    plu: &Plu,
    max_forced_tare: u8,
) -> Result<Vec<(String, Vec<u8>)>, DriverError> {
    if plu.key.did == 0 || plu.key.did > XTI_MAX_DID {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "XTi requires DID in 1..={XTI_MAX_DID} (got {})",
                plu.key.did
            ),
        });
    }
    if plu.key.plu == 0 || plu.key.plu > XTI_MAX_PLU_NUMBER {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "XTi requires PLU in 1..={XTI_MAX_PLU_NUMBER} (got {})",
                plu.key.plu
            ),
        });
    }

    let ext = &plu.extended;
    let wire_p1 = if ext.open_plu {
        0
    } else {
        plu.price_1.as_i64().clamp(0, XTI_MAX_PRICE_CENTS)
    };
    let wire_p2 = plu.price_2.as_i64().clamp(0, XTI_MAX_PRICE_CENTS);
    let wire_pfid = if (1..=4).contains(&ext.label_format_type_control) && plu.label_format_id == 0
    {
        u16::from(ext.nutritional_label_format_id).min(120)
    } else {
        plu.label_format_id.min(120)
    };
    let wire_ctv = plu.tare_grams.unwrap_or(0).min(XTI_MAX_TARE_GRAMS);
    let wire_gtin = ext
        .gtin
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 14 && s.bytes().all(|b| b.is_ascii_digit()))
        .unwrap_or("0");

    let mut fields: Vec<(String, Vec<u8>)> = vec![
        ("DID".to_string(), plu.key.did.to_string().into_bytes()),
        ("PLU".to_string(), plu.key.plu.to_string().into_bytes()),
        (
            "DYT".to_string(),
            truncate_utf8_bytes(&plu.description, XTI_DYT_MAX_BYTES),
        ),
        (
            "DBT".to_string(),
            plu.button_text
                .as_deref()
                .map(|s| truncate_utf8_bytes(s, XTI_DBT_MAX_BYTES))
                .unwrap_or_default(),
        ),
        ("P1".to_string(), wire_p1.to_string().into_bytes()),
        ("P2FS".to_string(), wire_p2.to_string().into_bytes()),
        (
            "PT".to_string(),
            product_type_to_xti_flag(plu.product_type)
                .as_bytes()
                .to_vec(),
        ),
        (
            "EAN".to_string(),
            plu.ean
                .as_deref()
                .map(|s| truncate_chars(s.trim(), XTI_EAN_SKU_MAX_CHARS))
                .unwrap_or_default(),
        ),
        (
            "SKU".to_string(),
            plu.sku
                .as_deref()
                .map(|s| truncate_chars(s.trim(), XTI_EAN_SKU_MAX_CHARS))
                .unwrap_or_default(),
        ),
        (
            "BID".to_string(),
            plu.barcode_format_id.min(32).to_string().into_bytes(),
        ),
        ("PFID".to_string(), wire_pfid.to_string().into_bytes()),
        ("CTV".to_string(), wire_ctv.to_string().into_bytes()),
        (
            "DO1".to_string(),
            plu.date_offset_1.min(999).to_string().into_bytes(),
        ),
        (
            "DPC1".to_string(),
            plu.date_print_control_1.min(3).to_string().into_bytes(),
        ),
        (
            "DO2".to_string(),
            plu.date_offset_2.min(999).to_string().into_bytes(),
        ),
        (
            "DPC2".to_string(),
            plu.date_print_control_2.min(3).to_string().into_bytes(),
        ),
        (
            "DO3".to_string(),
            ext.date_offset_3.min(999).to_string().into_bytes(),
        ),
        (
            "DPC3".to_string(),
            ext.date_print_control_3.min(3).to_string().into_bytes(),
        ),
        (
            "LGID".to_string(),
            plu.group_id.min(999_999).to_string().into_bytes(),
        ),
        (
            "TXID1".to_string(),
            plu.tax_rate_id_1.min(9).to_string().into_bytes(),
        ),
        (
            "TXID2".to_string(),
            plu.tax_rate_id_2.min(9).to_string().into_bytes(),
        ),
        // Extended fields shared by XMP 5.1 and 5.3
        (
            "PDIDIV".to_string(),
            ext.info_voucher_id.min(99).to_string().into_bytes(),
        ),
        (
            "PMD".to_string(),
            normalize_xti_price_base(ext.price_base)
                .to_string()
                .into_bytes(),
        ),
        (
            "PMN".to_string(),
            ext.item_count.clamp(1, 99).to_string().into_bytes(),
        ),
        ("GTIN".to_string(), wire_gtin.as_bytes().to_vec()),
        (
            "NWV".to_string(),
            ext.nominal_weight.min(999_999).to_string().into_bytes(),
        ),
        (
            "NWID".to_string(),
            ext.nominal_weight_id.min(99).to_string().into_bytes(),
        ),
        (
            "NV".to_string(),
            ext.nominal_volume.min(65_000).to_string().into_bytes(),
        ),
        (
            "FT".to_string(),
            ext.forced_tare
                .min(max_forced_tare.min(4))
                .to_string()
                .into_bytes(),
        ),
        (
            "OSM".to_string(),
            normalize_xti_osm(ext.override_sales_mode)
                .to_string()
                .into_bytes(),
        ),
        (
            "STRID1".to_string(),
            ext.message_id_1.min(999_999).to_string().into_bytes(),
        ),
        (
            "STRID2".to_string(),
            ext.message_id_2.min(999_999).to_string().into_bytes(),
        ),
        (
            "PC".to_string(),
            if ext.promo_enabled { "1" } else { "0" }
                .as_bytes()
                .to_vec(),
        ),
        (
            "PRT".to_string(),
            normalize_xti_promo_type(ext.promo_type)
                .to_string()
                .into_bytes(),
        ),
        (
            "PLUDT".to_string(),
            ext.promo_discount_type.clamp(1, 2).to_string().into_bytes(),
        ),
        (
            "DPT1".to_string(),
            ext.promo_discount_percent
                .min(9999)
                .to_string()
                .into_bytes(),
        ),
        (
            "DAMO1".to_string(),
            ext.promo_discount_amount
                .as_i64()
                .clamp(0, XTI_MAX_PRICE_CENTS)
                .to_string()
                .into_bytes(),
        ),
        (
            "PB1".to_string(),
            ext.promo_break_price_1
                .as_i64()
                .clamp(0, XTI_MAX_PRICE_CENTS)
                .to_string()
                .into_bytes(),
        ),
        (
            "PB2".to_string(),
            ext.promo_break_price_2
                .as_i64()
                .clamp(0, XTI_MAX_PRICE_CENTS)
                .to_string()
                .into_bytes(),
        ),
        (
            "WBQ1".to_string(),
            ext.promo_weight_break_1
                .min(999_999)
                .to_string()
                .into_bytes(),
        ),
        (
            "WBQ2".to_string(),
            ext.promo_weight_break_2
                .min(999_999)
                .to_string()
                .into_bytes(),
        ),
        (
            "IBQ1".to_string(),
            ext.promo_item_break_1.min(999).to_string().into_bytes(),
        ),
        (
            "IBQ2".to_string(),
            ext.promo_item_break_2.min(999).to_string().into_bytes(),
        ),
        (
            "IF1".to_string(),
            ext.promo_items_free.min(999_999).to_string().into_bytes(),
        ),
        (
            "WF1".to_string(),
            ext.promo_weight_free.min(999_999).to_string().into_bytes(),
        ),
        (
            "TPID".to_string(),
            ext.promo_time_period_id.min(99).to_string().into_bytes(),
        ),
    ];

    // Emit STRID3..=STRID10 and STTID1..=STTID10 (default category 14 per XMP5.1/5.3 DRI).
    for idx in 0..8 {
        let msg_id = ext
            .extra_message_ids
            .get(idx)
            .copied()
            .unwrap_or(0)
            .min(999_999);
        fields.push((format!("STRID{}", idx + 3), msg_id.to_string().into_bytes()));
    }
    for idx in 0..10 {
        let cat_id = ext
            .message_category_ids
            .get(idx)
            .copied()
            .unwrap_or(14)
            .clamp(1, 9999);
        fields.push((format!("STTID{}", idx + 1), cat_id.to_string().into_bytes()));
    }

    // Emit all 12 GPTA slots so clearing a previously populated area overwrites it cleanly on XTi.
    for idx in 0..XTI_TEXT_AREA_COUNT {
        let value = plu
            .text_areas
            .get(idx)
            .map(|s| truncate_utf8_bytes(s, XTI_GPTA_MAX_BYTES))
            .unwrap_or_default();
        fields.push((format!("GPTA{}", idx + 1), value));
    }

    Ok(fields)
}

/// Converts an `XtraDataPort` `ResponseBatch` PLU record into a domain `Plu`.
pub fn xti_record_to_plu(
    record: &BTreeMap<String, Vec<u8>>,
    store_id: Uuid,
) -> Result<Plu, DriverError> {
    let get_str = |k: &str| {
        record
            .get(k)
            .map(|b| String::from_utf8_lossy(b).trim().to_string())
    };
    let get_u64 = |k: &str| get_str(k).and_then(|s| s.parse::<u64>().ok());
    let get_i64 = |k: &str| get_str(k).and_then(|s| s.parse::<i64>().ok());

    let did = get_u64("DID").ok_or_else(|| DriverError::Protocol {
        code: None,
        message: "XTi PLU record missing DID".to_string(),
    })? as u32;
    let plu_num = get_u64("PLU").ok_or_else(|| DriverError::Protocol {
        code: None,
        message: "XTi PLU record missing PLU".to_string(),
    })?;

    // Preserve positional indices 1..=12 and only strip trailing empty slots (matching XS behavior).
    let mut text_areas = Vec::with_capacity(XTI_TEXT_AREA_COUNT);
    for idx in 1..=XTI_TEXT_AREA_COUNT {
        text_areas.push(get_str(&format!("GPTA{idx}")).unwrap_or_default());
    }
    while text_areas.last().is_some_and(|s| s.is_empty()) {
        text_areas.pop();
    }

    let gtin = get_str("GTIN").filter(|s| !s.is_empty() && s != "0");
    let promo_voucher_id = get_u64("PVID")
        .or_else(|| get_u64("PDIDPV"))
        .unwrap_or(0)
        .min(99) as u8;

    let mut extra_message_ids: Vec<u32> = (3..=10)
        .map(|idx| get_u64(&format!("STRID{idx}")).unwrap_or(0).min(999_999) as u32)
        .collect();
    while extra_message_ids.last().is_some_and(|&v| v == 0) {
        extra_message_ids.pop();
    }

    let mut message_category_ids: Vec<u16> = (1..=10)
        .map(|idx| get_u64(&format!("STTID{idx}")).unwrap_or(14).clamp(1, 9999) as u16)
        .collect();
    while message_category_ids.last().is_some_and(|&v| v == 14) {
        message_category_ids.pop();
    }

    let extended = PluExtended {
        info_voucher_id: get_u64("PDIDIV").unwrap_or(0).min(99) as u8,
        price_base: normalize_xti_price_base(get_u64("PMD").unwrap_or(1) as u8),
        item_count: get_u64("PMN").unwrap_or(1).clamp(1, 99) as u8,
        gtin,
        nominal_weight: get_u64("NWV").unwrap_or(0).min(999_999) as u32,
        nominal_weight_id: get_u64("NWID").unwrap_or(0).min(99) as u8,
        nominal_volume: get_u64("NV").unwrap_or(0).min(65_000) as u16,
        forced_tare: get_u64("FT").unwrap_or(0).min(4) as u8,
        override_sales_mode: normalize_xti_osm(get_u64("OSM").unwrap_or(34) as u8),
        date_offset_3: get_u64("DO3").unwrap_or(0).min(999) as u16,
        date_print_control_3: get_u64("DPC3").unwrap_or(0).min(3) as u8,
        message_id_1: get_u64("STRID1").unwrap_or(0).min(999_999) as u32,
        message_id_2: get_u64("STRID2").unwrap_or(0).min(999_999) as u32,
        extra_message_ids,
        message_category_ids,
        promo_enabled: get_u64("PC").unwrap_or(0) != 0,
        promo_type: get_u64("PRT").unwrap_or(0).min(11) as u8,
        promo_discount_type: get_u64("PLUDT").unwrap_or(1).clamp(1, 2) as u8,
        promo_discount_percent: get_u64("DPT1").unwrap_or(0).min(9999) as u16,
        promo_discount_amount: MoneyCents(get_i64("DAMO1").unwrap_or(0).max(0)),
        promo_break_price_1: MoneyCents(get_i64("PB1").unwrap_or(0).max(0)),
        promo_break_price_2: MoneyCents(get_i64("PB2").unwrap_or(0).max(0)),
        promo_weight_break_1: get_u64("WBQ1").unwrap_or(0).min(999_999) as u32,
        promo_weight_break_2: get_u64("WBQ2").unwrap_or(0).min(999_999) as u32,
        promo_item_break_1: get_u64("IBQ1").unwrap_or(0).min(999) as u16,
        promo_item_break_2: get_u64("IBQ2").unwrap_or(0).min(999) as u16,
        promo_items_free: get_u64("IF1").unwrap_or(0).min(999_999) as u32,
        promo_weight_free: get_u64("WF1").unwrap_or(0).min(999_999) as u32,
        promo_voucher_id,
        promo_time_period_id: get_u64("TPID").unwrap_or(0).min(99) as u8,
        ..PluExtended::default()
    };

    let tare_grams = get_u64("CTV").filter(|&v| v > 0).map(|v| v as u32);

    let mut plu = Plu {
        id: new_id(),
        key: PluKey::new(did, plu_num)?,
        description: get_str("DYT").unwrap_or_default(),
        button_text: get_str("DBT").filter(|s| !s.is_empty()),
        price_1: MoneyCents(get_i64("P1").unwrap_or(0)),
        price_2: MoneyCents(get_i64("P2FS").unwrap_or(0)),
        price_3: MoneyCents(0),
        product_type: xti_flag_to_product_type(&get_str("PT").unwrap_or_default()),
        ean: get_str("EAN").filter(|s| !s.is_empty()),
        sku: get_str("SKU").filter(|s| !s.is_empty()),
        group_id: get_u64("LGID").unwrap_or(0) as u32,
        barcode_format_id: get_u64("BID").unwrap_or(0) as u16,
        label_format_id: get_u64("PFID").unwrap_or(0) as u16,
        tare_id: None,
        tare_grams,
        date_offset_1: get_u64("DO1").unwrap_or(0) as u16,
        date_print_control_1: get_u64("DPC1").unwrap_or(0) as u8,
        date_offset_2: get_u64("DO2").unwrap_or(0) as u16,
        date_print_control_2: get_u64("DPC2").unwrap_or(0) as u8,
        tax_rate_id_1: get_u64("TXID1").unwrap_or(0) as u8,
        tax_rate_id_2: get_u64("TXID2").unwrap_or(0) as u8,
        text_areas,
        extended,
        delta_hash: String::new(),
        meta: SyncMetadata::new(store_id),
    };
    plu.delta_hash = plu.compute_delta_hash();
    Ok(plu)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn xti_plu_roundtrip_preserves_ctv_dbt_sku_extended_and_sparse_text_areas() {
        let store_id = new_id();
        let plu = Plu {
            id: new_id(),
            key: PluKey::new(1, 100).unwrap(),
            description: "POLLO FRESCO".to_string(),
            button_text: Some("Pollo".to_string()),
            price_1: MoneyCents(4500),
            price_2: MoneyCents(4200),
            price_3: MoneyCents(0),
            product_type: ProductType::ByWeight,
            ean: Some("2000100000000".to_string()),
            sku: Some("SKU-100".to_string()),
            group_id: 2,
            barcode_format_id: 1,
            label_format_id: 5,
            tare_id: None,
            tare_grams: Some(25),
            date_offset_1: 7,
            date_print_control_1: 1,
            date_offset_2: 14,
            date_print_control_2: 3,
            tax_rate_id_1: 1,
            tax_rate_id_2: 2,
            // Sparse: GPTA1 empty, GPTA2 populated, GPTA7 populated
            text_areas: vec![
                String::new(),
                "Ingredientes: pollo".to_string(),
                String::new(),
                String::new(),
                String::new(),
                String::new(),
                "Extra XTi area 7".to_string(),
            ],
            extended: PluExtended {
                info_voucher_id: 4,
                price_base: 10,
                item_count: 3,
                gtin: Some("07501234567890".to_string()),
                nominal_weight: 125_000,
                nominal_weight_id: 7,
                nominal_volume: 250,
                forced_tare: 3,
                override_sales_mode: 25,
                date_offset_3: 21,
                date_print_control_3: 2,
                message_id_1: 1100,
                message_id_2: 1200,
                extra_message_ids: vec![1300, 0, 1500],
                message_category_ids: vec![1, 2, 14, 5],
                promo_enabled: true,
                promo_type: 2,
                promo_discount_type: 1,
                promo_discount_percent: 1500,
                promo_discount_amount: MoneyCents(300),
                promo_break_price_1: MoneyCents(4000),
                promo_break_price_2: MoneyCents(3800),
                promo_weight_break_1: 1000,
                promo_weight_break_2: 2000,
                promo_item_break_1: 3,
                promo_item_break_2: 6,
                promo_items_free: 1,
                promo_weight_free: 200,
                promo_time_period_id: 5,
                ..PluExtended::default()
            },
            delta_hash: String::new(),
            meta: SyncMetadata::new(store_id),
        };

        let fields = plu_to_xti_fields(&plu).unwrap();
        let map: BTreeMap<String, Vec<u8>> = fields.into_iter().collect();
        let decoded = xti_record_to_plu(&map, store_id).unwrap();

        assert_eq!(decoded.key, plu.key);
        assert_eq!(decoded.description, "POLLO FRESCO");
        assert_eq!(decoded.button_text.as_deref(), Some("Pollo"));
        assert_eq!(decoded.price_1, MoneyCents(4500));
        assert_eq!(decoded.price_2, MoneyCents(4200));
        assert_eq!(decoded.tare_grams, Some(25));
        assert_eq!(decoded.sku.as_deref(), Some("SKU-100"));
        assert_eq!(decoded.text_areas, plu.text_areas);
        assert_eq!(decoded.extended.info_voucher_id, 4);
        assert_eq!(decoded.extended.price_base, 10);
        assert_eq!(decoded.extended.item_count, 3);
        assert_eq!(decoded.extended.gtin.as_deref(), Some("07501234567890"));
        assert_eq!(decoded.extended.nominal_weight, 125_000);
        assert_eq!(decoded.extended.nominal_weight_id, 7);
        assert_eq!(decoded.extended.nominal_volume, 250);
        assert_eq!(decoded.extended.forced_tare, 3);
        assert_eq!(decoded.extended.override_sales_mode, 25);
        assert_eq!(decoded.extended.date_offset_3, 21);
        assert_eq!(decoded.extended.date_print_control_3, 2);
        assert_eq!(decoded.extended.message_id_1, 1100);
        assert_eq!(decoded.extended.message_id_2, 1200);
        assert_eq!(decoded.extended.extra_message_ids, vec![1300, 0, 1500]);
        assert_eq!(decoded.extended.message_category_ids, vec![1, 2, 14, 5]);
        assert!(decoded.extended.promo_enabled);
        assert_eq!(decoded.extended.promo_type, 2);
        assert_eq!(decoded.extended.promo_discount_percent, 1500);
        assert_eq!(decoded.extended.promo_discount_amount, MoneyCents(300));
        assert_eq!(decoded.extended.promo_break_price_1, MoneyCents(4000));
        assert_eq!(decoded.extended.promo_weight_break_1, 1000);
        assert_eq!(decoded.extended.promo_item_break_1, 3);
        assert_eq!(decoded.extended.promo_items_free, 1);
        assert_eq!(decoded.extended.promo_weight_free, 200);
        assert_eq!(decoded.extended.promo_time_period_id, 5);
    }

    #[test]
    fn xti_clamps_xs_values_and_clears_optional_fields() {
        let store_id = new_id();
        let plu = Plu {
            id: new_id(),
            key: PluKey::new(1, 55).unwrap(),
            description: "OPEN ITEM".to_string(),
            button_text: None,
            price_1: MoneyCents(9900),
            price_2: MoneyCents(0),
            price_3: MoneyCents(0),
            product_type: ProductType::ByWeight,
            ean: None,
            sku: None,
            group_id: 0,
            barcode_format_id: 40,
            label_format_id: 150,
            tare_id: Some(3),
            tare_grams: None,
            date_offset_1: 1200,
            date_print_control_1: 4, // Valid on XS, XTi max is 3
            date_offset_2: 0,
            date_print_control_2: 4,
            tax_rate_id_1: 12,
            tax_rate_id_2: 0,
            text_areas: vec![],
            extended: PluExtended {
                open_plu: true,
                ..PluExtended::default()
            },
            delta_hash: String::new(),
            meta: SyncMetadata::new(store_id),
        };

        let fields = plu_to_xti_fields(&plu).unwrap();
        let map: BTreeMap<String, Vec<u8>> = fields.into_iter().collect();
        assert_eq!(map.get("P1").map(Vec::as_slice), Some(b"0".as_slice()));
        assert_eq!(map.get("BID").map(Vec::as_slice), Some(b"32".as_slice()));
        assert_eq!(map.get("PFID").map(Vec::as_slice), Some(b"120".as_slice()));
        assert_eq!(map.get("DO1").map(Vec::as_slice), Some(b"999".as_slice()));
        assert_eq!(map.get("DPC1").map(Vec::as_slice), Some(b"3".as_slice()));
        assert_eq!(map.get("DPC2").map(Vec::as_slice), Some(b"3".as_slice()));
        assert_eq!(map.get("TXID1").map(Vec::as_slice), Some(b"9".as_slice()));
        assert_eq!(map.get("CTV").map(Vec::as_slice), Some(b"0".as_slice()));
        assert_eq!(map.get("EAN").map(Vec::as_slice), Some(b"".as_slice()));
        assert_eq!(map.get("SKU").map(Vec::as_slice), Some(b"".as_slice()));
        assert_eq!(map.get("DBT").map(Vec::as_slice), Some(b"".as_slice()));
        assert_eq!(map.get("GPTA12").map(Vec::as_slice), Some(b"".as_slice()));
    }

    #[test]
    fn xti_rejects_department_zero() {
        let store_id = new_id();
        let plu = Plu {
            id: new_id(),
            key: PluKey::new(0, 1).unwrap(),
            description: "INVALID".to_string(),
            button_text: None,
            price_1: MoneyCents(100),
            price_2: MoneyCents(0),
            price_3: MoneyCents(0),
            product_type: ProductType::ByWeight,
            ean: None,
            sku: None,
            group_id: 0,
            barcode_format_id: 0,
            label_format_id: 0,
            tare_id: None,
            tare_grams: None,
            date_offset_1: 0,
            date_print_control_1: 0,
            date_offset_2: 0,
            date_print_control_2: 0,
            tax_rate_id_1: 0,
            tax_rate_id_2: 0,
            text_areas: vec![],
            extended: Default::default(),
            delta_hash: String::new(),
            meta: SyncMetadata::new(store_id),
        };
        assert!(plu_to_xti_fields(&plu).is_err());
    }
}
