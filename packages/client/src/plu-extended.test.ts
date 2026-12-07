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

  it("computes margin basis points and inverse sale price accurately", () => {
    expect(calculateMarginBasisPoints(0, 500)).toBe(0);
    expect(calculateMarginBasisPoints(10000, 7500)).toBe(2500);
    expect(calculateMarginBasisPoints(5000, 7500)).toBe(-5000);
    expect(calculateSalePriceFromMargin(7500, 2500)).toBe(10000);
    expect(calculateSalePriceFromMargin(0, 2500)).toBe(0);
    expect(calculateSalePriceFromMargin(5000, 10000)).toBe(5000);
  });
});
