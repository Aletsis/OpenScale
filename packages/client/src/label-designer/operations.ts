import { parseBarcodeDefinition, resolveBarcodeTemplate } from "../barcode-renderer.js";
import type { BarcodeFormat, Plu, StoredText } from "../types.js";
import { SCALE_CAPABILITY_PROFILES, getFieldTypeMeta } from "./catalog.js";
import { hundredthsToMm, mmToTenths, rotationDegrees } from "./geometry.js";
import type { LabelFieldModel, LabelFormatModel, ScaleCapabilityId } from "./types.js";

/**
 * Resolves live preview text for a label field using a real `Plu` record and sample weight.
 */
export function resolveFieldPreviewText(
  field: LabelFieldModel,
  plu: Plu | null,
  sampleWeightKg = 0.5,
  storedTexts?: readonly StoredText[],
  barcodeFormats?: readonly BarcodeFormat[],
): string {
  const unitPrice = (plu?.price_1 ?? 7000) / 100;
  const totalPrice = unitPrice * sampleWeightKg;
  const unitPrice2 = (plu?.price_2 ?? 0) / 100;
  const totalPrice2 = unitPrice2 * sampleWeightKg;
  const unitPrice3 = (plu?.price_3 ?? 0) / 100;
  const totalPrice3 = unitPrice3 * sampleWeightKg;

  switch (field.field_type) {
    // 1. PLU Text
    case 1:
      return plu?.description || "ALITA DE POLLO ADOBADA";
    case 2:
      return plu?.text_areas[0] || "Ingredientes: pollo fresco, especias";
    case 3:
      return plu?.text_areas[1] || "Conservar en refrigeración";
    case 74:
    case 143:
      return plu?.text_areas[2] || "Texto PLU 4";

    // 2. General Texts
    case 14:
      return "Gracias por su compra";
    case 15:
      return "Mensaje de venta 2";
    case 11:
    case 12:
    case 13: {
      const textId = field.dsr || 1;
      const found = storedTexts?.find((t) => t.text_id === textId);
      return found?.content || `MSG #${textId}`;
    }
    case 73:
    case 142:
      return field.dsr > 0 ? `Nutrición #${field.dsr}` : "Información Nutrimental";

    // 3. Dates
    case 5: {
      const d = new Date();
      return `EMP ${d.toISOString().slice(0, 10)}`;
    }
    case 6: {
      const d = new Date(Date.now() + (plu?.date_offset_1 ?? 7) * 86_400_000);
      return `CAD ${d.toISOString().slice(0, 10)}`;
    }

    // 4. Price and Quantity (XS wire FT)
    case 4:
      return `${sampleWeightKg.toFixed(3)} kg`;
    case 7:
      return unitPrice.toFixed(2);
    case 16:
      return "$/kg";
    case 9:
      return totalPrice.toFixed(2);
    case 18:
      return "$";
    case 22:
      return unitPrice2.toFixed(2);
    case 23:
      return "$/kg";
    case 24:
      return totalPrice2.toFixed(2);
    case 25:
      return "$";
    case 29:
    case 54:
      return unitPrice3.toFixed(2);
    case 30:
    case 55:
      return totalPrice3.toFixed(2);
    case 31:
      return "$/kg";
    case 32:
      return "$";
    case 8:
      return sampleWeightKg.toFixed(3);
    case 17:
      return plu?.product_type === "by_count" ? "pza" : "kg";
    case 20:
      return ((plu?.tare_grams ?? 15) / 1000).toFixed(3);
    case 19:
      return "T kg";
    case 56:
      return `${sampleWeightKg.toFixed(3)} kg`;

    // 5. Barcodes
    case 10: {
      const bid = field.dsr || plu?.barcode_format_id || 1;
      const fmt = barcodeFormats?.find((b) => b.bid === bid);
      if (fmt) {
        const def = parseBarcodeDefinition(fmt);
        return resolveBarcodeTemplate(def, plu, sampleWeightKg).code;
      }
      return plu?.ean || "2101001000000";
    }

    // 6. Logos (XS wire FT 21 + XTi FT 53/134)
    case 21: {
      if (field.dsr === 255) {
        return "SAFE HANDLING";
      }
      if (field.dsr === 254) {
        return "PLU LOGO";
      }
      if (field.dsr === 253) {
        return "NUTR. LOGO";
      }
      if (field.dsr === 252) {
        return "NUTR. SUPPL.";
      }
      if (field.dsr === 251) {
        return "TRACE LOGO";
      }
      return `LOGO #${field.dsr}`;
    }
    case 53:
      return `LOGO #${field.dsr}`;
    case 134:
      return "PLU LOGO";

    // 7. Drawing Primitives (XS wire FT 26/27 + XTi FT 57/58)
    case 26:
    case 27:
    case 57:
    case 58:
      return "";

    // 8. XM / XTi extended fields
    case 86:
      return `PLU ${plu?.key.plu ?? 101}`;
    case 43:
      return `Depto ${plu?.key.did ?? 1}`;
    case 52:
      return "MI TIENDA";
    case 47:
      return "AHORRO $5.00";
    case 70: {
      const d = new Date(Date.now() + 14 * 86_400_000);
      return `F3 ${d.toISOString().slice(0, 10)}`;
    }
    case 303:
      return plu?.ean || "2101001000000";
    case 284:
      return "HEADER LOGO";
    case 286:
      return "FOOTER LOGO";
    case 288:
      return "PLU LOGO 2";
    case 302:
      return "Lote: 2026-A • Origen: MX";
    case 287:
      return "LOTE-2026A";
    case 301:
      return "Origen: México";
    default:
      return `FT ${field.field_type}`;
  }
}

