//! Previews data imported from scales and applies the user's selected conflict decisions.

use std::collections::{BTreeSet, HashMap, HashSet};

use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{
    BarcodeFormat, Department, LabelFormat, Plu, PluKey, ProductType, ScaleFamily, StoredText,
    SyncMetadata, Tare, TaxRate,
};
use openscale_driver::DriverError;
use openscale_storage::Database;
use openscale_storage::repos::{MasterTablesRepository, PluRepository, ScaleRepository};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::audit_engine::diff_plu_for_audit;
use crate::error::AppError;
use crate::scale_manager::{ScaleHandle, ScaleManager};

/// A category of records that can be imported from a scale.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImportCategory {
    Plu,
    Department,
    Tare,
    TaxRate,
    StoredText,
    BarcodeFormat,
    LabelFormat,
}

/// Selects which supported record categories are included in an import preview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportSelection {
    pub plus: bool,
    pub departments: bool,
    pub tares: bool,
    pub tax_rates: bool,
    pub stored_texts: bool,
    pub barcode_formats: bool,
    pub label_formats: bool,
}

impl Default for ImportSelection {
    fn default() -> Self {
        Self {
            plus: true,
            departments: true,
            tares: true,
            tax_rates: true,
            stored_texts: true,
            barcode_formats: true,
            label_formats: true,
        }
    }
}

/// Number of unchanged records found in each category during preview.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportCategoryCounts {
    pub plus: usize,
    pub departments: usize,
    pub tares: usize,
    pub tax_rates: usize,
    pub stored_texts: usize,
    pub barcode_formats: usize,
    pub label_formats: usize,
}

impl ImportCategoryCounts {
    /// Returns the sum of all category counts.
    pub fn total(&self) -> usize {
        self.plus
            + self.departments
            + self.tares
            + self.tax_rates
            + self.stored_texts
            + self.barcode_formats
            + self.label_formats
    }
}

/// A field-level difference between a local record and its scale counterpart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FieldDiff {
    pub field: String,
    pub local_value: String,
    pub remote_value: String,
}

/// A conflicting record and the fields that differ.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportConflict {
    pub category: ImportCategory,
    pub key: String,
    pub label: String,
    pub diffs: Vec<FieldDiff>,
}

/// Records grouped by import outcome, plus unsupported categories and conflict details.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleImportPreview {
    pub scale_id: Uuid,
    pub new_plus: Vec<Plu>,
    pub new_departments: Vec<Department>,
    pub new_tares: Vec<Tare>,
    pub new_tax_rates: Vec<TaxRate>,
    pub new_stored_texts: Vec<StoredText>,
    pub new_barcode_formats: Vec<BarcodeFormat>,
    pub new_label_formats: Vec<LabelFormat>,
    pub conflict_plus: Vec<Plu>,
    pub conflict_departments: Vec<Department>,
    pub conflict_tares: Vec<Tare>,
    pub conflict_tax_rates: Vec<TaxRate>,
    pub conflict_stored_texts: Vec<StoredText>,
    pub conflict_barcode_formats: Vec<BarcodeFormat>,
    pub conflict_label_formats: Vec<LabelFormat>,
    pub conflicts: Vec<ImportConflict>,
    pub unchanged_counts: ImportCategoryCounts,
    pub unsupported_categories: Vec<ImportCategory>,
    /// Departments used by `new_plus` that exist neither locally nor in `new_departments`.
    ///
    /// They carry a placeholder name. Nothing creates them unless the user adds them to the
    /// [`ScaleImportApplyRequest`].
    pub missing_departments: Vec<Department>,
}

/// The records and conflict counts the user chose to apply after reviewing a preview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleImportApplyRequest {
    pub scale_id: Uuid,
    pub plus: Vec<Plu>,
    pub departments: Vec<Department>,
    pub tares: Vec<Tare>,
    pub tax_rates: Vec<TaxRate>,
    pub stored_texts: Vec<StoredText>,
    pub barcode_formats: Vec<BarcodeFormat>,
    pub label_formats: Vec<LabelFormat>,
    pub kept_local_conflicts: usize,
    pub skipped_unchanged: usize,
}

/// Counts of records written to local storage by an import operation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleImportResult {
    pub scale_id: Uuid,
    pub imported_plus: usize,
    pub imported_departments: usize,
    pub imported_tares: usize,
    pub imported_tax_rates: usize,
    pub imported_stored_texts: usize,
    pub imported_barcode_formats: usize,
    pub imported_label_formats: usize,
    pub total_imported: usize,
    pub kept_local_conflicts: usize,
    pub skipped_unchanged: usize,
}

