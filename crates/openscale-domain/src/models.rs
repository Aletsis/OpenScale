//! Entidades persistentes y objetos de transporte del catálogo, las básculas y la sincronización.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::types::{MoneyCents, PluKey, ProductType, ScaleFamily, ScaleStatus, SyncMetadata};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Tienda o sucursal comercial principal administrada por OpenScale.
pub struct Store {
    /// Identificador único de la tienda.
    pub id: Uuid,
    /// Código corto usado en operaciones e identificaciones externas.
    pub code: String,
    /// Nombre visible de la tienda.
    pub name: String,
    /// Zona horaria IANA utilizada para fechas y reportes.
    pub timezone: String,
    /// Fecha de creación.
    pub created_at: DateTime<Utc>,
    /// Fecha de la última modificación.
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BranchCatalogMode {
    /// La sucursal hereda todos los PLUs activos del catálogo maestro.
    #[default]
    All,
    /// La sucursal usa solamente los PLUs asignados explícitamente.
    Selected,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Sucursal física dentro de una tienda.
pub struct Branch {
    /// Identificador único de la sucursal.
    pub id: Uuid,
    /// Código externo de la sucursal.
    pub code: String,
    /// Nombre visible.
    pub name: String,
    /// Dirección opcional.
    pub address: Option<String>,
    /// Notas administrativas opcionales.
    pub notes: Option<String>,
    /// Define si el catálogo se hereda completo o por selección.
    #[serde(default)]
    pub catalog_mode: BranchCatalogMode,
    /// Metadatos multitienda y de sincronización.
    pub meta: SyncMetadata,
}

/// Excepción de precio por sucursal para un PLU; si no existe, se hereda el precio del catálogo maestro.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BranchPluPrice {
    /// Sucursal propietaria de la excepción de precio.
    pub branch_id: Uuid,
    /// Producto al que aplica el precio.
    pub key: PluKey,
    /// Precio principal específico de la sucursal.
    pub price_1: MoneyCents,
    /// Segundo precio específico de la sucursal.
    pub price_2: MoneyCents,
    /// Tercer precio específico de la sucursal.
    pub price_3: MoneyCents,
    /// Última modificación del precio.
    pub updated_at: DateTime<Utc>,
}

/// Último estado conocido de sincronización de un PLU en una báscula, incluyendo hash y precios reales.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScalePluSyncState {
    /// Báscula a la que pertenecen los datos sincronizados.
    pub scale_id: Uuid,
    /// Producto sincronizado.
    pub key: PluKey,
    /// Hash utilizado para detectar cambios pendientes.
    pub delta_hash: String,
    /// Precio principal observado en la báscula.
    pub synced_price_1: Option<MoneyCents>,
    /// Segundo precio observado en la báscula.
    pub synced_price_2: Option<MoneyCents>,
    /// Tercer precio observado en la báscula.
    pub synced_price_3: Option<MoneyCents>,
    /// Momento de la última sincronización confirmada.
    pub synced_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Grupo lógico para organizar básculas.
pub struct ScaleGroup {
    /// Identificador único del grupo.
    pub id: Uuid,
    /// Nombre visible del grupo.
    pub name: String,
    /// Descripción opcional.
    pub description: Option<String>,
    /// Metadatos de sincronización.
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Báscula física registrada en OpenScale.
pub struct Scale {
    /// Identificador único de la báscula.
    pub id: Uuid,
    /// Sucursal asignada, si existe.
    #[serde(default)]
    pub branch_id: Option<Uuid>,
    /// Departamento asignado para operaciones específicas, si existe.
    #[serde(default)]
    pub department_id: Option<Uuid>,
    /// Grupo organizativo opcional.
    pub group_id: Option<Uuid>,
    /// Nombre visible.
    pub name: String,
    /// Familia de protocolo utilizada.
    pub family: ScaleFamily,
    /// Dirección IP de comunicación.
    pub ip_address: String,
    /// Puerto principal de datos.
    pub data_port: u16,
    /// Puerto opcional de servicio.
    pub service_port: Option<u16>,
    /// Número de serie informado por la báscula.
    pub serial_number: Option<String>,
    /// Modelo comercial.
    pub model: Option<String>,
    /// Versión de firmware.
    pub firmware_version: Option<String>,
    /// Versión exacta del protocolo, si fue detectada.
    #[serde(default)]
    pub protocol_version: Option<String>,
    /// Dirección MAC opcional.
    pub mac_address: Option<String>,
    /// Estado actual de conectividad.
    pub status: ScaleStatus,
    /// Última vez que la báscula respondió.
    pub last_seen_at: Option<DateTime<Utc>>,
    /// Metadatos multitienda y de sincronización.
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Departamento comercial identificado por su número de báscula y su UUID interno.
pub struct Department {
    /// Identificador persistido en OpenScale.
    pub id: Uuid,
    /// Número DID enviado a las básculas.
    pub did: u32,
    /// Nombre visible del departamento.
    pub name: String,
    /// Identificador de medio/icono (`MEID`) usado en básculas XTi (ignorado por XS).
    #[serde(default)]
    pub media_id: Option<String>,
    /// Metadatos de sincronización.
    pub meta: SyncMetadata,
}

fn default_operator_logged_on() -> bool {
    true
}

/// Operador ubicado en una posición (`1..=99`) dentro de una sucursal.
///
/// En básculas XS, `payroll_number` se escribe como nombre del operador; `name` es
/// administrativo y solo existe en OpenScale. `pin`, `security_level`, `training_mode`
/// y `logged_on` se corresponden con el registro XS `OPERATORS` (`CMD = 60`, `CVN = 11`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BranchOperator {
    /// Identificador persistido del registro.
    pub id: Uuid,
    /// Sucursal a la que pertenece el operador.
    pub branch_id: Uuid,
    /// Posición o número del operador en la báscula (`1..=99`).
    pub operator_id: u8,
    /// Número de nómina o nombre de operador escrito en una báscula XS.
    pub payroll_number: String,
    /// Nombre administrativo mostrado en OpenScale.
    pub name: String,
    /// PIN de hasta siete dígitos usado por XS.
    #[serde(default)]
    pub pin: String,
    /// Nivel de seguridad administrativo (`0..=9`).
    #[serde(default)]
    pub security_level: u8,
    /// Indica si opera en modo aprendizaje.
    #[serde(default)]
    pub training_mode: bool,
    /// Indica si el operador está marcado como conectado.
    #[serde(default = "default_operator_logged_on")]
    pub logged_on: bool,
    /// Tipo opcional de teclado MXBusiness (`54` = XS 58 teclas, `55` = XS TK 104 teclas).
    #[serde(default)]
    pub key_keyboard_type: Option<u8>,
    /// Posición física opcional iniciada en uno (`1..=58` estándar, `1..=104` TK).
    #[serde(default)]
    pub key_position: Option<u16>,
    /// Rol explícito opcional de operador XTi (`ORID` en tabla `ORL`). Si es `None`,
    /// el controlador asigna el rol a partir de `security_level`.
    #[serde(default)]
    pub xti_role_id: Option<u32>,
    pub meta: SyncMetadata,
}

/// Registro de operador enviado directamente al nivel de comunicación de una báscula.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleOperatorRecord {
    /// Número del operador dentro de la báscula.
    pub operator_id: u8,
    /// Nombre que se escribe directamente en el registro de la báscula.
    pub scale_name: String,
    /// PIN configurado en la báscula.
    #[serde(default)]
    pub pin: String,
    /// Nivel de seguridad enviado al dispositivo.
    #[serde(default)]
    pub security_level: u8,
    /// Activa o desactiva el modo aprendizaje.
    #[serde(default)]
    pub training_mode: bool,
    /// Indica si el operador entra o abandona el sistema.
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

fn default_osm() -> u8 {
    34
}

/// Atributos extendidos de PLU compatibles con MXBusiness: códigos de barras, medios,
/// precios, trazabilidad, cantidades, textos de etiqueta, nutrición y promociones.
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
    /// `NWV` — Nominal weight value (`0..=9999` g on XS, `0..=999999` g on XTi).
    #[serde(default)]
    pub nominal_weight: u32,
    /// `NWID` — XTi Nominal weight ID (`0..=99`).
    #[serde(default)]
    pub nominal_weight_id: u8,
    /// `NV` — Nominal volume (`0..=65000` ml).
    #[serde(default)]
    pub nominal_volume: u16,
    /// `PTV` — Proportional tare value (`0..=9999`, hundredths of %; XS only).
    #[serde(default)]
    pub proportional_tare: u16,
    /// `CTTY` — Container tare type (`0` = reference).
    #[serde(default)]
    pub container_tare_type: u8,
    /// `FT` — XTi Forced tare (`0..=2` on XTi 5.1, `0..=4` on XTi 5.3).
    #[serde(default)]
    pub forced_tare: u8,
    /// `OSM` — XTi Override sales mode (`0`, `25`, `33`, `34`; default `34`).
    #[serde(default = "default_osm")]
    pub override_sales_mode: u8,

