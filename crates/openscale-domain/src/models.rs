use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::types::{MoneyCents, PluKey, ProductType, ScaleFamily, ScaleStatus, SyncMetadata};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Store {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub timezone: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BranchCatalogMode {
    /// Branch inherits every active PLU in the Master Catalog.
    #[default]
    All,
    /// Branch uses only the subset of PLUs explicitly assigned in `branch_plus`.
    Selected,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Branch {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub address: Option<String>,
    pub notes: Option<String>,
    #[serde(default)]
    pub catalog_mode: BranchCatalogMode,
    pub meta: SyncMetadata,
}

/// Per-branch price override for a PLU. When absent, the branch inherits the Master Catalog price.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BranchPluPrice {
    pub branch_id: Uuid,
    pub key: PluKey,
    pub price_1: MoneyCents,
    pub price_2: MoneyCents,
    pub price_3: MoneyCents,
    pub updated_at: DateTime<Utc>,
}

/// Last known synchronization state (hash + actual synced prices) of a PLU on a specific scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScalePluSyncState {
    pub scale_id: Uuid,
    pub key: PluKey,
    pub delta_hash: String,
    pub synced_price_1: Option<MoneyCents>,
    pub synced_price_2: Option<MoneyCents>,
    pub synced_price_3: Option<MoneyCents>,
    pub synced_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleGroup {
    pub id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Scale {
    pub id: Uuid,
    #[serde(default)]
    pub branch_id: Option<Uuid>,
    #[serde(default)]
    pub department_id: Option<Uuid>,
    pub group_id: Option<Uuid>,
    pub name: String,
    pub family: ScaleFamily,
    pub ip_address: String,
    pub data_port: u16,
    pub service_port: Option<u16>,
    pub serial_number: Option<String>,
    pub model: Option<String>,
    pub firmware_version: Option<String>,
    #[serde(default)]
    pub protocol_version: Option<String>,
    pub mac_address: Option<String>,
    pub status: ScaleStatus,
    pub last_seen_at: Option<DateTime<Utc>>,
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Department {
    pub id: Uuid,
    pub did: u32,
    pub name: String,
    pub meta: SyncMetadata,
}

fn default_operator_logged_on() -> bool {
    true
}

/// Operator slot (`1..=99`) scoped to a branch (`sucursal`).
///
/// On Avery Berkel XS scales, `payroll_number` is written as the scale's operator name,
/// while `name` is an administrative field stored only in OpenScale.
/// `pin` (0..=7 ASCII digits), `security_level` (`0..=9`), `training_mode`
/// (`false` = Venta normal, `true` = Aprendizaje), and `logged_on`
/// (`true` = Entra en sistema, `false` = Abandona sistema) map directly to the
/// 32-byte XS `OPERATORS` (`CMD = 60`, `CVN = 11`) record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BranchOperator {
    pub id: Uuid,
    pub branch_id: Uuid,
    pub operator_id: u8,
    pub payroll_number: String,
    pub name: String,
    #[serde(default)]
    pub pin: String,
    #[serde(default)]
    pub security_level: u8,
    #[serde(default)]
    pub training_mode: bool,
    #[serde(default = "default_operator_logged_on")]
    pub logged_on: bool,
    /// Optional MXBusiness keyboard type (`54` = XS 58-key standard, `55` = XS TK 104-key).
    #[serde(default)]
    pub key_keyboard_type: Option<u8>,
    /// Optional 1-based physical key position (`1..=58` for XS standard, `1..=104` for XS TK).
    #[serde(default)]
    pub key_position: Option<u16>,
    /// Optional explicit XTi operator role ID (`ORID` in `ORL` table). When `None`,
    /// `openscale-driver-xti` maps `security_level` (`0->1`, `1->2`, `2..3->3`).
    #[serde(default)]
    pub xti_role_id: Option<u32>,
    pub meta: SyncMetadata,
}

/// Wire-level operator record exchanged directly with a physical scale.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleOperatorRecord {
    pub operator_id: u8,
    pub scale_name: String,
    #[serde(default)]
    pub pin: String,
    #[serde(default)]
    pub security_level: u8,
    #[serde(default)]
    pub training_mode: bool,
    #[serde(default = "default_operator_logged_on")]
    pub logged_on: bool,
}

fn default_true() -> bool {
    true
}

fn default_one_u8() -> u8 {
    1
}

fn default_pfidnl() -> u8 {
    100
}

/// Extended MXBusiness-compatible PLU attributes covering Barcoding, Media, Pricing,
/// Traceability, Weighing/Quantity, Label Text, Nutrition, and Promotions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluExtended {
    // Principal (Main)
    /// `IVID` — Information Voucher ID (`0..=99`).
    #[serde(default)]
    pub info_voucher_id: u8,

    // Código de barras (Barcoding)
    /// `BPC` — Barcode enabled (`true` = `BPC=0` on wire, `false` = `BPC=1` disabled).
    #[serde(default = "default_true")]
    pub barcode_enabled: bool,
    /// `SOPLU` — Sales-only item (`false` = normal, `true` = sales only).
    #[serde(default)]
    pub sales_only: bool,

    // Medio (Media)
    /// `MEID1` — Label image / media ID (`0..=99`).
    #[serde(default)]
    pub logo_media_id: u8,
    /// `PLULC` — Logo enabled.
    #[serde(default)]
    pub logo_enabled: bool,
    /// `PLULT` — Logo type (`0` = safe handling logo, `1` = logo by `MEID1`).
    #[serde(default)]
    pub logo_type: u8,
    /// `PLULPM` — Logo promotion mode (`0` = print always, `1` = only when promo active).
    #[serde(default)]
    pub logo_promo_mode: u8,

    // Fijación de precio (Pricing)
    /// `PMD` — Price base divider (`1` = per kg/lb/unit, `4` = per 1/4 lb, `10` = per 100g).
    #[serde(default = "default_one_u8")]
    pub price_base: u8,
    /// `PMN` — Number of items / price modifier multiplier (`1..=99`).
    #[serde(default = "default_one_u8")]
    pub item_count: u8,
    /// `SPT` — Open PLU (`false` = closed, `true` = open / manual price).
    #[serde(default)]
    pub open_plu: bool,
    /// `CP` — Cost price in cents (administrative).
    #[serde(default)]
    pub cost_price: MoneyCents,
    /// `MARG` — Margin in basis points (`2500` = 25.00%, administrative).
    #[serde(default)]
    pub margin_basis_points: i32,

    // Trazabilidad (Traceability)
    /// `TPLU` — Traceable item.
    #[serde(default)]
    pub traceable: bool,
    /// `TLKP` — Traceability linked item / retained lot.
    #[serde(default)]
    pub trace_linked: bool,
    /// `TSID` — Traceability scheme ID (`1..=9`).
    #[serde(default = "default_one_u8")]
    pub trace_scheme_id: u8,
    /// `NITM` — Traceability mode (`0` = interactive, `1` = non-interactive).
    #[serde(default)]
    pub trace_mode: u8,
    /// `GTIN` — Global Trade Item Number (up to 14 digits).
    #[serde(default)]
    pub gtin: Option<String>,

    // Cantidad (Weighing)
    /// `NWV` — Nominal weight value (`0..=9999` g).
    #[serde(default)]
    pub nominal_weight: u16,
    /// `NV` — Nominal volume (`0..=65000` ml).
    #[serde(default)]
    pub nominal_volume: u16,
    /// `PTV` — Proportional tare value (`0..=9999`, hundredths of %).
    #[serde(default)]
    pub proportional_tare: u16,
    /// `CTTY` — Container tare type (`0` = reference).
    #[serde(default)]
    pub container_tare_type: u8,

    // Texto de etiquetas (Label Text)
    /// `STRID1` — Sales message ID 1 (`0..=99`).
    #[serde(default)]
    pub message_id_1: u8,
    /// `STRID2` — Sales message ID 2 (`0..=99`).
    #[serde(default)]
    pub message_id_2: u8,

    // Nutrición (Nutrition)
    /// `LFTC` — Print format type control (`0` = normal `PFID`, `1..=4` = nutri formats 100..103).
    #[serde(default)]
    pub label_format_type_control: u8,
    /// `PFIDNL` — Nutritional label print format ID (`0..=103`, default `100`).
    #[serde(default = "default_pfidnl")]
    pub nutritional_label_format_id: u8,

    // Promociones (Promotions)
    /// `PC` — Promotion enabled.
    #[serde(default)]
    pub promo_enabled: bool,
    /// `PRT` — Promotion type (`0`, `2`, `3`, `5`, `6`, `7`, `8`, `11`).
    #[serde(default)]
    pub promo_type: u8,
    /// `PLUDT` — Discount type (`1` = percentage, `2` = monetary amount).
    #[serde(default = "default_one_u8")]
    pub promo_discount_type: u8,
    /// `DPT1` — Discount percentage in basis points (`0..=9999`).
    #[serde(default)]
    pub promo_discount_percent: u16,
    /// `DAMO1` — Discount amount in cents.
    #[serde(default)]
    pub promo_discount_amount: MoneyCents,
    /// `PB1` — Retail price break 1 in cents.
    #[serde(default)]
    pub promo_break_price_1: MoneyCents,
    /// `PB2` — Retail price break 2 in cents.
    #[serde(default)]
    pub promo_break_price_2: MoneyCents,
    /// `WBQ1` — Weight break quantity 1 (grams).
    #[serde(default)]
    pub promo_weight_break_1: u32,
    /// `WBQ2` — Weight break quantity 2 (grams).
    #[serde(default)]
    pub promo_weight_break_2: u32,
    /// `IBQ1` — Item break quantity 1 (`0..=999`).
    #[serde(default)]
    pub promo_item_break_1: u16,
    /// `IBQ2` — Item break quantity 2 (`0..=999`).
    #[serde(default)]
    pub promo_item_break_2: u16,
    /// `IF1` — Items free (`0..=999999`).
    #[serde(default)]
    pub promo_items_free: u32,
    /// `WF1` — Weight free (`0..=999999` g).
    #[serde(default)]
    pub promo_weight_free: u32,
    /// `PVID` — Promotion voucher ID (`0..=99`).
    #[serde(default)]
    pub promo_voucher_id: u8,
    /// `VCA` — Voucher amount in cents.
    #[serde(default)]
    pub promo_voucher_amount: MoneyCents,
    /// `TPID` — Time period ID (`0..=99`).
    #[serde(default)]
    pub promo_time_period_id: u8,
    /// `STRIDPM` — Promotion message ID (`0..=99`).
    #[serde(default)]
    pub promo_message_id: u8,
    /// `PPM` — Print promotion message (`0` = always, `1` = only when savings > 0).
    #[serde(default)]
    pub promo_print_message: u8,
    /// `IPQL` — Item promotion quantity limit.
    #[serde(default)]
    pub promo_item_qty_limit: u32,
    /// `WPQL` — Weight promotion quantity limit (grams).
    #[serde(default)]
    pub promo_weight_qty_limit: u32,
    /// `PRTL` — Promotion transaction limit.
    #[serde(default)]
    pub promo_tx_limit: u32,
}

