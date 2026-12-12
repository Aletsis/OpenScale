import { describe, expect, it } from "vitest";
import type { Plu } from "./types.js";
import {
  XTI_AWX_FIELD_CATALOG,
  alignXtiFields,
  createBlankXtiLabel,
  createStandardXtiRetailLabel,
  createXtiFieldFromSpec,
  distributeXtiFields,
  findOverlappingXtiFieldIds,
  matchXtiFieldSize,
  parseXtiAwxXml,
  resolveXtiFieldPreview,
  serializeXtiAwxXml,
  validateXtiLabel,
  xtiDocToLabelFormat,
  xtiFieldToScreenRectMm,
} from "./xti-label-designer.js";

const SAMPLE_OFFICIAL_DEMO_AWX = `<?xml version="1.0" encoding="utf-8"?>
<SCALE_LABEL name="Demo Label" units="0.1mm" receipt_design="false" scale_cap_file="[REPLACEME]\\Capabilities\\Label Designer\\Scales\\XM Series_5300.xml" printer_cap_file="[REPLACEME]\\Capabilities\\Label Designer\\Printers\\XM Series_Printer.xml" valid_label="true" label_id="1" trace_image="" zoom="100" hscroll="0" vscroll="0">
  <STATIONERY continous="true" name="7000 x 10000">
    <ROLL_WIDTH>7000</ROLL_WIDTH>
    <LABEL_HEIGHT>10000</LABEL_HEIGHT>
    <MARGIN_LEFT>0</MARGIN_LEFT>
    <MARGIN_RIGHT>0</MARGIN_RIGHT>
    <GAP>0</GAP>
    <IMAGE></IMAGE>
  </STATIONERY>
  <PRINTER>
    <CW>7200</CW>
    <PW>7200</PW>
  </PRINTER>
  <ATTRIBUTES>
    <FO value="0" />
    <DESC value="Demo Label" />
  </ATTRIBUTES>
  <SECTIONS>
    <SECTION id="0" x1="0" y1="0" x2="7000" y2="10000" />
  </SECTIONS>
  <FIELDS>
    <FIELD field_type="1">
      <SEID value="0" />
      <FDO value="0" />
      <X1 value="100" />
      <X2 value="6900" />
      <Y1 value="8100" />
      <Y2 value="5600" />
      <FU value="0" />
      <FI value="0" />
      <FB value="0" />
      <FBT value="0" />
      <FNT value="DejaVu Sans" />
      <BC value="-1" />
      <FC value="-16777216" />
      <FNH value="300" />
      <FWG value="701" />
      <FAL value="5" />
      <DSR value="%%+PLUTEXT[].GPTA1%%" />
      <FT value="1" />
      <WR value="0" />
      <FVL value="0" />
    </FIELD>
    <FIELD field_type="251">
      <SEID value="0" />
      <FDO value="0" />
      <X1 value="100" />
      <X2 value="6900" />
      <Y1 value="1200" />
      <Y2 value="100" />
      <FU value="0" />
      <FI value="0" />
      <FB value="1" />
      <FBT value="25" />
      <FNT value="DejaVu Sans" />
      <BC value="-16777216" />
      <FC value="-1" />
      <FNH value="400" />
      <FWG value="400" />
      <FAL value="9" />
      <DSR value="%%+!IF %%+.'TRACE_TSID'%% &gt; '0' &amp;&amp; %%+'TRSCH'[%%+.'TRACE_TSID'%%].'PFIDTP'%% == 0 ,%%+.'TRACE_TT1'%% %%" />
      <FT value="1" />
      <WR value="1" />
      <FVL value="1" />
    </FIELD>
  </FIELDS>
</SCALE_LABEL>`;

const MOCK_PLU: Plu = {
  id: "plu-1",
  key: { did: 1, plu: 105 },
  description: "PECHUGA DE POLLO",
  button_text: null,
  price_1: 12500,
  price_2: 0,
  price_3: 0,
  product_type: "by_weight",
  ean: "2101050000000",
  sku: null,
  group_id: 1,
  barcode_format_id: 1,
  label_format_id: 1,
  tare_id: null,
  tare_grams: 20,
  date_offset_1: 5,
  date_print_control_1: 1,
  date_offset_2: 0,
  date_print_control_2: 0,
  tax_rate_id_1: 1,
  tax_rate_id_2: 0,
  text_areas: ["Pollo fresco sin hueso", "Mantener frío"],
  delta_hash: "hash-1",
  meta: {
    store_id: "store-1",
    sync_version: 1,
    updated_at: "2026-01-01T00:00:00Z",
    deleted_at: null,
  },
};