    // Fechas extra (XTi)
    /// `DO3` — XTi third date offset (`0..=999` days).
    #[serde(default)]
    pub date_offset_3: u16,
    /// `DPC3` — XTi third date print control (`0..=3`).
    #[serde(default)]
    pub date_print_control_3: u8,

    // Texto de etiquetas (Label Text)
    /// `STRID1` — Sales message ID 1 (`0..=99` on XS, `0..=999999` on XTi).
    #[serde(default)]
    pub message_id_1: u32,
    /// `STRID2` — Sales message ID 2 (`0..=99` on XS, `0..=999999` on XTi).
    #[serde(default)]
    pub message_id_2: u32,
    /// `STRID3..=STRID10` — Extra XTi sales message IDs (up to 8 slots, `0..=999999`).
    #[serde(default)]
    pub extra_message_ids: Vec<u32>,
    /// `STTID1..=STTID10` — XTi message category IDs (up to 10 slots, `1..=9999`, default `14`).
    #[serde(default)]
    pub message_category_ids: Vec<u16>,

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
            nominal_weight_id: 0,
            nominal_volume: 0,
            proportional_tare: 0,
            container_tare_type: 0,
            forced_tare: 0,
            override_sales_mode: 34,
            date_offset_3: 0,
            date_print_control_3: 0,
            message_id_1: 0,
            message_id_2: 0,
            extra_message_ids: Vec::new(),
            message_category_ids: Vec::new(),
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
    /// Identificador persistido del PLU.
    pub id: Uuid,
    /// Clave compuesta DID + número de PLU.
    pub key: PluKey,
    /// Descripción comercial principal.
    pub description: String,
    /// Texto opcional mostrado en botones.
    pub button_text: Option<String>,
    /// Precio principal en centavos.
    pub price_1: MoneyCents,
    /// Segundo precio configurable.
    pub price_2: MoneyCents,
    /// Tercer precio configurable.
    pub price_3: MoneyCents,
    /// Forma de venta o pesaje del producto.
    pub product_type: ProductType,
    /// Código EAN opcional.
    pub ean: Option<String>,
    /// Código SKU opcional.
    pub sku: Option<String>,
    /// Identificador numérico del grupo.
    pub group_id: u32,
    /// Identificador del formato de código de barras.
    pub barcode_format_id: u16,
    /// Identificador del formato de etiqueta.
    pub label_format_id: u16,
    /// Identificador opcional de tara por referencia.
    pub tare_id: Option<u16>,
    /// Tara directa opcional expresada en gramos.
    pub tare_grams: Option<u32>,
    /// Desplazamiento de la primera fecha impresa.
    pub date_offset_1: u16,
    /// Control de impresión de la primera fecha.
    pub date_print_control_1: u8,
    /// Desplazamiento de la segunda fecha impresa.
    pub date_offset_2: u16,
    /// Control de impresión de la segunda fecha.
    pub date_print_control_2: u8,
    /// Primer identificador de impuesto.
    pub tax_rate_id_1: u8,
    /// Segundo identificador de impuesto.
    pub tax_rate_id_2: u8,
    /// Textos asociados a las áreas de etiqueta.
    pub text_areas: Vec<String>,
    /// Atributos extendidos compatibles con MXBusiness y las básculas.
    #[serde(default)]
    pub extended: PluExtended,
    /// Hash determinista usado para detectar cambios de sincronización.
    pub delta_hash: String,
    /// Metadatos multitienda y de sincronización.
    pub meta: SyncMetadata,
}

impl Plu {
    /// Calcula un hash SHA-256 hexagonal determinista de todos los campos relevantes para sincronización.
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
            ext.nominal_weight_id,
            ext.forced_tare,
            ext.override_sales_mode,
            ext.date_print_control_3,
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
        hasher.update(ext.date_offset_3.to_be_bytes());
        hasher.update(ext.message_id_1.to_be_bytes());
        hasher.update(ext.message_id_2.to_be_bytes());
        hasher.update((ext.extra_message_ids.len() as u32).to_be_bytes());
        for &id in &ext.extra_message_ids {
            hasher.update(id.to_be_bytes());
        }
        hasher.update((ext.message_category_ids.len() as u32).to_be_bytes());
        for &cat in &ext.message_category_ids {
            hasher.update(cat.to_be_bytes());
        }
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
    /// Identificador persistido de la tara.
    pub id: Uuid,
    /// Identificador CID utilizado por básculas XS.
    pub cid: u16,
    /// Nombre visible.
    pub name: String,
    /// Peso de la tara en gramos.
    pub weight_grams: u32,
    /// Metadatos de sincronización.
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Tipo o porcentaje fiscal aplicado a un producto.
pub struct TaxRate {
    /// Identificador persistido del registro.
    pub id: Uuid,
    /// Identificador numérico TAX enviado a las básculas.
    pub tax_id: u8,
    /// Nombre visible.
    pub name: String,
    /// Porcentaje fiscal expresado en puntos base.
    pub rate_basis_points: u32,
    /// Metadatos de sincronización.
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
    /// Identificador persistido del texto.
    pub id: Uuid,
    /// Categoría del texto almacenado.
    #[serde(default = "default_stored_text_category")]
    pub category_id: u16,
    /// Identificador numérico STR enviado a las básculas.
    pub text_id: u32,
    /// Nombre administrativo del texto.
    pub title: String,
    /// Contenido visible que puede imprimirse o seleccionarse.
    pub content: String,
    /// Metadatos de sincronización.
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Archivo gráfico utilizado por etiquetas y formatos.
pub struct MediaAsset {
    /// Identificador persistido del recurso.
    pub id: Uuid,
    /// Identificador MEID utilizado por las básculas.
    pub media_id: u32,
    /// Nombre descriptivo.
    pub name: String,
    /// Tipo MIME del contenido.
    pub mime_type: String,
    /// Bytes del archivo.
    pub data: Vec<u8>,
    /// Metadatos de sincronización.
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BarcodeFormat {
    /// Identificador persistido del formato.
    pub id: Uuid,
    /// Familia de báscula que consume el formato.
    #[serde(default = "default_xs_family")]
    pub family: ScaleFamily,
    /// Identificador BID enviado a la báscula.
    pub bid: u16,
    /// Nombre visible.
    pub name: String,
    /// Definición estructurada serializada como JSON.
    pub definition_json: String,
    /// Metadatos de sincronización.
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Formato de diseño de etiqueta compatible con una familia de básculas.
pub struct LabelFormat {
    /// Identificador persistido del formato.
    pub id: Uuid,
    /// Familia de báscula que consume el formato.
    #[serde(default = "default_xs_family")]
    pub family: ScaleFamily,
    /// Identificador PFID enviado a la báscula.
    pub pfid: u16,
    /// Nombre visible.
    pub name: String,
    /// Ancho físico expresado en décimas de milímetro.
    pub width_tenths_mm: u16,
    /// Alto físico expresado en décimas de milímetro.
    pub height_tenths_mm: u16,
    /// Definición estructurada serializada como JSON.
    pub definition_json: String,
    /// Contenido binario original opcional.
    pub raw_binary: Option<Vec<u8>>,
    /// Contenido XML original opcional.
    #[serde(default)]
    pub raw_xml: Option<String>,
    /// Metadatos de sincronización.
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Instantánea histórica de ventas asociada a una báscula.
pub struct SalesSnapshot {
    /// Identificador persistido de la instantánea.
    pub id: Uuid,
    /// Báscula de origen.
    pub scale_id: Uuid,
    /// Período de ventas capturado.
    pub period: u8,
    /// Momento de captura.
    pub captured_at: DateTime<Utc>,
    /// Reporte completo serializado como JSON.
    pub payload_json: String,
    /// Metadatos multitienda y de sincronización.
    pub meta: SyncMetadata,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncJobStatus {
    /// El trabajo fue creado y espera ejecución.
    Pending,
    /// La ejecución comenzó.
    Running,
    /// Todos los elementos terminaron correctamente.
    Completed,
    /// Terminó con algunos elementos fallidos.
    PartialFailure,
    /// El trabajo terminó por un error global.
    Failed,
    /// El trabajo fue cancelado antes de finalizar.
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Trabajo agregado que sincroniza uno o varios catálogos con básculas.
pub struct SyncJob {
    /// Identificador persistido del trabajo.
    pub id: Uuid,
    /// Tienda propietaria del trabajo.
    pub store_id: Uuid,
    /// Modo operativo solicitado.
    pub mode: String,
    /// Estado actual agregado.
    pub status: SyncJobStatus,
    /// Número total de elementos a procesar.
    pub total_items: i64,
    /// Número de elementos ya procesados.
    pub processed_items: i64,
    /// Número de elementos fallidos.
    pub failed_items: i64,
    /// Momento en que comenzó la ejecución.
    pub started_at: Option<DateTime<Utc>>,
    /// Momento en que terminó la ejecución.
    pub finished_at: Option<DateTime<Utc>>,
    /// Momento de creación del trabajo.
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Resultado individual asociado a una báscula dentro de un trabajo de sincronización.
pub struct SyncJobItem {
    /// Identificador persistido del elemento.
    pub id: Uuid,
    /// Trabajo al que pertenece.
    pub job_id: Uuid,
    /// Báscula objetivo.
    pub scale_id: Uuid,
    /// Tipo de entidad procesada.
    pub entity_type: String,
    /// Clave única de la entidad.
    pub entity_key: String,
    /// Acción solicitada.
    pub action: String,
    /// Estado actual del elemento.
    pub status: String,
    /// Mensaje opcional de error.
    pub error_message: Option<String>,
    /// Última modificación registrada.
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Registro de auditoría de una acción realizada en OpenScale.
pub struct AuditLog {
    /// Identificador persistido del evento.
    pub id: Uuid,
    /// Tienda en la que ocurrió la acción.
    pub store_id: Uuid,
    /// Usuario actor, si existe.
    pub actor_id: Option<Uuid>,
    /// Nombre o descripción visible del actor.
    pub actor_name: String,
    /// Acción realizada.
    pub action: String,
    /// Tipo de entidad afectada.
    pub target_type: String,
    /// Identificador opcional de la entidad afectada.
    pub target_id: Option<String>,
    /// Detalles adicionales serializados como JSON.
    pub details_json: Option<String>,
    /// Momento exacto del evento.
    pub created_at: DateTime<Utc>,
}

/// Asignación individual que se programa en una tecla de báscula (`KEY:WRITE` o `CMD 68` en XS).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyboardKeyProgram {
    /// Identificador de teclado o menú (`1..=999999`). En teclados XS físicos (`KTY 54/55`) es `KID = 1`.
    pub keyboard_id: u32,
    /// Tipo MXBusiness (`54` = XS 58 teclas, `55` = XS TK 104 teclas, `16`/`17` = dinámico).
    pub keyboard_type: u8,
    /// Posición lógica de la tecla iniciada en uno dentro del diseño.
    pub key_position: u16,
    /// Operación MXBusiness (`0` = sin asignar, `300` = PLU, `301/316` = departamento,
    /// `302` = operador, `303` = tara, `144` = tara proporcional, `209` = descuento,
    /// `146` = pago, `500` = submenú).
    pub operation_id: u16,
    /// Código opcional simple de tecla XS obtenido de `xskeyp8000.def` o `xskeyp9100.def`.
    #[serde(default)]
    pub xs_scale_code: Option<u8>,
    /// Referencia principal: departamento, operador, tara, descuento, pago o submenú.
    #[serde(default)]
    pub reference1: u32,
    /// Referencia secundaria: número de PLU para la operación `300`.
    #[serde(default)]
    pub reference2: u64,
    /// Estado de la tecla (`true` = activa, `false` = inactiva o borrada).
    #[serde(default = "default_true")]
    pub active: bool,
}

/// Diseño listo para enviar a XS (`CMD 68` tecla por tecla) o XTi (`DKYB:WRITE` XML).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyboardDeployPayload {
    /// Identificador estable del diseño.
    pub design_id: String,
    /// Nombre visible del diseño.
    pub design_name: String,
    /// ID lógico del menú o diseño.
    pub menu_id: u32,
    /// Tipo físico de teclado.
    pub keyboard_type: u8,
    /// Lista de asignaciones individuales.
    pub keys: Vec<KeyboardKeyProgram>,
    /// XML preparado para despliegue XTi/XTRA.
    pub xml: String,
}

/// Alcance de selección de básculas al enviar un diseño de teclado.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum KeyboardDeployTarget {
    /// Envía el diseño a todas las básculas de una sucursal.
    Branch { branch_id: Uuid },
    /// Envía el diseño a las básculas asignadas a un departamento.
    Department { department_id: Uuid },
    /// Envía el diseño a la combinación sucursal + departamento.
    BranchDepartment {
        branch_id: Uuid,
        department_id: Uuid,
    },
    /// Envía el diseño únicamente a las básculas indicadas.
    Individual { scale_ids: Vec<Uuid> },
}

/// Resultado del despliegue de un diseño de teclado en una báscula.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyboardScaleDeployResult {
    /// Identificador de la báscula procesada.
    pub scale_id: Uuid,
    /// Nombre visible de la báscula.
    pub scale_name: String,
    /// Familia de protocolo utilizada.
    pub scale_family: ScaleFamily,
    /// Número de teclas escritas correctamente.
    pub keys_sent: usize,
    /// Número de teclas que no pudieron escribirse.
    pub keys_failed: usize,
    /// Indica si el despliegue fue exitoso.
    pub success: bool,
    /// Mensaje opcional de error.
    pub error: Option<String>,
    /// Indica si el proceso se detuvo por encontrar una báscula fuera de línea.
    pub aborted_offline: bool,
}

/// Reporte agregado devuelto después de desplegar un diseño en varias básculas.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyboardDeployReport {
    /// Identificador del diseño desplegado.
    pub design_id: String,
    /// Nombre del diseño desplegado.
    pub design_name: String,
    /// Alcance usado para seleccionar básculas.
    pub target: KeyboardDeployTarget,
    /// Número total de básculas consideradas.
    pub total_scales: usize,
    /// Básculas que completaron el despliegue.
    pub succeeded_scales: usize,
    /// Básculas con errores o fuera de alcance.
    pub failed_scales: usize,
    /// Resultado detallado de cada báscula.
    pub results: Vec<KeyboardScaleDeployResult>,
}

/// Diseño de teclado persistido en OpenScale, segregado por familia de báscula
/// y opcionalmente asociado a una sucursal específica.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyboardDesign {
    /// Identificador único persistido del diseño.
    pub id: Uuid,
    /// Familia de báscula compatible (`AveryBerkelXs` o `AveryBerkelXti`).
    pub family: ScaleFamily,
    /// Sucursal a la que pertenece el diseño (`None` = plantilla global de tienda).
    #[serde(default)]
    pub branch_id: Option<Uuid>,
    /// ID lógico del menú o teclado (`KID`, `1..=999999`).
    pub menu_id: u32,
    /// Nombre visible del diseño.
    pub name: String,
    /// Perfil de capacidad (p. ej. `xs_9100_58key`, `xm_5200_main_screen`).
    pub capability_id: String,
    /// Tipo numérico MXBusiness (`54`=XS 58 teclas, `55`=XS TK, `60..65`=XM/XTi).
    pub keyboard_type: u8,
    /// Definición visual completa serializada como JSON (`KeyboardDesignModel`).
    pub definition_json: String,
    /// XML `<menu>` nativo para básculas XTi/XTRA (`DKYB`), si aplica.
    #[serde(default)]
    pub raw_xml: Option<String>,
    /// Báscula origen desde la que se importó este diseño, si aplica.
    #[serde(default)]
    pub source_scale_id: Option<Uuid>,
    /// Metadatos de tienda, versión y borrado lógico.
    pub meta: SyncMetadata,
}

/// Instantánea cruda de un diseño de teclado leído directamente desde una báscula.
///
/// En XS/M-Series contiene las teclas programadas (`keys`) leídas vía `CMD 119` (`KEY:READONE`).
/// En XTi/XTRA contiene el XML `<menu>` (`raw_xml`) leído vía `DKYB:READ` / `DKYB:READONE`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleKeyboardSnapshot {
    /// Familia de báscula desde la que se leyó el teclado.
    pub family: ScaleFamily,
    /// Identificador lógico del menú o teclado (`KID`).
    pub menu_id: u32,
    /// Nombre reportado por la báscula o extraído del XML.
    pub name: String,
    /// Tipo numérico MXBusiness (`54`=XS 58, `55`=XS TK, `60..65`=XM/XTi).
    pub keyboard_type: u8,
    /// Teclas individuales leídas (poblado principalmente por XS/M-Series).
    #[serde(default)]
    pub keys: Vec<KeyboardKeyProgram>,
    /// XML `<menu>` completo (poblado por XTi/XTRA `DKYB`).
    #[serde(default)]
    pub raw_xml: Option<String>,
    /// Nombre de archivo CLOB opcional reportado por XTi (`CLOBFILE`).
    #[serde(default)]
    pub clob_file: Option<String>,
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
