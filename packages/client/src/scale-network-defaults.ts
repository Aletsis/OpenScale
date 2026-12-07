/**
 * Complete MXBusiness "Valores Predeterminados de Parámetros de Red" (`SYSDEFAULTS_XS SERIES.xml`
 * + `XS Series_8.0.0.0.xml` table `SYS`) catalog, defaults, and wire mapping for Avery Berkel XS / M-Series.
 *
 * Wire commands verified against `MosNetworkParametersP7700` in MXBusiness (`mos.dll`):
 * - `CMD 86 / CVN 7700` (`NETWORK_PARAMETERS`, 21 bytes)
 * - `CMD 71 / CVN 6200` (`AUDIT_CONFIG`, 4 bytes)
 * - `CMD 126 / CVN 7200` (`SCALE_REPORT_HEADER`, 202 bytes)
 */

export type NetworkDefaultTab = "general" | "receipt" | "reporting" | "advanced";

export type NetworkDefaultFieldKind = "bool" | "enum" | "number" | "text";

export interface NetworkDefaultOption {
  value: number;
  label: string;
}

export interface NetworkDefaultGroupSpec {
  id: string;
  label: string;
}

export interface NetworkDefaultTabSpec {
  id: NetworkDefaultTab;
  label: string;
  groups: NetworkDefaultGroupSpec[];
}

export const NETWORK_DEFAULT_TABS: NetworkDefaultTabSpec[] = [
  {
    id: "general",
    label: "General",
    groups: [
      { id: "gen_general", label: "General" },
      { id: "gen_promo", label: "Configuración de promoción" },
      { id: "gen_transactions", label: "Transacciones" },
    ],
  },
  {
    id: "receipt",
    label: "Ticket",
    groups: [{ id: "rec_general", label: "General" }],
  },
  {
    id: "reporting",
    label: "Informes",
    groups: [
      { id: "rep_general", label: "General" },
      { id: "rep_reporting", label: "Informes" },
    ],
  },
  {
    id: "advanced",
    label: "Avanzado",
    groups: [{ id: "adv_advanced", label: "Avanzado" }],
  },
];

/**
 * Full configuration object persisted in `scale_config_profiles.network_params_json`
 * and exchanged with the Rust `NetworkParameters` DTO (`CMD 86 + CMD 71 + CMD 126`).
 */
export interface NetworkDefaultsConfig {
  // General / General
  account_entry: number;
  customer_numbers_control: number;
  max_manual_tare: number;
  operator_inactivity_timeout: number;
  prepack_item_lock: boolean;

  // General / Configuración de promoción
  promo_label_format_id: number;
  promo_print_format_control: number;
  promo_barcode_format_id: number;
  promo_barcode_control: number;

  // General / Transacciones
  audit_mode_config: number;
  item_transaction_lock: boolean;
  transaction_buffer_config: number;
  transaction_filter: number;

  // Ticket / General
  last_subtotal_display: boolean;
  summary_receipts: number;
  total_weight_printing_on_receipt: boolean;

  // Informes / General
  scale_report_header: string;

  // Informes / Informes
  report_config_two_periods: number;
  report_config_detail_cash: boolean;
  report_config_full_cashing_up: number;
  report_config_item_totals: boolean;
  report_config_pack_run_totals: boolean;
  sales_amount_on_scale_total_reports: number;

  // Avanzado / Avanzado
  operator_role_id: number;
}

/**
 * Wire DTO returned/accepted by `xs_read_network_params` / `xs_write_network_params`.
 */
export interface NetworkParametersWireDto extends NetworkDefaultsConfig {
  raw_network: number[];
  raw_audit: number[];
}

export type NetworkDefaultKey = keyof NetworkDefaultsConfig;

export interface NetworkDefaultFieldSpec {
  key: NetworkDefaultKey;
  code: string;
  tab: NetworkDefaultTab;
  group: string;
  label: string;
  description: string;
  kind: NetworkDefaultFieldKind;
  wireRef: string;
  min?: number;
  max?: number;
  maxLength?: number;
  unit?: string;
  options?: NetworkDefaultOption[];
}

/**
 * Official MXBusiness defaults from `XS Series_8.0.0.0.xml` (`SYS` table).
 */
