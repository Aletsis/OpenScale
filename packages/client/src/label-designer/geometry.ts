import type { LabelFormat } from "../types.js";
import {
  ABML_FONTS,
  type AbmlFontSpec,
  SCALE_CAPABILITY_PROFILES,
  getFieldTypeMeta,
} from "./catalog.js";
import {
  LABEL_FORMAT_BYTE_LIMIT,
  LABEL_MAX_NAME_LEN,
  LABEL_MAX_SLOTS,
  type LabelFieldModel,
  type LabelFormatModel,
  type ScaleCapabilityId,
} from "./types.js";

export function fieldStyleAlignment(style: number): "left" | "center" | "right" {
  if (style === 49 || style === 1) {
    return "center";
  }
  if (style === 50 || style === 2 || style === 51 || style === 3) {
    return "right";
  }
  return "left";
}

export function mmToTenths(mm: number): number {
  return Math.max(0, Math.round(mm * 10));
}

export function tenthsToMm(tenths: number): number {
  return Math.round(tenths) / 10;
}

export function mmToHundredths(mm: number): number {
  return Math.max(0, Math.round(mm * 100));
}

export function hundredthsToMm(hundredths: number): number {
  return Math.round(hundredths) / 100;
}

export function rotationDegrees(orientation: number): number {
  const normalized = ((orientation % 4) + 4) % 4;
  return normalized * 90;
}

export function getAbmlFontSpec(code: string): AbmlFontSpec {
  return (
    ABML_FONTS.find((f) => f.code === code) ?? {
      code,
      label: `${code} — Custom`,
      heightMm: 2.6,
      pxSize: 12,
      bold: code >= "A" && code <= "Z",
    }
  );
}

export function findNextFreeSlot(fields: readonly LabelFieldModel[]): number | null {
  const used = new Set(fields.map((f) => f.slot));
  for (let slot = 0; slot < LABEL_MAX_SLOTS; slot++) {
    if (!used.has(slot)) {
      return slot;
    }
  }
  return null;
}

export function createBlankLabelFormat(pfid = 98, widthMm = 59): LabelFormatModel {
  return {
    pfid,
    orientation: 0,
    active: true,
    width_hundredths_mm: mmToHundredths(widthMm),
    name: `Custom ${widthMm}mm`,
    fields: [],
    raw: new Array<number>(LABEL_FORMAT_BYTE_LIMIT).fill(0),
  };
}

export function estimateLabelHeightMm(
  fields: readonly LabelFieldModel[],
  minHeightMm = 40,
): number {
  const maxY = fields.reduce((acc, f) => Math.max(acc, tenthsToMm(Math.max(f.y1, f.y2))), 0);
  return Math.max(minHeightMm, Math.ceil(maxY + 4));
}

export interface FieldScreenRectMm {
  leftMm: number;
  topMm: number;
  widthMm: number;
  heightMm: number;
}

/**
 * Converts a scale field bounding box (`x1, y1, x2, y2` in tenths of mm) into
 * top-left screen coordinates in millimeters.
 *
 * Avery Berkel XS `LABEL_FORMATS` (`CMD 29`) natively uses a bottom-left Cartesian
 * origin (`Y = 0` at the bottom edge of the label, `Y1 >= Y2`), so `bottomOriginY`
 * defaults to `true`.
 */
export function fieldToScreenRectMm(
  field: Pick<LabelFieldModel, "x1" | "y1" | "x2" | "y2">,
  labelHeightMm: number,
  bottomOriginY = true,
): FieldScreenRectMm {
  const xMin = tenthsToMm(Math.min(field.x1, field.x2));
  const xMax = tenthsToMm(Math.max(field.x1, field.x2));
  const yMin = tenthsToMm(Math.min(field.y1, field.y2));
  const yMax = tenthsToMm(Math.max(field.y1, field.y2));
  const widthMm = xMax - xMin;
  const heightMm = yMax - yMin;
  const topMm = bottomOriginY ? labelHeightMm - yMax : yMin;
  return { leftMm: xMin, topMm, widthMm, heightMm };
}

