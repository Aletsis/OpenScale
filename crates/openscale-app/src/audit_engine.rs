//! Compares the local effective PLU catalog with the records currently stored on a scale.

use std::collections::HashMap;

use openscale_domain::{MoneyCents, Plu, PluKey, ScaleFamily};
use openscale_storage::Database;
use openscale_storage::repos::ScaleRepository;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::AppError;
use crate::import_engine::FieldDiff;
use crate::scale_manager::{ScaleHandle, ScaleManager};
use crate::sync_engine::{SyncEngine, ZeroDeptPolicy, is_transient_network_error};

/// Compact summary of a PLU that is either missing from or unexpectedly present on a scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluAuditSummary {
    pub key: PluKey,
    pub description: String,
    pub price_1: MoneyCents,
}

/// Field-level differences for a PLU present in both the catalog and the scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluAuditDiff {
    pub key: PluKey,
    pub description: String,
    pub expected_price_1: MoneyCents,
    pub actual_price_1: MoneyCents,
    pub diffs: Vec<FieldDiff>,
}

/// Comparison totals and categorized differences for one scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScalePluAuditReport {
    pub scale_id: Uuid,
    pub expected_total: usize,
    pub actual_total: usize,
    pub matching_count: usize,
    pub modified_plus: Vec<PluAuditDiff>,
    pub extra_on_scale_plus: Vec<PluAuditSummary>,
    pub missing_on_scale_plus: Vec<PluAuditSummary>,
}

async fn ensure_connected(handle: &ScaleHandle) -> Result<(), AppError> {
    if handle.ping().await.is_err() {
        handle.connect().await?;
    }
    Ok(())
}

/// Reads all live PLUs from a physical scale and compares them against the effective
/// catalog configured in the local database (including branch catalog mode and price overrides).
pub async fn audit_scale_plus(
    db: &Database,
    scales: &ScaleManager,
    sync: &SyncEngine,
    store_id: Uuid,
    scale_id: Uuid,
) -> Result<ScalePluAuditReport, AppError> {
    audit_scale_plus_with_policy(db, scales, sync, store_id, scale_id, ZeroDeptPolicy::Skip).await
}

/// Same as [`audit_scale_plus`], applying `zero_dept_policy` to expected `DID=0` PLUs on XTi
/// scales so remapped or intentionally skipped PLUs do not appear as false missing/extra items.
pub async fn audit_scale_plus_with_policy(
    db: &Database,
    scales: &ScaleManager,
    sync: &SyncEngine,
    store_id: Uuid,
    scale_id: Uuid,
    zero_dept_policy: ZeroDeptPolicy,
) -> Result<ScalePluAuditReport, AppError> {
    let scale_repo = ScaleRepository::new(db.pool().clone());
    let scale = scale_repo
        .get_by_id(store_id, scale_id)
        .await?
        .ok_or_else(|| AppError::ScaleNotRegistered(scale_id))?;

    let handle = scales.get(scale_id).await?;
    ensure_connected(&handle).await?;

    let remote_plus = match handle.list_plus(None, None).await {
        Ok(list) => list,
        Err(err) if is_transient_network_error(&err) => {
            handle.connect().await?;
            handle.list_plus(None, None).await?
        }
        Err(err) => return Err(err),
    };

    let raw_expected = sync.effective_catalog_for_scale(store_id, scale_id).await?;
    let expected_plus =
        apply_zero_dept_policy_for_audit(raw_expected, scale.family, zero_dept_policy)?;

    Ok(compare_plu_catalogs(
        scale_id,
        scale.family,
        &expected_plus,
        &remote_plus,
    ))
}

/// Applies `ZeroDeptPolicy` to the expected catalog when auditing an XTi scale.
pub fn apply_zero_dept_policy_for_audit(
    expected_plus: Vec<Plu>,
    family: ScaleFamily,
    policy: ZeroDeptPolicy,
) -> Result<Vec<Plu>, AppError> {
    if family != ScaleFamily::AveryBerkelXti {
        return Ok(expected_plus);
    }
    let mut out = Vec::with_capacity(expected_plus.len());
    for mut plu in expected_plus {
        if plu.key.did == 0 {
            match policy {
                ZeroDeptPolicy::Skip => continue,
                ZeroDeptPolicy::Remap { target_did } => {
                    plu.key = PluKey::new(target_did.max(1), plu.key.plu)?;
                }
            }
        }
        out.push(plu);
    }
    Ok(out)
}

