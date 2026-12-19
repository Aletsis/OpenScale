import * as XLSX from "xlsx";

import { DEFAULT_PLU_EXTENDED, normalizePluExtended } from "./plu-extended.js";
import type {
  BulkPriceAdjustment,
  CatalogFleetMode,
  Plu,
  PluExtended,
  ProductType,
} from "./types.js";

type CellValue = string | number | boolean | undefined;

const BASE_TEXT_AREA_COUNT = 6;
const MAX_U8 = 255;
const MAX_U16 = 65_535;
const MAX_U32 = 4_294_967_295;

const CORE_HEADERS = [
  "did",
  "plu",
  "description",
  "button_text",
  "price_1",
  "price_2",
  "price_3",
  "product_type",
  "ean",
  "sku",
  "group_id",
  "barcode_format_id",
  "label_format_id",
  "tare_id",
  "tare_grams",
  "date_offset_1",
  "date_print_control_1",
  "date_offset_2",
  "date_print_control_2",
  "tax_rate_id_1",
  "tax_rate_id_2",
] as const;

const EXTENDED_HEADERS = [
  "info_voucher_id",
  "barcode_enabled",
  "sales_only",
  "logo_media_id",
  "logo_enabled",
  "logo_type",
  "logo_promo_mode",
  "price_base",
  "item_count",
  "open_plu",
  "cost_price",
  "margin_percent",
  "traceable",
  "trace_linked",
  "trace_scheme_id",
  "trace_mode",
  "gtin",
  "nominal_weight",
  "nominal_weight_id",
  "nominal_volume",
  "proportional_tare_percent",
  "container_tare_type",
  "forced_tare",
  "override_sales_mode",
  "date_offset_3",
  "date_print_control_3",
  "message_id_1",
  "message_id_2",
  "message_id_3",
  "message_id_4",
  "message_id_5",
  "message_id_6",
  "message_id_7",
  "message_id_8",
  "message_id_9",
  "message_id_10",
  "message_category_id_1",
  "message_category_id_2",
  "message_category_id_3",
  "message_category_id_4",
  "message_category_id_5",
  "message_category_id_6",
  "message_category_id_7",
  "message_category_id_8",
  "message_category_id_9",
  "message_category_id_10",
  "label_format_type_control",
  "nutritional_label_format_id",
  "promo_enabled",
  "promo_type",
  "promo_discount_type",
  "promo_discount_percent",
  "promo_discount_amount",
  "promo_break_price_1",
  "promo_break_price_2",
  "promo_weight_break_1",
  "promo_weight_break_2",
  "promo_item_break_1",
  "promo_item_break_2",
  "promo_items_free",
  "promo_weight_free",
  "promo_voucher_id",
  "promo_voucher_amount",
  "promo_time_period_id",
  "promo_message_id",
  "promo_print_message",
  "promo_item_qty_limit",
  "promo_weight_qty_limit",
  "promo_tx_limit",
] as const;

function buildTextAreaHeaders(count: number): string[] {
  const headers: string[] = [];
  for (let i = 1; i <= count; i++) {
    headers.push(`text_area_${i}`);
  }
  return headers;
}

const XS_ONLY_COLUMNS: ReadonlySet<string> = new Set([
  "price_3",
  "tare_id",
  "barcode_enabled",
  "sales_only",
  "logo_media_id",
  "logo_enabled",
  "logo_type",
  "logo_promo_mode",
  "traceable",
  "trace_linked",
  "trace_scheme_id",
  "trace_mode",
  "proportional_tare_percent",
  "container_tare_type",
  "label_format_type_control",
  "nutritional_label_format_id",
  "promo_voucher_amount",
  "promo_message_id",
  "promo_print_message",
  "promo_item_qty_limit",
  "promo_weight_qty_limit",
  "promo_tx_limit",
]);

const XTI_ONLY_COLUMNS: ReadonlySet<string> = new Set([
  "button_text",
  "sku",
  "tare_grams",
  "nominal_weight_id",
  "forced_tare",
  "override_sales_mode",
  "date_offset_3",
  "date_print_control_3",
  "text_area_7",
  "text_area_8",
  "text_area_9",
  "text_area_10",
  "text_area_11",
  "text_area_12",
  "message_id_3",
  "message_id_4",
  "message_id_5",
  "message_id_6",
  "message_id_7",
  "message_id_8",
  "message_id_9",
  "message_id_10",
  "message_category_id_1",
  "message_category_id_2",
  "message_category_id_3",
  "message_category_id_4",
  "message_category_id_5",
  "message_category_id_6",
  "message_category_id_7",
  "message_category_id_8",
  "message_category_id_9",
  "message_category_id_10",
]);