export function findNextFreePfid(existingPfids: readonly number[], preferred = 98): number {
  const used = new Set(existingPfids);
  if (preferred >= 0 && preferred <= 99 && !used.has(preferred)) {
    return preferred;
  }
  for (let pfid = 1; pfid <= 99; pfid++) {
    if (!used.has(pfid)) {
      return pfid;
    }
  }
  return used.has(0) ? preferred : 0;
}

/**
 * Converts a domain `LabelFormat` (from SQLite or a scale actor) into an editable `LabelFormatModel`.
 */
export function labelFormatToModel(fmt: LabelFormat): LabelFormatModel {
  let orientation = 0;
  let active = true;
  let widthHundredths = fmt.width_tenths_mm > 0 ? fmt.width_tenths_mm * 10 : 5900;
  let fields: LabelFieldModel[] = [];

  try {
    const parsed = JSON.parse(fmt.definition_json) as {
      orientation?: unknown;
      active?: unknown;
      width_hundredths_mm?: unknown;
      fields?: unknown;
    };
    if (typeof parsed.orientation === "number") {
      orientation = parsed.orientation;
    }
    if (typeof parsed.active === "boolean") {
      active = parsed.active;
    }
    if (typeof parsed.width_hundredths_mm === "number" && parsed.width_hundredths_mm > 0) {
      widthHundredths = parsed.width_hundredths_mm;
    }
    if (Array.isArray(parsed.fields)) {
      fields = parsed.fields as LabelFieldModel[];
    }
  } catch {
    // Fallback to defaults if definition_json is empty or malformed
  }

  const raw =
    fmt.raw_binary && fmt.raw_binary.length >= LABEL_FORMAT_BYTE_LIMIT
      ? fmt.raw_binary.slice(0, LABEL_FORMAT_BYTE_LIMIT)
      : new Array<number>(LABEL_FORMAT_BYTE_LIMIT).fill(0);

  return {
    pfid: fmt.pfid,
    orientation,
    active,
    width_hundredths_mm: widthHundredths,
    height_tenths_mm: fmt.height_tenths_mm > 0 ? fmt.height_tenths_mm : undefined,
    name: fmt.name,
    fields,
    raw,
  };
}

/**
 * Converts an edited `LabelFormatModel` back into a domain `LabelFormat` for scale write & SQLite persistence.
 */
export function modelToLabelFormat(
  model: LabelFormatModel,
  storeId: string,
  existing?: LabelFormat | null,
): LabelFormat {
  const now = new Date().toISOString();
  const definition_json = JSON.stringify({
    orientation: model.orientation,
    active: model.active,
    width_hundredths_mm: model.width_hundredths_mm,
    fields: model.fields,
  });

  const raw_binary =
    model.raw.length >= LABEL_FORMAT_BYTE_LIMIT
      ? model.raw.slice(0, LABEL_FORMAT_BYTE_LIMIT)
      : new Array<number>(LABEL_FORMAT_BYTE_LIMIT).fill(0);

  return {
    id: existing?.id ?? crypto.randomUUID(),
    family: existing?.family ?? "avery_berkel_xs",
    pfid: model.pfid,
    name: model.name,
    width_tenths_mm: Math.round(model.width_hundredths_mm / 10),
    height_tenths_mm:
      model.height_tenths_mm && model.height_tenths_mm > 0
        ? model.height_tenths_mm
        : (existing?.height_tenths_mm ?? mmToTenths(estimateLabelHeightMm(model.fields))),
    definition_json,
    raw_binary,
    meta: existing
      ? {
          ...existing.meta,
          sync_version: existing.meta.sync_version + 1,
          updated_at: now,
        }
      : {
          store_id: storeId,
          sync_version: 1,
          updated_at: now,
          deleted_at: null,
        },
  };
}

export interface PrintableAreaMm {
  leftMm: number;
  rightMm: number;
  bottomMm: number;
  topMm: number;
  printableWidthMm: number;
  printableHeightMm: number;
}

/**
 * Computes the effective printable region for a given scale capability profile.
 */