async fn ensure_connected(handle: &ScaleHandle) -> Result<(), AppError> {
    if handle.ping().await.is_err() {
        handle.connect().await?;
    }
    Ok(())
}

/// Fetches selected data categories from a physical scale and compares them against local SQLite,
/// separating brand-new records, identical records, and conflicting records with field-level diffs.
pub async fn preview_import_from_scale(
    db: &Database,
    scales: &ScaleManager,
    store_id: Uuid,
    scale_id: Uuid,
    selection: &ImportSelection,
) -> Result<ScaleImportPreview, AppError> {
    let handle = scales.get(scale_id).await?;
    ensure_connected(&handle).await?;

    let plu_repo = PluRepository::new(db.pool().clone());
    let master_repo = MasterTablesRepository::new(db.pool().clone());
    let scale_family = ScaleRepository::new(db.pool().clone())
        .get_by_id(store_id, scale_id)
        .await?
        .map(|s| s.family)
        .unwrap_or(ScaleFamily::AveryBerkelXs);

    let mut preview = ScaleImportPreview {
        scale_id,
        new_plus: Vec::new(),
        new_departments: Vec::new(),
        new_tares: Vec::new(),
        new_tax_rates: Vec::new(),
        new_stored_texts: Vec::new(),
        new_barcode_formats: Vec::new(),
        new_label_formats: Vec::new(),
        conflict_plus: Vec::new(),
        conflict_departments: Vec::new(),
        conflict_tares: Vec::new(),
        conflict_tax_rates: Vec::new(),
        conflict_stored_texts: Vec::new(),
        conflict_barcode_formats: Vec::new(),
        conflict_label_formats: Vec::new(),
        conflicts: Vec::new(),
        unchanged_counts: ImportCategoryCounts::default(),
        unsupported_categories: Vec::new(),
        missing_departments: Vec::new(),
    };

    if selection.plus {
        match handle.list_plus(None, None).await {
            Ok(remote_plus) => {
                let local_map: HashMap<PluKey, Plu> = plu_repo
                    .list_active(store_id)
                    .await?
                    .into_iter()
                    .map(|p| (p.key, p))
                    .collect();

                for mut remote in remote_plus {
                    remote.delta_hash = remote.compute_delta_hash();
                    if let Some(local) = local_map.get(&remote.key) {
                        let diffs = diff_plu_for_audit(local, &remote, scale_family);
                        if diffs.is_empty() {
                            preview.unchanged_counts.plus += 1;
                        } else {
                            let merged = merge_imported_plu(local, &remote, scale_family);
                            let key = format!("{}:{}", merged.key.did, merged.key.plu);
                            let label = format!("PLU {key} — {}", merged.description);
                            preview.conflicts.push(ImportConflict {
                                category: ImportCategory::Plu,
                                key,
                                label,
                                diffs,
                            });
                            preview.conflict_plus.push(merged);
                        }
                    } else {
                        preview.new_plus.push(remote);
                    }
                }
            }
            Err(AppError::Driver(DriverError::Unsupported(_))) => {
                preview.unsupported_categories.push(ImportCategory::Plu);
            }
            Err(err) => return Err(err),
        }
    }

    if selection.departments {
        match handle.list_departments().await {
            Ok(remote_depts) => {
                let local_map: HashMap<u32, Department> = master_repo
                    .list_departments(store_id)
                    .await?
                    .into_iter()
                    .map(|d| (d.did, d))
                    .collect();

                for mut remote in remote_depts {
                    let unnamed = remote.name.trim().is_empty();
                    if unnamed {
                        remote.name = default_department_name(remote.did);
                    }
                    if let Some(local) = local_map.get(&remote.did) {
                        if scale_family != ScaleFamily::AveryBerkelXti {
                            // XS does not support MEID; never overwrite a local XTi media_id.
                            remote.media_id = local.media_id.clone();
                        }
                        let diffs = diff_department(local, &remote, scale_family);
                        // A scale without a name has nothing to contribute over the local one
                        // unless it carries an XTi media_id update.
                        if (unnamed && diffs.iter().all(|d| d.field == "name")) || diffs.is_empty()
                        {
                            preview.unchanged_counts.departments += 1;
                        } else {
                            if unnamed {
                                remote.name = local.name.clone();
                            }
                            let key = remote.did.to_string();
                            preview.conflicts.push(ImportConflict {
                                category: ImportCategory::Department,
                                key,
                                label: format!("Depto {}", remote.did),
                                diffs,
                            });
                            preview.conflict_departments.push(remote);
                        }
                    } else {
                        preview.new_departments.push(remote);
                    }
                }
            }
            Err(AppError::Driver(DriverError::Unsupported(_))) => {
                preview
                    .unsupported_categories
                    .push(ImportCategory::Department);
            }
            Err(err) => return Err(err),
        }
    }

    if selection.tares {
        match handle.list_tares().await {
            Ok(remote_tares) => {
                let local_map: HashMap<u16, Tare> = master_repo
                    .list_tares(store_id)
                    .await?
                    .into_iter()
                    .map(|t| (t.cid, t))
                    .collect();

                for mut remote in remote_tares {
                    if let Some(local) = local_map.get(&remote.cid) {
                        let diffs = diff_tare(local, &remote);
                        if diffs.is_empty() {
                            preview.unchanged_counts.tares += 1;
                        } else {
                            if remote.name == format!("Container {}", remote.cid) {
                                remote.name = local.name.clone();
                            }
                            let key = remote.cid.to_string();
                            preview.conflicts.push(ImportConflict {
                                category: ImportCategory::Tare,
                                key,
                                label: format!("Tara #{} ({})", remote.cid, local.name),
                                diffs,
                            });
                            preview.conflict_tares.push(remote);
                        }
                    } else {
                        preview.new_tares.push(remote);
                    }
                }
            }
            Err(AppError::Driver(DriverError::Unsupported(_))) => {
                preview.unsupported_categories.push(ImportCategory::Tare);
            }
            Err(err) => return Err(err),
        }
    }

    if selection.tax_rates {
        match handle.list_tax_rates().await {
            Ok(remote_taxes) => {
                let local_map: HashMap<u8, TaxRate> = master_repo
                    .list_tax_rates(store_id)
                    .await?
                    .into_iter()
                    .map(|t| (t.tax_id, t))
                    .collect();

                for mut remote in remote_taxes {
                    if let Some(local) = local_map.get(&remote.tax_id) {
                        let diffs = diff_tax_rate(local, &remote);
                        if diffs.is_empty() {
                            preview.unchanged_counts.tax_rates += 1;
                        } else {
                            if remote.name == format!("Tax {}", remote.tax_id) {
                                remote.name = local.name.clone();
                            }
                            let key = remote.tax_id.to_string();
                            preview.conflicts.push(ImportConflict {
                                category: ImportCategory::TaxRate,
                                key,
                                label: format!("Impuesto #{} ({})", remote.tax_id, local.name),
                                diffs,
                            });
                            preview.conflict_tax_rates.push(remote);
                        }
                    } else {
                        preview.new_tax_rates.push(remote);
                    }
                }
            }
            Err(AppError::Driver(DriverError::Unsupported(_))) => {
                preview.unsupported_categories.push(ImportCategory::TaxRate);
            }
            Err(err) => return Err(err),
        }
    }

    if selection.stored_texts {
        match handle.list_stored_texts().await {
            Ok(remote_texts) => {
                let local_map: HashMap<u32, StoredText> = master_repo
                    .list_stored_texts(store_id)
                    .await?
                    .into_iter()
                    .map(|t| (t.text_id, t))
                    .collect();

                for mut remote in remote_texts {
                    if let Some(local) = local_map.get(&remote.text_id) {
                        let diffs = diff_stored_text(local, &remote);
                        if diffs.is_empty() {
                            preview.unchanged_counts.stored_texts += 1;
                        } else {
                            if remote.title == format!("Message {}", remote.text_id) {
                                remote.title = local.title.clone();
                            }
                            let key = remote.text_id.to_string();
                            preview.conflicts.push(ImportConflict {
                                category: ImportCategory::StoredText,
                                key,
                                label: format!("Texto #{} ({})", remote.text_id, local.title),
                                diffs,
                            });
                            preview.conflict_stored_texts.push(remote);
                        }
                    } else {
                        preview.new_stored_texts.push(remote);
                    }
                }
            }
            Err(AppError::Driver(DriverError::Unsupported(_))) => {
                preview
                    .unsupported_categories
                    .push(ImportCategory::StoredText);
            }
            Err(err) => return Err(err),
        }
    }

    if selection.barcode_formats {
        match handle.list_barcode_formats().await {
            Ok(remote_barcodes) => {
                let local_map: HashMap<u16, BarcodeFormat> = master_repo
                    .list_barcode_formats(store_id)
                    .await?
                    .into_iter()
                    .filter(|b| b.family == scale_family)
                    .map(|b| (b.bid, b))
                    .collect();

                for mut remote in remote_barcodes {
                    if let Some(local) = local_map.get(&remote.bid) {
                        let diffs = diff_barcode_format(local, &remote);
                        if diffs.is_empty() {
                            preview.unchanged_counts.barcode_formats += 1;
                        } else {
                            if remote.name == format!("Barcode {}", remote.bid) {
                                remote.name = local.name.clone();
                            }
                            let key = remote.bid.to_string();
                            preview.conflicts.push(ImportConflict {
                                category: ImportCategory::BarcodeFormat,
                                key,
                                label: format!("Código barras #{} ({})", remote.bid, local.name),
                                diffs,
                            });
                            preview.conflict_barcode_formats.push(remote);
                        }
                    } else {
                        preview.new_barcode_formats.push(remote);
                    }
                }
            }
            Err(AppError::Driver(DriverError::Unsupported(_))) => {
                preview
                    .unsupported_categories
                    .push(ImportCategory::BarcodeFormat);
            }
            Err(err) => return Err(err),
        }
    }

    if selection.label_formats {
        match handle.list_label_formats().await {
            Ok(remote_labels) => {
                let local_map: HashMap<u16, LabelFormat> = master_repo
                    .list_label_formats(store_id)
                    .await?
                    .into_iter()
                    .filter(|l| l.family == scale_family)
                    .map(|l| (l.pfid, l))
                    .collect();

                for remote in remote_labels {
                    if let Some(local) = local_map.get(&remote.pfid) {
                        let diffs = diff_label_format(local, &remote);
                        if diffs.is_empty() {
                            preview.unchanged_counts.label_formats += 1;
                        } else {
                            let key = remote.pfid.to_string();
                            preview.conflicts.push(ImportConflict {
                                category: ImportCategory::LabelFormat,
                                key,
                                label: format!("Etiqueta PFID {} ({})", remote.pfid, local.name),
                                diffs,
                            });
                            preview.conflict_label_formats.push(remote);
                        }
                    } else {
                        preview.new_label_formats.push(remote);
                    }
                }
            }
            Err(AppError::Driver(DriverError::Unsupported(_))) => {
                preview
                    .unsupported_categories
                    .push(ImportCategory::LabelFormat);
            }
            Err(err) => return Err(err),
        }
    }

    if !preview.new_plus.is_empty() {
        let known: HashSet<u32> = master_repo
            .list_departments(store_id)
            .await?
            .iter()
            .chain(&preview.new_departments)
            .map(|d| d.did)
            .collect();
        let missing: BTreeSet<u32> = preview
            .new_plus
            .iter()
            .map(|p| p.key.did)
            .filter(|did| !known.contains(did))
            .collect();
        preview.missing_departments = missing
            .into_iter()
            .map(|did| Department {
                id: new_id(),
                did,
                name: default_department_name(did),
                media_id: None,
                meta: SyncMetadata::new(store_id),
            })
            .collect();
    }

    Ok(preview)
}