/// Pure comparison helper between the expected DB catalog and the actual PLUs read from a scale.
///
/// Differences are sorted by department and PLU key so reports are stable across runs.
pub fn compare_plu_catalogs(
    scale_id: Uuid,
    family: ScaleFamily,
    expected_plus: &[Plu],
    actual_plus: &[Plu],
) -> ScalePluAuditReport {
    let expected_map: HashMap<PluKey, &Plu> = expected_plus.iter().map(|p| (p.key, p)).collect();
    let actual_map: HashMap<PluKey, &Plu> = actual_plus.iter().map(|p| (p.key, p)).collect();

    let mut matching_count = 0usize;
    let mut modified_plus = Vec::new();
    let mut missing_on_scale_plus = Vec::new();
    let mut extra_on_scale_plus = Vec::new();

    for expected in expected_plus {
        if let Some(actual) = actual_map.get(&expected.key) {
            let diffs = diff_plu_for_audit(expected, actual, family);
            if diffs.is_empty() {
                matching_count += 1;
            } else {
                modified_plus.push(PluAuditDiff {
                    key: expected.key,
                    description: expected.description.clone(),
                    expected_price_1: expected.price_1,
                    actual_price_1: actual.price_1,
                    diffs,
                });
            }
        } else {
            missing_on_scale_plus.push(PluAuditSummary {
                key: expected.key,
                description: expected.description.clone(),
                price_1: expected.price_1,
            });
        }
    }

    for actual in actual_plus {
        if !expected_map.contains_key(&actual.key) {
            extra_on_scale_plus.push(PluAuditSummary {
                key: actual.key,
                description: actual.description.clone(),
                price_1: actual.price_1,
            });
        }
    }

    modified_plus.sort_by_key(|item| (item.key.did, item.key.plu));
    missing_on_scale_plus.sort_by_key(|item| (item.key.did, item.key.plu));
    extra_on_scale_plus.sort_by_key(|item| (item.key.did, item.key.plu));

    ScalePluAuditReport {
        scale_id,
        expected_total: expected_plus.len(),
        actual_total: actual_plus.len(),
        matching_count,
        modified_plus,
        extra_on_scale_plus,
        missing_on_scale_plus,
    }
}

fn fmt_money(cents: MoneyCents) -> String {
    format!("${:.2}", cents.0 as f64 / 100.0)
}

fn normalize_ean(ean: &Option<String>, family: ScaleFamily) -> String {
    let trimmed = ean.as_deref().unwrap_or("").trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if family == ScaleFamily::AveryBerkelXs {
        // XS stores EAN as a u64 wire integer, so "0" -> None and leading zeros are stripped.
        if let Ok(parsed) = trimmed.parse::<u64>() {
            return if parsed == 0 {
                String::new()
            } else {
                parsed.to_string()
            };
        }
    }
    trimmed.to_string()
}

fn normalize_text_areas(areas: &[String], max_slots: usize) -> String {
    let mut trimmed: Vec<&str> = areas.iter().take(max_slots).map(|s| s.trim_end()).collect();
    while trimmed.last().is_some_and(|s| s.is_empty()) {
        trimmed.pop();
    }
    trimmed.join(" | ")
}

fn normalize_product_type_for_family(
    pt: openscale_domain::ProductType,
    family: ScaleFamily,
) -> openscale_domain::ProductType {
    if family == ScaleFamily::AveryBerkelXti {
        match pt {
            openscale_domain::ProductType::ByCount
            | openscale_domain::ProductType::NegativeByCount => {
                openscale_domain::ProductType::ByCount
            }
            openscale_domain::ProductType::FixedWeight => {
                openscale_domain::ProductType::FixedWeight
            }
            openscale_domain::ProductType::ByVolume => openscale_domain::ProductType::ByVolume,
            openscale_domain::ProductType::ByWeight
            | openscale_domain::ProductType::FixedPrice
            | openscale_domain::ProductType::ManualWeight => {
                openscale_domain::ProductType::ByWeight
            }
        }
    } else {
        pt
    }
}

