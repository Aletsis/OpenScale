import { describe, expect, it } from "vitest";
import {
  BARCODE_PRESETS,
  blocksToTemplate,
  computeEanCheckDigit,
  computeInternalCheckDigit,
  encodeBarcodeToBars,
  mxDefinitionToXsTemplate,
  parseBarcodeDefinition,
  parseTemplateToBlocks,
  resolveBarcodeTemplate,
  xsTemplateToMxDefinition,
} from "./barcode-renderer.js";
import type { BarcodeFormat, Plu } from "./types.js";

function samplePlu(): Plu {
  return {
    id: "plu-1",
    key: { did: 3, plu: 42 },
    description: "Jamón Serrano",
    button_text: null,
    price_1: 12500,
    price_2: 0,
    price_3: 0,
    product_type: "by_weight",
    ean: null,
    sku: null,
    group_id: 1,
    barcode_format_id: 1,
    label_format_id: 1,
    tare_id: null,
    tare_grams: null,
    date_offset_1: 7,
    date_print_control_1: 0,
    date_offset_2: 5,
    date_print_control_2: 0,
    tax_rate_id_1: 0,
    tax_rate_id_2: 0,
    text_areas: [],
    delta_hash: "hash-1",
    meta: {
      store_id: "store-1",
      sync_version: 1,
      updated_at: "2026-01-01T00:00:00Z",
      deleted_at: null,
    },
  };
}