export type FieldAlignMode = "left" | "center-h" | "right" | "top" | "center-v" | "bottom";
export type FieldSizeMatchMode = "width" | "height";
export type FieldDistributeAxis = "horizontal" | "vertical";

function getFieldBounds(field: Pick<LabelFieldModel, "x1" | "y1" | "x2" | "y2">) {
  const xMin = Math.min(field.x1, field.x2);
  const xMax = Math.max(field.x1, field.x2);
  const yMin = Math.min(field.y1, field.y2);
  const yMax = Math.max(field.y1, field.y2);
  return {
    xMin,
    xMax,
    yMin,
    yMax,
    w: xMax - xMin,
    h: yMax - yMin,
    yInverted: field.y1 > field.y2,
  };
}

function applyBounds(
  field: LabelFieldModel,
  xMin: number,
  xMax: number,
  yMin: number,
  yMax: number,
  yInverted: boolean,
): LabelFieldModel {
  return {
    ...field,
    x1: Math.max(0, Math.round(xMin)),
    x2: Math.max(0, Math.round(xMax)),
    y1: Math.max(0, Math.round(yInverted ? yMax : yMin)),
    y2: Math.max(0, Math.round(yInverted ? yMin : yMax)),
  };
}

/**
 * Aligns selected fields relative to their combined bounding box.
 */
export function alignFields(
  fields: readonly LabelFieldModel[],
  selectedSlots: readonly number[],
  mode: FieldAlignMode,
  invertYAxis = true,
): LabelFieldModel[] {
  if (selectedSlots.length < 2) {
    return [...fields];
  }
  const slotSet = new Set(selectedSlots);
  const targets = fields.filter((f) => slotSet.has(f.slot));
  if (targets.length < 2) {
    return [...fields];
  }

  const boundsList = targets.map(getFieldBounds);
  const minX = Math.min(...boundsList.map((b) => b.xMin));
  const maxX = Math.max(...boundsList.map((b) => b.xMax));
  const minY = Math.min(...boundsList.map((b) => b.yMin));
  const maxY = Math.max(...boundsList.map((b) => b.yMax));
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  return fields.map((field) => {
    if (!slotSet.has(field.slot)) {
      return field;
    }
    const b = getFieldBounds(field);
    switch (mode) {
      case "left":
        return applyBounds(field, minX, minX + b.w, b.yMin, b.yMax, b.yInverted);
      case "right":
        return applyBounds(field, maxX - b.w, maxX, b.yMin, b.yMax, b.yInverted);
      case "center-h": {
        const nx = centerX - b.w / 2;
        return applyBounds(field, nx, nx + b.w, b.yMin, b.yMax, b.yInverted);
      }
      case "top":
        return invertYAxis
          ? applyBounds(field, b.xMin, b.xMax, maxY - b.h, maxY, b.yInverted)
          : applyBounds(field, b.xMin, b.xMax, minY, minY + b.h, b.yInverted);
      case "bottom":
        return invertYAxis
          ? applyBounds(field, b.xMin, b.xMax, minY, minY + b.h, b.yInverted)
          : applyBounds(field, b.xMin, b.xMax, maxY - b.h, maxY, b.yInverted);
      case "center-v": {
        const ny = centerY - b.h / 2;
        return applyBounds(field, b.xMin, b.xMax, ny, ny + b.h, b.yInverted);
      }
    }
  });
}