describe("xti-label-designer", () => {
  it("parses official MXBusiness XM Series .awx XML and roundtrips losslessly", () => {
    const doc = parseXtiAwxXml(SAMPLE_OFFICIAL_DEMO_AWX);
    expect(doc.name).toBe("Demo Label");
    expect(doc.pfid).toBe(1);
    expect(doc.continuous).toBe(true);
    expect(doc.rollWidth).toBe(7000);
    expect(doc.labelHeight).toBe(10000);
    expect(doc.fields).toHaveLength(2);

    const f0 = doc.fields[0];
    expect(f0).toBeDefined();
    expect(f0?.fieldType).toBe(1);
    expect(f0?.x1).toBe(100);
    expect(f0?.x2).toBe(6900);
    expect(f0?.y1).toBe(8100);
    expect(f0?.y2).toBe(5600);
    expect(f0?.fwg).toBe(701);
    expect(f0?.dsr).toBe("%%+PLUTEXT[].GPTA1%%");

    const f1 = doc.fields[1];
    expect(f1).toBeDefined();
    expect(f1?.fieldType).toBe(251);
    expect(f1?.fb).toBe(1);
    expect(f1?.fbt).toBe(25);
    expect(f1?.bc).toBe(-16777216);
    expect(f1?.fc).toBe(-1);
    expect(f1?.dsr).toContain("> '0' &&");

    const xmlOut = serializeXtiAwxXml(doc);
    expect(xmlOut).toContain("&gt;");
    expect(xmlOut).toContain("&amp;&amp;");

    const reparsed = parseXtiAwxXml(xmlOut);
    expect(reparsed.fields).toHaveLength(2);
    expect(reparsed.fields[1]?.dsr).toBe(f1?.dsr);
    expect(reparsed.fields[1]?.fbt).toBe(25);
    expect(reparsed.fields[0]?.fwg).toBe(701);
  });

  it("converts bottom-left XTi hundredths-of-mm coordinates to top-left screen mm", () => {
    const rect = xtiFieldToScreenRectMm({ x1: 200, x2: 5600, y1: 3800, y2: 3100 }, 40);
    expect(rect).toEqual({
      leftMm: 2,
      topMm: 2,
      widthMm: 54,
      heightMm: 7,
    });
  });

  it("creates a valid standard retail label and converts to LabelFormat envelope", () => {
    const doc = createStandardXtiRetailLabel(5, "Carnicería 58x40");
    const validation = validateXtiLabel(doc);
    expect(validation.valid).toBe(true);
    expect(validation.errors).toEqual([]);
    expect(doc.fields.length).toBeGreaterThanOrEqual(8);

    const fmt = xtiDocToLabelFormat(doc, {
      storeId: "store-1",
      ft2: 0,
      clobfile: "carniceria_5.awx",
    });
    expect(fmt.family).toBe("avery_berkel_xti");
    expect(fmt.pfid).toBe(5);
    expect(fmt.width_tenths_mm).toBe(580);
    expect(fmt.height_tenths_mm).toBe(400);
    expect(fmt.raw_xml).toContain("<SCALE_LABEL");
    expect(fmt.raw_xml).toContain("%%+PLUTEXT[].GPTA1%%");
  });

  it("resolves live PLU previews for text, price, weight, static text, and barcodes", () => {
    const doc = createStandardXtiRetailLabel(1);
    const descField = doc.fields.find((f) => f.fieldType === 1);
    const priceField = doc.fields.find((f) => f.fieldType === 9);
    const barcodeField = doc.fields.find((f) => f.fieldType === 10);
    const staticField = doc.fields.find((f) => f.fieldType === 251 && f.dsr === "TOTAL");

    expect(descField && resolveXtiFieldPreview(descField, MOCK_PLU, 0.5).text).toBe(
      "PECHUGA DE POLLO",
    );
    expect(priceField && resolveXtiFieldPreview(priceField, MOCK_PLU, 0.5).text).toBe("$62.50");
    expect(staticField && resolveXtiFieldPreview(staticField, MOCK_PLU, 0.5).text).toBe("TOTAL");

    const bcPreview = barcodeField ? resolveXtiFieldPreview(barcodeField, MOCK_PLU, 0.5) : null;
    expect(bcPreview?.isBarcode).toBe(true);
    expect(bcPreview?.barcodeBars?.bars.length).toBeGreaterThan(0);
  });

  it("aligns, distributes, and matches sizes of XTi fields accurately", () => {
    const doc = createBlankXtiLabel(1, 60, 40);
    const spec = XTI_AWX_FIELD_CATALOG[0];
    if (!spec) throw new Error("missing catalog spec");
    const a = { ...createXtiFieldFromSpec(spec, doc), x1: 200, x2: 1200, y1: 3600, y2: 3000 };
    const b = { ...createXtiFieldFromSpec(spec, doc), x1: 1500, x2: 2700, y1: 2600, y2: 2000 };
    const c = { ...createXtiFieldFromSpec(spec, doc), x1: 4000, x2: 5000, y1: 1600, y2: 1000 };

    const aligned = alignXtiFields(
      [a, b, c],
      [a.id, b.id, c.id],
      "left",
      doc.rollWidth,
      doc.labelHeight,
    );
    expect(aligned.map((f) => f.x1)).toEqual([200, 200, 200]);

    const distributed = distributeXtiFields([a, b, c], [a.id, b.id, c.id], "horizontal");
    expect(distributed[0]?.x1).toBe(200);
    expect(distributed[2]?.x2).toBe(5000);
    expect(distributed[1]?.x1).toBeGreaterThan(distributed[0]?.x2 ?? 0);

    const matched = matchXtiFieldSize([a, b], [a.id, b.id], a.id, "width");
    expect((matched[1]?.x2 ?? 0) - (matched[1]?.x1 ?? 0)).toBe(1000);
  });

  it("validates limits and detects overlapping and off-label fields", () => {
    const doc = createBlankXtiLabel(120, 80, 160);
    const spec = XTI_AWX_FIELD_CATALOG[0];
    if (!spec) throw new Error("missing catalog spec");
    const f1 = { ...createXtiFieldFromSpec(spec, doc), x1: 100, x2: 2000, y1: 3000, y2: 2000 };
    const f2 = { ...createXtiFieldFromSpec(spec, doc), x1: 1000, x2: 9000, y1: 2500, y2: 1500 };
    doc.fields = [f1, f2];

    const overlaps = findOverlappingXtiFieldIds(doc.fields);
    expect(overlaps.has(f1.id)).toBe(true);
    expect(overlaps.has(f2.id)).toBe(true);

    const res = validateXtiLabel(doc);
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(3);
    expect(res.warnings.length).toBeGreaterThanOrEqual(2);
  });
});
