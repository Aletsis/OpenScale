import { describe, expect, it } from "vitest";
import type { BarcodeFormat, Plu } from "./types.js";
import {
  DEFAULT_XTI_BARCODE_DEF,
  XTI_BARCODE_PRESETS,
  encodeXtiBarcodeToBars,
  parseXtiBarcodeDefinition,
  parseXtiBfdToBlocks,
  resolveXtiBarcode,
  xtiBlockMeta,
  xtiBlocksToBfd,
} from "./xti-barcode-renderer.js";

const samplePlu: Plu = {
  id: "plu-1",
  key: { did: 1, plu: 1234 },
  description: "Pechuga de Pollo",
  button_text: null,
  price_1: 8950,
  price_2: 0,
  price_3: 0,
  product_type: "by_weight",
  ean: "0212340000000",
  sku: null,
  group_id: 1,
  barcode_format_id: 1,
  label_format_id: 1,
  tare_id: null,
  tare_grams: null,
  date_offset_1: 3,
  date_print_control_1: 0,
  date_offset_2: 0,
  date_print_control_2: 0,
  tax_rate_id_1: 1,
  tax_rate_id_2: 0,
  text_areas: [],
  delta_hash: "hash-xti-1",
  meta: {
    store_id: "store-1",
    sync_version: 1,
    updated_at: "2026-01-01T00:00:00Z",
    deleted_at: null,
  },
};