/**
 * Resizes all selected fields to match the width or height of the anchor (first selected) field.
 */
export function matchFieldSize(
  fields: readonly LabelFieldModel[],
  selectedSlots: readonly number[],
  mode: FieldSizeMatchMode,
): LabelFieldModel[] {
  if (selectedSlots.length < 2) {
    return [...fields];
  }
  const anchorSlot = selectedSlots[0];
  const anchor = fields.find((f) => f.slot === anchorSlot);
  if (!anchor) {
    return [...fields];
  }
  const anchorBounds = getFieldBounds(anchor);
  const slotSet = new Set(selectedSlots);

  return fields.map((field) => {
    if (!slotSet.has(field.slot) || field.slot === anchorSlot) {
      return field;
    }
    const b = getFieldBounds(field);
    if (mode === "width") {
      return applyBounds(field, b.xMin, b.xMin + anchorBounds.w, b.yMin, b.yMax, b.yInverted);
    }
    return applyBounds(field, b.xMin, b.xMax, b.yMax - anchorBounds.h, b.yMax, b.yInverted);
  });
}

/**
 * Evenly distributes 3 or more selected fields along the horizontal or vertical axis.
 */
export function distributeFields(
  fields: readonly LabelFieldModel[],
  selectedSlots: readonly number[],
  axis: FieldDistributeAxis,
): LabelFieldModel[] {
  if (selectedSlots.length < 3) {
    return [...fields];
  }
  const slotSet = new Set(selectedSlots);
  const targets = fields
    .filter((f) => slotSet.has(f.slot))
    .map((field) => ({ field, bounds: getFieldBounds(field) }));
  if (targets.length < 3) {
    return [...fields];
  }

  const updates = new Map<number, LabelFieldModel>();

  if (axis === "horizontal") {
    targets.sort((a, b) => a.bounds.xMin - b.bounds.xMin);
    const first = targets[0];
    const last = targets[targets.length - 1];
    if (!first || !last) {
      return [...fields];
    }
    const totalSpan = last.bounds.xMax - first.bounds.xMin;
    const totalWidths = targets.reduce((acc, item) => acc + item.bounds.w, 0);
    const gap = (totalSpan - totalWidths) / (targets.length - 1);
    let cursor = first.bounds.xMin;
    for (const item of targets) {
      updates.set(
        item.field.slot,
        applyBounds(
          item.field,
          cursor,
          cursor + item.bounds.w,
          item.bounds.yMin,
          item.bounds.yMax,
          item.bounds.yInverted,
        ),
      );
      cursor += item.bounds.w + gap;
    }
  } else {
    targets.sort((a, b) => a.bounds.yMin - b.bounds.yMin);
    const first = targets[0];
    const last = targets[targets.length - 1];
    if (!first || !last) {
      return [...fields];
    }
    const totalSpan = last.bounds.yMax - first.bounds.yMin;
    const totalHeights = targets.reduce((acc, item) => acc + item.bounds.h, 0);
    const gap = (totalSpan - totalHeights) / (targets.length - 1);
    let cursor = first.bounds.yMin;
    for (const item of targets) {
      updates.set(
        item.field.slot,
        applyBounds(
          item.field,
          item.bounds.xMin,
          item.bounds.xMax,
          cursor,
          cursor + item.bounds.h,
          item.bounds.yInverted,
        ),
      );
      cursor += item.bounds.h + gap;
    }
  }

  return fields.map((f) => updates.get(f.slot) ?? f);
}

/**
 * Moves a field to the front (end of array) or back (start of array) for canvas Z-order.
 */
export function reorderFieldLayer(
  fields: readonly LabelFieldModel[],
  slot: number,
  direction: "front" | "back",
): LabelFieldModel[] {
  const target = fields.find((f) => f.slot === slot);
  if (!target) {
    return [...fields];
  }
  const rest = fields.filter((f) => f.slot !== slot);
  return direction === "front" ? [...rest, target] : [target, ...rest];
}

export type ConversionSeverity = "preserved" | "mapped" | "adjusted" | "dropped";

export interface LabelConversionEntry {
  scope: "label" | "field";
  slot?: number;
  fieldName: string;
  property: string;
  originalValue: string;
  newValue: string;
  severity: ConversionSeverity;
}

