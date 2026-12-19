//! Interactive XS <-> XTi catalog migration diagnostic and transactional executor.
//!
//! Analyzes a store's active PLUs, tares, and format tables when introducing a second scale
//! family (XS -> Mixed or XTi -> Mixed), and applies user-approved key remaps, tare creations,
//! and attribute normalizations transactionally across `plus`, `branch_plus`, `branch_plu_prices`,
//! `scale_plu_checksums`, and `keyboard_designs`.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;

use chrono::Utc;
use openscale_domain::types::new_id;
use openscale_domain::{PluKey, ProductType, ScaleFamily, SyncMetadata, Tare};
use openscale_storage::repos::{MasterTablesRepository, PluRepository};
use openscale_storage::{Database, StorageError};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use uuid::Uuid;

use crate::backup_engine::{BackupTrigger, DatabaseBackupSelection};
use crate::error::AppError;
use crate::service::OpenScaleApp;

/// Direction of a catalog coexistence migration.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MigrationDirection {
    XsToMixed,
    XtiToMixed,
    MixedAudit,
}

/// Severity of an issue detected during catalog coexistence analysis.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MigrationSeverity {
    Blocking,
    Adaptable,
    Info,
}

/// One compatibility finding on a PLU or master table reference.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MigrationIssue {
    pub severity: MigrationSeverity,
    pub category: String,
    pub plu_key: Option<PluKey>,
    pub description: String,
    pub current_value: String,
    pub suggested_action: String,
    #[serde(default)]
    pub suggested_target_key: Option<PluKey>,
}

/// Proposed tare entry to create in `tares` (CID 1..=39) from XTi direct tare weights.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProposedTareCreation {
    pub cid: u16,
    pub weight_grams: u32,
    pub name: String,
    pub affected_plu_count: usize,
}

/// Diagnostic report returned before the user chooses how to resolve incompatibilities.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MigrationDiagnosticReport {
    pub direction: MigrationDirection,
    pub total_plus: usize,
    pub blocking_count: usize,
    pub adaptable_count: usize,
    pub info_count: usize,
    pub issues: Vec<MigrationIssue>,
    pub proposed_tares: Vec<ProposedTareCreation>,
    pub missing_xs_pfids: Vec<u16>,
    pub missing_xti_pfids: Vec<u16>,
    pub missing_xs_bids: Vec<u16>,
    pub missing_xti_bids: Vec<u16>,
}

/// User-approved PLU key reassignment (`from` -> `to`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluKeyRemap {
    pub from: PluKey,
    pub to: PluKey,
}

/// User-approved EAN correction for a PLU (identified by its post-remap key or original key).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluEanUpdate {
    pub key: PluKey,
    pub new_ean: Option<String>,
}

/// User-approved migration plan to apply transactionally.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogMigrationApplyRequest {
    #[serde(default)]
    pub key_remaps: Vec<PluKeyRemap>,
    #[serde(default)]
    pub ean_updates: Vec<PluEanUpdate>,
    #[serde(default)]
    pub create_tares: Vec<ProposedTareCreation>,
    #[serde(default)]
    pub normalize_dpc_4_to_3: bool,
    #[serde(default)]
    pub clamp_xs_pfid_over_99: bool,
    #[serde(default)]
    pub clamp_xs_group_over_99: bool,
    #[serde(default)]
    pub clamp_xs_nwv_over_9999: bool,
}

/// Summary of what the migration transaction modified.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogMigrationApplyResult {
    pub backup_id: Option<String>,
    pub remapped_keys: usize,
    pub updated_branch_plus: usize,
    pub updated_branch_prices: usize,
    /// Copies under an old key that scales still hold until a sync with deletes removes them.
    pub stale_scale_copies: usize,
    pub updated_keyboards: usize,
    pub created_tares: usize,
    pub updated_plus: usize,
    pub warnings: Vec<String>,
}