/// Protocol-aware field diff between an expected DB PLU (`local_value`) and a live scale PLU (`remote_value`).
///
/// Only compares fields that the target `ScaleFamily` actually stores and round-trips on the wire,
/// avoiding false positives on local-only or unsupported fields.
pub fn diff_plu_for_audit(expected: &Plu, actual: &Plu, family: ScaleFamily) -> Vec<FieldDiff> {
    let mut diffs = Vec::new();
    let mut push = |field: &str, exp: String, act: String| {
        if exp != act {
            diffs.push(FieldDiff {
                field: field.to_string(),
                local_value: exp,
                remote_value: act,
            });
        }
    };

    push(
        "description",
        expected.description.trim().to_string(),
        actual.description.trim().to_string(),
    );

    if family != ScaleFamily::AveryBerkelXs {
        push(
            "button_text",
            expected
                .button_text
                .as_deref()
                .unwrap_or("")
                .trim()
                .to_string(),
            actual
                .button_text
                .as_deref()
                .unwrap_or("")
                .trim()
                .to_string(),
        );
    }

    let expected_p1 = if expected.extended.open_plu {
        MoneyCents(0)
    } else {
        expected.price_1
    };
    push("price_1", fmt_money(expected_p1), fmt_money(actual.price_1));
    push(
        "price_2",
        fmt_money(expected.price_2),
        fmt_money(actual.price_2),
    );

    if family != ScaleFamily::AveryBerkelXti {
        push(
            "price_3",
            fmt_money(expected.price_3),
            fmt_money(actual.price_3),
        );
    }

    push(
        "product_type",
        format!(
            "{:?}",
            normalize_product_type_for_family(expected.product_type, family)
        ),
        format!(
            "{:?}",
            normalize_product_type_for_family(actual.product_type, family)
        ),
    );
    push(
        "ean",
        normalize_ean(&expected.ean, family),
        normalize_ean(&actual.ean, family),
    );

    if family != ScaleFamily::AveryBerkelXs {
        push(
            "sku",
            expected.sku.as_deref().unwrap_or("").trim().to_string(),
            actual.sku.as_deref().unwrap_or("").trim().to_string(),
        );
    }

    let expected_group = if family == ScaleFamily::AveryBerkelXs {
        expected.group_id.min(99)
    } else {
        expected.group_id.min(999_999)
    };
    push(
        "group_id",
        expected_group.to_string(),
        actual.group_id.to_string(),
    );
    let expected_bid = if family == ScaleFamily::AveryBerkelXs && expected.barcode_format_id > 32 {
        0
    } else {
        expected.barcode_format_id.min(32)
    };
    push(
        "barcode_format_id",
        expected_bid.to_string(),
        actual.barcode_format_id.to_string(),
    );
    let expected_pfid = if family == ScaleFamily::AveryBerkelXs {
        if expected.label_format_id <= 99 {
            expected.label_format_id
        } else {
            0
        }
    } else {
        expected.label_format_id.min(120)
    };
    push(
        "label_format_id",
        expected_pfid.to_string(),
        actual.label_format_id.to_string(),
    );

    if family != ScaleFamily::AveryBerkelXti {
        push(
            "tare_id",
            expected.tare_id.unwrap_or(0).to_string(),
            actual.tare_id.unwrap_or(0).to_string(),
        );
    }

    if family != ScaleFamily::AveryBerkelXs {
        push(
            "tare_grams",
            expected.tare_grams.unwrap_or(0).to_string(),
            actual.tare_grams.unwrap_or(0).to_string(),
        );
    }

    push(
        "date_offset_1",
        expected.date_offset_1.min(999).to_string(),
        actual.date_offset_1.min(999).to_string(),
    );
    let max_dpc = if family == ScaleFamily::AveryBerkelXti {
        3
    } else {
        4
    };
    push(
        "date_print_control_1",
        expected.date_print_control_1.min(max_dpc).to_string(),
        actual.date_print_control_1.min(max_dpc).to_string(),
    );
    push(
        "date_offset_2",
        expected.date_offset_2.min(999).to_string(),
        actual.date_offset_2.min(999).to_string(),
    );
    push(
        "date_print_control_2",
        expected.date_print_control_2.min(max_dpc).to_string(),
        actual.date_print_control_2.min(max_dpc).to_string(),
    );
    if family == ScaleFamily::AveryBerkelXti {
        push(
            "date_offset_3",
            expected.extended.date_offset_3.min(999).to_string(),
            actual.extended.date_offset_3.min(999).to_string(),
        );
        push(
            "date_print_control_3",
            expected.extended.date_print_control_3.min(3).to_string(),
            actual.extended.date_print_control_3.min(3).to_string(),
        );
        push(
            "forced_tare",
            expected.extended.forced_tare.min(4).to_string(),
            actual.extended.forced_tare.min(4).to_string(),
        );
        push(
            "override_sales_mode",
            expected.extended.override_sales_mode.to_string(),
            actual.extended.override_sales_mode.to_string(),
        );
        push(
            "nominal_weight_id",
            expected.extended.nominal_weight_id.min(99).to_string(),
            actual.extended.nominal_weight_id.min(99).to_string(),
        );
    }
    push(
        "tax_rate_id_1",
        expected.tax_rate_id_1.min(9).to_string(),
        actual.tax_rate_id_1.min(9).to_string(),
    );
    push(
        "tax_rate_id_2",
        expected.tax_rate_id_2.min(9).to_string(),
        actual.tax_rate_id_2.min(9).to_string(),
    );
    let max_text_areas = if family == ScaleFamily::AveryBerkelXs {
        6
    } else {
        12
    };
    push(
        "text_areas",
        normalize_text_areas(&expected.text_areas, max_text_areas),
        normalize_text_areas(&actual.text_areas, max_text_areas),
    );

    diffs
}