export interface LabelConversionReport {
  fromProfile: ScaleCapabilityId;
  toProfile: ScaleCapabilityId;
  preservedCount: number;
  mappedCount: number;
  droppedCount: number;
  adjustedCount: number;
  entries: LabelConversionEntry[];
}

export interface LabelConversionResult {
  converted: LabelFormatModel;
  convertedHeightMm: number;
  report: LabelConversionReport;
}

const XS_TO_XTI_FT_MAP: Readonly<Record<number, number>> = {
  4: 56, // Nominal Weight
  12: 11, // Label Text 2 -> Referenced Message
  13: 11, // Label Text 3 -> Referenced Message
  14: 4, // 1st Sales Message
  15: 24, // 2nd Sales Message
  20: 17, // Tare Value
  21: 53, // Field Logo -> Referenced Logo
  22: 54, // 2nd Unit Price -> PLU Base Unit Price
  24: 55, // 2nd Total Price -> Std Total Price
  26: 57, // Line Draw
  27: 58, // Box Draw
  73: 142, // Nutritional Text
  74: 143, // Text Area 4
};

const XTI_TO_XS_FT_MAP: Readonly<Record<number, number>> = {
  4: 14, // Sales Message 1
  17: 20, // Tare Value
  24: 15, // Sales Message 2
  40: 15, // Sales Message 3 -> 2nd Sales Message
  53: 21, // Referenced Logo -> Field Logo
  54: 29, // PLU Base Unit Price -> 3rd Unit Price
  55: 30, // Std Total Price -> 3rd Total Price
  56: 4, // Nominal Weight
  57: 26, // Line Draw
  58: 27, // Box Draw
  134: 21, // PLU Logo 1 -> Logo
  142: 73, // Nutritional Text
  143: 74, // PLU Text 4
  271: 74, // PLU Text 5 -> Text Area 4
  288: 21, // PLU Logo 2 -> Logo
  303: 10, // Referenced Barcode -> Barcode
};

/**
 * Converts a `LabelFormatModel` from one Avery Berkel capability profile to another
 * (e.g. XS <-> XM/XTi), returning the converted format and a detailed MXBusiness-style report.
 */