/// Name for a department the scale uses but does not name, as MXBusiness does.
fn default_department_name(did: u32) -> String {
    format!("Departamento {did}")
}

/// Applies the user's resolved import plan to the local SQLite database.
pub async fn apply_scale_import(
    db: &Database,
    req: ScaleImportApplyRequest,
) -> Result<ScaleImportResult, AppError> {
    let now = Utc::now().to_rfc3339();
    let plu_repo = PluRepository::new(db.pool().clone());
    let scale_repo = ScaleRepository::new(db.pool().clone());
    let scale_family = if let Some(first) = req.plus.first() {
        scale_repo
            .get_by_id(first.meta.store_id, req.scale_id)
            .await?
            .map(|s| s.family)
    } else {
        None
    };
    let existing_plus: HashMap<PluKey, Plu> = if let Some(first) = req.plus.first() {
        plu_repo
            .list_active(first.meta.store_id)
            .await?
            .into_iter()
            .map(|p| (p.key, p))
            .collect()
    } else {
        HashMap::new()
    };

    // The whole import is one transaction, so a failure never leaves a half-imported catalog.
    let mut unit = db.begin_unit_of_work().await?;

    let mut imported_plus = 0usize;
    for mut plu in req.plus {
        if let (Some(family), Some(local)) = (scale_family, existing_plus.get(&plu.key)) {
            plu = merge_imported_plu(local, &plu, family);
        } else {
            plu.delta_hash = plu.compute_delta_hash();
        }
        unit.upsert_plu(&plu).await?;
        unit.upsert_plu_checksum(
            req.scale_id,
            plu.key,
            &plu.delta_hash,
            Some((plu.price_1, plu.price_2, plu.price_3)),
            &now,
        )
        .await?;
        imported_plus += 1;
    }

    let mut imported_departments = 0usize;
    for dept in &req.departments {
        unit.upsert_department(dept).await?;
        imported_departments += 1;
    }

    let mut imported_tares = 0usize;
    for tare in &req.tares {
        unit.upsert_tare(tare).await?;
        imported_tares += 1;
    }

    let mut imported_tax_rates = 0usize;
    for tax in &req.tax_rates {
        unit.upsert_tax_rate(tax).await?;
        imported_tax_rates += 1;
    }

    let mut imported_stored_texts = 0usize;
    for text in &req.stored_texts {
        unit.upsert_stored_text(text).await?;
        imported_stored_texts += 1;
    }

    let mut imported_barcode_formats = 0usize;
    for fmt in &req.barcode_formats {
        unit.upsert_barcode_format(fmt).await?;
        imported_barcode_formats += 1;
    }

    let mut imported_label_formats = 0usize;
    for fmt in &req.label_formats {
        unit.upsert_label_format(fmt).await?;
        imported_label_formats += 1;
    }

    unit.commit().await?;

    let total_imported = imported_plus
        + imported_departments
        + imported_tares
        + imported_tax_rates
        + imported_stored_texts
        + imported_barcode_formats
        + imported_label_formats;

    Ok(ScaleImportResult {
        scale_id: req.scale_id,
        imported_plus,
        imported_departments,
        imported_tares,
        imported_tax_rates,
        imported_stored_texts,
        imported_barcode_formats,
        imported_label_formats,
        total_imported,
        kept_local_conflicts: req.kept_local_conflicts,
        skipped_unchanged: req.skipped_unchanged,
    })
}