#[cfg(test)]
mod tests {
    use openscale_domain::{ProductType, SyncMetadata, types::new_id};

    use super::*;

    fn sample_plu(did: u32, plu: u64, desc: &str, price_1: i64) -> Plu {
        let store_id = new_id();
        let mut item = Plu {
            id: new_id(),
            key: PluKey::new(did, plu).unwrap(),
            description: desc.to_string(),
            button_text: Some("Btn".to_string()),
            price_1: MoneyCents(price_1),
            price_2: MoneyCents(0),
            price_3: MoneyCents(0),
            product_type: ProductType::ByWeight,
            ean: Some("00012345".to_string()),
            sku: Some("SKU-1".to_string()),
            group_id: 1,
            barcode_format_id: 1,
            label_format_id: 1,
            tare_id: Some(2),
            tare_grams: Some(15),
            date_offset_1: 7,
            date_print_control_1: 1,
            date_offset_2: 0,
            date_print_control_2: 0,
            tax_rate_id_1: 1,
            tax_rate_id_2: 0,
            text_areas: vec!["Ingrediente A".to_string(), String::new()],
            extended: Default::default(),
            delta_hash: String::new(),
            meta: SyncMetadata::new(store_id),
        };
        item.delta_hash = item.compute_delta_hash();
        item
    }

