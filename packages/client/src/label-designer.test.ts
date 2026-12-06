import { describe, expect, it } from "vitest";

import {
  ABML_FONTS,
  LABEL_FIELD_CATEGORIES,
  LABEL_FIELD_TYPES,
  LABEL_FORMAT_BYTE_LIMIT,
  SCALE_CAPABILITY_PROFILES,
  STATIONERY_PRESETS,
  alignFields,
  convertLabelFormatProfile,
  createBlankLabelFormat,
  distributeFields,
  estimateLabelHeightMm,
  fieldStyleAlignment,
  fieldToScreenRectMm,
  findNextFreePfid,
  findNextFreeSlot,
  findOverlappingSlots,
  getAbmlFontSpec,
  getFieldTypeMeta,
  getPrintableAreaMm,
  getScaleCapabilityProfile,
  getXsPrintableAreaMm,
  hundredthsToMm,
  isFieldInDeadspace,
  isFieldOffLabel,
  labelFormatToModel,
  matchFieldSize,
  mmToHundredths,
  mmToTenths,
  modelToLabelFormat,
  renderConversionReportHtml,
  reorderFieldLayer,
  resolveFieldPreviewText,
  rotationDegrees,
  tenthsToMm,
  validateLabelFormat,
} from "./label-designer.js";
import type { LabelFormat, Plu } from "./types.js";

const SAMPLE_PLU: Plu = {
  id: "plu-1",
  key: { did: 1, plu: 1 },
  description: "ALITA DE POLLO ADOBADA",
  button_text: null,
  price_1: 7000,
  price_2: 0,
  price_3: 0,
  product_type: "by_weight",
  ean: "2101001000000",
  sku: null,
  group_id: 1,
  barcode_format_id: 1,
  label_format_id: 1,
  tare_id: 0,
  tare_grams: 20,
  date_offset_1: 5,
  date_print_control_1: 1,
  date_offset_2: 0,
  date_print_control_2: 0,
  tax_rate_id_1: 0,
  tax_rate_id_2: 0,
  text_areas: ["Pollo marinado", "Mantener a 4C"],
  delta_hash: "h",
  meta: {
    store_id: "store-1",
    sync_version: 1,
    updated_at: "2026-11-23T00:00:00Z",
    deleted_at: null,
  },
};

