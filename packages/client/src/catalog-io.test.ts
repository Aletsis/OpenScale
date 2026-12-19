import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";

import {
  CATALOG_IO_HEADERS,
  applyBulkPriceAdjustment,
  exportPlusToXlsxBuffer,
  getCatalogHeadersForFleetMode,
  parsePlusFromCsv,
  parsePlusFromXlsxBuffer,
  serializePlusToCsv,
  validateImportedPlusForFleetMode,
} from "./catalog-io.js";
import { DEFAULT_PLU_EXTENDED } from "./plu-extended.js";
import type { Plu, PluExtended } from "./types.js";

const STORE_ID = "01900000-0000-7000-8000-000000000001";

function makeSamplePlu(overrides: Partial<Plu> = {}): Plu {
  return {
    id: "plu-1",
    key: { did: 1, plu: 100 },
    description: 'POLLO "FRESCO", ENTERO',
    button_text: null,
    price_1: 7000,
    price_2: 6500,
    price_3: 0,
    product_type: "by_weight",
    ean: "2101001000000",
    sku: null,
    group_id: 0,
    barcode_format_id: 1,
    label_format_id: 1,
    tare_id: null,
    tare_grams: 15,
    date_offset_1: 7,
    date_print_control_1: 1,
    date_offset_2: 0,
    date_print_control_2: 0,
    tax_rate_id_1: 0,
    tax_rate_id_2: 0,
    text_areas: [],
    delta_hash: "h1",
    meta: {
      store_id: STORE_ID,
      sync_version: 1,
      updated_at: "2026-11-22T00:00:00Z",
      deleted_at: null,
    },
    ...overrides,
  };
}