impl Default for PluExtended {
    fn default() -> Self {
        Self {
            info_voucher_id: 0,
            barcode_enabled: true,
            sales_only: false,
            logo_media_id: 0,
            logo_enabled: false,
            logo_type: 0,
            logo_promo_mode: 0,
            price_base: 1,
            item_count: 1,
            open_plu: false,
            cost_price: MoneyCents(0),
            margin_basis_points: 0,
            traceable: false,
            trace_linked: false,
            trace_scheme_id: 1,
            trace_mode: 0,
            gtin: None,
            nominal_weight: 0,
            nominal_volume: 0,
            proportional_tare: 0,
            container_tare_type: 0,
            message_id_1: 0,
            message_id_2: 0,
            label_format_type_control: 0,
            nutritional_label_format_id: 100,
            promo_enabled: false,
            promo_type: 0,
            promo_discount_type: 1,
            promo_discount_percent: 0,
            promo_discount_amount: MoneyCents(0),
            promo_break_price_1: MoneyCents(0),
            promo_break_price_2: MoneyCents(0),
            promo_weight_break_1: 0,
            promo_weight_break_2: 0,
            promo_item_break_1: 0,
            promo_item_break_2: 0,
            promo_items_free: 0,
            promo_weight_free: 0,
            promo_voucher_id: 0,
            promo_voucher_amount: MoneyCents(0),
            promo_time_period_id: 0,
            promo_message_id: 0,
            promo_print_message: 0,
            promo_item_qty_limit: 0,
            promo_weight_qty_limit: 0,
            promo_tx_limit: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Plu {
    pub id: Uuid,
    pub key: PluKey,
    pub description: String,
    pub button_text: Option<String>,
    pub price_1: MoneyCents,
    pub price_2: MoneyCents,
    pub price_3: MoneyCents,
    pub product_type: ProductType,
    pub ean: Option<String>,
    pub sku: Option<String>,
    pub group_id: u32,
    pub barcode_format_id: u16,
    pub label_format_id: u16,
    pub tare_id: Option<u16>,
    pub tare_grams: Option<u32>,
    pub date_offset_1: u16,
    pub date_print_control_1: u8,
    pub date_offset_2: u16,
    pub date_print_control_2: u8,
    pub tax_rate_id_1: u8,
    pub tax_rate_id_2: u8,
    pub text_areas: Vec<String>,
    #[serde(default)]
    pub extended: PluExtended,
    pub delta_hash: String,
    pub meta: SyncMetadata,
}

impl Plu {
    /// Computes a deterministic SHA-256 hex digest of all sync-relevant PLU fields.
    pub fn compute_delta_hash(&self) -> String {
        let mut hasher = Sha256::new();
        hasher.update(self.key.did.to_be_bytes());
        hasher.update(self.key.plu.to_be_bytes());
        hasher.update(self.description.as_bytes());
        hasher.update([0u8]);
        if let Some(ref btn) = self.button_text {
            hasher.update(btn.as_bytes());
        }
        hasher.update([0u8]);
        hasher.update(self.price_1.0.to_be_bytes());
        hasher.update(self.price_2.0.to_be_bytes());
        hasher.update(self.price_3.0.to_be_bytes());
        hasher.update(format!("{:?}", self.product_type).as_bytes());
        hasher.update([0u8]);
        if let Some(ref ean) = self.ean {
            hasher.update(ean.as_bytes());
        }
        hasher.update([0u8]);
        if let Some(ref sku) = self.sku {
            hasher.update(sku.as_bytes());
        }
        hasher.update([0u8]);
        hasher.update(self.group_id.to_be_bytes());
        hasher.update(self.barcode_format_id.to_be_bytes());
        hasher.update(self.label_format_id.to_be_bytes());
        hasher.update(self.tare_id.unwrap_or(0).to_be_bytes());
        hasher.update(self.tare_grams.unwrap_or(0).to_be_bytes());
        hasher.update(self.date_offset_1.to_be_bytes());
        hasher.update([self.date_print_control_1]);
        hasher.update(self.date_offset_2.to_be_bytes());
        hasher.update([self.date_print_control_2]);
        hasher.update([self.tax_rate_id_1, self.tax_rate_id_2]);
        for area in &self.text_areas {
            hasher.update(area.as_bytes());
            hasher.update([0u8]);
        }
        let ext = &self.extended;
        hasher.update([
            ext.info_voucher_id,
            u8::from(ext.barcode_enabled),
            u8::from(ext.sales_only),
            ext.logo_media_id,
            u8::from(ext.logo_enabled),
            ext.logo_type,
            ext.logo_promo_mode,
            ext.price_base,
            ext.item_count,
            u8::from(ext.open_plu),
            u8::from(ext.traceable),
            u8::from(ext.trace_linked),
            ext.trace_scheme_id,
            ext.trace_mode,
            ext.container_tare_type,
            ext.message_id_1,
            ext.message_id_2,
            ext.label_format_type_control,
            ext.nutritional_label_format_id,
            u8::from(ext.promo_enabled),
            ext.promo_type,
            ext.promo_discount_type,
            ext.promo_voucher_id,
            ext.promo_time_period_id,
            ext.promo_message_id,
            ext.promo_print_message,
        ]);
        hasher.update(ext.nominal_weight.to_be_bytes());
        hasher.update(ext.nominal_volume.to_be_bytes());
        hasher.update(ext.proportional_tare.to_be_bytes());
        hasher.update(ext.promo_discount_percent.to_be_bytes());
        hasher.update(ext.promo_discount_amount.0.to_be_bytes());
        hasher.update(ext.promo_break_price_1.0.to_be_bytes());
        hasher.update(ext.promo_break_price_2.0.to_be_bytes());
        hasher.update(ext.promo_weight_break_1.to_be_bytes());
        hasher.update(ext.promo_weight_break_2.to_be_bytes());
        hasher.update(ext.promo_item_break_1.to_be_bytes());
        hasher.update(ext.promo_item_break_2.to_be_bytes());
        hasher.update(ext.promo_items_free.to_be_bytes());
        hasher.update(ext.promo_weight_free.to_be_bytes());
        hasher.update(ext.promo_voucher_amount.0.to_be_bytes());
        hasher.update(ext.promo_item_qty_limit.to_be_bytes());
        hasher.update(ext.promo_weight_qty_limit.to_be_bytes());
        hasher.update(ext.promo_tx_limit.to_be_bytes());
        if let Some(ref gtin) = ext.gtin {
            hasher.update(gtin.as_bytes());
        }
        hasher.update([0u8]);
        let digest = hasher.finalize();
        let mut hex = String::with_capacity(digest.len() * 2);
        for byte in digest {
            use std::fmt::Write;
            let _ = write!(&mut hex, "{byte:02x}");
        }
        hex
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tare {
    pub id: Uuid,
    pub cid: u16,
    pub name: String,
    pub weight_grams: u32,
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaxRate {
    pub id: Uuid,
    pub tax_id: u8,
    pub name: String,
    pub rate_basis_points: u32,
    pub meta: SyncMetadata,
}

fn default_stored_text_category() -> u16 {
    1
}

fn default_xs_family() -> ScaleFamily {
    ScaleFamily::AveryBerkelXs
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredText {
    pub id: Uuid,
    #[serde(default = "default_stored_text_category")]
    pub category_id: u16,
    pub text_id: u32,
    pub title: String,
    pub content: String,
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaAsset {
    pub id: Uuid,
    pub media_id: u32,
    pub name: String,
    pub mime_type: String,
    pub data: Vec<u8>,
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BarcodeFormat {
    pub id: Uuid,
    #[serde(default = "default_xs_family")]
    pub family: ScaleFamily,
    pub bid: u16,
    pub name: String,
    pub definition_json: String,
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LabelFormat {
    pub id: Uuid,
    #[serde(default = "default_xs_family")]
    pub family: ScaleFamily,
    pub pfid: u16,
    pub name: String,
    pub width_tenths_mm: u16,
    pub height_tenths_mm: u16,
    pub definition_json: String,
    pub raw_binary: Option<Vec<u8>>,
    #[serde(default)]
    pub raw_xml: Option<String>,
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SalesSnapshot {
    pub id: Uuid,
    pub scale_id: Uuid,
    pub period: u8,
    pub captured_at: DateTime<Utc>,
    pub payload_json: String,
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncJobStatus {
    Pending,
    Running,
    Completed,
    PartialFailure,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncJob {
    pub id: Uuid,
    pub store_id: Uuid,
    pub mode: String,
    pub status: SyncJobStatus,
    pub total_items: i64,
    pub processed_items: i64,
    pub failed_items: i64,
    pub started_at: Option<DateTime<Utc>>,
    pub finished_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncJobItem {
    pub id: Uuid,
    pub job_id: Uuid,
    pub scale_id: Uuid,
    pub entity_type: String,
    pub entity_key: String,
    pub action: String,
    pub status: String,
    pub error_message: Option<String>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditLog {
    pub id: Uuid,
    pub store_id: Uuid,
    pub actor_id: Option<Uuid>,
    pub actor_name: String,
    pub action: String,
    pub target_type: String,
    pub target_id: Option<String>,
    pub details_json: Option<String>,
    pub created_at: DateTime<Utc>,
}

/// A single key assignment to program on a scale keyboard (`KEY:WRITE` / `CMD 68` on XS).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyboardKeyProgram {
    /// Keyboard / menu ID (`1..=999999`). For physical XS keyboards (`KTY 54/55`), wire `KID = 1`.
    pub keyboard_id: u32,
    /// MXBusiness keyboard type (`54` = XS 58-key, `55` = XS TK 104-key, `16`/`17` = dynamic).
    pub keyboard_type: u8,
    /// 1-based logical key position on the overlay.
    pub key_position: u16,
    /// MXBusiness operation ID (`0` = unassigned, `300` = PLU, `301`/`316` = Dept, `302` = Op,
    /// `303` = Tare, `144` = Proportional Tare, `209` = Discount, `146` = Payment, `500` = Sub-menu).
    pub operation_id: u16,
    /// Optional Avery Berkel XS simple-key wire code (from `xskeyp8000.def` / `xskeyp9100.def`).
    #[serde(default)]
    pub xs_scale_code: Option<u8>,
    /// Primary reference (Department ID, Operator ID, Tare ID, Discount ID, Payment ID, Sub-menu ID).
    #[serde(default)]
    pub reference1: u32,
    /// Secondary reference (PLU number for operation 300).
    #[serde(default)]
    pub reference2: u64,
    /// Key status (`true` = active, `false` = inactive/cleared).
    #[serde(default = "default_true")]
    pub active: bool,
}

/// Wire-ready keyboard design payload supporting both XS (`CMD 68` key-by-key) and XTi (`DKYB:WRITE` XML).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyboardDeployPayload {
    pub design_id: String,
    pub design_name: String,
    pub menu_id: u32,
    pub keyboard_type: u8,
    pub keys: Vec<KeyboardKeyProgram>,
    pub xml: String,
}

/// Target selection scope for sending a keyboard design to scales.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum KeyboardDeployTarget {
    Branch {
        branch_id: Uuid,
    },
    Department {
        department_id: Uuid,
    },
    BranchDepartment {
        branch_id: Uuid,
        department_id: Uuid,
    },
    Individual {
        scale_ids: Vec<Uuid>,
    },
}

/// Per-scale result of deploying a keyboard design.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyboardScaleDeployResult {
    pub scale_id: Uuid,
    pub scale_name: String,
    pub scale_family: ScaleFamily,
    pub keys_sent: usize,
    pub keys_failed: usize,
    pub success: bool,
    pub error: Option<String>,
    pub aborted_offline: bool,
}

/// Aggregated report returned after deploying a keyboard design to a set of scales.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyboardDeployReport {
    pub design_id: String,
    pub design_name: String,
    pub target: KeyboardDeployTarget,
    pub total_scales: usize,
    pub succeeded_scales: usize,
    pub failed_scales: usize,
    pub results: Vec<KeyboardScaleDeployResult>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::new_id;

    #[test]
    fn plu_delta_hash_is_deterministic_and_sensitive_to_price() {
        let store_id = new_id();
        let mut plu = Plu {
            id: new_id(),
            key: PluKey::new(1, 100).unwrap(),
            description: "POLLO FRESCO".to_string(),
            button_text: None,
            price_1: MoneyCents(4500),
            price_2: MoneyCents(0),
            price_3: MoneyCents(0),
            product_type: ProductType::ByWeight,
            ean: Some("2000100000000".to_string()),
            sku: None,
            group_id: 0,
            barcode_format_id: 1,
            label_format_id: 1,
            tare_id: Some(0),
            tare_grams: None,
            date_offset_1: 7,
            date_print_control_1: 1,
            date_offset_2: 0,
            date_print_control_2: 0,
            tax_rate_id_1: 0,
            tax_rate_id_2: 0,
            text_areas: vec!["Mantener refrigerado".to_string()],
            extended: PluExtended::default(),
            delta_hash: String::new(),
            meta: SyncMetadata::new(store_id),
        };

        let h1 = plu.compute_delta_hash();
        let h2 = plu.compute_delta_hash();
        assert_eq!(h1, h2);
        assert_eq!(h1.len(), 64);

        plu.price_1 = MoneyCents(4600);
        let h3 = plu.compute_delta_hash();
        assert_ne!(h1, h3);
    }
}