export function getPrintableAreaMm(
  widthMm: number,
  heightMm: number,
  profileId: ScaleCapabilityId = "avery_berkel_xs",
): PrintableAreaMm {
  const printer = SCALE_CAPABILITY_PROFILES[profileId].printer;
  const effectivePrintWidth = Math.min(widthMm, printer.printheadWidthMm);
  const sideMargin = Math.max(0, (widthMm - effectivePrintWidth) / 2);
  const leftMm = Number(sideMargin.toFixed(1));
  const rightMm = Number((widthMm - sideMargin).toFixed(1));
  const bottomMm = Math.min(printer.deadspaceBottomMm, heightMm / 4);
  const topMm = Math.min(heightMm, printer.maxPrintHeightMm);
  return {
    leftMm,
    rightMm,
    bottomMm,
    topMm,
    printableWidthMm: Math.max(0, rightMm - leftMm),
    printableHeightMm: Math.max(0, topMm - bottomMm),
  };
}

/**
 * Computes the effective printable region on an Avery Berkel XS thermal printer
 * based on `XS Series_Printer.xml` (56 mm active printhead, 2 mm bottom deadspace `PSNPA`).
 */
export function getXsPrintableAreaMm(widthMm: number, heightMm: number): PrintableAreaMm {
  return getPrintableAreaMm(widthMm, heightMm, "avery_berkel_xs");
}

/**
 * Returns `true` when any corner of `field` lies outside the `[0..widthMm] × [0..heightMm]` label bounds.
 */
export function isFieldOffLabel(
  field: Pick<LabelFieldModel, "x1" | "y1" | "x2" | "y2">,
  widthMm: number,
  heightMm: number,
): boolean {
  const xMin = tenthsToMm(Math.min(field.x1, field.x2));
  const xMax = tenthsToMm(Math.max(field.x1, field.x2));
  const yMin = tenthsToMm(Math.min(field.y1, field.y2));
  const yMax = tenthsToMm(Math.max(field.y1, field.y2));
  return xMin < 0 || xMax > widthMm + 0.05 || yMin < 0 || yMax > heightMm + 0.05;
}

/**
 * Returns `true` when `field` stays on the label but enters the printer's non-printable deadspace.
 */
export function isFieldInDeadspace(
  field: Pick<LabelFieldModel, "x1" | "y1" | "x2" | "y2">,
  widthMm: number,
  heightMm: number,
  profileId: ScaleCapabilityId = "avery_berkel_xs",
): boolean {
  if (isFieldOffLabel(field, widthMm, heightMm)) {
    return false;
  }
  const area = getPrintableAreaMm(widthMm, heightMm, profileId);
  const xMin = tenthsToMm(Math.min(field.x1, field.x2));
  const xMax = tenthsToMm(Math.max(field.x1, field.x2));
  const yMin = tenthsToMm(Math.min(field.y1, field.y2));
  const yMax = tenthsToMm(Math.max(field.y1, field.y2));
  return (
    xMin < area.leftMm - 0.05 ||
    xMax > area.rightMm + 0.05 ||
    yMin < area.bottomMm - 0.05 ||
    yMax > area.topMm + 0.05
  );
}

/**
 * Finds field slots whose bounding boxes overlap with another content field.
 * Drawing primitives (`FT 57` Line, `FT 58` Box) are ignored since boxes intentionally frame text.
 */
export function findOverlappingSlots(fields: readonly LabelFieldModel[]): Set<number> {
  const overlapping = new Set<number>();
  const contentFields = fields.filter(
    (f) => f.field_type !== 26 && f.field_type !== 27 && f.field_type !== 57 && f.field_type !== 58,
  );

  for (let i = 0; i < contentFields.length; i++) {
    const a = contentFields[i];
    if (!a) {
      continue;
    }
    const ax1 = Math.min(a.x1, a.x2);
    const ax2 = Math.max(a.x1, a.x2);
    const ay1 = Math.min(a.y1, a.y2);
    const ay2 = Math.max(a.y1, a.y2);

    for (let j = i + 1; j < contentFields.length; j++) {
      const b = contentFields[j];
      if (!b) {
        continue;
      }
      const bx1 = Math.min(b.x1, b.x2);
      const bx2 = Math.max(b.x1, b.x2);
      const by1 = Math.min(b.y1, b.y2);
      const by2 = Math.max(b.y1, b.y2);

      // Strict interior intersection (touching edges are allowed)
      if (ax1 < bx2 && ax2 > bx1 && ay1 < by2 && ay2 > by1) {
        overlapping.add(a.slot);
        overlapping.add(b.slot);
      }
    }
  }
  return overlapping;
}