/// Non-destructively merges a PLU imported from `source_family` onto an existing catalog PLU,
/// preserving fields that belong exclusively to the other scale family or to local administration.
pub fn merge_imported_plu(local: &Plu, remote: &Plu, source_family: ScaleFamily) -> Plu {
    let mut merged = remote.clone();
    merged.id = local.id;
    merged.meta.store_id = local.meta.store_id;
    merged.meta.sync_version = local.meta.sync_version;
    merged.meta.deleted_at = None;

    match source_family {
        ScaleFamily::AveryBerkelXs => {
            // Preserve XTi-only fields from the unified catalog.
            merged.button_text = local.button_text.clone();
            merged.sku = local.sku.clone();
            merged.tare_grams = local.tare_grams;

            // Preserve leading zeros in EAN when numerically identical to XS u64 value.
            if let (Some(local_ean), Some(remote_ean)) = (&local.ean, &remote.ean)
                && let (Ok(l_num), Ok(r_num)) = (
                    local_ean.trim().parse::<u64>(),
                    remote_ean.trim().parse::<u64>(),
                )
                && l_num == r_num
            {
                merged.ean = Some(local_ean.clone());
            }

            // Preserve GPTA7..12 (XTi extra text areas) when present locally.
            if local.text_areas.len() > 6 {
                let mut combined = merged.text_areas.clone();
                if combined.len() < 6 {
                    combined.resize(6, String::new());
                }
                combined.truncate(6);
                combined.extend(local.text_areas.iter().skip(6).cloned());
                while combined.last().is_some_and(|s| s.is_empty()) {
                    combined.pop();
                }
                merged.text_areas = combined;
            }

            // Preserve local-only / XTi-only / non-XS-decoded extended attributes.
            if remote.price_1.0 == 0 && local.extended.open_plu {
                merged.extended.open_plu = true;
                merged.price_1 = local.price_1;
            }
            if local.extended.nominal_weight > 9999 && remote.extended.nominal_weight == 9999 {
                merged.extended.nominal_weight = local.extended.nominal_weight;
            }
            if local.extended.message_id_1 > 99 && remote.extended.message_id_1 == 99 {
                merged.extended.message_id_1 = local.extended.message_id_1;
            }
            if local.extended.message_id_2 > 99 && remote.extended.message_id_2 == 99 {
                merged.extended.message_id_2 = local.extended.message_id_2;
            }
            merged.extended.nominal_weight_id = local.extended.nominal_weight_id;
            merged.extended.forced_tare = local.extended.forced_tare;
            merged.extended.override_sales_mode = local.extended.override_sales_mode;
            merged.extended.date_offset_3 = local.extended.date_offset_3;
            merged.extended.date_print_control_3 = local.extended.date_print_control_3;
            merged.extended.extra_message_ids = local.extended.extra_message_ids.clone();
            merged.extended.message_category_ids = local.extended.message_category_ids.clone();
            merged.extended.cost_price = local.extended.cost_price;
            merged.extended.margin_basis_points = local.extended.margin_basis_points;
            merged.extended.gtin = local.extended.gtin.clone();
            merged.extended.container_tare_type = local.extended.container_tare_type;
            merged.extended.promo_enabled = local.extended.promo_enabled;
            merged.extended.promo_type = local.extended.promo_type;
            merged.extended.promo_discount_type = local.extended.promo_discount_type;
            merged.extended.promo_discount_percent = local.extended.promo_discount_percent;
            merged.extended.promo_discount_amount = local.extended.promo_discount_amount;
            merged.extended.promo_break_price_1 = local.extended.promo_break_price_1;
            merged.extended.promo_break_price_2 = local.extended.promo_break_price_2;
            merged.extended.promo_weight_break_1 = local.extended.promo_weight_break_1;
            merged.extended.promo_weight_break_2 = local.extended.promo_weight_break_2;
            merged.extended.promo_item_break_1 = local.extended.promo_item_break_1;
            merged.extended.promo_item_break_2 = local.extended.promo_item_break_2;
            merged.extended.promo_items_free = local.extended.promo_items_free;
            merged.extended.promo_weight_free = local.extended.promo_weight_free;
            merged.extended.promo_voucher_id = local.extended.promo_voucher_id;
            merged.extended.promo_voucher_amount = local.extended.promo_voucher_amount;
            merged.extended.promo_time_period_id = local.extended.promo_time_period_id;
            merged.extended.promo_item_qty_limit = local.extended.promo_item_qty_limit;
            merged.extended.promo_weight_qty_limit = local.extended.promo_weight_qty_limit;
            merged.extended.promo_tx_limit = local.extended.promo_tx_limit;
        }
        ScaleFamily::AveryBerkelXti => {
            // Preserve XS-only fields from the unified catalog.
            merged.price_3 = local.price_3;
            merged.tare_id = local.tare_id;

            // Preserve finer XS ProductType when XTi collapses it to the same wire flag.
            let same_xti_bucket = matches!(
                (local.product_type, remote.product_type),
                (ProductType::NegativeByCount, ProductType::ByCount)
                    | (
                        ProductType::FixedPrice | ProductType::ManualWeight,
                        ProductType::ByWeight
                    )
            );
            if same_xti_bucket {
                merged.product_type = local.product_type;
            }

            if local.date_print_control_1 == 4 && remote.date_print_control_1 == 3 {
                merged.date_print_control_1 = 4;
            }
            if local.date_print_control_2 == 4 && remote.date_print_control_2 == 3 {
                merged.date_print_control_2 = 4;
            }

            // Preserve XS-only & administrative extended attributes.
            if remote.price_1.0 == 0 && local.extended.open_plu {
                merged.extended.open_plu = true;
                merged.price_1 = local.price_1;
            }
            merged.extended.barcode_enabled = local.extended.barcode_enabled;
            merged.extended.sales_only = local.extended.sales_only;
            merged.extended.logo_media_id = local.extended.logo_media_id;
            merged.extended.logo_enabled = local.extended.logo_enabled;
            merged.extended.logo_type = local.extended.logo_type;
            merged.extended.logo_promo_mode = local.extended.logo_promo_mode;
            merged.extended.cost_price = local.extended.cost_price;
            merged.extended.margin_basis_points = local.extended.margin_basis_points;
            merged.extended.traceable = local.extended.traceable;
            merged.extended.trace_linked = local.extended.trace_linked;
            merged.extended.trace_scheme_id = local.extended.trace_scheme_id;
            merged.extended.trace_mode = local.extended.trace_mode;
            merged.extended.proportional_tare = local.extended.proportional_tare;
            merged.extended.container_tare_type = local.extended.container_tare_type;
            merged.extended.label_format_type_control = local.extended.label_format_type_control;
            merged.extended.nutritional_label_format_id =
                local.extended.nutritional_label_format_id;
            merged.extended.promo_voucher_amount = local.extended.promo_voucher_amount;
            merged.extended.promo_message_id = local.extended.promo_message_id;
            merged.extended.promo_print_message = local.extended.promo_print_message;
            merged.extended.promo_item_qty_limit = local.extended.promo_item_qty_limit;
            merged.extended.promo_weight_qty_limit = local.extended.promo_weight_qty_limit;
            merged.extended.promo_tx_limit = local.extended.promo_tx_limit;
        }
    }

    merged.delta_hash = merged.compute_delta_hash();
    merged
}