/// Scans the store's active catalog and master tables for XS/XTi compatibility issues.
pub async fn diagnose_catalog_migration(
    db: &Database,
    store_id: Uuid,
    direction: MigrationDirection,
) -> Result<MigrationDiagnosticReport, AppError> {
    let plu_repo = PluRepository::new(db.pool().clone());
    let master_repo = MasterTablesRepository::new(db.pool().clone());

    let plus = plu_repo.list_active(store_id).await?;
    let tares = master_repo.list_tares(store_id).await?;
    let barcodes = master_repo.list_barcode_formats(store_id).await?;
    let labels = master_repo.list_label_formats(store_id).await?;

    // Suggested keys are added too, so two PLUs are never offered the same destination.
    let mut taken_keys: HashSet<PluKey> = plus.iter().map(|p| p.key).collect();
    let tare_by_cid: HashMap<u16, u32> = tares.iter().map(|t| (t.cid, t.weight_grams)).collect();
    let tare_by_weight: HashMap<u32, u16> = tares
        .iter()
        .filter(|t| (1..=39).contains(&t.cid) && t.weight_grams > 0)
        .map(|t| (t.weight_grams, t.cid))
        .collect();

    let xs_pfids: HashSet<u16> = labels
        .iter()
        .filter(|l| l.family == ScaleFamily::AveryBerkelXs)
        .map(|l| l.pfid)
        .collect();
    let xti_pfids: HashSet<u16> = labels
        .iter()
        .filter(|l| l.family == ScaleFamily::AveryBerkelXti)
        .map(|l| l.pfid)
        .collect();
    let xs_bids: HashSet<u16> = barcodes
        .iter()
        .filter(|b| b.family == ScaleFamily::AveryBerkelXs)
        .map(|b| b.bid)
        .collect();
    let xti_bids: HashSet<u16> = barcodes
        .iter()
        .filter(|b| b.family == ScaleFamily::AveryBerkelXti)
        .map(|b| b.bid)
        .collect();

    let check_xti_target = matches!(
        direction,
        MigrationDirection::XsToMixed | MigrationDirection::MixedAudit
    );
    let check_xs_target = matches!(
        direction,
        MigrationDirection::XtiToMixed | MigrationDirection::MixedAudit
    );

    let mut issues = Vec::new();
    let mut missing_tare_weights: BTreeMap<u32, usize> = BTreeMap::new();
    let mut used_pfids = BTreeSet::new();
    let mut used_bids = BTreeSet::new();

    for plu in &plus {
        if plu.label_format_id > 0 {
            used_pfids.insert(plu.label_format_id);
        }
        if plu.barcode_format_id > 0 {
            used_bids.insert(plu.barcode_format_id);
        }

        if check_xti_target {
            if plu.key.did == 0 {
                let suggested =
                    suggest_free_key(&mut taken_keys, 1, plu.key.plu.min(9_999_999_999_999));
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Blocking,
                    category: "did_zero".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: format!("DID=0, PLU={}", plu.key.plu),
                    suggested_action: format!(
                        "Reasignar a {}:{} (XTi requiere DID >= 1)",
                        suggested.did, suggested.plu
                    ),
                    suggested_target_key: Some(suggested),
                });
            }
            if plu.date_print_control_1 == 4 || plu.date_print_control_2 == 4 {
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Adaptable,
                    category: "dpc_4".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: format!(
                        "DPC1={}, DPC2={}",
                        plu.date_print_control_1, plu.date_print_control_2
                    ),
                    suggested_action: "Normalizar DPC 4 -> 3 para compatibilidad exacta con XTi"
                        .to_string(),
                    suggested_target_key: None,
                });
            }
            if matches!(
                plu.product_type,
                ProductType::FixedPrice | ProductType::ManualWeight | ProductType::NegativeByCount
            ) {
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Info,
                    category: "product_type_xs_only".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: format!("{:?}", plu.product_type),
                    suggested_action:
                        "XTi lo mapeará automáticamente a Por peso / Por pieza; XS conserva el tipo original"
                            .to_string(),
                    suggested_target_key: None,
                });
            }
            if let Some(cid) = plu.tare_id.filter(|&c| c > 0)
                && !tare_by_cid.contains_key(&cid)
                && plu.tare_grams.is_none()
            {
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Adaptable,
                    category: "tare_cid_missing_weight".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: format!("tare_id={cid}"),
                    suggested_action: format!(
                        "Definir el peso de la tara CID {cid} en Tablas Maestras para resolver CTV en XTi"
                    ),
                    suggested_target_key: None,
                });
            }
        }

        if check_xs_target {
            if plu.key.did > 99 {
                let suggested =
                    suggest_free_key(&mut taken_keys, 1, plu.key.plu.min(9_999_999_999_999));
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Blocking,
                    category: "did_gt_99".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: format!("DID={}", plu.key.did),
                    suggested_action: format!(
                        "Reasignar a {}:{} (XS solo admite DID 0–99)",
                        suggested.did, suggested.plu
                    ),
                    suggested_target_key: Some(suggested),
                });
            }
            if plu.key.plu > 9_999_999_999_999 {
                let target_did = plu.key.did.clamp(1, 99);
                let suggested = suggest_free_key(&mut taken_keys, target_did, 1);
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Blocking,
                    category: "plu_14_digits".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: format!("PLU={}", plu.key.plu),
                    suggested_action: format!(
                        "Renumerar a {}:{} (XS admite hasta 13 dígitos)",
                        suggested.did, suggested.plu
                    ),
                    suggested_target_key: Some(suggested),
                });
            }
            if let Some(ref ean) = plu.ean
                && !ean.trim().is_empty()
                && !ean.trim().bytes().all(|b| b.is_ascii_digit())
            {
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Blocking,
                    category: "ean_non_numeric".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: ean.clone(),
                    suggested_action:
                        "Corregir a EAN numérico o limpiar (XS rechaza EAN alfanumérico)"
                            .to_string(),
                    suggested_target_key: None,
                });
            }
            if let Some(grams) = plu.tare_grams.filter(|&g| g > 0)
                && plu.tare_id.unwrap_or(0) == 0
                && !tare_by_weight.contains_key(&grams)
            {
                *missing_tare_weights.entry(grams).or_insert(0) += 1;
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Adaptable,
                    category: "tare_missing_cid".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: format!("{grams} g"),
                    suggested_action: format!(
                        "Crear tara de {grams} g en tabla CID (1–39) y vincularla automáticamente"
                    ),
                    suggested_target_key: None,
                });
            }
            if plu.label_format_id > 99 {
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Adaptable,
                    category: "pfid_gt_99".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: format!("PFID={}", plu.label_format_id),
                    suggested_action: "Ajustar a 0–99 (XS usará PFID 0 si queda > 99)".to_string(),
                    suggested_target_key: None,
                });
            }
            if plu.group_id > 99 {
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Adaptable,
                    category: "lgid_gt_99".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: format!("LGID={}", plu.group_id),
                    suggested_action: "Ajustar a 0–99 (XS clampea a 99)".to_string(),
                    suggested_target_key: None,
                });
            }
            if plu.extended.nominal_weight > 9999 {
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Adaptable,
                    category: "nwv_gt_9999".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: format!("{} g", plu.extended.nominal_weight),
                    suggested_action: "XS clampeará peso nominal a 9,999 g".to_string(),
                    suggested_target_key: None,
                });
            }
            if plu.text_areas.len() > 6
                || plu.button_text.is_some()
                || plu.sku.is_some()
                || plu.extended.date_offset_3 > 0
                || plu.extended.forced_tare > 0
            {
                issues.push(MigrationIssue {
                    severity: MigrationSeverity::Info,
                    category: "xti_only_fields".to_string(),
                    plu_key: Some(plu.key),
                    description: plu.description.clone(),
                    current_value: "Campos exclusivos XTi".to_string(),
                    suggested_action:
                        "Se conservan intactos en BD para XTi; XS los ignora sin error".to_string(),
                    suggested_target_key: None,
                });
            }
        }
    }

    // Propose CIDs (1..=39) for missing direct tare weights.
    let used_cids: HashSet<u16> = tares.iter().map(|t| t.cid).collect();
    let mut free_cids = (1u16..=39).filter(|cid| !used_cids.contains(cid));
    let mut proposed_tares = Vec::new();
    for (grams, count) in missing_tare_weights {
        if let Some(cid) = free_cids.next() {
            proposed_tares.push(ProposedTareCreation {
                cid,
                weight_grams: grams,
                name: format!("Tara {grams}g"),
                affected_plu_count: count,
            });
        }
    }

    let missing_xs_pfids: Vec<u16> = used_pfids
        .iter()
        .copied()
        .filter(|&pfid| pfid <= 99 && !xs_pfids.contains(&pfid))
        .collect();
    let missing_xti_pfids: Vec<u16> = used_pfids
        .iter()
        .copied()
        .filter(|&pfid| !xti_pfids.contains(&pfid))
        .collect();
    let missing_xs_bids: Vec<u16> = used_bids
        .iter()
        .copied()
        .filter(|&bid| bid <= 32 && !xs_bids.contains(&bid))
        .collect();
    let missing_xti_bids: Vec<u16> = used_bids
        .iter()
        .copied()
        .filter(|&bid| bid <= 32 && !xti_bids.contains(&bid))
        .collect();

    let blocking_count = issues
        .iter()
        .filter(|i| i.severity == MigrationSeverity::Blocking)
        .count();
    let adaptable_count = issues
        .iter()
        .filter(|i| i.severity == MigrationSeverity::Adaptable)
        .count();
    let info_count = issues
        .iter()
        .filter(|i| i.severity == MigrationSeverity::Info)
        .count();

    Ok(MigrationDiagnosticReport {
        direction,
        total_plus: plus.len(),
        blocking_count,
        adaptable_count,
        info_count,
        issues,
        proposed_tares,
        missing_xs_pfids,
        missing_xti_pfids,
        missing_xs_bids,
        missing_xti_bids,
    })
}