export const DEFAULT_NETWORK_DEFAULTS: NetworkDefaultsConfig = {
  // General / General
  account_entry: 0,
  customer_numbers_control: 0,
  max_manual_tare: 0,
  operator_inactivity_timeout: 0,
  prepack_item_lock: false,

  // General / Configuración de promoción
  promo_label_format_id: 0,
  promo_print_format_control: 0,
  promo_barcode_format_id: 1,
  promo_barcode_control: 0,

  // General / Transacciones
  audit_mode_config: 0,
  item_transaction_lock: false,
  transaction_buffer_config: 0,
  transaction_filter: 0,

  // Ticket / General
  last_subtotal_display: false,
  summary_receipts: 0,
  total_weight_printing_on_receipt: false,

  // Informes / General
  scale_report_header: "",

  // Informes / Informes
  report_config_two_periods: 0,
  report_config_detail_cash: false,
  report_config_full_cashing_up: 0,
  report_config_item_totals: true,
  report_config_pack_run_totals: false,
  sales_amount_on_scale_total_reports: 0,

  // Avanzado / Avanzado
  operator_role_id: 9,
};

/**
 * All 24 MXBusiness `SYSDEFAULTS_XS SERIES` parameters in tab/group display order.
 */
export const NETWORK_DEFAULT_FIELDS: NetworkDefaultFieldSpec[] = [
  // ── General / General ──────────────────────────────────────────────────────
  {
    key: "account_entry",
    code: "AE",
    tab: "general",
    group: "gen_general",
    label: "Entrada de cuenta",
    description:
      "Controla si puede introducirse cualquier nombre de cuenta o solo cuentas registradas en la tabla de cuentas.",
    kind: "enum",
    wireRef: "CMD 86 · 0x00",
    options: [
      { value: 0, label: "0 — Libre" },
      { value: 1, label: "1 — Validado" },
    ],
  },
  {
    key: "customer_numbers_control",
    code: "CNC",
    tab: "general",
    group: "gen_general",
    label: "Control de números de cliente",
    description:
      "Controla si los números de cliente se generan automáticamente por la báscula o se introducen manualmente.",
    kind: "enum",
    wireRef: "CMD 86 · 0x0C",
    options: [
      { value: 0, label: "0 — Autogenerar" },
      { value: 1, label: "1 — Entrada manual" },
    ],
  },
  {
    key: "max_manual_tare",
    code: "MMT",
    tab: "general",
    group: "gen_general",
    label: "Máxima tara manual",
    description: "Peso máximo de tara manual permitido en la báscula (0–995000).",
    kind: "number",
    wireRef: "CMD 86 · 0x11..0x14 (u32 BE)",
    min: 0,
    max: 995000,
    unit: "g",
  },
  {
    key: "operator_inactivity_timeout",
    code: "OIT",
    tab: "general",
    group: "gen_general",
    label: "Tiempo de desconexión por inactividad del operador",
    description:
      "Minutos de inactividad antes de cerrar sesión del operador automáticamente (0 = desactivado, máximo 60 min).",
    kind: "number",
    wireRef: "CMD 86 · 0x0D",
    min: 0,
    max: 60,
    unit: "min",
  },
  {
    key: "prepack_item_lock",
    code: "PPL",
    tab: "general",
    group: "gen_general",
    label: "Bloqueo de ART preenvasado",
    description:
      "Controla si una tecla dedicada de ART puede seleccionar un nuevo artículo mientras se opera en modo preenvasado.",
    kind: "bool",
    wireRef: "CMD 86 · 0x09",
  },

  // ── General / Configuración de promoción ───────────────────────────────────
  {
    key: "promo_label_format_id",
    code: "PFIDPPL",
    tab: "general",
    group: "gen_promo",
    label: "ID del formato de impresión (etiqueta de precio promocional)",
    description:
      "ID del formato de etiqueta (0–103) usado cuando un artículo está en promoción y PPFC está activo.",
    kind: "number",
    wireRef: "CMD 86 · 0x0E (compuesto con PPFC)",
    min: 0,
    max: 103,
  },
  {
    key: "promo_print_format_control",
    code: "PPFC",
    tab: "general",
    group: "gen_promo",
    label: "Control del formato de impresión de promoción",
    description:
      "Determina si un artículo en promoción usa el formato de impresión promocional o el formato propio del ART.",
    kind: "enum",
    wireRef: "CMD 86 · 0x0E (0xFF si ART)",
    options: [
      { value: 0, label: "0 — Usar ID de formato de impresión de ART" },
      { value: 1, label: "1 — Usar ID de formato de impresión promocional" },
    ],
  },
  {
    key: "promo_barcode_format_id",
    code: "BIDPPB",
    tab: "general",
    group: "gen_promo",
    label: "ID de formato de código de barras (código de barras del precio promocional)",
    description:
      "ID del formato de código de barras (1–32) usado cuando un artículo está en promoción y PBC está activo.",
    kind: "number",
    wireRef: "CMD 86 · 0x0F (compuesto con PBC)",
    min: 1,
    max: 32,
  },
  {
    key: "promo_barcode_control",
    code: "PBC",
    tab: "general",
    group: "gen_promo",
    label: "Control del código de barras promocional",
    description:
      "Determina si un artículo en promoción usa el código de barras promocional o el código de barras del ART.",
    kind: "enum",
    wireRef: "CMD 86 · 0x0F (0x00 si ART)",
    options: [
      { value: 0, label: "0 — Usar código de barras de ART" },
      { value: 1, label: "1 — Usar código de barras promocional" },
    ],
  },

  // ── General / Transacciones ────────────────────────────────────────────────
  {
    key: "audit_mode_config",
    code: "AMC",
    tab: "general",
    group: "gen_transactions",
    label: "Configuración del modo auditoría",
    description:
      "Controla si la función de auditoría de la báscula (registro de transacciones) está activada o desactivada.",
    kind: "enum",
    wireRef: "CMD 71 · 0x00 (invertido)",
    options: [
      { value: 0, label: "0 — Activado" },
      { value: 1, label: "1 — Desactivado" },
    ],
  },
  {
    key: "item_transaction_lock",
    code: "PLUTL",
    tab: "general",
    group: "gen_transactions",
    label: "Bloqueo de transacción de ART",
    description:
      "Si está activado, una vez seleccionado un ART debe completarse la transacción o cancelarse por un supervisor.",
    kind: "bool",
    wireRef: "CMD 86 · 0x10",
  },
  {
    key: "transaction_buffer_config",
    code: "TBC",
    tab: "general",
    group: "gen_transactions",
    label: "Transacción de Configuración Buffer",
    description: "Controla cómo administra la báscula la memoria del búfer de transacciones.",
    kind: "enum",
    wireRef: "CMD 71 · 0x01 & 0x03",
    options: [
      { value: 0, label: "0 — Circular" },
      { value: 1, label: "1 — Lineal" },
      { value: 2, label: "2 — Lineal con anulación" },
    ],
  },
  {
    key: "transaction_filter",
    code: "TFL",
    tab: "general",
    group: "gen_transactions",
    label: "Filtro de transacción",
    description: "Controla qué tipos de transacciones almacena la báscula durante la operación.",
    kind: "enum",
    wireRef: "CMD 71 · 0x02 (remapeado)",
    options: [
      { value: 0, label: "0 — Sin filtro" },
      { value: 1, label: "1 — Recibo" },
      { value: 2, label: "2 — Etiqueta" },
      { value: 3, label: "3 — Etiqueta y recibo" },
      { value: 4, label: "4 — Ventas" },
      { value: 5, label: "5 — Stock" },
      { value: 6, label: "6 — Stock y ventas" },
      { value: 7, label: "7 — Cuenta" },
      { value: 8, label: "8 — Cuenta minorista" },
      { value: 9, label: "9 — Tirada de paquete" },
      { value: 10, label: "10 — Recibos de subtotal" },
    ],
  },

  // ── Ticket / General ───────────────────────────────────────────────────────
  {
    key: "last_subtotal_display",
    code: "LSD",
    tab: "receipt",
    group: "rec_general",
    label: "Muestra del último subtotal",
    description:
      "Indica si el operador puede volver a visualizar el último subtotal después de haber impreso su recibo.",
    kind: "bool",
    wireRef: "CMD 86 · 0x08",
  },
  {
    key: "summary_receipts",
    code: "SR",
    tab: "receipt",
    group: "rec_general",
    label: "Recibos de resumen",
    description:
      "Controla si se imprime un recibo normal, un subtotal resumido sin detalle o un recibo detallado.",
    kind: "enum",
    wireRef: "CMD 86 · 0x0B",
    options: [
      { value: 0, label: "0 — Sin resumen" },
      { value: 1, label: "1 — Subtotal resumen" },
      { value: 2, label: "2 — Recibo detallado" },
    ],
  },
  {
    key: "total_weight_printing_on_receipt",
    code: "TWPOR",
    tab: "receipt",
    group: "rec_general",
    label: "Impresión del Peso Total en recibo",
    description: "Indica si el peso total de la transacción debe imprimirse en los recibos.",
    kind: "bool",
    wireRef: "CMD 86 · 0x07",
  },

  // ── Informes / General ─────────────────────────────────────────────────────
  {
    key: "scale_report_header",
    code: "SRH",
    tab: "reporting",
    group: "rep_general",
    label: "Encabezado del informe de balanza",
    description:
      "Texto de encabezado que se imprime en los informes de totales generales generados por la báscula (máx. 200 caracteres).",
    kind: "text",
    wireRef: "CMD 126 · 0x01..0xC9",
    maxLength: 200,
  },

  // ── Informes / Informes ────────────────────────────────────────────────────
  {
    key: "report_config_two_periods",
    code: "RCTP",
    tab: "reporting",
    group: "rep_reporting",
    label: "Informe de config de dos periodos",
    description: "Indica si el sistema de totales registra acumulados para uno o dos periodos.",
    kind: "enum",
    wireRef: "CMD 86 · 0x01",
    options: [
      { value: 0, label: "0 — Un periodo" },
      { value: 1, label: "1 — Dos periodos" },
    ],
  },
  {
    key: "report_config_detail_cash",
    code: "RCDC",
    tab: "reporting",
    group: "rep_reporting",
    label: "Informe de config de efectivo detallado",
    description: "Indica si el informe de efectivo incluye desglose detallado.",
    kind: "bool",
    wireRef: "CMD 86 · 0x03",
  },
  {
    key: "report_config_full_cashing_up",
    code: "RCFCU",
    tab: "reporting",
    group: "rep_reporting",
    label: "Informe de config de cómputo de efectivo total",
    description: "Indica si se requiere un cierre/cómputo completo de efectivo.",
    kind: "enum",
    wireRef: "CMD 86 · 0x02",
    options: [
      { value: 0, label: "0 — No" },
      { value: 1, label: "1 — Sí" },
      { value: 2, label: "2 — Auto" },
    ],
  },
  {
    key: "report_config_item_totals",
    code: "RCPT",
    tab: "reporting",
    group: "rep_reporting",
    label: "Informe de config de totales de ART",
    description: "Indica si la báscula almacena acumulados de totales por ART/PLU.",
    kind: "bool",
    wireRef: "CMD 86 · 0x04",
  },
  {
    key: "report_config_pack_run_totals",
    code: "RCPRT",
    tab: "reporting",
    group: "rep_reporting",
    label: "Informe de configuración de totales de tirada de paquete",
    description: "Indica si la báscula almacena totales por tirada de empaque (pack run).",
    kind: "bool",
    wireRef: "CMD 86 · 0x05",
  },
  {
    key: "sales_amount_on_scale_total_reports",
    code: "SAOSTR",
    tab: "reporting",
    group: "rep_reporting",
    label: "Informe de totales de venta de balanza",
    description:
      "Indica si los informes de totales de la báscula deben mostrar u ocultar el importe de ventas.",
    kind: "enum",
    wireRef: "CMD 86 · 0x06",
    options: [
      { value: 0, label: "0 — Imprimir importe de ventas" },
      { value: 1, label: "1 — Ocultar importe de ventas" },
    ],
  },

  // ── Avanzado / Avanzado ────────────────────────────────────────────────────
  {
    key: "operator_role_id",
    code: "ORID",
    tab: "advanced",
    group: "adv_advanced",
    label: "ID del papel de operador",
    description:
      "Nivel de seguridad / rol predeterminado del operador (0–9). Un operador puede ejecutar funciones cuyo nivel sea menor o igual a su rol.",
    kind: "number",
    wireRef: "CMD 86 · 0x0A",
    min: 0,
    max: 9,
  },
];