describe("barcode-renderer", () => {
  it("computes standard EAN-13 check digit correctly including mod 0 case", () => {
    expect(computeEanCheckDigit("201000100500")).toBe("1");
    expect(computeEanCheckDigit("000000000000")).toBe("0");
  });

  it("computes 4-digit and 5-digit internal check digits", () => {
    expect(computeInternalCheckDigit("9876")).toMatch(/^\d$/);
    expect(computeInternalCheckDigit("12345")).toMatch(/^\d$/);
  });

  it("parses barcode definitions with defaults, partial overrides, and malformed JSON", () => {
    expect(parseBarcodeDefinition(null)).toEqual({
      bmc: 0,
      bt: 3,
      bpd: 1,
      subtype: 3,
      template: "2NNAAAAWWWWWC",
    });

    const validFmt: BarcodeFormat = {
      id: "bf-1",
      bid: 1,
      name: "Custom",
      definition_json: JSON.stringify({
        bmc: 1,
        bt: 1,
        bpd: 10,
        subtype: 2,
        template: "02AAAAVPPPPPC",
      }),
      meta: {
        store_id: "store-1",
        sync_version: 1,
        updated_at: "2026-01-01T00:00:00Z",
        deleted_at: null,
      },
    };
    expect(parseBarcodeDefinition(validFmt)).toEqual({
      bmc: 1,
      bt: 1,
      bpd: 10,
      subtype: 2,
      template: "02AAAAVPPPPPC",
    });

    expect(
      parseBarcodeDefinition({
        ...validFmt,
        definition_json: JSON.stringify({ bpd: 0 }),
      }),
    ).toEqual({
      bmc: 0,
      bt: 3,
      bpd: 1,
      subtype: 3,
      template: "2NNAAAAWWWWWC",
    });

    expect(
      parseBarcodeDefinition({
        ...validFmt,
        definition_json: "{invalid json",
      }),
    ).toEqual({
      bmc: 0,
      bt: 3,
      bpd: 1,
      subtype: 3,
      template: "2NNAAAAWWWWWC",
    });
  });

  it("resolves BFD weight template and encodes 95-module EAN-13 SVG bars", () => {
    const resolved = resolveBarcodeTemplate(
      { bmc: 0, bt: 3, bpd: 1, subtype: 3, template: "2NNAAAAWWWWWC" },
      null,
      0.5,
    );
    expect(resolved.code).toHaveLength(13);
    expect(resolved.valid).toBe(true);
    const svg = encodeBarcodeToBars(resolved.code, 3);
    expect(svg.totalModules).toBe(95);
    expect(svg.bars.length).toBeGreaterThan(20);
  });

  it("resolves price, unit price, quantity, internal check digit, and literal tokens with a real PLU", () => {
    const plu = samplePlu();
    const resolved = resolveBarcodeTemplate(
      { bmc: 0, bt: 3, bpd: 10, subtype: 3, template: "02AAAAVPPPPPC" },
      plu,
      0.5,
    );
    expect(resolved.code).toHaveLength(13);
    expect(resolved.valid).toBe(true);
    expect(resolved.segments.some((s) => s.token === "V")).toBe(true);
    expect(resolved.segments.some((s) => s.token === "C")).toBe(true);

    const extra = resolveBarcodeTemplate(
      { bmc: 0, bt: 99, bpd: 0, subtype: 3, template: "UUUVX" },
      plu,
      2.4,
    );
    expect(extra.symbology).toBe("BT 99");
    expect(extra.valid).toBe(true);
    expect(extra.segments.some((s) => s.token === "U")).toBe(true);

    // On Avery Berkel XS, 'Q' is printed literally ('QQ'); 'W' (TRNLN_TQ) encodes pieces for by_count PLUs
    const literalQSimple = resolveBarcodeTemplate(
      { bmc: 0, bt: 7, bpd: 1, subtype: 3, template: "2AAAAAAQQ" },
      { ...plu, product_type: "by_count" },
      3,
    );
    expect(literalQSimple.valid).toBe(false);
    expect(literalQSimple.code).toContain("QQ");
    expect(literalQSimple.warnings.some((w) => w.includes("'Q'") && w.includes("'W'"))).toBe(true);

    const literalQHybrid = resolveBarcodeTemplate(
      { bmc: 0, bt: 7, bpd: 1, subtype: 3, template: "2AAAAAAQQ%%+3.2%%" },
      { ...plu, product_type: "by_count" },
      3,
      { operatorPayroll: "0847" },
    );
    expect(literalQHybrid.valid).toBe(false);
    expect(literalQHybrid.code).toBe("2000042QQ0847");
    expect(literalQHybrid.warnings.some((w) => w.includes("'Q'") && w.includes("'W'"))).toBe(true);

    const byCountWeightToken = resolveBarcodeTemplate(
      { bmc: 0, bt: 3, bpd: 1, subtype: 3, template: "2AAAAAAWWWWWC" },
      { ...plu, product_type: "by_count" },
      3,
    );
    expect(byCountWeightToken.valid).toBe(true);
    expect(byCountWeightToken.code.startsWith("200004200003")).toBe(true);
  });

  it("reports warnings when template length mismatches fixed-length symbology", () => {
    const resolved = resolveBarcodeTemplate(
      { bmc: 0, bt: 0, bpd: 1, subtype: 3, template: "2NNAAAA" },
      null,
      1,
    );
    expect(resolved.valid).toBe(false);
    expect(resolved.warnings).toHaveLength(1);
  });

  it("encodes EAN-8, UPC-A, and generic 1D fallbacks", () => {
    const ean8 = encodeBarcodeToBars("12345670", 0);
    expect(ean8.totalModules).toBe(67);
    expect(ean8.bars.length).toBeGreaterThan(10);

    const upcA = encodeBarcodeToBars("012345678905", 1);
    expect(upcA.totalModules).toBe(95);

    // Invalid lengths fall back to generic 1D encoder
    const badEan13 = encodeBarcodeToBars("123", 3);
    expect(badEan13.totalModules).toBeGreaterThan(30);

    const badEan8 = encodeBarcodeToBars("123", 0);
    expect(badEan8.totalModules).toBeGreaterThan(30);

    const badUpcA = encodeBarcodeToBars("123", 1);
    expect(badUpcA.totalModules).toBeGreaterThan(30);

    const generic = encodeBarcodeToBars("CODE128", 7);
    expect(generic.totalModules).toBe(11 + 7 * 11 + 13);

    const emptyFallback = encodeBarcodeToBars("", 7);
    expect(emptyFallback.totalModules).toBe(11 + 13 * 11 + 13);
  });

  it("resolves 13-digit operator ID (NN) + PLU + weight template and warns on O or EAN-128", () => {
    const plu = samplePlu(); // did=3, plu=42
    const resolved = resolveBarcodeTemplate(
      { bmc: 0, bt: 3, bpd: 1, subtype: 3, template: "2NNAAAAWWWWWC" },
      plu,
      1.25,
      { operatorPayroll: "847", operatorId: 5 },
    );
    expect(resolved.valid).toBe(true);
    expect(resolved.warnings).toHaveLength(0);
    expect(resolved.code).toHaveLength(13);
    expect(resolved.code.startsWith("205004201250")).toBe(true);
    expect(resolved.code.endsWith(computeEanCheckDigit("205004201250"))).toBe(true);

    const ean128Warning = resolveBarcodeTemplate(
      { bmc: 0, bt: 5, bpd: 1, subtype: 3, template: "2NNAAAAWWWWWC" },
      plu,
      1.25,
      { operatorId: 5 },
    );
    expect(ean128Warning.valid).toBe(false);
    expect(ean128Warning.warnings[0]).toContain("Code 128");

    const literalOWarning = resolveBarcodeTemplate(
      { bmc: 0, bt: 7, bpd: 1, subtype: 3, template: "2OOAAAAWWWWWC" },
      plu,
      0.5,
      { operatorId: 12 },
    );
    expect(literalOWarning.valid).toBe(false);
    expect(literalOWarning.warnings.some((w) => w.includes("'O'"))).toBe(true);
  });

  it("round-trips visual builder blocks including fixed prefixes, known tokens, and custom tokens", () => {
    const blocks = parseTemplateToBlocks("2NNAAAAWWWWWC");
    expect(blocks.map((b) => ({ kind: b.kind, token: b.token, length: b.length }))).toEqual([
      { kind: "fixed", token: "2", length: 1 },
      { kind: "N", token: "N", length: 2 },
      { kind: "A", token: "A", length: 4 },
      { kind: "W", token: "W", length: 5 },
      { kind: "C", token: "C", length: 1 },
    ]);
    expect(blocksToTemplate(blocks)).toBe("2NNAAAAWWWWWC");

    const customBlocks = parseTemplateToBlocks("02SSSSAAAAWWWWW");
    expect(customBlocks[1]).toMatchObject({ kind: "custom", token: "S", length: 4 });
    expect(blocksToTemplate(customBlocks)).toBe("02SSSSAAAAWWWWW");

    expect(BARCODE_PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const preset of BARCODE_PRESETS) {
      expect(blocksToTemplate(parseTemplateToBlocks(preset.def.template))).toBe(
        preset.def.template,
      );
    }

    const opNameBlocks = parseTemplateToBlocks("2AAAAAAWWWWW%%+3.2%%");
    expect(opNameBlocks.map((b) => ({ kind: b.kind, token: b.token, length: b.length }))).toEqual([
      { kind: "fixed", token: "2", length: 1 },
      { kind: "A", token: "A", length: 6 },
      { kind: "W", token: "W", length: 5 },
      { kind: "op_name", token: "%%+3.2%%", length: 4 },
    ]);
    expect(blocksToTemplate(opNameBlocks)).toBe("2AAAAAAWWWWW%%+3.2%%");
  });

  it("resolves MXBusiness %%...%% expanded macro templates including operator name (%%+3.2%%) and checksum", () => {
    const plu = { ...samplePlu(), ean: "101002" };

    // 1. Standard MXBusiness EAN-13 macro with !CHK1
    const ean13Macro = resolveBarcodeTemplate(
      {
        bmc: 0,
        bt: 3,
        bpd: 1,
        subtype: 3,
        template:
          "2%%+.'PLU_EAN'!X'1','6'!AR,'6','0'!T'6'%%%%+.'TRNLN_TQ'!AR,'5','0'!T'5'%%%%+!CHK1%%",
      },
      plu,
      0.285,
    );
    expect(ean13Macro.valid).toBe(true);
    expect(ean13Macro.code).toBe("2101002002851");

    // 2. Native XS200 hybrid format (converted by LegacyXForm.dll): 2AAAAAAWWWWW%%+3.2%%
    const xsHybrid = resolveBarcodeTemplate(
      {
        bmc: 0,
        bt: 7,
        bpd: 1,
        subtype: 3,
        template: "2AAAAAAWWWWW%%+3.2%%",
      },
      plu,
      0.285,
      { operatorPayroll: "0847", operatorId: 5 },
    );
    expect(xsHybrid.valid).toBe(true);
    expect(xsHybrid.code).toBe("2000042002850847");
    expect(xsHybrid.segments.some((s) => s.token === "OP.NOM" && s.value === "0847")).toBe(true);

    // 3. MXBusiness Code 128 macro with Operator Name / Payroll (%%+3.2%%)
    const opNameMacro = resolveBarcodeTemplate(
      {
        bmc: 0,
        bt: 7,
        bpd: 1,
        subtype: 3,
        template:
          "2%%+.'PLU_EAN'!X'1','6'!AR,'6','0'!T'6'%%%%+.'TRNLN_TQ'!AR,'5','0'!T'5'%%%%+3.2%%",
      },
      plu,
      0.285,
      { operatorPayroll: "0847", operatorId: 5 },
    );
    expect(opNameMacro.valid).toBe(true);
    expect(opNameMacro.code).toBe("2101002002850847");
    expect(opNameMacro.segments.some((s) => s.token === "OP.NOM" && s.value === "0847")).toBe(true);
  });

  it("round-trips between Simple Format (XS) and MXBusiness Barcode Definition", () => {
    const simple = "2AAAAAAWWWWW%%+3.2%%";
    const expectedMx =
      "2%%+.'PLU_EAN'!X'1','6'!AR,'6','0'!T'6'%%%%+.'TRNLN_TQ'!AR,'5','0'!T'5'%%%%+3.2%%";

    expect(xsTemplateToMxDefinition(simple)).toBe(expectedMx);
    expect(mxDefinitionToXsTemplate(expectedMx)).toBe(simple);

    // Parsing a full MXBusiness definition still produces the exact 4 clean visual blocks
    const blocksFromMx = parseTemplateToBlocks(expectedMx);
    expect(blocksFromMx.map((b) => ({ kind: b.kind, token: b.token, length: b.length }))).toEqual([
      { kind: "fixed", token: "2", length: 1 },
      { kind: "A", token: "A", length: 6 },
      { kind: "W", token: "W", length: 5 },
      { kind: "op_name", token: "%%+3.2%%", length: 4 },
    ]);

    // Checksum + price verifier round-trip
    const ean13Price = "02AAAAVPPPPPC";
    expect(mxDefinitionToXsTemplate(xsTemplateToMxDefinition(ean13Price))).toBe(ean13Price);
  });
});