fn suggest_free_key(taken: &mut HashSet<PluKey>, preferred_did: u32, preferred_plu: u64) -> PluKey {
    let did = preferred_did.clamp(1, 99);
    let mut plu = preferred_plu.clamp(1, 9_999_999_999_999);
    while let Ok(candidate) = PluKey::new(did, plu) {
        if taken.insert(candidate) {
            return candidate;
        }
        plu = plu.saturating_add(1);
        if plu > 9_999_999_999_999 {
            break;
        }
    }
    PluKey::new(did, 1).expect("1:1 is always valid")
}

/// Applies the user-approved catalog migration plan inside a single SQLite transaction,
/// creating an automatic database backup first when `backups_dir` is provided.
pub async fn apply_catalog_migration(
    app: &OpenScaleApp,
    db: &Database,
    store_id: Uuid,
    req: CatalogMigrationApplyRequest,
    backups_dir: Option<&Path>,
    app_version: &str,
) -> Result<CatalogMigrationApplyResult, AppError> {
    // Validate key remaps before touching DB or creating backup.
    let plu_repo = PluRepository::new(db.pool().clone());
    let active_plus = plu_repo.list_active(store_id).await?;
    let existing_keys: HashSet<PluKey> = active_plus.iter().map(|p| p.key).collect();

    let mut from_set = HashSet::new();
    let mut to_set = HashSet::new();
    for remap in &req.key_remaps {
        if remap.from == remap.to {
            continue;
        }
        if !existing_keys.contains(&remap.from) {
            return Err(AppError::Validation(format!(
                "La llave origen {}:{} ya no existe en el catálogo; vuelve a revisar los cambios",
                remap.from.did, remap.from.plu
            )));
        }
        if !from_set.insert(remap.from) {
            return Err(AppError::Validation(format!(
                "Llave origen duplicada en remapeo: {}:{}",
                remap.from.did, remap.from.plu
            )));
        }
        if !to_set.insert(remap.to) {
            return Err(AppError::Validation(format!(
                "Llave destino duplicada en remapeo: {}:{}",
                remap.to.did, remap.to.plu
            )));
        }
    }
    for remap in &req.key_remaps {
        if remap.from == remap.to {
            continue;
        }
        if existing_keys.contains(&remap.to) && !from_set.contains(&remap.to) {
            return Err(AppError::Validation(format!(
                "Colisión: la llave destino {}:{} ya existe en el catálogo",
                remap.to.did, remap.to.plu
            )));
        }
    }

    // Automatic pre-migration backup when backups_dir is configured.
    let backup_id = if let Some(dir) = backups_dir {
        let entry = app
            .create_database_backup(
                dir,
                DatabaseBackupSelection::default(),
                BackupTrigger::PreRestore,
                Some("Respaldo automático previo a migración XS/XTi".to_string()),
                app_version,
            )
            .await?;
        Some(entry.manifest.id)
    } else {
        None
    };

    let now = Utc::now();
    let now_str = now.to_rfc3339();
    let mut warnings = Vec::new();
    let effective_remaps: Vec<PluKeyRemap> = req
        .key_remaps
        .into_iter()
        .filter(|r| r.from != r.to)
        .collect();

    let (
        created_tares,
        weight_to_cid,
        remapped_keys,
        updated_branch_plus,
        updated_branch_prices,
        stale_scale_copies,
        updated_keyboards,
    ) = apply_migration_sql_tx(
        db,
        store_id,
        &now_str,
        &req.create_tares,
        &effective_remaps,
        &mut warnings,
    )
    .await?;

    // 3. Apply attribute updates (EAN fixes, tare_id assignments, optional clamps/normalizations)
    //    and recompute delta_hash cleanly via PluRepository.
    let remap_map: HashMap<PluKey, PluKey> =
        effective_remaps.iter().map(|r| (r.from, r.to)).collect();
    let ean_map: HashMap<PluKey, Option<String>> = req
        .ean_updates
        .into_iter()
        .map(|u| {
            let resolved_key = remap_map.get(&u.key).copied().unwrap_or(u.key);
            (resolved_key, u.new_ean.filter(|s| !s.trim().is_empty()))
        })
        .collect();

    let mut updated_plus = 0usize;
    let post_remap_plus = plu_repo.list_active(store_id).await?;
    let mut unit = db.begin_unit_of_work().await?;

    for mut plu in post_remap_plus {
        let mut modified = remap_map.values().any(|&k| k == plu.key);

        if let Some(new_ean) = ean_map.get(&plu.key) {
            plu.ean = new_ean.clone();
            modified = true;
        }
        if plu.tare_id.unwrap_or(0) == 0
            && let Some(grams) = plu.tare_grams.filter(|&g| g > 0)
            && let Some(&cid) = weight_to_cid.get(&grams)
        {
            plu.tare_id = Some(cid);
            modified = true;
        }
        if req.normalize_dpc_4_to_3 {
            if plu.date_print_control_1 == 4 {
                plu.date_print_control_1 = 3;
                modified = true;
            }
            if plu.date_print_control_2 == 4 {
                plu.date_print_control_2 = 3;
                modified = true;
            }
        }
        if req.clamp_xs_pfid_over_99 && plu.label_format_id > 99 {
            plu.label_format_id = 0;
            modified = true;
        }
        if req.clamp_xs_group_over_99 && plu.group_id > 99 {
            plu.group_id = 99;
            modified = true;
        }
        if req.clamp_xs_nwv_over_9999 && plu.extended.nominal_weight > 9999 {
            plu.extended.nominal_weight = 9999;
            modified = true;
        }

        if modified {
            plu.delta_hash = plu.compute_delta_hash();
            plu.meta.updated_at = now;
            unit.upsert_plu(&plu).await?;
            updated_plus += 1;
        }
    }
    unit.commit().await?;

    Ok(CatalogMigrationApplyResult {
        backup_id,
        remapped_keys,
        updated_branch_plus,
        updated_branch_prices,
        stale_scale_copies,
        updated_keyboards,
        created_tares,
        updated_plus,
        warnings,
    })
}