describe("label-designer engine", () => {
  it("converts mm to tenths/hundredths and rotations accurately", () => {
    expect(mmToTenths(59.4)).toBe(594);
    expect(tenthsToMm(594)).toBe(59.4);
    expect(mmToHundredths(59)).toBe(5900);
    expect(hundredthsToMm(5900)).toBe(59);
    expect(rotationDegrees(0)).toBe(0);
    expect(rotationDegrees(1)).toBe(90);
    expect(rotationDegrees(2)).toBe(180);
    expect(rotationDegrees(3)).toBe(270);
    expect(getAbmlFontSpec("4").heightMm).toBe(1.5);
    expect(getAbmlFontSpec("D").heightMm).toBe(2.7);
    expect(getAbmlFontSpec("E").pxSize).toBe(20);
    expect(getAbmlFontSpec("F").heightMm).toBe(4.8);
    expect(getAbmlFontSpec("Z").pxSize).toBe(12);
    expect(fieldStyleAlignment(48)).toBe("left");
    expect(fieldStyleAlignment(49)).toBe("center");
    expect(fieldStyleAlignment(50)).toBe("right");
  });

  it("validates 898-byte XS limits, slot bounds, and coordinate invariants", () => {
    const label = createBlankLabelFormat(98, 59);
    expect(label.raw.length).toBe(LABEL_FORMAT_BYTE_LIMIT);
    expect(validateLabelFormat(label).valid).toBe(true);

    label.fields.push({
      slot: 0,
      field_type: 1,
      orientation: 0,
      style: 49,
      x1: 20,
      y1: 20,
      x2: 500,
      y2: 90,
      font: "C",
      dsr: 0,
    });
    expect(findNextFreeSlot(label.fields)).toBe(1);
    expect(validateLabelFormat(label).valid).toBe(true);

    // Invalid PFID, width, duplicate slot, inverted coords
    const bad = {
      ...label,
      pfid: 120,
      orientation: 5,
      width_hundredths_mm: 500,
      name: "A".repeat(30),
      fields: [
        ...label.fields,
        {
          slot: 0,
          field_type: 10,
          orientation: 0,
          style: 49,
          x1: 300,
          y1: 100,
          x2: 100,
          y2: 50,
          font: "2",
          dsr: 1,
        },
      ],
    };
    const res = validateLabelFormat(bad);
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(5);
  });

  it("resolves live preview text from a real PLU record", () => {
    const mk = (ft: number, dsr = 0) => ({
      slot: 0,
      field_type: ft,
      orientation: 0,
      style: 49,
      x1: 0,
      y1: 0,
      x2: 100,
      y2: 50,
      font: "B",
      dsr,
    });

    expect(resolveFieldPreviewText(mk(1), SAMPLE_PLU, 0.5)).toBe("ALITA DE POLLO ADOBADA");
    expect(resolveFieldPreviewText(mk(2), SAMPLE_PLU, 0.5)).toBe("Pollo marinado");
    expect(resolveFieldPreviewText(mk(3), SAMPLE_PLU, 0.5)).toBe("Mantener a 4C");
    expect(resolveFieldPreviewText(mk(5), SAMPLE_PLU, 0.5)).toMatch(/^EMP \d{4}-\d{2}-\d{2}$/);
    expect(resolveFieldPreviewText(mk(6), SAMPLE_PLU, 0.5)).toMatch(/^CAD \d{4}-\d{2}-\d{2}$/);
    expect(resolveFieldPreviewText(mk(7), SAMPLE_PLU, 0.5)).toBe("70.00");
    expect(resolveFieldPreviewText(mk(8), SAMPLE_PLU, 0.5)).toBe("0.500");
    expect(resolveFieldPreviewText(mk(9), SAMPLE_PLU, 0.5)).toBe("35.00");
    expect(resolveFieldPreviewText(mk(10), SAMPLE_PLU, 0.5)).toBe("2101001000000");
    expect(resolveFieldPreviewText(mk(11, 3), SAMPLE_PLU, 0.5)).toBe("MSG #3");
    expect(resolveFieldPreviewText(mk(14), SAMPLE_PLU, 0.5)).toBe("Gracias por su compra");
    expect(resolveFieldPreviewText(mk(16), SAMPLE_PLU, 0.5)).toBe("$/kg");
    expect(resolveFieldPreviewText(mk(17), SAMPLE_PLU, 0.5)).toBe("kg");
    expect(resolveFieldPreviewText(mk(18), SAMPLE_PLU, 0.5)).toBe("$");
    expect(resolveFieldPreviewText(mk(19), SAMPLE_PLU, 0.5)).toBe("T kg");
    expect(resolveFieldPreviewText(mk(20), SAMPLE_PLU, 0.5)).toBe("0.020");
    expect(resolveFieldPreviewText(mk(21, 1), SAMPLE_PLU, 0.5)).toBe("LOGO #1");
    expect(resolveFieldPreviewText(mk(21, 254), SAMPLE_PLU, 0.5)).toBe("PLU LOGO");
    expect(resolveFieldPreviewText(mk(21, 255), SAMPLE_PLU, 0.5)).toBe("SAFE HANDLING");
    expect(resolveFieldPreviewText(mk(26), SAMPLE_PLU, 0.5)).toBe("");
    expect(resolveFieldPreviewText(mk(27), SAMPLE_PLU, 0.5)).toBe("");
    expect(resolveFieldPreviewText(mk(99), null, 0.5)).toBe("FT 99");
  });

  it("exposes all 38 XS field types, 7 categories, 33 ABML fonts, and stationery presets", () => {
    expect(LABEL_FIELD_TYPES).toHaveLength(38);
    expect(LABEL_FIELD_CATEGORIES).toHaveLength(8);
    expect(SCALE_CAPABILITY_PROFILES.avery_berkel_xs.categories).toHaveLength(7);
    expect(SCALE_CAPABILITY_PROFILES.avery_berkel_xti.categories).toHaveLength(8);
    expect(ABML_FONTS).toHaveLength(33);
    expect(STATIONERY_PRESETS.length).toBeGreaterThanOrEqual(5);

    expect(getFieldTypeMeta(10)?.dsrTable).toBe("bcode");
    expect(getFieldTypeMeta(10)?.dsrMax).toBe(32);
    expect(getFieldTypeMeta(11)?.dsrTable).toBe("msg");
    expect(getFieldTypeMeta(16)?.label).toContain("Unit Price Symbol");
    expect(getFieldTypeMeta(17)?.label).toContain("Quantity Symbol");
    expect(getFieldTypeMeta(20)?.label).toContain("Tare Value");
    expect(getFieldTypeMeta(21)?.dsrTable).toBe("media");
    expect(getFieldTypeMeta(21, "avery_berkel_xs", 254)?.label).toContain("PLU Logo");
    expect(getFieldTypeMeta(73)?.dsrTable).toBe("nutr");
  });

  it("detects XS printable area, deadspace, off-label, and overlapping fields", () => {
    const area = getXsPrintableAreaMm(59, 40);
    expect(area.leftMm).toBe(1.5);
    expect(area.rightMm).toBe(57.5);
    expect(area.bottomMm).toBe(2);
    expect(area.printableWidthMm).toBe(56);

    const safeField = {
      slot: 0,
      field_type: 1,
      orientation: 0,
      style: 49,
      x1: 50,
      y1: 350,
      x2: 500,
      y2: 280,
      font: "C",
      dsr: 0,
    };
    const deadspaceField = { ...safeField, slot: 1, x1: 5, x2: 100, y1: 150, y2: 100 };
    const offLabelField = { ...safeField, slot: 2, x1: 500, x2: 650, y1: 150, y2: 100 };
    const overlappingField = { ...safeField, slot: 3, x1: 100, x2: 300, y1: 340, y2: 290 };
    const frameBox = { ...safeField, slot: 4, field_type: 58, x1: 40, x2: 510, y1: 360, y2: 270 };

    expect(isFieldOffLabel(safeField, 59, 40)).toBe(false);
    expect(isFieldInDeadspace(safeField, 59, 40)).toBe(false);
    expect(isFieldInDeadspace(deadspaceField, 59, 40)).toBe(true);
    expect(isFieldOffLabel(offLabelField, 59, 40)).toBe(true);

    // Boxes (FT 58) do not trigger overlap warnings with text inside them
    const overlaps = findOverlappingSlots([safeField, overlappingField, frameBox]);
    expect(overlaps.has(0)).toBe(true);
    expect(overlaps.has(3)).toBe(true);
    expect(overlaps.has(4)).toBe(false);

    const label = createBlankLabelFormat(98, 59);
    label.fields = [safeField, deadspaceField, offLabelField, overlappingField];
    const res = validateLabelFormat(label, 40);
    expect(res.valid).toBe(true);
    expect(res.warnings.length).toBeGreaterThanOrEqual(3);
  });

  it("converts between domain LabelFormat and designer LabelFormatModel losslessly", () => {
    const raw = new Array<number>(LABEL_FORMAT_BYTE_LIMIT).fill(0);
    raw[0] = 3;
    raw[2] = 1;

    const domainFmt: LabelFormat = {
      id: "fmt-3",
      pfid: 3,
      name: "CARNICERIA 59x40",
      width_tenths_mm: 590,
      height_tenths_mm: 400,
      definition_json: JSON.stringify({
        orientation: 1,
        active: true,
        width_hundredths_mm: 5900,
        fields: [
          {
            slot: 0,
            field_type: 1,
            orientation: 0,
            style: 49,
            x1: 20,
            y1: 20,
            x2: 500,
            y2: 460,
            font: "C",
            dsr: 0,
          },
        ],
      }),
      raw_binary: raw,
      meta: {
        store_id: "store-1",
        sync_version: 2,
        updated_at: "2026-11-23T00:00:00Z",
        deleted_at: null,
      },
    };

    const model = labelFormatToModel(domainFmt);
    expect(model.pfid).toBe(3);
    expect(model.orientation).toBe(1);
    expect(model.active).toBe(true);
    expect(model.width_hundredths_mm).toBe(5900);
    expect(model.name).toBe("CARNICERIA 59x40");
    expect(model.fields).toHaveLength(1);
    expect(model.raw).toHaveLength(LABEL_FORMAT_BYTE_LIMIT);
    expect(estimateLabelHeightMm(model.fields)).toBe(50);

    const edited = { ...model, name: "CARNICERIA EDITADA" };
    const back = modelToLabelFormat(edited, "store-1", domainFmt);
    expect(back.id).toBe("fmt-3");
    expect(back.pfid).toBe(3);
    expect(back.name).toBe("CARNICERIA EDITADA");
    expect(back.meta.sync_version).toBe(3);
    expect(JSON.parse(back.definition_json).fields).toHaveLength(1);

    expect(findNextFreePfid([1, 2, 3], 98)).toBe(98);
    expect(findNextFreePfid([1, 2, 98], 98)).toBe(3);
  });

  it("handles native Avery Berkel XS bottom-left coordinates (Y1 > Y2)", () => {
    // Real XS Label 0 Slot #0 (Description): 59x40mm, X1=19.0, Y1=32.6, X2=54.1, Y2=23.2
    const xsLabel = createBlankLabelFormat(0, 59);
    xsLabel.fields.push(
      {
        slot: 0,
        field_type: 1,
        orientation: 0,
        style: 49,
        x1: 190,
        y1: 326,
        x2: 541,
        y2: 232,
        font: "C",
        dsr: 0,
      },
      {
        slot: 12,
        field_type: 11,
        orientation: 0,
        style: 49,
        x1: 190,
        y1: 380,
        x2: 560,
        y2: 340,
        font: "2",
        dsr: 1,
      },
    );

    expect(validateLabelFormat(xsLabel).valid).toBe(true);
    expect(estimateLabelHeightMm(xsLabel.fields)).toBe(42);

    const descField = xsLabel.fields[0];
    expect(descField).toBeDefined();
    if (!descField) {
      return;
    }

    const screenBottomOrigin = fieldToScreenRectMm(descField, 40, true);
    expect(screenBottomOrigin.leftMm).toBeCloseTo(19, 5);
    expect(screenBottomOrigin.topMm).toBeCloseTo(7.4, 5);
    expect(screenBottomOrigin.widthMm).toBeCloseTo(35.1, 5);
    expect(screenBottomOrigin.heightMm).toBeCloseTo(9.4, 5);

    const screenTopOrigin = fieldToScreenRectMm(descField, 40, false);
    expect(screenTopOrigin.leftMm).toBeCloseTo(19, 5);
    expect(screenTopOrigin.topMm).toBeCloseTo(23.2, 5);
    expect(screenTopOrigin.widthMm).toBeCloseTo(35.1, 5);
    expect(screenTopOrigin.heightMm).toBeCloseTo(9.4, 5);
  });

  it("aligns, matches size, distributes, and reorders selected fields cleanly", () => {
    const f0 = {
      slot: 0,
      field_type: 1,
      orientation: 0,
      style: 49,
      x1: 20,
      y1: 300,
      x2: 120,
      y2: 250,
      font: "C",
      dsr: 0,
    };
    const f1 = {
      slot: 1,
      field_type: 7,
      orientation: 0,
      style: 49,
      x1: 150,
      y1: 240,
      x2: 210,
      y2: 200,
      font: "B",
      dsr: 0,
    };
    const f2 = {
      slot: 2,
      field_type: 9,
      orientation: 0,
      style: 49,
      x1: 400,
      y1: 180,
      x2: 500,
      y2: 120,
      font: "E",
      dsr: 0,
    };
    const fields = [f0, f1, f2];

    const alignedLeft = alignFields(fields, [0, 1], "left", true);
    expect(alignedLeft[0]?.x1).toBe(20);
    expect(alignedLeft[1]?.x1).toBe(20);
    expect(alignedLeft[1]?.x2).toBe(80);
    expect(alignedLeft[2]?.x1).toBe(400); // untouched

    const alignedTop = alignFields(fields, [0, 1], "top", true);
    expect(alignedTop[1]?.y1).toBe(300);
    expect(alignedTop[1]?.y2).toBe(260);

    const sameWidth = matchFieldSize(fields, [0, 1], "width");
    const resized = sameWidth[1];
    expect(resized).toBeDefined();
    expect((resized?.x2 ?? 0) - (resized?.x1 ?? 0)).toBe(100);

    const distributedH = distributeFields(fields, [0, 1, 2], "horizontal");
    // Total span 20..500 = 480, widths = 100+60+100 = 260, gap = 220/2 = 110
    expect(distributedH[0]?.x1).toBe(20);
    expect(distributedH[1]?.x1).toBe(230);
    expect(distributedH[2]?.x1).toBe(400);

    const broughtFront = reorderFieldLayer(fields, 0, "front");
    expect(broughtFront.map((f) => f.slot)).toEqual([1, 2, 0]);
    const sentBack = reorderFieldLayer(fields, 2, "back");
    expect(sentBack.map((f) => f.slot)).toEqual([2, 0, 1]);
    expect(reorderFieldLayer(fields, 99, "front").map((f) => f.slot)).toEqual([0, 1, 2]);

    // Additional alignment, size matching, distribution, and edge-case branches
    expect(alignFields(fields, [0], "left")).toEqual(fields);
    expect(alignFields(fields, [0, 99], "left")).toEqual(fields);
    const alignedRight = alignFields(fields, [0, 1], "right", true);
    expect(alignedRight[0]?.x2).toBe(210);
    expect(alignedRight[1]?.x2).toBe(210);

    const alignedCenterH = alignFields(fields, [0, 1], "center-h", true);
    expect(alignedCenterH[0]?.x1).toBe(65);
    expect(alignedCenterH[1]?.x1).toBe(85);

    const alignedBottom = alignFields(fields, [0, 1], "bottom", true);
    expect(alignedBottom[0]?.y2).toBe(200);
    expect(alignedBottom[1]?.y2).toBe(200);

    const alignedCenterV = alignFields(fields, [0, 1], "center-v", true);
    expect(alignedCenterV[0]?.y1).toBe(275);
    expect(alignedCenterV[1]?.y1).toBe(270);

    const alignedTopNonInverted = alignFields(fields, [0, 1], "top", false);
    expect(alignedTopNonInverted[0]?.y2).toBe(200);
    const alignedBottomNonInverted = alignFields(fields, [0, 1], "bottom", false);
    expect(alignedBottomNonInverted[1]?.y1).toBe(300);

    expect(matchFieldSize(fields, [0], "height")).toEqual(fields);
    expect(matchFieldSize(fields, [99, 1], "height")).toEqual(fields);
    const sameHeight = matchFieldSize(fields, [0, 1], "height");
    expect((sameHeight[1]?.y1 ?? 0) - (sameHeight[1]?.y2 ?? 0)).toBe(50);

    expect(distributeFields(fields, [0, 1], "vertical")).toEqual(fields);
    expect(distributeFields(fields, [0, 1, 99], "vertical")).toEqual(fields);
    const distributedV = distributeFields(fields, [0, 1, 2], "vertical");
    // Total Y span 120..300 = 180, heights = 60+40+50 = 150, gap = 15
    expect(distributedV[2]?.y2).toBe(120);
    expect(distributedV[1]?.y2).toBe(195);
    expect(distributedV[0]?.y2).toBe(250);
  });

  it("converts formats between XS and XM/XTi profiles with compatibility report", () => {
    const xsProfile = getScaleCapabilityProfile("avery_berkel_xs");
    const xtiProfile = getScaleCapabilityProfile("avery_berkel_xti");
    expect(xsProfile.printer.maxWidthMm).toBe(63);
    expect(xtiProfile.printer.maxWidthMm).toBe(71);
    expect(getPrintableAreaMm(70, 50, "avery_berkel_xti").printableWidthMm).toBe(70);

    // XS -> XTi: FT 1 preserved, FT 12 mapped to FT 11, FT 16 (1st Unit Price Symbol) dropped
    const xsLabel = createBlankLabelFormat(12, 59);
    xsLabel.fields = [
      {
        slot: 0,
        field_type: 1,
        orientation: 0,
        style: 49,
        x1: 20,
        y1: 350,
        x2: 500,
        y2: 280,
        font: "C",
        dsr: 0,
      },
      {
        slot: 1,
        field_type: 12,
        orientation: 0,
        style: 48,
        x1: 20,
        y1: 260,
        x2: 400,
        y2: 220,
        font: "2",
        dsr: 3,
      },
      {
        slot: 2,
        field_type: 16,
        orientation: 0,
        style: 48,
        x1: 20,
        y1: 200,
        x2: 120,
        y2: 160,
        font: "2",
        dsr: 0,
      },
    ];

    const toXti = convertLabelFormatProfile(xsLabel, "avery_berkel_xs", "avery_berkel_xti", 40);
    expect(toXti.report.preservedCount).toBe(1);
    expect(toXti.report.mappedCount).toBe(1);
    expect(toXti.report.droppedCount).toBe(1);
    expect(toXti.converted.fields.find((f) => f.slot === 1)?.field_type).toBe(11);
    expect(toXti.converted.fields.find((f) => f.slot === 2)).toBeUndefined();

    // XTi -> XS: width 70mm clamped to 63mm, orientation 3 (270°) reset to 0°, FT 303 mapped to FT 10 with DSR clamped to 32, FT 302 dropped
    const xtiLabel = createBlankLabelFormat(15, 70);
    xtiLabel.orientation = 3;
    xtiLabel.fields = [
      {
        slot: 0,
        field_type: 303,
        orientation: 0,
        style: 49,
        x1: 20,
        y1: 300,
        x2: 680,
        y2: 180,
        font: "2",
        dsr: 50,
      },
      {
        slot: 1,
        field_type: 302,
        orientation: 0,
        style: 48,
        x1: 20,
        y1: 160,
        x2: 500,
        y2: 40,
        font: "1",
        dsr: 0,
      },
    ];

    const toXs = convertLabelFormatProfile(xtiLabel, "avery_berkel_xti", "avery_berkel_xs", 50);
    expect(toXs.converted.width_hundredths_mm).toBe(6300);
    expect(toXs.converted.orientation).toBe(0);
    expect(toXs.converted.fields).toHaveLength(1);
    expect(toXs.converted.fields[0]?.field_type).toBe(10);
    expect(toXs.converted.fields[0]?.dsr).toBe(32);
    expect(toXs.report.droppedCount).toBe(1);

    const html = renderConversionReportHtml(toXs.report, "Test Label");
    expect(html).toContain("Label Conversion Report");
    expect(html).toContain("Avery Berkel XM / XTi Series");
    expect(html).toContain("Avery Berkel XS Series");

    // Oversized height clamped and unknown FT dropped cleanly
    const tallXti = createBlankLabelFormat(16, 59);
    tallXti.fields = [
      {
        slot: 0,
        field_type: 999,
        orientation: 0,
        style: 48,
        x1: 20,
        y1: 200,
        x2: 200,
        y2: 100,
        font: "1",
        dsr: 0,
      },
    ];
    const clampedTall = convertLabelFormatProfile(
      tallXti,
      "avery_berkel_xti",
      "avery_berkel_xs",
      400,
    );
    expect(clampedTall.convertedHeightMm).toBe(xsProfile.printer.maxHeightMm);
    expect(clampedTall.report.droppedCount).toBe(1);
    expect(clampedTall.report.adjustedCount).toBe(1);

    // 100% compatible conversion produces empty-entries HTML message
    const compatibleXs = createBlankLabelFormat(17, 59);
    compatibleXs.fields = [
      {
        slot: 0,
        field_type: 1,
        orientation: 0,
        style: 49,
        x1: 20,
        y1: 300,
        x2: 400,
        y2: 240,
        font: "C",
        dsr: 0,
      },
    ];
    const cleanConv = convertLabelFormatProfile(
      compatibleXs,
      "avery_berkel_xs",
      "avery_berkel_xti",
      40,
    );
    expect(cleanConv.report.entries).toHaveLength(0);
    expect(renderConversionReportHtml(cleanConv.report, "Clean Label")).toContain(
      "Conversión 100% compatible",
    );
  });
});