function buildExportHeaders(
  plus: Plu[],
  fleetMode: CatalogFleetMode = "mixed",
): { headers: string[]; textAreaCount: number } {
  let textAreaCount = fleetMode === "xti_only" ? 12 : BASE_TEXT_AREA_COUNT;
  if (fleetMode !== "xs_only") {
    for (const plu of plus) {
      if (plu.text_areas.length > textAreaCount) {
        textAreaCount = Math.min(12, plu.text_areas.length);
      }
    }
  }
  const allHeaders = [...CORE_HEADERS, ...buildTextAreaHeaders(textAreaCount), ...EXTENDED_HEADERS];
  const headers = allHeaders.filter((h) => {
    if (fleetMode === "xs_only") {
      return !XTI_ONLY_COLUMNS.has(h);
    }
    if (fleetMode === "xti_only") {
      return !XS_ONLY_COLUMNS.has(h);
    }
    return true;
  });
  return { headers, textAreaCount };
}

export function getCatalogHeadersForFleetMode(fleetMode: CatalogFleetMode): string[] {
  return buildExportHeaders([], fleetMode).headers;
}

export const CATALOG_IO_HEADERS: readonly string[] = [
  ...CORE_HEADERS,
  ...buildTextAreaHeaders(BASE_TEXT_AREA_COUNT),
  ...EXTENDED_HEADERS,
];

const VALID_PRODUCT_TYPES: ReadonlySet<string> = new Set<ProductType>([
  "by_weight",
  "by_count",
  "negative_by_count",
  "fixed_weight",
  "fixed_price",
  "manual_weight",
  "by_volume",
]);

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Splits a CSV document into rows of trimmed cells. Line breaks inside quoted cells belong to the
 * cell. A quote only opens a quoted cell at its start, so `5" PIPE` stays a literal.
 *
 * @throws if a quoted cell is never closed, since it would otherwise swallow the remaining rows.
 */
function parseCsvRows(csv: string): string[][] {
  const rows: string[][] = [];
  let cells: string[] = [];
  let current = "";
  let inQuotes = false;

  const endRow = () => {
    cells.push(current.trim());
    current = "";
    if (cells.some((cell) => cell.length > 0)) {
      rows.push(cells);
    }
    cells = [];
  };

  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (inQuotes) {
      if (ch !== '"') {
        current += ch;
      } else if (csv[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = false;
      }
    } else if (ch === '"' && current.trim() === "") {
      current = "";
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(current.trim());
      current = "";
    } else if (ch === "\n" || ch === "\r") {
      endRow();
    } else {
      current += ch;
    }
  }
  if (inQuotes) {
    throw new Error("Invalid CSV: a quoted cell is never closed");
  }
  endRow();
  return rows;
}

/**
 * Rewrites a price with `.` as its only separator. With both separators present the last one is the
 * decimal mark. A lone comma is a thousands separator only in well-formed groups (`1,234`), and the
 * decimal mark otherwise (`45,50`).
 */
function normalizeDecimalSeparator(value: string): string {
  const lastComma = value.lastIndexOf(",");
  const lastDot = value.lastIndexOf(".");
  if (lastComma !== -1 && lastDot !== -1) {
    return lastComma > lastDot
      ? value.replace(/\./g, "").replace(",", ".")
      : value.replace(/,/g, "");
  }
  if (/^-?[1-9]\d{0,2}(,\d{3})+$/.test(value)) {
    return value.replace(/,/g, "");
  }
  if (/^-?[1-9]\d{0,2}(\.\d{3}){2,}$/.test(value)) {
    return value.replace(/\./g, "");
  }
  return value.replace(",", ".");
}

function hasCellValue(raw: CellValue): boolean {
  if (raw === undefined || raw === null) {
    return false;
  }
  if (typeof raw === "string") {
    return raw.trim().length > 0;
  }
  return true;
}

function parsePriceToCents(raw: CellValue): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? Math.max(0, Math.round(raw * 100)) : 0;
  }
  if (typeof raw === "boolean" || raw === undefined || raw === null) {
    return 0;
  }
  const cleaned = normalizeDecimalSeparator(String(raw).replace(/[$\s]/g, ""));
  if (!cleaned) {
    return 0;
  }
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? Math.max(0, Math.round(num * 100)) : 0;
}

function parsePercentToBasisPoints(raw: CellValue, min: number, max: number, fallback = 0): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? Math.min(max, Math.max(min, Math.round(raw * 100))) : fallback;
  }
  if (typeof raw === "boolean" || raw === undefined || raw === null) {
    return fallback;
  }
  const cleaned = normalizeDecimalSeparator(String(raw).replace(/[%\s]/g, ""));
  if (!cleaned) {
    return fallback;
  }
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? Math.min(max, Math.max(min, Math.round(num * 100))) : fallback;
}