type MigrationTxCounts = (usize, HashMap<u32, u16>, usize, usize, usize, usize, usize);

async fn apply_migration_sql_tx(
    db: &Database,
    store_id: Uuid,
    now_str: &str,
    create_tares: &[ProposedTareCreation],
    effective_remaps: &[PluKeyRemap],
    warnings: &mut Vec<String>,
) -> Result<MigrationTxCounts, StorageError> {
    let mut tx = db.pool().begin().await?;

    let mut created_tares = 0usize;
    let mut weight_to_cid: HashMap<u32, u16> = HashMap::new();
    for tare in create_tares {
        if !(1..=39).contains(&tare.cid) || tare.weight_grams == 0 {
            warnings.push(format!(
                "Tara CID {} ({}g) omitida: fuera de rango 1..=39",
                tare.cid, tare.weight_grams
            ));
            continue;
        }
        let domain_tare = Tare {
            id: new_id(),
            cid: tare.cid,
            name: tare.name.clone(),
            weight_grams: tare.weight_grams,
            meta: SyncMetadata::new(store_id),
        };
        sqlx::query(
            r#"
            INSERT INTO tares (id, store_id, cid, name, weight_grams, sync_version, updated_at, deleted_at)
            VALUES (?, ?, ?, ?, ?, 1, ?, NULL)
            ON CONFLICT(store_id, cid) DO UPDATE SET
                name = excluded.name,
                weight_grams = excluded.weight_grams,
                sync_version = tares.sync_version + 1,
                updated_at = excluded.updated_at,
                deleted_at = NULL
            "#,
        )
        .bind(domain_tare.id.to_string())
        .bind(store_id.to_string())
        .bind(i64::from(domain_tare.cid))
        .bind(&domain_tare.name)
        .bind(i64::from(domain_tare.weight_grams))
        .bind(now_str)
        .execute(&mut *tx)
        .await?;
        weight_to_cid.insert(tare.weight_grams, tare.cid);
        created_tares += 1;
    }

    let mut remapped_keys = 0usize;
    let mut updated_branch_plus = 0usize;
    let mut updated_branch_prices = 0usize;
    let mut stale_scale_copies = 0usize;
    let mut updated_keyboards = 0usize;

    if !effective_remaps.is_empty() {
        let store_str = store_id.to_string();

        // Every source leaves its key before any destination is filled. Otherwise chains and swaps
        // (0 -> 5 while 5 -> 8) would hit the unique keys. Real department numbers are never negative.
        for (idx, remap) in effective_remaps.iter().enumerate() {
            let parked = (parked_did(idx), remap.to.plu as i64);
            let from = key_columns(remap.from);
            remapped_keys += move_catalog_key(&mut tx, &store_str, now_str, from, parked).await?;
            move_branch_key(&mut tx, BRANCH_PLUS, &store_str, from, parked).await?;
            move_branch_key(&mut tx, BRANCH_PRICES, &store_str, from, parked).await?;
        }

        for (idx, remap) in effective_remaps.iter().enumerate() {
            let parked = (parked_did(idx), remap.to.plu as i64);
            let to = key_columns(remap.to);

            // Only leftovers of deleted PLUs can still be here; the request was checked for
            // collisions with active ones.
            sqlx::query(
                "DELETE FROM plus WHERE store_id = ? AND did = ? AND plu_number = ? AND deleted_at IS NOT NULL",
            )
            .bind(&store_str)
            .bind(to.0)
            .bind(to.1)
            .execute(&mut *tx)
            .await?;
            clear_branch_key(&mut tx, BRANCH_PLUS, &store_str, to).await?;
            clear_branch_key(&mut tx, BRANCH_PRICES, &store_str, to).await?;

            move_catalog_key(&mut tx, &store_str, now_str, parked, to).await?;
            updated_branch_plus +=
                move_branch_key(&mut tx, BRANCH_PLUS, &store_str, parked, to).await?;
            updated_branch_prices +=
                move_branch_key(&mut tx, BRANCH_PRICES, &store_str, parked, to).await?;

            // Checksums describe what each scale physically holds, so the old key keeps its row:
            // that is how a sync with deletes knows it still has to remove it. A scale that already
            // holds the destination key must receive it again.
            sqlx::query(
                r#"
                UPDATE scale_plu_checksums SET delta_hash = ''
                WHERE did = ? AND plu_number = ?
                  AND scale_id IN (SELECT id FROM scales WHERE store_id = ?)
                "#,
            )
            .bind(to.0)
            .bind(to.1)
            .bind(&store_str)
            .execute(&mut *tx)
            .await?;
            let held: i64 = sqlx::query_scalar(
                r#"
                SELECT COUNT(*) FROM scale_plu_checksums
                WHERE did = ? AND plu_number = ?
                  AND scale_id IN (SELECT id FROM scales WHERE store_id = ?)
                "#,
            )
            .bind(i64::from(remap.from.did))
            .bind(remap.from.plu as i64)
            .bind(&store_str)
            .fetch_one(&mut *tx)
            .await?;
            stale_scale_copies += held as usize;
        }

        let remap_lookup: HashMap<PluKey, PluKey> =
            effective_remaps.iter().map(|r| (r.from, r.to)).collect();
        let kb_rows = sqlx::query(
            "SELECT id, definition_json, raw_xml FROM keyboard_designs WHERE store_id = ? AND deleted_at IS NULL",
        )
        .bind(&store_str)
        .fetch_all(&mut *tx)
        .await?;

        for row in kb_rows {
            let kb_id: String = row.try_get("id")?;
            let def_json: String = row.try_get("definition_json")?;
            let raw_xml: Option<String> = row.try_get("raw_xml")?;

            let mut changed = false;
            let mut next_def_json = def_json.clone();
            if let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&def_json)
                && rewrite_keyboard_json_plu_keys(&mut val, &remap_lookup)
                && let Ok(serialized) = serde_json::to_string(&val)
            {
                next_def_json = serialized;
                changed = true;
            }

            let mut next_xml = raw_xml.clone();
            if let Some(ref xml) = raw_xml {
                let (updated_xml, xml_changed) = rewrite_keyboard_xml_plu_keys(xml, &remap_lookup);
                changed |= xml_changed;
                next_xml = Some(updated_xml);
            }

            if changed {
                sqlx::query(
                    "UPDATE keyboard_designs SET definition_json = ?, raw_xml = ?, sync_version = sync_version + 1, updated_at = ? WHERE id = ?",
                )
                .bind(&next_def_json)
                .bind(&next_xml)
                .bind(now_str)
                .bind(&kb_id)
                .execute(&mut *tx)
                .await?;
                updated_keyboards += 1;
            }
        }
    }

    tx.commit().await?;
    Ok((
        created_tares,
        weight_to_cid,
        remapped_keys,
        updated_branch_plus,
        updated_branch_prices,
        stale_scale_copies,
        updated_keyboards,
    ))
}