describe("xti-barcode-renderer", () => {
  it("parses XTi BarcodeFormat JSON safely with defaults", () => {
    expect(parseXtiBarcodeDefinition(null)).toEqual(DEFAULT_XTI_BARCODE_DEF);

    const parsed = parseXtiBarcodeDefinition(
      JSON.stringify({
        family: "avery_berkel_xti",
        bmc: 1,
        bt: 6,
        bpd: 10,
        bfd: "29%%+.TRN_CN!T10!AR,10,0%%",
      }),
    );
    expect(parsed).toEqual({
      family: "avery_berkel_xti",
      bmc: 1,
      bt: 6,
      bpd: 10,
      bfd: "29%%+.TRN_CN!T10!AR,10,0%%",
    });

    // Invalid BT (4 is reserved on XTi) falls back to 0 (EAN-13)
    const fallback = parseXtiBarcodeDefinition(
      JSON.stringify({ bt: 4, bmc: 0, bpd: 5, bfd: "02" }),
    );
    expect(fallback.bt).toBe(0);
    expect(fallback.bmc).toBe(3);
    expect(fallback.bpd).toBe(1);
    expect(fallback.bfd).toBe("02");
  });

  it("parses MXBusiness BFD expressions into visual blocks and serializes them back", () => {
    const bfd = "02%%+.PLU_EAN!X2,4!T4!AR,4,0%%%%+.TRNLN_TP!T5!AR,5,0!FB!PV%%";
    const blocks = parseXtiBfdToBlocks(bfd);

    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toMatchObject({ kind: "fixed", value: "02", length: 2 });
    expect(blocks[1]).toMatchObject({ kind: "plu_ean", length: 4, extractStart: 2 });
    expect(blocks[2]).toMatchObject({ kind: "total_price", length: 5, priceVerifier: true });

    expect(xtiBlocksToBfd(blocks)).toBe(bfd);
  });

  it("preserves unknown traceability macros losslessly as raw_macro blocks", () => {
    const bfd = "01%%+.TRACE_OCRTEXT1%%99";
    const blocks = parseXtiBfdToBlocks(bfd);
    expect(blocks).toHaveLength(3);
    expect(blocks[1]).toMatchObject({ kind: "raw_macro", value: "%%+.TRACE_OCRTEXT1%%" });
    expect(xtiBlocksToBfd(blocks)).toBe(bfd);
  });

  it("resolves official MXBusiness EAN-13 presets with automatic check digit and zero warnings", () => {
    for (const preset of XTI_BARCODE_PRESETS) {
      const resolved = resolveXtiBarcode(preset.def, samplePlu, 1.25, {
        operatorPayroll: "0847",
        operatorId: 3,
      });
      expect(resolved.valid).toBe(true);
      expect(resolved.warnings).toEqual([]);
      if (preset.def.bt === 0) {
        expect(resolved.code).toHaveLength(13);
        expect(resolved.segments[resolved.segments.length - 1]?.token).toBe("CHK");
      }
    }
  });

  it("resolves PLU_EAN + weight + operator payroll in Code 128", () => {
    const def = {
      family: "avery_berkel_xti" as const,
      bmc: 3,
      bt: 6,
      bpd: 1,
      bfd: "2%%+.PLU_EAN!X2,6!AR,6,0!T6%%%%+.TRNLN_TQ!AR,5,0!T5!FB%%%%+3.2%%",
    };
    const resolved = resolveXtiBarcode(def, samplePlu, 1.25, {
      operatorPayroll: "0847",
      operatorId: 5,
    });
    expect(resolved.valid).toBe(true);
    expect(resolved.symbology).toBe("Code 128");
    // 2 + 123400 (PLU_EAN[2..8]) + 01250 (1.25kg) + 0847
    expect(resolved.code).toBe("2123400012500847");
  });

  it("reports warnings when EAN-13 length does not match or contains non-digits", () => {
    const tooShort = resolveXtiBarcode(
      { family: "avery_berkel_xti", bmc: 3, bt: 0, bpd: 1, bfd: "02%%+.PLU_EAN!X2,4!T4!AR,4,0%%" },
      samplePlu,
      1.0,
    );
    expect(tooShort.valid).toBe(false);
    expect(tooShort.warnings.length).toBeGreaterThan(0);

    const nonNumeric = resolveXtiBarcode(
      { family: "avery_berkel_xti", bmc: 3, bt: 0, bpd: 1, bfd: "AB1234567890" },
      samplePlu,
      1.0,
    );
    expect(nonNumeric.valid).toBe(false);
    expect(nonNumeric.warnings.some((w) => w.includes("dígitos numéricos"))).toBe(true);
  });

  it("encodes XTi symbologies to SVG bar layouts correctly", () => {
    const ean13 = encodeXtiBarcodeToBars("0212340111887", 0);
    expect(ean13.totalModules).toBe(95);
    expect(ean13.bars.length).toBeGreaterThan(20);

    const ean8 = encodeXtiBarcodeToBars("12345670", 3);
    expect(ean8.totalModules).toBe(67);

    const code128 = encodeXtiBarcodeToBars("2123400012500847", 6);
    expect(code128.totalModules).toBeGreaterThan(100);

    const upca = encodeXtiBarcodeToBars("012345678905", 1);
    expect(upca.bars.length).toBeGreaterThan(10);
  });

  it("parses, serializes, and resolves all XTi BFD block kinds and modifiers", () => {
    const allMacroBfd = [
      "9",
      "%%+.PLU_EAN!X2,4!T4!AR,4,0%%",
      "%%+.PLU_PLU!T4!AR,4,0%%",
      "%%+.TRNLN_TQ!T5!AR,5,0!FB!PV%%",
      "%%+.TRNLN_TP!T5!AR,5,0!FB!PV%%",
      "%%+.TRNLN_UP!T5!AL,5,0!FB%%",
      "%%+3.2!T4!AR,4,0%%",
      "%%+.OPR_OPID!T2!AR,2,0%%",
      "%%+.TRN_TTA!T5!AR,5,0!FB!PV%%",
      "%%+.TRN_CN!T5!AR,5,0%%",
      "%%+MACH[].MIDS!T5!AR,5,0%%",
      "%%+.PLU_DID!T2!AR,2,0%%",
      "%%+!CHK1%%",
      "%%+.CUSTOM_MACRO!T3%%",
      "7",
    ].join("");

    const blocks = parseXtiBfdToBlocks(allMacroBfd);
    expect(blocks.map((b) => b.kind)).toEqual([
      "fixed",
      "plu_ean",
      "plu_num",
      "weight",
      "total_price",
      "unit_price",
      "op_name",
      "op_id",
      "trn_total",
      "trn_seq",
      "machine_id",
      "dept_id",
      "checksum",
      "raw_macro",
      "fixed",
    ]);

    for (const blk of blocks) {
      expect(xtiBlockMeta(blk.kind).kind).toBe(blk.kind);
    }

    const roundtripBfd = xtiBlocksToBfd(blocks);
    expect(roundtripBfd).toContain("%%+.PLU_PLU!T4!AR,4,0%%");
    expect(roundtripBfd).toContain("%%+!CHK1%%");
    expect(roundtripBfd).toContain("%%+.CUSTOM_MACRO!T3%%");

    // Preserve untrimmed raw op_name macro without !T
    expect(xtiBlocksToBfd([{ id: "1", kind: "op_name", value: "%%+3.2%%", length: 4 }])).toBe(
      "%%+3.2%%",
    );

    const resolved = resolveXtiBarcode(
      { family: "avery_berkel_xti", bmc: 3, bt: 6, bpd: 1, bfd: allMacroBfd },
      null,
      1.25,
    );
    expect(resolved.valid).toBe(true);
    expect(resolved.segments.some((s) => s.token === "CHK")).toBe(true);
    expect(resolved.segments.some((s) => s.token === "PV")).toBe(true);
    expect(resolved.segments.some((s) => s.token === "MIDS")).toBe(true);
    expect(resolved.segments.some((s) => s.token === "DID")).toBe(true);

    // Empty BFD warning and BarcodeFormat object input + invalid JSON fallback
    const emptyRes = resolveXtiBarcode(
      { family: "avery_berkel_xti", bmc: 3, bt: 99, bpd: 0, bfd: "" },
      samplePlu,
      1.0,
    );
    expect(emptyRes.valid).toBe(false);
    expect(emptyRes.warnings.some((w) => w.includes("vacía"))).toBe(true);

    const fmtObj: BarcodeFormat = {
      id: "bf-obj",
      family: "avery_berkel_xti",
      bid: 1,
      name: "Test",
      definition_json: "{invalid-json",
      meta: samplePlu.meta,
    };
    expect(parseXtiBarcodeDefinition(fmtObj)).toEqual({
      ...DEFAULT_XTI_BARCODE_DEF,
      bfd: "{invalid-json",
    });

    // by_count PLUs use TRNLN_TQ for integer piece quantity instead of grams
    const byCountResolved = resolveXtiBarcode(
      {
        family: "avery_berkel_xti",
        bmc: 3,
        bt: 0,
        bpd: 1,
        bfd: "26%%+.PLU_EAN!X2,5!AR,5,0!T5%%%%+.TRNLN_TQ!AR,5,0!T5!FB%%",
      },
      { ...samplePlu, product_type: "by_count" },
      4,
    );
    expect(byCountResolved.valid).toBe(true);
    expect(byCountResolved.segments.find((s) => s.token === "PESO")?.value).toBe("00004");
  });
});