function parseClampedInt(raw: CellValue, fallback: number, min: number, max: number): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? Math.min(max, Math.max(min, Math.trunc(raw))) : fallback;
  }
  if (typeof raw === "boolean" || raw === undefined || raw === null) {
    return fallback;
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return fallback;
  }
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function parseOptionalNonNegInt(raw: CellValue, max: number): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? Math.min(max, Math.max(0, Math.trunc(raw))) : null;
  }
  if (typeof raw === "boolean" || raw === undefined || raw === null) {
    return null;
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(0, parsed)) : null;
}

function parseBoolean(raw: CellValue, fallback: boolean): boolean {
  if (typeof raw === "boolean") {
    return raw;
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw !== 0 : fallback;
  }
  if (typeof raw !== "string") {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    return fallback;
  }
  if (
    normalized === "true" ||
    normalized === "1" ||
    normalized === "yes" ||
    normalized === "si" ||
    normalized === "sí" ||
    normalized === "y" ||
    normalized === "s" ||
    normalized === "verdadero"
  ) {
    return true;
  }
  if (
    normalized === "false" ||
    normalized === "0" ||
    normalized === "no" ||
    normalized === "n" ||
    normalized === "falso"
  ) {
    return false;
  }
  return fallback;
}

function parseOptionalText(raw: CellValue): string | null {
  if (raw === undefined || raw === null || typeof raw === "boolean") {
    return null;
  }
  const trimmed = String(raw).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseTextAreas(row: Record<string, CellValue>): string[] {
  let maxIndex = 0;
  for (const key of Object.keys(row)) {
    const match = /^text_area_(\d+)$/.exec(key);
    if (match) {
      const idx = Number.parseInt(match[1] ?? "0", 10);
      if (idx > maxIndex) {
        maxIndex = idx;
      }
    }
  }

  if (maxIndex > 0) {
    const areas: string[] = [];
    for (let i = 1; i <= maxIndex; i++) {
      const value = row[`text_area_${i}`];
      areas.push(
        value === undefined || value === null || typeof value === "boolean"
          ? ""
          : String(value).trim(),
      );
    }
    while (areas.length > 0 && areas[areas.length - 1] === "") {
      areas.pop();
    }
    return areas;
  }

  const combinedRaw = parseOptionalText(row.text_areas);
  if (!combinedRaw) {
    return [];
  }
  if (combinedRaw.startsWith("[")) {
    try {
      const parsed = JSON.parse(combinedRaw) as unknown;
      if (Array.isArray(parsed)) {
        const areas = parsed.map((item) =>
          item === null || item === undefined ? "" : String(item).trim(),
        );
        while (areas.length > 0 && areas[areas.length - 1] === "") {
          areas.pop();
        }
        return areas;
      }
    } catch {
      // Fall through to pipe-delimited parsing.
    }
  }
  const areas = combinedRaw.split("|").map((part) => part.trim());
  while (areas.length > 0 && areas[areas.length - 1] === "") {
    areas.pop();
  }
  return areas;
}

function parsePluExtendedFromRow(row: Record<string, CellValue>): PluExtended {
  const marginBasisPoints = hasCellValue(row.margin_percent)
    ? parsePercentToBasisPoints(row.margin_percent, -100_000, 10_000, 0)
    : parseClampedInt(
        row.margin_basis_points,
        DEFAULT_PLU_EXTENDED.margin_basis_points,
        -100_000,
        10_000,
      );

  const proportionalTare = hasCellValue(row.proportional_tare_percent)
    ? parsePercentToBasisPoints(row.proportional_tare_percent, 0, 9999, 0)
    : parseClampedInt(row.proportional_tare, DEFAULT_PLU_EXTENDED.proportional_tare, 0, 9999);

  return normalizePluExtended({
    info_voucher_id: parseClampedInt(
      row.info_voucher_id,
      DEFAULT_PLU_EXTENDED.info_voucher_id,
      0,
      99,
    ),
    barcode_enabled: parseBoolean(row.barcode_enabled, DEFAULT_PLU_EXTENDED.barcode_enabled),
    sales_only: parseBoolean(row.sales_only, DEFAULT_PLU_EXTENDED.sales_only),
    logo_media_id: parseClampedInt(row.logo_media_id, DEFAULT_PLU_EXTENDED.logo_media_id, 0, 99),
    logo_enabled: parseBoolean(row.logo_enabled, DEFAULT_PLU_EXTENDED.logo_enabled),
    logo_type: parseClampedInt(row.logo_type, DEFAULT_PLU_EXTENDED.logo_type, 0, 1),
    logo_promo_mode: parseClampedInt(
      row.logo_promo_mode,
      DEFAULT_PLU_EXTENDED.logo_promo_mode,
      0,
      1,
    ),
    price_base: parseClampedInt(row.price_base, DEFAULT_PLU_EXTENDED.price_base, 1, 10),
    item_count: parseClampedInt(row.item_count, DEFAULT_PLU_EXTENDED.item_count, 1, 99),
    open_plu: parseBoolean(row.open_plu, DEFAULT_PLU_EXTENDED.open_plu),
    cost_price: parsePriceToCents(row.cost_price),
    margin_basis_points: marginBasisPoints,
    traceable: parseBoolean(row.traceable, DEFAULT_PLU_EXTENDED.traceable),
    trace_linked: parseBoolean(row.trace_linked, DEFAULT_PLU_EXTENDED.trace_linked),
    trace_scheme_id: parseClampedInt(
      row.trace_scheme_id,
      DEFAULT_PLU_EXTENDED.trace_scheme_id,
      1,
      9,
    ),
    trace_mode: parseClampedInt(row.trace_mode, DEFAULT_PLU_EXTENDED.trace_mode, 0, 1),
    gtin: parseOptionalText(row.gtin),
    nominal_weight: parseClampedInt(
      row.nominal_weight,
      DEFAULT_PLU_EXTENDED.nominal_weight,
      0,
      999_999,
    ),
    nominal_weight_id: parseClampedInt(
      row.nominal_weight_id,
      DEFAULT_PLU_EXTENDED.nominal_weight_id,
      0,
      99,
    ),
    nominal_volume: parseClampedInt(
      row.nominal_volume,
      DEFAULT_PLU_EXTENDED.nominal_volume,
      0,
      65000,
    ),
    proportional_tare: proportionalTare,
    container_tare_type: parseClampedInt(
      row.container_tare_type,
      DEFAULT_PLU_EXTENDED.container_tare_type,
      0,
      1,
    ),
    forced_tare: parseClampedInt(row.forced_tare, DEFAULT_PLU_EXTENDED.forced_tare, 0, 4),
    override_sales_mode: parseClampedInt(
      row.override_sales_mode,
      DEFAULT_PLU_EXTENDED.override_sales_mode,
      0,
      34,
    ),
    date_offset_3: parseClampedInt(row.date_offset_3, DEFAULT_PLU_EXTENDED.date_offset_3, 0, 999),
    date_print_control_3: parseClampedInt(
      row.date_print_control_3,
      DEFAULT_PLU_EXTENDED.date_print_control_3,
      0,
      3,
    ),
    message_id_1: parseClampedInt(row.message_id_1, DEFAULT_PLU_EXTENDED.message_id_1, 0, 999_999),
    message_id_2: parseClampedInt(row.message_id_2, DEFAULT_PLU_EXTENDED.message_id_2, 0, 999_999),
    extra_message_ids: Array.from({ length: 8 }, (_, idx) =>
      parseClampedInt(row[`message_id_${idx + 3}`], 0, 0, 999_999),
    ),
    message_category_ids: Array.from({ length: 10 }, (_, idx) =>
      parseClampedInt(row[`message_category_id_${idx + 1}`], 14, 1, 9999),
    ),
    label_format_type_control: parseClampedInt(
      row.label_format_type_control,
      DEFAULT_PLU_EXTENDED.label_format_type_control,
      0,
      4,
    ),
    nutritional_label_format_id: parseClampedInt(
      row.nutritional_label_format_id,
      DEFAULT_PLU_EXTENDED.nutritional_label_format_id,
      0,
      103,
    ),
    promo_enabled: parseBoolean(row.promo_enabled, DEFAULT_PLU_EXTENDED.promo_enabled),
    promo_type: parseClampedInt(row.promo_type, DEFAULT_PLU_EXTENDED.promo_type, 0, 11),
    promo_discount_type: parseClampedInt(
      row.promo_discount_type,
      DEFAULT_PLU_EXTENDED.promo_discount_type,
      1,
      2,
    ),
    promo_discount_percent: parsePercentToBasisPoints(
      row.promo_discount_percent,
      0,
      9999,
      DEFAULT_PLU_EXTENDED.promo_discount_percent,
    ),
    promo_discount_amount: parsePriceToCents(row.promo_discount_amount),
    promo_break_price_1: parsePriceToCents(row.promo_break_price_1),
    promo_break_price_2: parsePriceToCents(row.promo_break_price_2),
    promo_weight_break_1: parseClampedInt(
      row.promo_weight_break_1,
      DEFAULT_PLU_EXTENDED.promo_weight_break_1,
      0,
      999_999,
    ),
    promo_weight_break_2: parseClampedInt(
      row.promo_weight_break_2,
      DEFAULT_PLU_EXTENDED.promo_weight_break_2,
      0,
      999_999,
    ),
    promo_item_break_1: parseClampedInt(
      row.promo_item_break_1,
      DEFAULT_PLU_EXTENDED.promo_item_break_1,
      0,
      999,
    ),
    promo_item_break_2: parseClampedInt(
      row.promo_item_break_2,
      DEFAULT_PLU_EXTENDED.promo_item_break_2,
      0,
      999,
    ),
    promo_items_free: parseClampedInt(
      row.promo_items_free,
      DEFAULT_PLU_EXTENDED.promo_items_free,
      0,
      999_999,
    ),
    promo_weight_free: parseClampedInt(
      row.promo_weight_free,
      DEFAULT_PLU_EXTENDED.promo_weight_free,
      0,
      999_999,
    ),
    promo_voucher_id: parseClampedInt(
      row.promo_voucher_id,
      DEFAULT_PLU_EXTENDED.promo_voucher_id,
      0,
      99,
    ),
    promo_voucher_amount: parsePriceToCents(row.promo_voucher_amount),
    promo_time_period_id: parseClampedInt(
      row.promo_time_period_id,
      DEFAULT_PLU_EXTENDED.promo_time_period_id,
      0,
      99,
    ),
    promo_message_id: parseClampedInt(
      row.promo_message_id,
      DEFAULT_PLU_EXTENDED.promo_message_id,
      0,
      99,
    ),
    promo_print_message: parseClampedInt(
      row.promo_print_message,
      DEFAULT_PLU_EXTENDED.promo_print_message,
      0,
      1,
    ),
    promo_item_qty_limit: parseClampedInt(
      row.promo_item_qty_limit,
      DEFAULT_PLU_EXTENDED.promo_item_qty_limit,
      0,
      99_999_999,
    ),
    promo_weight_qty_limit: parseClampedInt(
      row.promo_weight_qty_limit,
      DEFAULT_PLU_EXTENDED.promo_weight_qty_limit,
      0,
      999_999,
    ),
    promo_tx_limit: parseClampedInt(
      row.promo_tx_limit,
      DEFAULT_PLU_EXTENDED.promo_tx_limit,
      0,
      99_999_999,
    ),
  });
}

function buildPluFromRow(row: Record<string, CellValue>, storeId: string): Plu | null {
  const didRaw = row.did === undefined || row.did === null ? "" : String(row.did).trim();
  const did = didRaw === "" ? 1 : Number.parseInt(didRaw, 10);
  const pluNum = Number.parseInt(String(row.plu ?? ""), 10);
  if (!Number.isFinite(did) || did < 0 || !Number.isFinite(pluNum) || pluNum <= 0) {
    return null;
  }

  const rawType = String(row.product_type ?? "by_weight").trim();
  const productType: ProductType = VALID_PRODUCT_TYPES.has(rawType)
    ? (rawType as ProductType)
    : "by_weight";

  const dateOffset1 = parseClampedInt(row.date_offset_1, 0, 0, MAX_U16);
  const datePrintControl1 =
    parseOptionalNonNegInt(row.date_print_control_1, MAX_U8) ?? (dateOffset1 > 0 ? 1 : 0);
  const dateOffset2 = parseClampedInt(row.date_offset_2, 0, 0, MAX_U16);
  const datePrintControl2 =
    parseOptionalNonNegInt(row.date_print_control_2, MAX_U8) ?? (dateOffset2 > 0 ? 1 : 0);
  const now = new Date().toISOString();

  return {
    id: crypto.randomUUID(),
    key: { did, plu: pluNum },
    description: String(row.description ?? "").trim(),
    button_text: parseOptionalText(row.button_text),
    price_1: parsePriceToCents(row.price_1),
    price_2: parsePriceToCents(row.price_2),
    price_3: parsePriceToCents(row.price_3),
    product_type: productType,
    ean: parseOptionalText(row.ean),
    sku: parseOptionalText(row.sku),
    group_id: parseClampedInt(row.group_id, 0, 0, MAX_U32),
    barcode_format_id: parseClampedInt(row.barcode_format_id, 1, 0, MAX_U16),
    label_format_id: parseClampedInt(row.label_format_id, 1, 0, MAX_U16),
    tare_id: parseOptionalNonNegInt(row.tare_id, MAX_U16),
    tare_grams: parseOptionalNonNegInt(row.tare_grams, MAX_U32),
    date_offset_1: dateOffset1,
    date_print_control_1: datePrintControl1,
    date_offset_2: dateOffset2,
    date_print_control_2: datePrintControl2,
    tax_rate_id_1: parseClampedInt(row.tax_rate_id_1, 0, 0, MAX_U8),
    tax_rate_id_2: parseClampedInt(row.tax_rate_id_2, 0, 0, MAX_U8),
    text_areas: parseTextAreas(row),
    extended: parsePluExtendedFromRow(row),
    delta_hash: "",
    meta: {
      store_id: storeId,
      sync_version: 1,
      updated_at: now,
      deleted_at: null,
    },
  };
}

function centsToDecimalNumber(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

function buildXlsxRow(plu: Plu, textAreaCount: number): Record<string, string | number | boolean> {
  const ext = normalizePluExtended(plu.extended);
  const record: Record<string, string | number | boolean> = {
    did: plu.key.did,
    plu: plu.key.plu,
    description: plu.description,
    button_text: plu.button_text ?? "",
    price_1: centsToDecimalNumber(plu.price_1),
    price_2: centsToDecimalNumber(plu.price_2),
    price_3: centsToDecimalNumber(plu.price_3),
    product_type: plu.product_type,
    ean: plu.ean ?? "",
    sku: plu.sku ?? "",
    group_id: plu.group_id,
    barcode_format_id: plu.barcode_format_id,
    label_format_id: plu.label_format_id,
    tare_id: plu.tare_id ?? "",
    tare_grams: plu.tare_grams ?? "",
    date_offset_1: plu.date_offset_1,
    date_print_control_1: plu.date_print_control_1,
    date_offset_2: plu.date_offset_2,
    date_print_control_2: plu.date_print_control_2,
    tax_rate_id_1: plu.tax_rate_id_1,
    tax_rate_id_2: plu.tax_rate_id_2,
  };

  for (let i = 1; i <= textAreaCount; i++) {
    record[`text_area_${i}`] = plu.text_areas[i - 1] ?? "";
  }

  Object.assign(record, {
    info_voucher_id: ext.info_voucher_id,
    barcode_enabled: ext.barcode_enabled,
    sales_only: ext.sales_only,
    logo_media_id: ext.logo_media_id,
    logo_enabled: ext.logo_enabled,
    logo_type: ext.logo_type,
    logo_promo_mode: ext.logo_promo_mode,
    price_base: ext.price_base,
    item_count: ext.item_count,
    open_plu: ext.open_plu,
    cost_price: centsToDecimalNumber(ext.cost_price),
    margin_percent: centsToDecimalNumber(ext.margin_basis_points),
    traceable: ext.traceable,
    trace_linked: ext.trace_linked,
    trace_scheme_id: ext.trace_scheme_id,
    trace_mode: ext.trace_mode,
    gtin: ext.gtin ?? "",
    nominal_weight: ext.nominal_weight,
    nominal_weight_id: ext.nominal_weight_id,
    nominal_volume: ext.nominal_volume,
    proportional_tare_percent: centsToDecimalNumber(ext.proportional_tare),
    container_tare_type: ext.container_tare_type,
    forced_tare: ext.forced_tare,
    override_sales_mode: ext.override_sales_mode,
    date_offset_3: ext.date_offset_3,
    date_print_control_3: ext.date_print_control_3,
    message_id_1: ext.message_id_1,
    message_id_2: ext.message_id_2,
    message_id_3: ext.extra_message_ids[0] ?? 0,
    message_id_4: ext.extra_message_ids[1] ?? 0,
    message_id_5: ext.extra_message_ids[2] ?? 0,
    message_id_6: ext.extra_message_ids[3] ?? 0,
    message_id_7: ext.extra_message_ids[4] ?? 0,
    message_id_8: ext.extra_message_ids[5] ?? 0,
    message_id_9: ext.extra_message_ids[6] ?? 0,
    message_id_10: ext.extra_message_ids[7] ?? 0,
    message_category_id_1: ext.message_category_ids[0] ?? 14,
    message_category_id_2: ext.message_category_ids[1] ?? 14,
    message_category_id_3: ext.message_category_ids[2] ?? 14,
    message_category_id_4: ext.message_category_ids[3] ?? 14,
    message_category_id_5: ext.message_category_ids[4] ?? 14,
    message_category_id_6: ext.message_category_ids[5] ?? 14,
    message_category_id_7: ext.message_category_ids[6] ?? 14,
    message_category_id_8: ext.message_category_ids[7] ?? 14,
    message_category_id_9: ext.message_category_ids[8] ?? 14,
    message_category_id_10: ext.message_category_ids[9] ?? 14,
    label_format_type_control: ext.label_format_type_control,
    nutritional_label_format_id: ext.nutritional_label_format_id,
    promo_enabled: ext.promo_enabled,
    promo_type: ext.promo_type,
    promo_discount_type: ext.promo_discount_type,
    promo_discount_percent: centsToDecimalNumber(ext.promo_discount_percent),
    promo_discount_amount: centsToDecimalNumber(ext.promo_discount_amount),
    promo_break_price_1: centsToDecimalNumber(ext.promo_break_price_1),
    promo_break_price_2: centsToDecimalNumber(ext.promo_break_price_2),
    promo_weight_break_1: ext.promo_weight_break_1,
    promo_weight_break_2: ext.promo_weight_break_2,
    promo_item_break_1: ext.promo_item_break_1,
    promo_item_break_2: ext.promo_item_break_2,
    promo_items_free: ext.promo_items_free,
    promo_weight_free: ext.promo_weight_free,
    promo_voucher_id: ext.promo_voucher_id,
    promo_voucher_amount: centsToDecimalNumber(ext.promo_voucher_amount),
    promo_time_period_id: ext.promo_time_period_id,
    promo_message_id: ext.promo_message_id,
    promo_print_message: ext.promo_print_message,
    promo_item_qty_limit: ext.promo_item_qty_limit,
    promo_weight_qty_limit: ext.promo_weight_qty_limit,
    promo_tx_limit: ext.promo_tx_limit,
  });

  return record;
}

function buildCsvRowForHeaders(plu: Plu, headers: string[], textAreaCount: number): string[] {
  const row = buildXlsxRow(plu, textAreaCount);
  const moneyKeys = new Set([
    "price_1",
    "price_2",
    "price_3",
    "cost_price",
    "margin_percent",
    "proportional_tare_percent",
    "promo_discount_percent",
    "promo_discount_amount",
    "promo_break_price_1",
    "promo_break_price_2",
    "promo_voucher_amount",
  ]);
  return headers.map((h) => {
    const val = row[h];
    if (val === undefined || val === null) {
      return "";
    }
    if (typeof val === "number" && moneyKeys.has(h)) {
      return val.toFixed(2);
    }
    return typeof val === "string" ? escapeCsvCell(val) : String(val);
  });
}

/**
 * Serializes a list of PLUs into RFC-4180 CSV with decimal prices (e.g. 45.00),
 * adapting exported columns to `fleetMode`.
 */
export function serializePlusToCsv(plus: Plu[], fleetMode: CatalogFleetMode = "mixed"): string {
  const { headers, textAreaCount } = buildExportHeaders(plus, fleetMode);
  const lines: string[] = [headers.join(",")];
  for (const plu of plus) {
    lines.push(buildCsvRowForHeaders(plu, headers, textAreaCount).join(","));
  }
  return lines.join("\n");
}

/**
 * Parses an RFC-4180 CSV string into domain `Plu` objects.
 */
export function parsePlusFromCsv(csv: string, storeId: string): Plu[] {
  const [headerRow, ...rows] = parseCsvRows(csv);
  const headers = (headerRow ?? []).map((h) => h.toLowerCase());
  const results: Plu[] = [];

  for (const values of rows) {
    const record: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      const key = headers[j];
      if (key) {
        record[key] = values[j] ?? "";
      }
    }
    const plu = buildPluFromRow(record, storeId);
    if (plu) {
      results.push(plu);
    }
  }
  return results;
}

/**
 * Exports PLUs to an Excel `.xlsx` binary buffer, adapting columns to `fleetMode`.
 */
export function exportPlusToXlsxBuffer(
  plus: Plu[],
  fleetMode: CatalogFleetMode = "mixed",
): Uint8Array {
  const { headers, textAreaCount } = buildExportHeaders(plus, fleetMode);
  const rows = plus.map((plu) => {
    const full = buildXlsxRow(plu, textAreaCount);
    const filtered: Record<string, string | number | boolean> = {};
    for (const h of headers) {
      const val = full[h];
      if (val !== undefined) {
        filtered[h] = val;
      }
    }
    return filtered;
  });

  const sheet = XLSX.utils.json_to_sheet(rows, { header: headers });
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "PLUs");
  const out = XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new Uint8Array(out);
}