/// Keyboard operation that calls a PLU: `reference1` is the department and `reference2` the PLU.
const KEYBOARD_OP_PLU: u64 = 300;

const BRANCH_PLUS: &str = "branch_plus";
const BRANCH_PRICES: &str = "branch_plu_prices";

fn key_columns(key: PluKey) -> (i64, i64) {
    (i64::from(key.did), key.plu as i64)
}

fn parked_did(idx: usize) -> i64 {
    -1 - idx as i64
}

async fn move_catalog_key(
    conn: &mut sqlx::SqliteConnection,
    store_id: &str,
    now_str: &str,
    from: (i64, i64),
    to: (i64, i64),
) -> Result<usize, StorageError> {
    let res = sqlx::query(
        r#"
        UPDATE plus
        SET did = ?, plu_number = ?, sync_version = sync_version + 1, updated_at = ?
        WHERE store_id = ? AND did = ? AND plu_number = ? AND deleted_at IS NULL
        "#,
    )
    .bind(to.0)
    .bind(to.1)
    .bind(now_str)
    .bind(store_id)
    .bind(from.0)
    .bind(from.1)
    .execute(conn)
    .await?;
    Ok(res.rows_affected() as usize)
}

/// `table` must be [`BRANCH_PLUS`] or [`BRANCH_PRICES`]. Neither has a store column, so the store is
/// matched through its branches.
async fn move_branch_key(
    conn: &mut sqlx::SqliteConnection,
    table: &'static str,
    store_id: &str,
    from: (i64, i64),
    to: (i64, i64),
) -> Result<usize, StorageError> {
    let sql = format!(
        "UPDATE {table} SET did = ?, plu_number = ? WHERE did = ? AND plu_number = ? \
         AND branch_id IN (SELECT id FROM branches WHERE store_id = ?)"
    );
    let res = sqlx::query(&sql)
        .bind(to.0)
        .bind(to.1)
        .bind(from.0)
        .bind(from.1)
        .bind(store_id)
        .execute(conn)
        .await?;
    Ok(res.rows_affected() as usize)
}

async fn clear_branch_key(
    conn: &mut sqlx::SqliteConnection,
    table: &'static str,
    store_id: &str,
    key: (i64, i64),
) -> Result<(), StorageError> {
    let sql = format!(
        "DELETE FROM {table} WHERE did = ? AND plu_number = ? \
         AND branch_id IN (SELECT id FROM branches WHERE store_id = ?)"
    );
    sqlx::query(&sql)
        .bind(key.0)
        .bind(key.1)
        .bind(store_id)
        .execute(conn)
        .await?;
    Ok(())
}