export function convertLabelFormatProfile(
  label: LabelFormatModel,
  fromProfile: ScaleCapabilityId,
  toProfile: ScaleCapabilityId,
  heightMm: number,
): LabelConversionResult {
  const target = SCALE_CAPABILITY_PROFILES[toProfile];
  const entries: LabelConversionEntry[] = [];
  const ftMap = fromProfile === "avery_berkel_xs" ? XS_TO_XTI_FT_MAP : XTI_TO_XS_FT_MAP;

  let nextWidthHundredths = label.width_hundredths_mm;
  const maxWidthHundredths = target.printer.maxWidthMm * 100;
  if (nextWidthHundredths > maxWidthHundredths) {
    entries.push({
      scope: "label",
      fieldName: "Etiqueta",
      property: "Ancho",
      originalValue: `${hundredthsToMm(nextWidthHundredths).toFixed(1)} mm`,
      newValue: `${target.printer.maxWidthMm.toFixed(1)} mm`,
      severity: "adjusted",
    });
    nextWidthHundredths = maxWidthHundredths;
  }

  let nextHeightMm = heightMm;
  if (nextHeightMm > target.printer.maxHeightMm) {
    entries.push({
      scope: "label",
      fieldName: "Etiqueta",
      property: "Alto",
      originalValue: `${nextHeightMm.toFixed(1)} mm`,
      newValue: `${target.printer.maxHeightMm.toFixed(1)} mm`,
      severity: "adjusted",
    });
    nextHeightMm = target.printer.maxHeightMm;
  }

  let nextOrientation = label.orientation;
  if (!target.allowedOrientations.includes(nextOrientation)) {
    entries.push({
      scope: "label",
      fieldName: "Etiqueta",
      property: "Orientación",
      originalValue: `${rotationDegrees(nextOrientation)}°`,
      newValue: "0°",
      severity: "adjusted",
    });
    nextOrientation = 0;
  }

  const nextFields: LabelFieldModel[] = [];
  let preservedCount = 0;
  let mappedCount = 0;
  let droppedCount = 0;
  const maxXTenths = Math.round(nextWidthHundredths / 10);
  const maxYTenths = mmToTenths(nextHeightMm);

  for (const field of label.fields) {
    const srcMeta =
      getFieldTypeMeta(field.field_type, fromProfile) ?? getFieldTypeMeta(field.field_type);
    const srcName = srcMeta
      ? `${srcMeta.label} (FT ${field.field_type})`
      : `FT ${field.field_type}`;

    let targetFt = field.field_type;
    let targetMeta = getFieldTypeMeta(targetFt, toProfile);

    if (targetMeta) {
      preservedCount++;
    } else {
      const mappedFt = ftMap[field.field_type];
      const mappedMeta = mappedFt !== undefined ? getFieldTypeMeta(mappedFt, toProfile) : undefined;
      if (mappedFt !== undefined && mappedMeta) {
        targetFt = mappedFt;
        targetMeta = mappedMeta;
        mappedCount++;
        entries.push({
          scope: "field",
          slot: field.slot,
          fieldName: `Slot #${field.slot}`,
          property: "Tipo de campo",
          originalValue: srcName,
          newValue: `${mappedMeta.label} (FT ${mappedFt})`,
          severity: "mapped",
        });
      } else {
        droppedCount++;
        entries.push({
          scope: "field",
          slot: field.slot,
          fieldName: `Slot #${field.slot}`,
          property: "Compatibilidad",
          originalValue: srcName,
          newValue: `Omitido (no soportado en ${target.shortName})`,
          severity: "dropped",
        });
        continue;
      }
    }

    let nextDsr = field.dsr;
    if (targetMeta.dsrMax !== undefined && nextDsr > targetMeta.dsrMax) {
      entries.push({
        scope: "field",
        slot: field.slot,
        fieldName: `Slot #${field.slot} (${targetMeta.label})`,
        property: "DSR",
        originalValue: String(nextDsr),
        newValue: String(targetMeta.dsrMax),
        severity: "adjusted",
      });
      nextDsr = targetMeta.dsrMax;
    }

    const clampedX1 = Math.min(field.x1, maxXTenths);
    const clampedX2 = Math.min(field.x2, maxXTenths);
    const clampedY1 = Math.min(field.y1, maxYTenths);
    const clampedY2 = Math.min(field.y2, maxYTenths);

    nextFields.push({
      ...field,
      field_type: targetFt,
      dsr: nextDsr,
      x1: clampedX1,
      x2: clampedX2,
      y1: clampedY1,
      y2: clampedY2,
    });
  }

  const adjustedCount = entries.filter((e) => e.severity === "adjusted").length;

  return {
    converted: {
      ...label,
      orientation: nextOrientation,
      width_hundredths_mm: nextWidthHundredths,
      height_tenths_mm: mmToTenths(nextHeightMm),
      fields: nextFields,
    },
    convertedHeightMm: nextHeightMm,
    report: {
      fromProfile,
      toProfile,
      preservedCount,
      mappedCount,
      droppedCount,
      adjustedCount,
      entries,
    },
  };
}

/**
 * Renders a standalone HTML compatibility report matching MXBusiness's Label Conversion Report.
 */
export function renderConversionReportHtml(
  report: LabelConversionReport,
  labelName: string,
): string {
  const fromName = SCALE_CAPABILITY_PROFILES[report.fromProfile].name;
  const toName = SCALE_CAPABILITY_PROFILES[report.toProfile].name;
  const rows =
    report.entries.length === 0
      ? `<tr><td colspan="4">Conversión 100% compatible sin cambios ni pérdidas.</td></tr>`
      : report.entries
          .map(
            (e) =>
              `<tr><td>${e.fieldName}</td><td>${e.property}</td><td>${e.originalValue}</td><td>${e.newValue}</td></tr>`,
          )
          .join("");

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>Reporte de Conversión — ${labelName}</title>
<style>
  body { font-family: Arial, sans-serif; color: #1e293b; padding: 24px; }
  h1 { margin: 0 0 4px; font-size: 20px; }
  p { margin: 0 0 16px; color: #475569; font-size: 13px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
  th { background: #e2e8f0; }
  tr:nth-child(even) td { background: #f8fafc; }
</style>
</head>
<body>
  <h1>Label Conversion Report — ${labelName}</h1>
  <p>Original: <strong>${fromName}</strong> &rarr; Destino: <strong>${toName}</strong> | Conservados: ${report.preservedCount} • Mapeados: ${report.mappedCount} • Ajustados: ${report.adjustedCount} • Omitidos: ${report.droppedCount}</p>
  <table>
    <thead><tr><th>Campo</th><th>Propiedad</th><th>Valor Original</th><th>Nuevo Valor</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;
}