export interface CatalogImportIssue {
  row: number | null;
  key: string | null;
  field: string;
  message: string;
}

export interface CatalogImportValidation {
  blockingErrors: CatalogImportIssue[];
  warnings: CatalogImportIssue[];
}

/**
 * Validates imported PLUs against the store's active `CatalogFleetMode`, flagging blocking
 * protocol incompatibilities for single-family fleets and cross-family warnings.
 */
export function validateImportedPlusForFleetMode(
  plus: Plu[],
  fleetMode: CatalogFleetMode,
): CatalogImportValidation {
  const blockingErrors: CatalogImportIssue[] = [];
  const warnings: CatalogImportIssue[] = [];

  for (let i = 0; i < plus.length; i++) {
    const plu = plus[i];
    if (!plu) {
      continue;
    }
    const row = i + 2; // 1-based header + row index
    const key = `${plu.key.did}:${plu.key.plu}`;
    const ext = normalizePluExtended(plu.extended);
    const ean = (plu.ean ?? "").trim();

    if (fleetMode === "xs_only") {
      if (plu.key.did > 99) {
        blockingErrors.push({
          row,
          key,
          field: "did",
          message: `DID ${plu.key.did} supera el máximo de XS (0–99).`,
        });
      }
      if (plu.key.plu > 9_999_999_999_999) {
        blockingErrors.push({
          row,
          key,
          field: "plu",
          message: `PLU ${plu.key.plu} tiene 14 dígitos (XS admite hasta 13).`,
        });
      }
      if (ean.length > 0 && /\D/.test(ean)) {
        blockingErrors.push({
          row,
          key,
          field: "ean",
          message: `EAN "${ean}" no numérico no es compatible con XS.`,
        });
      }
      if (plu.group_id > 99) {
        warnings.push({
          row,
          key,
          field: "group_id",
          message: `Grupo ${plu.group_id} > 99 se ajustará a 99 en XS.`,
        });
      }
      if (plu.label_format_id > 99) {
        warnings.push({
          row,
          key,
          field: "label_format_id",
          message: `Formato de etiqueta ${plu.label_format_id} > 99 usará PFID 0 en XS.`,
        });
      }
      if (ext.nominal_weight > 9999) {
        warnings.push({
          row,
          key,
          field: "nominal_weight",
          message: `Peso nominal ${ext.nominal_weight} g > 9,999 g se ajustará en XS.`,
        });
      }
      if (plu.tare_grams && plu.tare_grams > 0 && !plu.tare_id) {
        warnings.push({
          row,
          key,
          field: "tare_grams",
          message: `Tara directa ${plu.tare_grams} g (XTi) sin tare_id para XS.`,
        });
      }
      if (plu.text_areas.length > 6 || plu.button_text || plu.sku || ext.date_offset_3 > 0) {
        warnings.push({
          row,
          key,
          field: "xti_fields",
          message: "Contiene campos exclusivos de XTi que XS ignorará.",
        });
      }
    } else if (fleetMode === "xti_only") {
      if (plu.key.did === 0) {
        blockingErrors.push({
          row,
          key,
          field: "did",
          message: "DID 0 no es soportado en básculas XTi (requiere DID >= 1).",
        });
      }
      if (plu.date_print_control_1 === 4 || plu.date_print_control_2 === 4) {
        warnings.push({
          row,
          key,
          field: "date_print_control",
          message: "Control de fecha 4 (XS) se ajustará a 3 en XTi.",
        });
      }
      if (plu.price_3 > 0) {
        warnings.push({
          row,
          key,
          field: "price_3",
          message: "Precio 3 (XS) no existe en XTi.",
        });
      }
      if (
        plu.product_type === "fixed_price" ||
        plu.product_type === "manual_weight" ||
        plu.product_type === "negative_by_count"
      ) {
        warnings.push({
          row,
          key,
          field: "product_type",
          message: `Tipo "${plu.product_type}" (XS) se mapeará al tipo equivalente en XTi.`,
        });
      }
    } else {
      if (plu.key.did === 0 || plu.key.did > 99) {
        warnings.push({
          row,
          key,
          field: "did",
          message:
            plu.key.did === 0
              ? "DID 0 solo aplica en XS (requiere remapeo/omisión en XTi)."
              : `DID ${plu.key.did} > 99 solo aplica en XTi.`,
        });
      }
      if (plu.key.plu > 9_999_999_999_999) {
        warnings.push({
          row,
          key,
          field: "plu",
          message: "PLU de 14 dígitos solo es compatible con XTi.",
        });
      }
      if (ean.length > 0 && /\D/.test(ean)) {
        warnings.push({
          row,
          key,
          field: "ean",
          message: `EAN "${ean}" no numérico solo es compatible con XTi.`,
        });
      } else if (ean.length > 1 && ean.startsWith("0")) {
        warnings.push({
          row,
          key,
          field: "ean",
          message: `EAN "${ean}" perderá ceros iniciales en XS.`,
        });
      }
    }
  }

  return { blockingErrors, warnings };
}