/// Rewrites the PLU keys of a stored `KeyboardDesignModel`.
fn rewrite_keyboard_json_plu_keys(
    value: &mut serde_json::Value,
    remap_lookup: &HashMap<PluKey, PluKey>,
) -> bool {
    let mut changed = false;
    match value {
        serde_json::Value::Object(map) => {
            let number = |name: &str| map.get(name).and_then(serde_json::Value::as_u64);
            if number("operationId") == Some(KEYBOARD_OP_PLU)
                && let (Some(did), Some(plu)) = (number("reference1"), number("reference2"))
                && let Some((from, to)) = lookup_remap(remap_lookup, did, plu)
            {
                map.insert("reference1".to_string(), serde_json::json!(to.did));
                map.insert("reference2".to_string(), serde_json::json!(to.plu));
                // The number printed on the key; a custom text is left alone.
                let printed = map.get("pluNumber").and_then(serde_json::Value::as_str);
                if printed == Some(from.plu.to_string().as_str()) {
                    map.insert(
                        "pluNumber".to_string(),
                        serde_json::json!(to.plu.to_string()),
                    );
                }
                changed = true;
            }
            for child in map.values_mut() {
                changed |= rewrite_keyboard_json_plu_keys(child, remap_lookup);
            }
        }
        serde_json::Value::Array(arr) => {
            for child in arr {
                changed |= rewrite_keyboard_json_plu_keys(child, remap_lookup);
            }
        }
        _ => {}
    }
    changed
}

/// Same as [`rewrite_keyboard_json_plu_keys`] for the `<menu>` XML sent to XTi scales.
fn rewrite_keyboard_xml_plu_keys(
    xml: &str,
    remap_lookup: &HashMap<PluKey, PluKey>,
) -> (String, bool) {
    let mut out = String::with_capacity(xml.len());
    let mut changed = false;
    // Each piece starts at one `<key `, so a key's properties are never mixed with its neighbour's.
    for (idx, piece) in xml.split("<key ").enumerate() {
        if idx > 0 {
            out.push_str("<key ");
        }
        let number = |name: &str| {
            xml_property(piece, name).and_then(|range| piece[range].trim().parse::<u64>().ok())
        };
        let remap = if number("operation_id") == Some(KEYBOARD_OP_PLU)
            && let (Some(did), Some(plu)) = (number("reference_1"), number("reference_2"))
        {
            lookup_remap(remap_lookup, did, plu)
        } else {
            None
        };
        let Some((from, to)) = remap else {
            out.push_str(piece);
            continue;
        };
        let mut piece = piece.to_string();
        replace_xml_property(&mut piece, "reference_1", &to.did.to_string());
        replace_xml_property(&mut piece, "reference_2", &to.plu.to_string());
        if xml_property(&piece, "plu_number")
            .is_some_and(|range| piece[range] == from.plu.to_string())
        {
            replace_xml_property(&mut piece, "plu_number", &to.plu.to_string());
        }
        out.push_str(&piece);
        changed = true;
    }
    (out, changed)
}

fn lookup_remap(
    remap_lookup: &HashMap<PluKey, PluKey>,
    did: u64,
    plu: u64,
) -> Option<(PluKey, PluKey)> {
    let from = PluKey::new(u32::try_from(did).ok()?, plu).ok()?;
    remap_lookup.get(&from).map(|to| (from, *to))
}

/// Position of the text of `<property ... name="{name}">text</property>`.
fn xml_property(xml: &str, name: &str) -> Option<std::ops::Range<usize>> {
    let marker = format!("name=\"{name}\">");
    let start = xml.find(&marker)? + marker.len();
    let end = start + xml[start..].find('<')?;
    Some(start..end)
}

fn replace_xml_property(xml: &mut String, name: &str, value: &str) {
    if let Some(range) = xml_property(xml, name) {
        xml.replace_range(range, value);
    }
}

#[cfg(test)]
mod tests {
    use openscale_domain::{
        Branch, BranchCatalogMode, BranchPluPrice, KeyboardDesign, MoneyCents, Plu, PluExtended,
    };
    use openscale_storage::StorageConfig;
    use openscale_storage::repos::{BranchRepository, KeyboardDesignRepository};

    use super::*;

    const KEYBOARD_XML: &str = r#"<menu id="1"><keyboard reference="1"><keys>
<key id="1"><property type="behaviour" name="operation_id">300</property><property type="behaviour" name="reference_1">150</property><property type="behaviour" name="reference_2">500</property><property type="text" name="plu_number">500</property><contains><key id="2"/></contains></key>
<key id="3"><property type="behaviour" name="operation_id">144</property><property type="behaviour" name="reference_1">150</property><property type="behaviour" name="reference_2">500</property><property type="text" name="plu_number">500</property></key>
</keys></keyboard></menu>"#;

    fn key(did: u32, plu: u64) -> PluKey {
        PluKey::new(did, plu).unwrap()
    }

    fn test_plu(store_id: Uuid, at: PluKey, description: &str) -> Plu {
        Plu {
            id: new_id(),
            key: at,
            description: description.to_string(),
            button_text: None,
            price_1: MoneyCents(1000),
            price_2: MoneyCents(0),
            price_3: MoneyCents(0),
            product_type: ProductType::ByWeight,
            ean: None,
            sku: None,
            group_id: 0,
            barcode_format_id: 1,
            label_format_id: 1,
            tare_id: None,
            tare_grams: None,
            date_offset_1: 0,
            date_print_control_1: 0,
            date_offset_2: 0,
            date_print_control_2: 0,
            tax_rate_id_1: 0,
            tax_rate_id_2: 0,
            text_areas: vec![],
            extended: PluExtended::default(),
            delta_hash: String::new(),
            meta: SyncMetadata::new(store_id),
        }
    }

    async fn test_branch(db: &Database, store_id: Uuid, code: &str) -> Uuid {
        let id = new_id();
        BranchRepository::new(db.pool().clone())
            .upsert(&Branch {
                id,
                code: code.to_string(),
                name: code.to_string(),
                address: None,
                notes: None,
                catalog_mode: BranchCatalogMode::Selected,
                meta: SyncMetadata::new(store_id),
            })
            .await
            .unwrap();
        id
    }