    #[test]
    fn compare_plu_catalogs_detects_modified_missing_and_extra() {
        let scale_id = new_id();
        let p1_exp = sample_plu(1, 100, "POLLO", 8500);
        let p2_exp = sample_plu(1, 101, "RES", 19500);
        let p3_exp = sample_plu(1, 102, "CERDO", 11000);

        // p1 matches on XS even though XS does not return button_text, sku, tare_grams or leading-zero EAN
        let mut p1_act = p1_exp.clone();
        p1_act.button_text = None;
        p1_act.sku = None;
        p1_act.tare_grams = None;
        p1_act.ean = Some("12345".to_string());
        p1_act.text_areas = vec!["Ingrediente A".to_string()];

        // p2 had its price changed manually on the scale
        let mut p2_act = p2_exp.clone();
        p2_act.price_1 = MoneyCents(17900);
        p2_act.button_text = None;
        p2_act.sku = None;
        p2_act.tare_grams = None;

        // p3 is missing from the scale
        // p4 was created manually on the scale
        let p4_act = sample_plu(1, 999, "MANUAL EXTRA", 5000);

        let report = compare_plu_catalogs(
            scale_id,
            ScaleFamily::AveryBerkelXs,
            &[p1_exp, p2_exp, p3_exp],
            &[p1_act, p2_act, p4_act],
        );

        assert_eq!(report.expected_total, 3);
        assert_eq!(report.actual_total, 3);
        assert_eq!(report.matching_count, 1);
        assert_eq!(report.modified_plus.len(), 1);
        assert_eq!(report.modified_plus[0].key, PluKey::new(1, 101).unwrap());
        assert_eq!(report.modified_plus[0].diffs.len(), 1);
        assert_eq!(report.modified_plus[0].diffs[0].field, "price_1");
        assert_eq!(report.modified_plus[0].diffs[0].local_value, "$195.00");
        assert_eq!(report.modified_plus[0].diffs[0].remote_value, "$179.00");

        assert_eq!(report.missing_on_scale_plus.len(), 1);
        assert_eq!(
            report.missing_on_scale_plus[0].key,
            PluKey::new(1, 102).unwrap()
        );

        assert_eq!(report.extra_on_scale_plus.len(), 1);
        assert_eq!(
            report.extra_on_scale_plus[0].key,
            PluKey::new(1, 999).unwrap()
        );
    }

    #[test]
    fn xti_audit_ignores_price_3_and_tare_id_but_checks_sku_and_tare_grams() {
        let scale_id = new_id();
        let mut exp = sample_plu(1, 200, "QUESO", 9900);
        exp.price_3 = MoneyCents(8800);
        exp.tare_id = Some(4);

        let mut act = exp.clone();
        act.price_3 = MoneyCents(0);
        act.tare_id = None;
        act.tare_grams = Some(25);

        let report = compare_plu_catalogs(scale_id, ScaleFamily::AveryBerkelXti, &[exp], &[act]);
        assert_eq!(report.modified_plus.len(), 1);
        let fields: Vec<&str> = report.modified_plus[0]
            .diffs
            .iter()
            .map(|d| d.field.as_str())
            .collect();
        assert_eq!(fields, vec!["tare_grams"]);
    }

    #[test]
    fn xs_audit_ignores_xti_extra_text_areas_and_xti_audit_normalizes_product_type_and_dpc() {
        let scale_id = new_id();
        let mut exp = sample_plu(1, 300, "CARNE", 12000);
        exp.product_type = ProductType::FixedPrice;
        exp.date_print_control_1 = 4;
        exp.text_areas = vec![
            "Linea 1".to_string(),
            String::new(),
            String::new(),
            String::new(),
            String::new(),
            String::new(),
            "Solo XTi 7".to_string(),
        ];

        // XS scale only has the first 6 text areas
        let mut act_xs = exp.clone();
        act_xs.button_text = None;
        act_xs.sku = None;
        act_xs.tare_grams = None;
        act_xs.text_areas = vec!["Linea 1".to_string()];

        let xs_report = compare_plu_catalogs(
            scale_id,
            ScaleFamily::AveryBerkelXs,
            &[exp.clone()],
            &[act_xs],
        );
        assert!(
            xs_report.modified_plus.is_empty(),
            "XS audit should ignore GPTA7..12: {:?}",
            xs_report.modified_plus
        );

        // XTi scale maps FixedPrice -> ByWeight and clamps DPC 4 -> 3
        let mut act_xti = exp.clone();
        act_xti.price_3 = MoneyCents(0);
        act_xti.tare_id = None;
        act_xti.product_type = ProductType::ByWeight;
        act_xti.date_print_control_1 = 3;

        let xti_report =
            compare_plu_catalogs(scale_id, ScaleFamily::AveryBerkelXti, &[exp], &[act_xti]);
        assert!(
            xti_report.modified_plus.is_empty(),
            "XTi audit should normalize product_type and DPC: {:?}",
            xti_report.modified_plus
        );
    }
}
