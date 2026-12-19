import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLU_EXTENDED,
  calculateMarginBasisPoints,
  calculateSalePriceFromMargin,
  normalizePluExtended,
} from "./plu-extended.js";

describe("plu-extended", () => {
  it("normalizes undefined or partial objects with MXBusiness defaults", () => {
    expect(normalizePluExtended(undefined)).toEqual(DEFAULT_PLU_EXTENDED);
    const normalized = normalizePluExtended({
      info_voucher_id: 150,
      barcode_enabled: false,
      price_base: 7,
      item_count: 0,
      trace_scheme_id: 20,
      gtin: "  7501055300075  ",
    });
    expect(normalized.info_voucher_id).toBe(99);
    expect(normalized.barcode_enabled).toBe(false);
    expect(normalized.price_base).toBe(1);
    expect(normalized.item_count).toBe(1);
    expect(normalized.trace_scheme_id).toBe(9);
    expect(normalized.gtin).toBe("7501055300075");
  });

  it("preserves valid price_base values 4 and 10 and trims empty GTIN to null", () => {
    expect(normalizePluExtended({ price_base: 4 }).price_base).toBe(4);
    expect(normalizePluExtended({ price_base: 10 }).price_base).toBe(10);
    expect(normalizePluExtended({ gtin: "   " }).gtin).toBeNull();
  });

  it("normalizes XTi extended fields (NWV up to 999999, NWID, DO3/DPC3, OSM, FT, STRID3..10, STTID1..10)", () => {
    const normalized = normalizePluExtended({
      nominal_weight: 250_000,
      nominal_weight_id: 120,
      forced_tare: 9,
      override_sales_mode: 25,
      date_offset_3: 1500,
      date_print_control_3: 4,
      message_id_1: 120_000,
      extra_message_ids: [300, 0, 500, 0, 0],
      message_category_ids: [1, 2, 14, 14],
    });
    expect(normalized.nominal_weight).toBe(250_000);
    expect(normalized.nominal_weight_id).toBe(99);
    expect(normalized.forced_tare).toBe(4);
    expect(normalized.override_sales_mode).toBe(25);
    expect(normalized.date_offset_3).toBe(999);
    expect(normalized.date_print_control_3).toBe(3);
    expect(normalized.message_id_1).toBe(120_000);
    expect(normalized.extra_message_ids).toEqual([300, 0, 500]);
    expect(normalized.message_category_ids).toEqual([1, 2]);
    expect(normalizePluExtended({ override_sales_mode: 99 }).override_sales_mode).toBe(34);
  });

  it("computes margin basis points and inverse sale price accurately", () => {
    expect(calculateMarginBasisPoints(0, 500)).toBe(0);
    expect(calculateMarginBasisPoints(10000, 7500)).toBe(2500);
    expect(calculateMarginBasisPoints(5000, 7500)).toBe(-5000);
    expect(calculateSalePriceFromMargin(7500, 2500)).toBe(10000);
    expect(calculateSalePriceFromMargin(0, 2500)).toBe(0);
    expect(calculateSalePriceFromMargin(5000, 10000)).toBe(5000);
  });
});