    async fn set_price(db: &Database, branch_id: Uuid, at: PluKey, cents: i64) {
        BranchRepository::new(db.pool().clone())
            .upsert_plu_price(&BranchPluPrice {
                branch_id,
                key: at,
                price_1: MoneyCents(cents),
                price_2: MoneyCents(0),
                price_3: MoneyCents(0),
                updated_at: Utc::now(),
            })
            .await
            .unwrap();
    }

    async fn prices(db: &Database, branch_id: Uuid) -> Vec<(i64, i64, i64)> {
        sqlx::query_as(
            "SELECT did, plu_number, price_1_cents FROM branch_plu_prices WHERE branch_id = ? ORDER BY did",
        )
        .bind(branch_id.to_string())
        .fetch_all(db.pool())
        .await
        .unwrap()
    }

    async fn remap(
        app: &OpenScaleApp,
        db: &Database,
        moves: &[(PluKey, PluKey)],
    ) -> Result<CatalogMigrationApplyResult, AppError> {
        let key_remaps = moves
            .iter()
            .map(|&(from, to)| PluKeyRemap { from, to })
            .collect();
        let req = CatalogMigrationApplyRequest {
            key_remaps,
            ..Default::default()
        };
        apply_catalog_migration(app, db, app.store_id, req, None, "test").await
    }

    #[tokio::test]
    async fn remaps_swap_keys_and_only_touch_their_own_store() {
        let db = Database::connect_in_memory().await.unwrap();
        let app = OpenScaleApp::new(db.clone());
        let repo = PluRepository::new(db.pool().clone());
        let branch = test_branch(&db, app.store_id, "B1").await;

        let other_store = new_id();
        sqlx::query(
            "INSERT INTO stores (id, code, name, created_at, updated_at) VALUES (?, 'OTRA', 'Otra', ?, ?)",
        )
        .bind(other_store.to_string())
        .bind(Utc::now().to_rfc3339())
        .bind(Utc::now().to_rfc3339())
        .execute(db.pool())
        .await
        .unwrap();
        let other_branch = test_branch(&db, other_store, "B2").await;

        for (at, name) in [
            (key(0, 1), "QUESO"),
            (key(5, 1), "CARNE"),
            (key(8, 1), "BORRADO"),
        ] {
            repo.upsert(&test_plu(app.store_id, at, name))
                .await
                .unwrap();
        }
        repo.soft_delete(app.store_id, key(8, 1)).await.unwrap();
        set_price(&db, branch, key(0, 1), 10).await;
        set_price(&db, branch, key(5, 1), 50).await;
        set_price(&db, branch, key(8, 1), 80).await; // left behind by the deleted PLU
        set_price(&db, other_branch, key(0, 1), 99).await;

        // A swap, then a move onto the key of a deleted PLU.
        remap(&app, &db, &[(key(0, 1), key(5, 1)), (key(5, 1), key(0, 1))])
            .await
            .unwrap();
        assert_eq!(
            prices(&db, branch).await,
            [(0, 1, 50), (5, 1, 10), (8, 1, 80)]
        );
        remap(&app, &db, &[(key(5, 1), key(8, 1))]).await.unwrap();

        let mut catalog: Vec<_> = repo
            .list_active(app.store_id)
            .await
            .unwrap()
            .into_iter()
            .map(|p| (p.key, p.description))
            .collect();
        catalog.sort();
        assert_eq!(
            catalog,
            [
                (key(0, 1), "CARNE".to_string()),
                (key(8, 1), "QUESO".to_string())
            ]
        );
        assert_eq!(prices(&db, branch).await, [(0, 1, 50), (8, 1, 10)]);
        assert_eq!(prices(&db, other_branch).await, [(0, 1, 99)]);

        // A source that is gone means the plan was made on an older catalog.
        assert!(remap(&app, &db, &[(key(5, 1), key(6, 1))]).await.is_err());
    }