fn diff_department(
    local: &Department,
    remote: &Department,
    scale_family: ScaleFamily,
) -> Vec<FieldDiff> {
    let mut diffs = Vec::new();
    if local.name.trim() != remote.name.trim() {
        diffs.push(FieldDiff {
            field: "name".to_string(),
            local_value: local.name.clone(),
            remote_value: remote.name.clone(),
        });
    }
    if scale_family == ScaleFamily::AveryBerkelXti && local.media_id != remote.media_id {
        diffs.push(FieldDiff {
            field: "media_id".to_string(),
            local_value: local.media_id.clone().unwrap_or_default(),
            remote_value: remote.media_id.clone().unwrap_or_default(),
        });
    }
    diffs
}

fn diff_tare(local: &Tare, remote: &Tare) -> Vec<FieldDiff> {
    if local.weight_grams == remote.weight_grams {
        return Vec::new();
    }
    vec![FieldDiff {
        field: "weight_grams".to_string(),
        local_value: format!("{} g", local.weight_grams),
        remote_value: format!("{} g", remote.weight_grams),
    }]
}

fn diff_tax_rate(local: &TaxRate, remote: &TaxRate) -> Vec<FieldDiff> {
    if local.rate_basis_points == remote.rate_basis_points {
        return Vec::new();
    }
    vec![FieldDiff {
        field: "rate".to_string(),
        local_value: format!("{:.2}%", local.rate_basis_points as f64 / 100.0),
        remote_value: format!("{:.2}%", remote.rate_basis_points as f64 / 100.0),
    }]
}