describe("catalog-io (CSV, XLSX, bulk price)", () => {
  it("roundtrips PLUs through RFC-4180 CSV with quotes and commas", () => {
    const original = [
      makeSamplePlu(),
      makeSamplePlu({
        id: "plu-2",
        key: { did: 2, plu: 250 },
        description: "QUESO MANCHEGO",
        price_1: 14550,
        price_2: 0,
        product_type: "by_count",
        ean: null,
        tare_grams: null,
        date_offset_1: 0,
      }),
    ];

    const csv = serializePlusToCsv(original);
    const parsed = parsePlusFromCsv(csv, STORE_ID);

    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.key).toEqual({ did: 1, plu: 100 });
    expect(parsed[0]?.description).toBe('POLLO "FRESCO", ENTERO');
    expect(parsed[0]?.price_1).toBe(7000);
    expect(parsed[0]?.price_2).toBe(6500);
    expect(parsed[0]?.tare_grams).toBe(15);
    expect(parsed[0]?.date_offset_1).toBe(7);

    expect(parsed[1]?.key).toEqual({ did: 2, plu: 250 });
    expect(parsed[1]?.price_1).toBe(14550);
    expect(parsed[1]?.product_type).toBe("by_count");
    expect(parsed[1]?.ean).toBeNull();
    expect(parsed[1]?.tare_grams).toBeNull();
  });

  it.each([
    ["45.50", 4550],
    ["45,50", 4550],
    ["45,5", 4550],
    ["0,500", 50],
    ["$45.50", 4550],
    ["1,234", 123400],
    ["1,234.50", 123450],
    ["1.234,50", 123450],
    ["1,234,567.89", 123456789],
    ["1.234.567,89", 123456789],
    ["1.234.567", 123456700],
    ["45", 4500],
    ["", 0],
    ["-3,50", 0],
  ])("parses the price %s as %i cents", (raw, cents) => {
    const csv = `did,plu,description,price_1\n1,100,POLLO,"${raw}"`;
    expect(parsePlusFromCsv(csv, STORE_ID)[0]?.price_1).toBe(cents);
  });

  it("keeps line breaks inside quoted cells", () => {
    const original = [
      makeSamplePlu({ description: "POLLO\nENTERO" }),
      makeSamplePlu({ key: { did: 1, plu: 101 }, description: "RES" }),
    ];
    const parsed = parsePlusFromCsv(serializePlusToCsv(original), STORE_ID);

    expect(parsed.map((p) => [p.key.plu, p.description, p.price_1])).toEqual([
      [100, "POLLO\nENTERO", 7000],
      [101, "RES", 7000],
    ]);
  });

  it("accepts CRLF, blank lines and a quote inside an unquoted cell", () => {
    const csv = 'did,plu,description,price_1\r\n\r\n1,100,TUBO 5" PVC,12.30\r\n';
    const parsed = parsePlusFromCsv(csv, STORE_ID);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.description).toBe('TUBO 5" PVC');
    expect(parsed[0]?.price_1).toBe(1230);
  });

  it("rejects a CSV whose quoted cell is never closed", () => {
    const csv = 'did,plu,description,price_1\n1,100,"POLLO,12.30\n1,101,RES,9.00';
    expect(() => parsePlusFromCsv(csv, STORE_ID)).toThrow(/never closed/);
  });

  it("ignores invalid rows and empty CSV inputs", () => {
    expect(parsePlusFromCsv("", STORE_ID)).toEqual([]);
    expect(parsePlusFromCsv("did,plu,description\n1,0,BAD\n-1,5,BAD2", STORE_ID)).toEqual([]);
  });

  it("roundtrips PLUs through Excel (.xlsx) binary buffers", () => {
    const original = [makeSamplePlu({ description: "JAMÓN DE PAVO" })];
    const buffer = exportPlusToXlsxBuffer(original);
    expect(buffer.byteLength).toBeGreaterThan(100);

    const parsed = parsePlusFromXlsxBuffer(buffer, STORE_ID);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.key).toEqual({ did: 1, plu: 100 });
    expect(parsed[0]?.description).toBe("JAMÓN DE PAVO");
    expect(parsed[0]?.price_1).toBe(7000);
    expect(parsed[0]?.ean).toBe("2101001000000");
  });

  it("reads legacy Excel 97 (.xls) workbooks", () => {
    const sheet = XLSX.utils.json_to_sheet([
      { did: 1, plu: 100, description: "JAMÓN DE PAVO", price_1: 70.5 },
    ]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "PLUs");
    const legacy = XLSX.write(workbook, { type: "array", bookType: "biff8" }) as ArrayBuffer;

    const parsed = parsePlusFromXlsxBuffer(legacy, STORE_ID);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.description).toBe("JAMÓN DE PAVO");
    expect(parsed[0]?.price_1).toBe(7050);
  });

  it("roundtrips every core, text_area and extended PLU field through XLSX and CSV", () => {
    const fullExtended: PluExtended = {
      info_voucher_id: 12,
      barcode_enabled: false,
      sales_only: true,
      logo_media_id: 7,
      logo_enabled: true,
      logo_type: 1,
      logo_promo_mode: 1,
      price_base: 10,
      item_count: 3,
      open_plu: true,
      cost_price: 4250,
      margin_basis_points: -1250,
      traceable: true,
      trace_linked: true,
      trace_scheme_id: 4,
      trace_mode: 1,
      gtin: "07501055300075",
      nominal_weight: 125_000,
      nominal_weight_id: 7,
      nominal_volume: 1250,
      proportional_tare: 375,
      container_tare_type: 1,
      forced_tare: 3,
      override_sales_mode: 25,
      date_offset_3: 21,
      date_print_control_3: 2,
      message_id_1: 11,
      message_id_2: 22,
      extra_message_ids: [300, 0, 500],
      message_category_ids: [1, 2, 14, 5],
      label_format_type_control: 2,
      nutritional_label_format_id: 102,
      promo_enabled: true,
      promo_type: 5,
      promo_discount_type: 2,
      promo_discount_percent: 1525,
      promo_discount_amount: 350,
      promo_break_price_1: 6200,
      promo_break_price_2: 5800,
      promo_weight_break_1: 1000,
      promo_weight_break_2: 2500,
      promo_item_break_1: 3,
      promo_item_break_2: 6,
      promo_items_free: 1,
      promo_weight_free: 250,
      promo_voucher_id: 9,
      promo_voucher_amount: 1000,
      promo_time_period_id: 4,
      promo_message_id: 8,
      promo_print_message: 1,
      promo_item_qty_limit: 20,
      promo_weight_qty_limit: 5000,
      promo_tx_limit: 2,
    };

    const richPlu = makeSamplePlu({
      key: { did: 3, plu: 405 },
      description: "JAMÓN SERRANO RESERVA",
      button_text: "JAMÓN SERR.",
      price_1: 18990,
      price_2: 17500,
      price_3: 16250,
      product_type: "fixed_weight",
      ean: "2104050000001",
      sku: "SKU-JAM-405",
      group_id: 14,
      barcode_format_id: 6,
      label_format_id: 12,
      tare_id: 5,
      tare_grams: 25,
      date_offset_1: 15,
      date_print_control_1: 3,
      date_offset_2: 30,
      date_print_control_2: 2,
      tax_rate_id_1: 2,
      tax_rate_id_2: 4,
      text_areas: [
        "Ingredientes: cerdo, sal",
        "",
        "Conservar entre 0 y 4 °C",
        "Origen: España",
        "Sin gluten",
        "Tabla nutricional",
        "Área extra XTi 7",
      ],
      extended: fullExtended,
    });

    const assertMatches = (parsed: Plu | undefined) => {
      expect(parsed).toBeDefined();
      expect(parsed?.key).toEqual(richPlu.key);
      expect(parsed?.description).toBe(richPlu.description);
      expect(parsed?.button_text).toBe(richPlu.button_text);
      expect(parsed?.price_1).toBe(richPlu.price_1);
      expect(parsed?.price_2).toBe(richPlu.price_2);
      expect(parsed?.price_3).toBe(richPlu.price_3);
      expect(parsed?.product_type).toBe(richPlu.product_type);
      expect(parsed?.ean).toBe(richPlu.ean);
      expect(parsed?.sku).toBe(richPlu.sku);
      expect(parsed?.group_id).toBe(richPlu.group_id);
      expect(parsed?.barcode_format_id).toBe(richPlu.barcode_format_id);
      expect(parsed?.label_format_id).toBe(richPlu.label_format_id);
      expect(parsed?.tare_id).toBe(richPlu.tare_id);
      expect(parsed?.tare_grams).toBe(richPlu.tare_grams);
      expect(parsed?.date_offset_1).toBe(richPlu.date_offset_1);
      expect(parsed?.date_print_control_1).toBe(richPlu.date_print_control_1);
      expect(parsed?.date_offset_2).toBe(richPlu.date_offset_2);
      expect(parsed?.date_print_control_2).toBe(richPlu.date_print_control_2);
      expect(parsed?.tax_rate_id_1).toBe(richPlu.tax_rate_id_1);
      expect(parsed?.tax_rate_id_2).toBe(richPlu.tax_rate_id_2);
      expect(parsed?.text_areas).toEqual(richPlu.text_areas);
      expect(parsed?.extended).toEqual(fullExtended);
    };

    const xlsxBuffer = exportPlusToXlsxBuffer([richPlu]);
    const fromXlsx = parsePlusFromXlsxBuffer(xlsxBuffer, STORE_ID);
    expect(fromXlsx).toHaveLength(1);
    assertMatches(fromXlsx[0]);

    const csv = serializePlusToCsv([richPlu]);
    const fromCsv = parsePlusFromCsv(csv, STORE_ID);
    expect(fromCsv).toHaveLength(1);
    assertMatches(fromCsv[0]);
  });

  it("applies defaults for omitted columns and preserves explicit zero controls", () => {
    const sheet = XLSX.utils.json_to_sheet([
      {
        plu: 10,
        description: "MÍNIMO",
        date_offset_1: 5,
      },
      {
        did: 2,
        plu: 11,
        description: "CEROS EXPLÍCITOS",
        barcode_format_id: 0,
        label_format_id: 0,
        tare_id: 0,
        date_offset_1: 5,
        date_print_control_1: 0,
        date_offset_2: 10,
        date_print_control_2: 0,
        barcode_enabled: "FALSO",
        sales_only: "SÍ",
        traceable: "verdadero",
        open_plu: 1,
        promo_enabled: "no",
        margin_basis_points: 2500,
        proportional_tare: 450,
        text_areas: "Pollo fresco | Conservar frío",
      },
      {
        did: 2,
        plu: 12,
        description: "TEXT AREAS JSON",
        text_areas: '["Línea 1", "Línea 2"]',
      },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, "PLUs");
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;

    const parsed = parsePlusFromXlsxBuffer(buf, STORE_ID);
    expect(parsed).toHaveLength(3);

    expect(parsed[0]?.key).toEqual({ did: 1, plu: 10 });
    expect(parsed[0]?.barcode_format_id).toBe(1);
    expect(parsed[0]?.label_format_id).toBe(1);
    expect(parsed[0]?.tare_id).toBeNull();
    expect(parsed[0]?.date_print_control_1).toBe(1);
    expect(parsed[0]?.extended).toEqual(DEFAULT_PLU_EXTENDED);

    expect(parsed[1]?.barcode_format_id).toBe(0);
    expect(parsed[1]?.label_format_id).toBe(0);
    expect(parsed[1]?.tare_id).toBe(0);
    expect(parsed[1]?.date_print_control_1).toBe(0);
    expect(parsed[1]?.date_offset_2).toBe(10);
    expect(parsed[1]?.date_print_control_2).toBe(0);
    expect(parsed[1]?.extended?.barcode_enabled).toBe(false);
    expect(parsed[1]?.extended?.sales_only).toBe(true);
    expect(parsed[1]?.extended?.traceable).toBe(true);
    expect(parsed[1]?.extended?.open_plu).toBe(true);
    expect(parsed[1]?.extended?.promo_enabled).toBe(false);
    expect(parsed[1]?.extended?.margin_basis_points).toBe(2500);
    expect(parsed[1]?.extended?.proportional_tare).toBe(450);
    expect(parsed[1]?.text_areas).toEqual(["Pollo fresco", "Conservar frío"]);

    expect(parsed[2]?.text_areas).toEqual(["Línea 1", "Línea 2"]);
  });

  it("exports consistent default headers between CATALOG_IO_HEADERS, CSV and XLSX", () => {
    const plu = makeSamplePlu();
    const csvHeader = serializePlusToCsv([plu]).split("\n")[0]?.split(",");
    expect(csvHeader).toEqual([...CATALOG_IO_HEADERS]);

    const wb = XLSX.read(exportPlusToXlsxBuffer([plu]), { type: "array" });
    const sheet = wb.Sheets[wb.SheetNames[0] ?? ""];
    const headerRow = sheet
      ? (XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 })[0] ?? [])
      : [];
    expect(headerRow).toEqual([...CATALOG_IO_HEADERS]);
  });

  it("applies percentage and fixed-cents bulk price adjustments clamped at zero", () => {
    const items = [makeSamplePlu({ price_1: 10000 }), makeSamplePlu({ price_1: 500 })];

    const plus10Pct = applyBulkPriceAdjustment(items, { mode: "percent", value: 10 });
    expect(plus10Pct[0]?.price_1).toBe(11000);
    expect(plus10Pct[1]?.price_1).toBe(550);

    const minus1000 = applyBulkPriceAdjustment(items, { mode: "fixed_cents", value: -1000 });
    expect(minus1000[0]?.price_1).toBe(9000);
    expect(minus1000[1]?.price_1).toBe(0);
  });

  it("adapts exported headers and validates cross-family imports per fleet mode", () => {
    const xsHeaders = getCatalogHeadersForFleetMode("xs_only");
    expect(xsHeaders).toContain("price_3");
    expect(xsHeaders).toContain("tare_id");
    expect(xsHeaders).not.toContain("sku");
    expect(xsHeaders).not.toContain("button_text");
    expect(xsHeaders).not.toContain("date_offset_3");

    const xtiHeaders = getCatalogHeadersForFleetMode("xti_only");
    expect(xtiHeaders).toContain("sku");
    expect(xtiHeaders).toContain("button_text");
    expect(xtiHeaders).toContain("date_offset_3");
    expect(xtiHeaders).toContain("text_area_12");
    expect(xtiHeaders).not.toContain("price_3");
    expect(xtiHeaders).not.toContain("tare_id");

    const xtiOnlyPlu = makeSamplePlu({
      key: { did: 150, plu: 100 },
      ean: "ABC-123",
    });
    const xsValidation = validateImportedPlusForFleetMode([xtiOnlyPlu], "xs_only");
    expect(xsValidation.blockingErrors.length).toBeGreaterThanOrEqual(2);

    const xsZeroDept = makeSamplePlu({ key: { did: 0, plu: 50 }, price_3: 2500 });
    const xtiValidation = validateImportedPlusForFleetMode([xsZeroDept], "xti_only");
    expect(xtiValidation.blockingErrors.some((e) => e.field === "did")).toBe(true);
    expect(xtiValidation.warnings.some((w) => w.field === "price_3")).toBe(true);
  });
});