    #[test]
    fn keyboard_rewrite_changes_only_plu_keys() {
        let lookup = HashMap::from([(key(150, 500), key(1, 501)), (key(1, 501), key(2, 7))]);
        let (xml, changed) = rewrite_keyboard_xml_plu_keys(KEYBOARD_XML, &lookup);
        assert!(changed);
        let (plu_key, tare_key) = xml.split_once(r#"<key id="3">"#).unwrap();
        assert!(plu_key.contains(r#"name="reference_1">1<"#));
        assert!(plu_key.contains(r#"name="reference_2">501<"#));
        assert!(plu_key.contains(r#"name="plu_number">501<"#));
        assert!(plu_key.contains(r#"<contains><key id="2"/></contains>"#));
        assert!(KEYBOARD_XML.ends_with(tare_key));

        let mut json = serde_json::json!([
            {"operationId": 300, "reference1": 150, "reference2": 500, "pluNumber": "Oferta"},
            {"operationId": 144, "reference1": 150, "reference2": 500, "pluNumber": "500"},
        ]);
        let untouched = json[1].clone();
        assert!(rewrite_keyboard_json_plu_keys(&mut json, &lookup));
        assert_eq!(
            json[0],
            serde_json::json!({"operationId": 300, "reference1": 1, "reference2": 501, "pluNumber": "Oferta"})
        );
        assert_eq!(json[1], untouched);
    }

    #[tokio::test]
    async fn suggestions_never_share_a_destination() {
        let db = Database::connect_in_memory().await.unwrap();
        let app = OpenScaleApp::new(db.clone());
        let repo = PluRepository::new(db.pool().clone());
        for at in [key(0, 100), key(110, 100)] {
            repo.upsert(&test_plu(app.store_id, at, "X")).await.unwrap();
        }
        let report = diagnose_catalog_migration(&db, app.store_id, MigrationDirection::MixedAudit)
            .await
            .unwrap();
        let targets: Vec<_> = report
            .issues
            .iter()
            .filter_map(|i| i.suggested_target_key)
            .collect();
        assert_eq!(targets.len(), 2);
        assert_ne!(targets[0], targets[1]);
    }

    #[tokio::test]
    async fn diagnose_and_apply_xti_to_mixed_migration_updates_all_related_tables() {
        let tmp_path = std::env::temp_dir().join(format!("openscale_mig_{}.db", new_id()));
        let db = Database::connect(&StorageConfig::new(&tmp_path))
            .await
            .unwrap();
        let app = OpenScaleApp::new(db.clone());
        let store_id = app.store_id;

        // Insert a branch, an incompatible XTi PLU (DID=150, alphanumeric EAN, 35g direct tare),
        // a branch price, a branch PLU assignment, and a keyboard design referencing 150:500.
        let branch_id = new_id();
        BranchRepository::new(db.pool().clone())
            .upsert(&Branch {
                id: branch_id,
                code: "B1".to_string(),
                name: "Sucursal 1".to_string(),
                address: None,
                notes: None,
                catalog_mode: BranchCatalogMode::Selected,
                meta: SyncMetadata::new(store_id),
            })
            .await
            .unwrap();

        let old_key = PluKey::new(150, 500).unwrap();
        let mut plu = Plu {
            id: new_id(),
            key: old_key,
            description: "CARNE XTI".to_string(),
            button_text: Some("Carne".to_string()),
            price_1: MoneyCents(9900),
            price_2: MoneyCents(0),
            price_3: MoneyCents(0),
            product_type: ProductType::ByWeight,
            ean: Some("ABC-500".to_string()),
            sku: Some("SKU-500".to_string()),
            group_id: 120,
            barcode_format_id: 1,
            label_format_id: 110,
            tare_id: None,
            tare_grams: Some(35),
            date_offset_1: 5,
            date_print_control_1: 1,
            date_offset_2: 0,
            date_print_control_2: 0,
            tax_rate_id_1: 0,
            tax_rate_id_2: 0,
            text_areas: vec!["Linea 1".to_string()],
            extended: PluExtended {
                nominal_weight: 25_000,
                ..PluExtended::default()
            },
            delta_hash: String::new(),
            meta: SyncMetadata::new(store_id),
        };
        plu.delta_hash = plu.compute_delta_hash();
        PluRepository::new(db.pool().clone())
            .upsert(&plu)
            .await
            .unwrap();

        let branch_repo = BranchRepository::new(db.pool().clone());
        branch_repo
            .set_plu_keys(branch_id, &[old_key])
            .await
            .unwrap();
        branch_repo
            .upsert_plu_price(&BranchPluPrice {
                branch_id,
                key: old_key,
                price_1: MoneyCents(9500),
                price_2: MoneyCents(0),
                price_3: MoneyCents(0),
                updated_at: Utc::now(),
            })
            .await
            .unwrap();

        KeyboardDesignRepository::new(db.pool().clone())
            .upsert(&KeyboardDesign {
                id: new_id(),
                family: ScaleFamily::AveryBerkelXti,
                branch_id: Some(branch_id),
                menu_id: 1,
                name: "Teclado 1".to_string(),
                capability_id: "xti".to_string(),
                keyboard_type: 60,
                definition_json: r#"{"keyboards":[{"keys":[{"id":1,"operationId":300,"reference1":150,"reference2":500,"pluNumber":"500"}]}]}"#.to_string(),
                raw_xml: Some(KEYBOARD_XML.to_string()),
                source_scale_id: None,
                meta: SyncMetadata::new(store_id),
            })
            .await
            .unwrap();

        let report = diagnose_catalog_migration(&db, store_id, MigrationDirection::XtiToMixed)
            .await
            .unwrap();
        assert_eq!(report.blocking_count, 2); // did_gt_99 + ean_non_numeric
        assert_eq!(report.proposed_tares.len(), 1);
        assert_eq!(report.proposed_tares[0].weight_grams, 35);

        let new_key = PluKey::new(1, 500).unwrap();
        let res = apply_catalog_migration(
            &app,
            &db,
            store_id,
            CatalogMigrationApplyRequest {
                key_remaps: vec![PluKeyRemap {
                    from: old_key,
                    to: new_key,
                }],
                ean_updates: vec![PluEanUpdate {
                    key: old_key,
                    new_ean: Some("2000500000001".to_string()),
                }],
                create_tares: report.proposed_tares.clone(),
                normalize_dpc_4_to_3: false,
                clamp_xs_pfid_over_99: true,
                clamp_xs_group_over_99: true,
                clamp_xs_nwv_over_9999: true,
            },
            None,
            "0.31.4",
        )
        .await
        .unwrap();

        assert_eq!(res.remapped_keys, 1);
        assert_eq!(res.updated_branch_plus, 1);
        assert_eq!(res.updated_branch_prices, 1);
        assert_eq!(res.updated_keyboards, 1);
        assert_eq!(res.created_tares, 1);

        let migrated = PluRepository::new(db.pool().clone())
            .get_by_key(store_id, new_key)
            .await
            .unwrap()
            .expect("migrated PLU exists under new key");
        assert_eq!(migrated.ean.as_deref(), Some("2000500000001"));
        assert_eq!(migrated.tare_id, Some(1));
        assert_eq!(migrated.tare_grams, Some(35));
        assert_eq!(migrated.label_format_id, 0);
        assert_eq!(migrated.group_id, 99);
        assert_eq!(migrated.extended.nominal_weight, 9999);

        let branch_keys = branch_repo.list_plu_keys(branch_id).await.unwrap();
        assert_eq!(branch_keys, vec![new_key]);

        let kb = KeyboardDesignRepository::new(db.pool().clone())
            .list(store_id, None, None)
            .await
            .unwrap();
        assert!(kb[0].definition_json.contains(r#""reference1":1,"#));
        assert!(
            kb[0]
                .raw_xml
                .as_deref()
                .unwrap()
                .contains(r#"name="reference_1">1</property>"#)
        );
        let _ = std::fs::remove_file(&tmp_path);
    }
}