fn diff_stored_text(local: &StoredText, remote: &StoredText) -> Vec<FieldDiff> {
    if local.content == remote.content {
        return Vec::new();
    }
    vec![FieldDiff {
        field: "content".to_string(),
        local_value: local.content.clone(),
        remote_value: remote.content.clone(),
    }]
}

fn diff_barcode_format(local: &BarcodeFormat, remote: &BarcodeFormat) -> Vec<FieldDiff> {
    let local_val = serde_json::from_str::<serde_json::Value>(&local.definition_json).ok();
    let remote_val = serde_json::from_str::<serde_json::Value>(&remote.definition_json).ok();
    if local_val.is_some() && local_val == remote_val {
        return Vec::new();
    }
    if local.definition_json == remote.definition_json {
        return Vec::new();
    }

    let fmt_summary = |raw: &str, val: &Option<serde_json::Value>| -> String {
        if let Some(v) = val
            && let Some(tpl) = v.get("template").and_then(|t| t.as_str())
        {
            let bt = v.get("bt").and_then(|x| x.as_u64()).unwrap_or(0);
            return format!("{tpl} (bt={bt})");
        }
        raw.to_string()
    };

    vec![FieldDiff {
        field: "definition".to_string(),
        local_value: fmt_summary(&local.definition_json, &local_val),
        remote_value: fmt_summary(&remote.definition_json, &remote_val),
    }]
}