/**
 * Parses PLUs from an Excel `.xlsx` binary buffer.
 */
export function parsePlusFromXlsxBuffer(buffer: ArrayBuffer | Uint8Array, storeId: string): Plu[] {
  const workbook = XLSX.read(buffer, { type: "array" });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    return [];
  }
  const sheet = workbook.Sheets[firstSheetName];
  if (!sheet) {
    return [];
  }
  const rows = XLSX.utils.sheet_to_json<Record<string, CellValue>>(sheet);
  const results: Plu[] = [];
  for (const rawRow of rows) {
    const normalized: Record<string, CellValue> = {};
    for (const [k, v] of Object.entries(rawRow)) {
      normalized[k.toLowerCase().trim()] = v;
    }
    const plu = buildPluFromRow(normalized, storeId);
    if (plu) {
      results.push(plu);
    }
  }
  return results;
}

/**
 * Applies a percentage or fixed-cents price adjustment across a batch of PLUs (clamped to >= 0).
 */
export function applyBulkPriceAdjustment(plus: Plu[], adjustment: BulkPriceAdjustment): Plu[] {
  const now = new Date().toISOString();
  return plus.map((plu) => {
    const nextPrice =
      adjustment.mode === "percent"
        ? Math.round(plu.price_1 * (1 + adjustment.value / 100))
        : plu.price_1 + Math.round(adjustment.value);

    return {
      ...plu,
      price_1: Math.max(0, nextPrice),
      delta_hash: "",
      meta: {
        ...plu.meta,
        updated_at: now,
      },
    };
  });
}