export interface LabelValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  byteSize: number;
}

/**
 * Validates that a `LabelFormatModel` conforms to the active scale capability profile
 * (defaults to XS `LABEL_FORMATS` `CMD 29`, 898 B limits).
 */
export function validateLabelFormat(
  label: LabelFormatModel,
  heightMm?: number,
  profileId: ScaleCapabilityId = "avery_berkel_xs",
): LabelValidationResult {
  const profile = SCALE_CAPABILITY_PROFILES[profileId];
  const errors: string[] = [];
  const warnings: string[] = [];

  if (label.pfid < 0 || label.pfid > 99) {
    errors.push("PFID must be between 0 and 99.");
  }
  if (!profile.allowedOrientations.includes(label.orientation)) {
    errors.push(
      `Label orientation must be one of ${profile.allowedOrientations.map((o) => `${o * 90}°`).join("/")} on ${profile.shortName}.`,
    );
  }
  if (
    label.width_hundredths_mm < profile.printer.minWidthMm * 100 ||
    label.width_hundredths_mm > profile.printer.maxWidthMm * 100
  ) {
    errors.push(
      `Label width must be between ${profile.printer.minWidthMm}.0 mm and ${profile.printer.maxWidthMm}.0 mm.`,
    );
  }
  if (heightMm !== undefined && heightMm > profile.printer.maxHeightMm) {
    errors.push(
      `Label height cannot exceed ${profile.printer.maxHeightMm} mm on ${profile.shortName}.`,
    );
  }
  if (label.name.length > LABEL_MAX_NAME_LEN) {
    errors.push(`Label name exceeds ${LABEL_MAX_NAME_LEN} characters.`);
  }
  if (label.fields.length > profile.maxSlots) {
    errors.push(`Cannot exceed ${profile.maxSlots} field slots.`);
  }

  const widthMm = hundredthsToMm(label.width_hundredths_mm);
  const effectiveHeightMm =
    heightMm ??
    (label.height_tenths_mm && label.height_tenths_mm > 0
      ? tenthsToMm(label.height_tenths_mm)
      : undefined);

  const seenSlots = new Set<number>();
  let offLabelCount = 0;
  let deadspaceCount = 0;
  let unsupportedCount = 0;

  for (const field of label.fields) {
    if (field.slot < 0 || field.slot >= profile.maxSlots) {
      errors.push(`Field slot ${field.slot} out of range (0..${profile.maxSlots - 1}).`);
    }
    if (seenSlots.has(field.slot)) {
      errors.push(`Duplicate field slot ${field.slot}.`);
    }
    seenSlots.add(field.slot);

    if (field.x2 < field.x1) {
      errors.push(`Field slot ${field.slot} has inverted horizontal coordinates (X2 < X1).`);
    }

    const meta = getFieldTypeMeta(field.field_type, profileId);
    if (!meta) {
      unsupportedCount++;
    } else if (meta.dsrMax !== undefined && field.dsr > meta.dsrMax) {
      warnings.push(
        `Slot #${field.slot} (${meta.label}) tiene DSR=${field.dsr} fuera de rango (0..${meta.dsrMax}).`,
      );
    }

    if (effectiveHeightMm !== undefined) {
      if (isFieldOffLabel(field, widthMm, effectiveHeightMm)) {
        offLabelCount++;
      } else if (isFieldInDeadspace(field, widthMm, effectiveHeightMm, profileId)) {
        deadspaceCount++;
      }
    }
  }

  if (unsupportedCount > 0) {
    warnings.push(`${unsupportedCount} campo(s) no nativos para ${profile.shortName}.`);
  }
  if (offLabelCount > 0) {
    warnings.push(`${offLabelCount} campo(s) fuera de la etiqueta (off-label).`);
  }
  if (deadspaceCount > 0) {
    warnings.push(
      `${deadspaceCount} campo(s) dentro del margen no imprimible ${profile.shortName}.`,
    );
  }

  const overlapping = findOverlappingSlots(label.fields);
  if (overlapping.size > 0) {
    warnings.push(`${overlapping.size} campo(s) se solapan entre sí.`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    byteSize: LABEL_FORMAT_BYTE_LIMIT,
  };
}