fn diff_label_format(local: &LabelFormat, remote: &LabelFormat) -> Vec<FieldDiff> {
    let mut diffs = Vec::new();
    if local.name.trim() != remote.name.trim() {
        diffs.push(FieldDiff {
            field: "name".to_string(),
            local_value: local.name.clone(),
            remote_value: remote.name.clone(),
        });
    }
    if local.width_tenths_mm != remote.width_tenths_mm {
        diffs.push(FieldDiff {
            field: "width".to_string(),
            local_value: format!("{:.1} mm", local.width_tenths_mm as f64 / 10.0),
            remote_value: format!("{:.1} mm", remote.width_tenths_mm as f64 / 10.0),
        });
    }

    let local_val = serde_json::from_str::<serde_json::Value>(&local.definition_json).ok();
    let remote_val = serde_json::from_str::<serde_json::Value>(&remote.definition_json).ok();
    let def_equal = if local_val.is_some() && remote_val.is_some() {
        local_val == remote_val
    } else {
        local.definition_json == remote.definition_json
    };

    if !def_equal {
        let count_fields = |v: &Option<serde_json::Value>| -> String {
            if let Some(val) = v
                && let Some(arr) = val.get("fields").and_then(|f| f.as_array())
            {
                return format!("{} campos", arr.len());
            }
            "Definición distinta".to_string()
        };
        diffs.push(FieldDiff {
            field: "fields".to_string(),
            local_value: count_fields(&local_val),
            remote_value: count_fields(&remote_val),
        });
    }

    diffs
}

#[cfg(test)]
mod tests {
    use openscale_domain::{MoneyCents, PluExtended, SyncMetadata, types::new_id};

    use super::*;

