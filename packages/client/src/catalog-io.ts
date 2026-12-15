import * as XLSX from "xlsx";

import { DEFAULT_PLU_EXTENDED, normalizePluExtended } from "./plu-extended.js";
import type { BulkPriceAdjustment, Plu, PluExtended, ProductType } from "./types.js";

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
  "nominal_volume",
  "proportional_tare_percent",
  "container_tare_type",
  "message_id_1",
  "message_id_2",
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

function buildExportHeaders(plus: Plu[]): { headers: string[]; textAreaCount: number } {
  let textAreaCount = BASE_TEXT_AREA_COUNT;
  for (const plu of plus) {
    if (plu.text_areas.length > textAreaCount) {
      textAreaCount = plu.text_areas.length;
    }
  }
  return {
    headers: [...CORE_HEADERS, ...buildTextAreaHeaders(textAreaCount), ...EXTENDED_HEADERS],
    textAreaCount,
  };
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
      9999,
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
    message_id_1: parseClampedInt(row.message_id_1, DEFAULT_PLU_EXTENDED.message_id_1, 0, 99),
    message_id_2: parseClampedInt(row.message_id_2, DEFAULT_PLU_EXTENDED.message_id_2, 0, 99),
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

function centsToDecimalString(cents: number): string {
  return (cents / 100).toFixed(2);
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
    nominal_volume: ext.nominal_volume,
    proportional_tare_percent: centsToDecimalNumber(ext.proportional_tare),
    container_tare_type: ext.container_tare_type,
    message_id_1: ext.message_id_1,
    message_id_2: ext.message_id_2,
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

function buildCsvRow(plu: Plu, textAreaCount: number): string[] {
  const ext = normalizePluExtended(plu.extended);
  const core: string[] = [
    String(plu.key.did),
    String(plu.key.plu),
    escapeCsvCell(plu.description),
    escapeCsvCell(plu.button_text ?? ""),
    centsToDecimalString(plu.price_1),
    centsToDecimalString(plu.price_2),
    centsToDecimalString(plu.price_3),
    plu.product_type,
    escapeCsvCell(plu.ean ?? ""),
    escapeCsvCell(plu.sku ?? ""),
    String(plu.group_id),
    String(plu.barcode_format_id),
    String(plu.label_format_id),
    plu.tare_id !== null ? String(plu.tare_id) : "",
    plu.tare_grams !== null ? String(plu.tare_grams) : "",
    String(plu.date_offset_1),
    String(plu.date_print_control_1),
    String(plu.date_offset_2),
    String(plu.date_print_control_2),
    String(plu.tax_rate_id_1),
    String(plu.tax_rate_id_2),
  ];

  for (let i = 0; i < textAreaCount; i++) {
    core.push(escapeCsvCell(plu.text_areas[i] ?? ""));
  }

  core.push(
    String(ext.info_voucher_id),
    String(ext.barcode_enabled),
    String(ext.sales_only),
    String(ext.logo_media_id),
    String(ext.logo_enabled),
    String(ext.logo_type),
    String(ext.logo_promo_mode),
    String(ext.price_base),
    String(ext.item_count),
    String(ext.open_plu),
    centsToDecimalString(ext.cost_price),
    centsToDecimalString(ext.margin_basis_points),
    String(ext.traceable),
    String(ext.trace_linked),
    String(ext.trace_scheme_id),
    String(ext.trace_mode),
    escapeCsvCell(ext.gtin ?? ""),
    String(ext.nominal_weight),
    String(ext.nominal_volume),
    centsToDecimalString(ext.proportional_tare),
    String(ext.container_tare_type),
    String(ext.message_id_1),
    String(ext.message_id_2),
    String(ext.label_format_type_control),
    String(ext.nutritional_label_format_id),
    String(ext.promo_enabled),
    String(ext.promo_type),
    String(ext.promo_discount_type),
    centsToDecimalString(ext.promo_discount_percent),
    centsToDecimalString(ext.promo_discount_amount),
    centsToDecimalString(ext.promo_break_price_1),
    centsToDecimalString(ext.promo_break_price_2),
    String(ext.promo_weight_break_1),
    String(ext.promo_weight_break_2),
    String(ext.promo_item_break_1),
    String(ext.promo_item_break_2),
    String(ext.promo_items_free),
    String(ext.promo_weight_free),
    String(ext.promo_voucher_id),
    centsToDecimalString(ext.promo_voucher_amount),
    String(ext.promo_time_period_id),
    String(ext.promo_message_id),
    String(ext.promo_print_message),
    String(ext.promo_item_qty_limit),
    String(ext.promo_weight_qty_limit),
    String(ext.promo_tx_limit),
  );

  return core;
}

/**
 * Serializes a list of PLUs into RFC-4180 CSV with decimal prices (e.g. 45.00).
 */
export function serializePlusToCsv(plus: Plu[]): string {
  const { headers, textAreaCount } = buildExportHeaders(plus);
  const lines: string[] = [headers.join(",")];
  for (const plu of plus) {
    lines.push(buildCsvRow(plu, textAreaCount).join(","));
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
 * Exports PLUs to an Excel `.xlsx` binary buffer.
 */
export function exportPlusToXlsxBuffer(plus: Plu[]): Uint8Array {
  const { headers, textAreaCount } = buildExportHeaders(plus);
  const rows = plus.map((plu) => buildXlsxRow(plu, textAreaCount));

  const sheet = XLSX.utils.json_to_sheet(rows, { header: headers });
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "PLUs");
  const out = XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new Uint8Array(out);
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
