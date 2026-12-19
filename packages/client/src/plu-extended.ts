import type { PluExtended } from "./types.js";

export const DEFAULT_PLU_EXTENDED: PluExtended = {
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
  cost_price: 0,
  margin_basis_points: 0,
  traceable: false,
  trace_linked: false,
  trace_scheme_id: 1,
  trace_mode: 0,
  gtin: null,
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
  extra_message_ids: [],
  message_category_ids: [],
  label_format_type_control: 0,
  nutritional_label_format_id: 100,
  promo_enabled: false,
  promo_type: 0,
  promo_discount_type: 1,
  promo_discount_percent: 0,
  promo_discount_amount: 0,
  promo_break_price_1: 0,
  promo_break_price_2: 0,
  promo_weight_break_1: 0,
  promo_weight_break_2: 0,
  promo_item_break_1: 0,
  promo_item_break_2: 0,
  promo_items_free: 0,
  promo_weight_free: 0,
  promo_voucher_id: 0,
  promo_voucher_amount: 0,
  promo_time_period_id: 0,
  promo_message_id: 0,
  promo_print_message: 0,
  promo_item_qty_limit: 0,
  promo_weight_qty_limit: 0,
  promo_tx_limit: 0,
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

export function normalizePluExtended(raw?: Partial<PluExtended> | null): PluExtended {
  const src = raw ?? {};
  const priceBaseRaw = clampInt(src.price_base, DEFAULT_PLU_EXTENDED.price_base, 1, 10);
  const priceBase = priceBaseRaw === 4 || priceBaseRaw === 10 ? priceBaseRaw : 1;
  const gtin =
    typeof src.gtin === "string" && src.gtin.trim().length > 0
      ? src.gtin.trim().slice(0, 14)
      : null;

  const osmRaw = clampInt(src.override_sales_mode, DEFAULT_PLU_EXTENDED.override_sales_mode, 0, 34);
  const overrideSalesMode =
    osmRaw === 0 || osmRaw === 25 || osmRaw === 33 || osmRaw === 34 ? osmRaw : 34;
  const extraMessageIds = Array.isArray(src.extra_message_ids)
    ? src.extra_message_ids.slice(0, 8).map((v) => clampInt(v, 0, 0, 999_999))
    : [];
  while (extraMessageIds.length > 0 && extraMessageIds[extraMessageIds.length - 1] === 0) {
    extraMessageIds.pop();
  }
  const messageCategoryIds = Array.isArray(src.message_category_ids)
    ? src.message_category_ids.slice(0, 10).map((v) => clampInt(v, 14, 1, 9999))
    : [];
  while (
    messageCategoryIds.length > 0 &&
    messageCategoryIds[messageCategoryIds.length - 1] === 14
  ) {
    messageCategoryIds.pop();
  }

  return {
    info_voucher_id: clampInt(src.info_voucher_id, 0, 0, 99),
    barcode_enabled: asBool(src.barcode_enabled, true),
    sales_only: asBool(src.sales_only, false),
    logo_media_id: clampInt(src.logo_media_id, 0, 0, 99),
    logo_enabled: asBool(src.logo_enabled, false),
    logo_type: clampInt(src.logo_type, 0, 0, 1),
    logo_promo_mode: clampInt(src.logo_promo_mode, 0, 0, 1),
    price_base: priceBase,
    item_count: clampInt(src.item_count, 1, 1, 99),
    open_plu: asBool(src.open_plu, false),
    cost_price: clampInt(src.cost_price, 0, 0, 99_999_999),
    margin_basis_points: clampInt(src.margin_basis_points, 0, -100_000, 10_000),
    traceable: asBool(src.traceable, false),
    trace_linked: asBool(src.trace_linked, false),
    trace_scheme_id: clampInt(src.trace_scheme_id, 1, 1, 9),
    trace_mode: clampInt(src.trace_mode, 0, 0, 1),
    gtin,
    nominal_weight: clampInt(src.nominal_weight, 0, 0, 999_999),
    nominal_weight_id: clampInt(src.nominal_weight_id, 0, 0, 99),
    nominal_volume: clampInt(src.nominal_volume, 0, 0, 65000),
    proportional_tare: clampInt(src.proportional_tare, 0, 0, 9999),
    container_tare_type: clampInt(src.container_tare_type, 0, 0, 1),
    forced_tare: clampInt(src.forced_tare, 0, 0, 4),
    override_sales_mode: overrideSalesMode,
    date_offset_3: clampInt(src.date_offset_3, 0, 0, 999),
    date_print_control_3: clampInt(src.date_print_control_3, 0, 0, 3),
    message_id_1: clampInt(src.message_id_1, 0, 0, 999_999),
    message_id_2: clampInt(src.message_id_2, 0, 0, 999_999),
    extra_message_ids: extraMessageIds,
    message_category_ids: messageCategoryIds,
    label_format_type_control: clampInt(src.label_format_type_control, 0, 0, 4),
    nutritional_label_format_id: clampInt(src.nutritional_label_format_id, 100, 0, 103),
    promo_enabled: asBool(src.promo_enabled, false),
    promo_type: clampInt(src.promo_type, 0, 0, 11),
    promo_discount_type: clampInt(src.promo_discount_type, 1, 1, 2),
    promo_discount_percent: clampInt(src.promo_discount_percent, 0, 0, 9999),
    promo_discount_amount: clampInt(src.promo_discount_amount, 0, 0, 99_999_999),
    promo_break_price_1: clampInt(src.promo_break_price_1, 0, 0, 99_999_999),
    promo_break_price_2: clampInt(src.promo_break_price_2, 0, 0, 99_999_999),
    promo_weight_break_1: clampInt(src.promo_weight_break_1, 0, 0, 999_999),
    promo_weight_break_2: clampInt(src.promo_weight_break_2, 0, 0, 999_999),
    promo_item_break_1: clampInt(src.promo_item_break_1, 0, 0, 999),
    promo_item_break_2: clampInt(src.promo_item_break_2, 0, 0, 999),
    promo_items_free: clampInt(src.promo_items_free, 0, 0, 999_999),
    promo_weight_free: clampInt(src.promo_weight_free, 0, 0, 999_999),
    promo_voucher_id: clampInt(src.promo_voucher_id, 0, 0, 99),
    promo_voucher_amount: clampInt(src.promo_voucher_amount, 0, 0, 99_999_999),
    promo_time_period_id: clampInt(src.promo_time_period_id, 0, 0, 99),
    promo_message_id: clampInt(src.promo_message_id, 0, 0, 99),
    promo_print_message: clampInt(src.promo_print_message, 0, 0, 1),
    promo_item_qty_limit: clampInt(src.promo_item_qty_limit, 0, 0, 99_999_999),
    promo_weight_qty_limit: clampInt(src.promo_weight_qty_limit, 0, 0, 999_999),
    promo_tx_limit: clampInt(src.promo_tx_limit, 0, 0, 99_999_999),
  };
}

/**
 * Computes gross margin in basis points (`2500` = `25.00%`) from sale price and cost price (cents).
 * Returns `0` when sale price is zero or negative.
 */
export function calculateMarginBasisPoints(salePriceCents: number, costPriceCents: number): number {
  if (salePriceCents <= 0) {
    return 0;
  }
  const raw = Math.round(((salePriceCents - costPriceCents) / salePriceCents) * 10_000);
  return Math.min(10_000, Math.max(-100_000, raw));
}

/**
 * Computes sale price in cents from cost price (cents) and target gross margin in basis points.
 */
export function calculateSalePriceFromMargin(
  costPriceCents: number,
  marginBasisPoints: number,
): number {
  if (costPriceCents <= 0 || marginBasisPoints >= 10_000) {
    return Math.max(0, Math.trunc(costPriceCents));
  }
  const factor = 1 - marginBasisPoints / 10_000;
  if (factor <= 0) {
    return Math.max(0, Math.trunc(costPriceCents));
  }
  return Math.max(0, Math.round(costPriceCents / factor));
}