    fn unified_plu() -> Plu {
        let store_id = new_id();
        let mut plu = Plu {
            id: new_id(),
            key: PluKey::new(1, 50).unwrap(),
            description: "POLLO ENTERO".to_string(),
            button_text: Some("Pollo Ent.".to_string()),
            price_1: MoneyCents(6500),
            price_2: MoneyCents(6000),
            price_3: MoneyCents(5500),
            product_type: ProductType::FixedPrice,
            ean: Some("0020050000001".to_string()),
            sku: Some("SKU-050".to_string()),
            group_id: 2,
            barcode_format_id: 1,
            label_format_id: 3,
            tare_id: Some(4),
            tare_grams: Some(30),
            date_offset_1: 5,
            date_print_control_1: 4,
            date_offset_2: 10,
            date_print_control_2: 1,
            tax_rate_id_1: 1,
            tax_rate_id_2: 0,
            text_areas: vec![
                "Area 1".to_string(),
                "Area 2".to_string(),
                String::new(),
                String::new(),
                String::new(),
                String::new(),
                "Area 7 XTi".to_string(),
            ],
            extended: PluExtended {
                barcode_enabled: false,
                logo_enabled: true,
                logo_media_id: 5,
                cost_price: MoneyCents(4000),
                gtin: Some("07501234567890".to_string()),
                promo_enabled: true,
                promo_type: 2,
                ..PluExtended::default()
            },
            delta_hash: String::new(),
            meta: SyncMetadata::new(store_id),
        };
        plu.delta_hash = plu.compute_delta_hash();
        plu
    }

    #[test]
    fn merge_from_xs_preserves_xti_fields_leading_zero_ean_and_extra_text_areas() {
        let local = unified_plu();
        let mut remote_xs = local.clone();
        remote_xs.description = "POLLO FRESCO".to_string();
        remote_xs.price_1 = MoneyCents(6900);
        remote_xs.button_text = None;
        remote_xs.sku = None;
        remote_xs.tare_grams = None;
        remote_xs.ean = Some("20050000001".to_string()); // XS strips leading zeros
        remote_xs.text_areas = vec!["Area 1 actualizada".to_string()];
        remote_xs.extended = PluExtended::default();

        let merged = merge_imported_plu(&local, &remote_xs, ScaleFamily::AveryBerkelXs);
        assert_eq!(merged.id, local.id);
        assert_eq!(merged.description, "POLLO FRESCO");
        assert_eq!(merged.price_1, MoneyCents(6900));
        assert_eq!(merged.button_text.as_deref(), Some("Pollo Ent."));
        assert_eq!(merged.sku.as_deref(), Some("SKU-050"));
        assert_eq!(merged.tare_grams, Some(30));
        assert_eq!(merged.ean.as_deref(), Some("0020050000001"));
        assert_eq!(merged.text_areas.len(), 7);
        assert_eq!(merged.text_areas[0], "Area 1 actualizada");
        assert_eq!(merged.text_areas[6], "Area 7 XTi");
        assert_eq!(merged.extended.cost_price, MoneyCents(4000));
        assert_eq!(merged.extended.gtin.as_deref(), Some("07501234567890"));
        assert!(merged.extended.promo_enabled);
    }

    #[test]
    fn merge_from_xti_preserves_xs_fields_and_finer_product_type() {
        let local = unified_plu();
        let mut remote_xti = local.clone();
        remote_xti.description = "POLLO XTI".to_string();
        remote_xti.price_1 = MoneyCents(7100);
        remote_xti.price_3 = MoneyCents(0);
        remote_xti.tare_id = None;
        remote_xti.product_type = ProductType::ByWeight; // XTi collapses FixedPrice -> ByWeight
        remote_xti.date_print_control_1 = 3; // XTi clamps 4 -> 3
        remote_xti.extended = PluExtended {
            gtin: Some("07509999999999".to_string()),
            ..PluExtended::default()
        };

        let merged = merge_imported_plu(&local, &remote_xti, ScaleFamily::AveryBerkelXti);
        assert_eq!(merged.id, local.id);
        assert_eq!(merged.description, "POLLO XTI");
        assert_eq!(merged.price_1, MoneyCents(7100));
        assert_eq!(merged.price_3, MoneyCents(5500));
        assert_eq!(merged.tare_id, Some(4));
        assert_eq!(merged.product_type, ProductType::FixedPrice);
        assert_eq!(merged.date_print_control_1, 4);
        assert!(!merged.extended.barcode_enabled);
        assert!(merged.extended.logo_enabled);
        assert_eq!(merged.extended.logo_media_id, 5);
        assert_eq!(merged.extended.gtin.as_deref(), Some("07509999999999"));
    }
}