export interface NetworkDefaultDiff {
  field: NetworkDefaultFieldSpec;
  before: number | boolean | string;
  after: number | boolean | string;
}

/**
 * Merges a partial/legacy persisted config object with `DEFAULT_NETWORK_DEFAULTS`.
 */
export function normalizeNetworkDefaults(
  partial?: Partial<NetworkDefaultsConfig> | null,
): NetworkDefaultsConfig {
  return {
    ...DEFAULT_NETWORK_DEFAULTS,
    ...(partial ?? {}),
  };
}

/**
 * Computes field-level diffs between a baseline config and a candidate config.
 */
export function diffNetworkDefaults(
  baseline: NetworkDefaultsConfig,
  current: NetworkDefaultsConfig,
): NetworkDefaultDiff[] {
  const diffs: NetworkDefaultDiff[] = [];
  for (const field of NETWORK_DEFAULT_FIELDS) {
    const before = baseline[field.key];
    const after = current[field.key];
    if (before !== after) {
      diffs.push({ field, before, after });
    }
  }
  return diffs;
}

/**
 * Clamps a numeric value to a field's configured min/max range (if present).
 */
export function clampNetworkDefaultNumber(
  field: NetworkDefaultFieldSpec,
  rawValue: number,
): number {
  const safe = Number.isFinite(rawValue) ? Math.trunc(rawValue) : (field.min ?? 0);
  const lo = field.min !== undefined ? Math.max(field.min, safe) : safe;
  return field.max !== undefined ? Math.min(field.max, lo) : lo;
}
