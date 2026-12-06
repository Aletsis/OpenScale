import { parseBarcodeDefinition, resolveBarcodeTemplate } from "./barcode-renderer.js";
import type { BarcodeFormat, LabelFormat, Plu, StoredText } from "./types.js";

export const LABEL_FORMAT_BYTE_LIMIT = 898;
export const LABEL_MAX_SLOTS = 50;
export const LABEL_MAX_NAME_LEN = 27;

/**
 * Physical printer limits from Avery Berkel `XS Series_8000.xml` and `XS Series_Printer.xml`.
 */
export const XS_PRINTER_SPECS = {
  minWidthMm: 10,
  maxWidthMm: 63,
  minHeightMm: 20,
  maxHeightMm: 160,
  carriageWidthMm: 61,
  printheadWidthMm: 56,
  deadspaceLeftMm: 3,
  deadspaceRightMm: 2,
  deadspaceBottomMm: 2,
  maxPrintHeightMm: 145.6,
} as const;

export interface StationeryPreset {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  continuous?: boolean;
}

export const STATIONERY_PRESETS: readonly StationeryPreset[] = [
  { id: "59x40", name: "59 × 40 mm (Estándar)", widthMm: 59, heightMm: 40 },
  { id: "59x60", name: "59 × 60 mm (Mediana)", widthMm: 59, heightMm: 60 },
  { id: "59x80", name: "59 × 80 mm (Larga)", widthMm: 59, heightMm: 80 },
  { id: "59x100", name: "59 × 100 mm (MXBusiness)", widthMm: 59, heightMm: 100 },
  { id: "59x154", name: "59 × 154 mm (Extra larga)", widthMm: 59, heightMm: 154 },
  { id: "58x40", name: "58 × 40 mm (Compacta)", widthMm: 58, heightMm: 40 },
] as const;

export type LabelFieldCategory =
  | "plu_text"
  | "general_texts"
  | "dates"
  | "price_quantity"
  | "barcodes"
  | "logos"
  | "drawing_primitives"
  | "traceability";

export type DsrTableKind = "msg" | "bcode" | "media" | "nutr";

export interface LabelFieldCategoryMeta {
  id: LabelFieldCategory;
  label: string;
}

export const LABEL_FIELD_CATEGORIES: readonly LabelFieldCategoryMeta[] = [
  { id: "plu_text", label: "Texto PLU" },
  { id: "general_texts", label: "Textos Generales" },
  { id: "dates", label: "Fechas" },
  { id: "price_quantity", label: "Precio y Cantidad" },
  { id: "barcodes", label: "Códigos de Barras" },
  { id: "logos", label: "Logos" },
  { id: "drawing_primitives", label: "Dibujo" },
  { id: "traceability", label: "Trazabilidad" },
] as const;

export type ScaleCapabilityId = "avery_berkel_xs" | "avery_berkel_xti";

export interface PrinterSpecs {
  minWidthMm: number;
  maxWidthMm: number;
  minHeightMm: number;
  maxHeightMm: number;
  carriageWidthMm: number;
  printheadWidthMm: number;
  deadspaceLeftMm: number;
  deadspaceRightMm: number;
  deadspaceBottomMm: number;
  maxPrintHeightMm: number;
}

export interface ScaleCapabilityProfile {
  id: ScaleCapabilityId;
  name: string;
  shortName: string;
  maxSlots: number;
  allowedOrientations: readonly number[];
  supportsReceipts: boolean;
  supportsCustomFields: boolean;
  supportsTraceability: boolean;
  printer: PrinterSpecs;
  categories: readonly LabelFieldCategoryMeta[];
  fieldTypes: readonly FieldTypeMeta[];
}

export interface LabelFieldModel {
  slot: number;
  field_type: number;
  orientation: number; // 0=0°, 1=90°, 2=180°, 3=270°
  style: number; // 48='0' (Left), 49='1' (Center), 50='2' (Right), 51='3' (Right/Justify)
  x1: number; // tenths of mm
  y1: number; // tenths of mm
  x2: number; // tenths of mm
  y2: number; // tenths of mm
  font: string; // single ABML char ('0'..'8', 'A'..'X')
  dsr: number; // table reference (BID / Message ID / Logo ID / Nutrition ID)
  extra?: number[]; // 4 trailing bytes (+13..+16) preserved for lossless roundtrip
}

export interface LabelFormatModel {
  pfid: number;
  orientation: number;
  active: boolean;
  width_hundredths_mm: number;
  height_tenths_mm?: number;
  name: string;
  fields: LabelFieldModel[];
  raw: number[];
}

export interface FieldTypeMeta {
  /** Unique palette identifier (needed when multiple logical fields share one wire FT, e.g. XS FT 21 Logos). */
  key?: string;
  ft: number;
  label: string;
  category: LabelFieldCategory;
  defaultWidthMm: number;
  defaultHeightMm: number;
  defaultFont: string;
  defaultStyle?: number;
  defaultDsr?: number;
  dsrTable?: DsrTableKind;
  dsrMax?: number;
}

/**
 * Complete catalog of the 38 Avery Berkel XS Series fields using the exact `CMD 29`
 * wire `field_type` bytes verified against MXBusiness `mx_convert.dll` + `XS Series_8000.xml`.
 */
export const LABEL_FIELD_TYPES: readonly FieldTypeMeta[] = [
  // 1. PLU Text
  {
    ft: 1,
    label: "Text Area 1 (Descripción)",
    category: "plu_text",
    defaultWidthMm: 50,
    defaultHeightMm: 7,
    defaultFont: "C",
    defaultStyle: 49,
  },
  {
    ft: 2,
    label: "Text Area 2 (Ingredientes)",
    category: "plu_text",
    defaultWidthMm: 50,
    defaultHeightMm: 6,
    defaultFont: "2",
    defaultStyle: 49,
  },
  {
    ft: 3,
    label: "Text Area 3 (Texto Extra)",
    category: "plu_text",
    defaultWidthMm: 50,
    defaultHeightMm: 5,
    defaultFont: "1",
    defaultStyle: 49,
  },
  {
    ft: 74,
    label: "Text Area 4",
    category: "plu_text",
    defaultWidthMm: 50,
    defaultHeightMm: 5,
    defaultFont: "1",
    defaultStyle: 49,
  },

  // 2. General Texts
  {
    ft: 14,
    label: "1st Sales Message",
    category: "general_texts",
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFont: "2",
    defaultStyle: 49,
  },
  {
    ft: 15,
    label: "2nd Sales Message",
    category: "general_texts",
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFont: "2",
    defaultStyle: 49,
  },
  {
    ft: 11,
    label: "Label Text 1 (Stored Text)",
    category: "general_texts",
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFont: "2",
    defaultStyle: 49,
    defaultDsr: 1,
    dsrTable: "msg",
    dsrMax: 99,
  },
  {
    ft: 12,
    label: "Label Text 2 (Stored Text)",
    category: "general_texts",
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFont: "2",
    defaultStyle: 49,
    defaultDsr: 1,
    dsrTable: "msg",
    dsrMax: 99,
  },
  {
    ft: 13,
    label: "Label Text 3 (Stored Text)",
    category: "general_texts",
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFont: "1",
    defaultStyle: 49,
    defaultDsr: 1,
    dsrTable: "msg",
    dsrMax: 99,
  },
  {
    ft: 73,
    label: "Nutritional Text",
    category: "general_texts",
    defaultWidthMm: 50,
    defaultHeightMm: 18,
    defaultFont: "1",
    defaultStyle: 49,
    dsrTable: "nutr",
    dsrMax: 99,
  },

  // 3. Dates
  {
    ft: 5,
    label: "Date 1 (Empaque / Venta)",
    category: "dates",
    defaultWidthMm: 22,
    defaultHeightMm: 5,
    defaultFont: "2",
    defaultStyle: 49,
  },
  {
    ft: 6,
    label: "Date 2 (Caducidad)",
    category: "dates",
    defaultWidthMm: 22,
    defaultHeightMm: 5,
    defaultFont: "2",
    defaultStyle: 49,
  },

  // 4. Price and Quantity
  {
    ft: 7,
    label: "1st Unit Price",
    category: "price_quantity",
    defaultWidthMm: 18,
    defaultHeightMm: 6,
    defaultFont: "B",
    defaultStyle: 49,
  },
  {
    ft: 16,
    label: "1st Unit Price Symbol",
    category: "price_quantity",
    defaultWidthMm: 10,
    defaultHeightMm: 4,
    defaultFont: "2",
    defaultStyle: 49,
  },
  {
    ft: 9,
    label: "1st Total Price",
    category: "price_quantity",
    defaultWidthMm: 22,
    defaultHeightMm: 8,
    defaultFont: "E",
    defaultStyle: 49,
  },
  {
    ft: 18,
    label: "1st Total Price Symbol",
    category: "price_quantity",
    defaultWidthMm: 8,
    defaultHeightMm: 5,
    defaultFont: "B",
    defaultStyle: 49,
  },
  {
    ft: 22,
    label: "2nd Unit Price",
    category: "price_quantity",
    defaultWidthMm: 18,
    defaultHeightMm: 6,
    defaultFont: "B",
    defaultStyle: 49,
  },
  {
    ft: 23,
    label: "2nd Unit Price Symbol",
    category: "price_quantity",
    defaultWidthMm: 10,
    defaultHeightMm: 4,
    defaultFont: "2",
    defaultStyle: 49,
  },
  {
    ft: 24,
    label: "2nd Total Price",
    category: "price_quantity",
    defaultWidthMm: 22,
    defaultHeightMm: 7,
    defaultFont: "D",
    defaultStyle: 49,
  },
  {
    ft: 25,
    label: "2nd Total Price Symbol",
    category: "price_quantity",
    defaultWidthMm: 8,
    defaultHeightMm: 5,
    defaultFont: "B",
    defaultStyle: 49,
  },
  {
    ft: 29,
    label: "3rd Unit Price",
    category: "price_quantity",
    defaultWidthMm: 18,
    defaultHeightMm: 6,
    defaultFont: "B",
    defaultStyle: 49,
  },
  {
    ft: 30,
    label: "3rd Total Price",
    category: "price_quantity",
    defaultWidthMm: 22,
    defaultHeightMm: 7,
    defaultFont: "D",
    defaultStyle: 49,
  },
  {
    ft: 31,
    label: "3rd Unit Price Symbol",
    category: "price_quantity",
    defaultWidthMm: 10,
    defaultHeightMm: 4,
    defaultFont: "2",
    defaultStyle: 49,
  },
  {
    ft: 32,
    label: "3rd Total Price Symbol",
    category: "price_quantity",
    defaultWidthMm: 8,
    defaultHeightMm: 5,
    defaultFont: "B",
    defaultStyle: 49,
  },
  {
    ft: 8,
    label: "Quantity (Peso / Cant.)",
    category: "price_quantity",
    defaultWidthMm: 18,
    defaultHeightMm: 6,
    defaultFont: "B",
    defaultStyle: 49,
  },
  {
    ft: 17,
    label: "Quantity Symbol (kg / lb)",
    category: "price_quantity",
    defaultWidthMm: 10,
    defaultHeightMm: 4,
    defaultFont: "2",
    defaultStyle: 49,
  },
  {
    ft: 20,
    label: "Tare Value (Tara)",
    category: "price_quantity",
    defaultWidthMm: 16,
    defaultHeightMm: 5,
    defaultFont: "1",
    defaultStyle: 49,
  },
  {
    ft: 19,
    label: "Tare Symbol",
    category: "price_quantity",
    defaultWidthMm: 8,
    defaultHeightMm: 4,
    defaultFont: "1",
    defaultStyle: 49,
  },
  {
    ft: 4,
    label: "Nominal Weight",
    category: "price_quantity",
    defaultWidthMm: 18,
    defaultHeightMm: 5,
    defaultFont: "2",
    defaultStyle: 49,
  },

  // 5. Barcodes
  {
    ft: 10,
    label: "Barcode (EAN / GS1)",
    category: "barcodes",
    defaultWidthMm: 44,
    defaultHeightMm: 12,
    defaultFont: "2",
    defaultStyle: 50,
    defaultDsr: 1,
    dsrTable: "bcode",
    dsrMax: 32,
  },

  // 6. Logos (XS wire FT 21, style=51/'3'; DSR 0..99 = Field Logo, 251..255 = special logos)
  {
    key: "xs-logo-field",
    ft: 21,
    label: "Logotipo de Campo (Field Logo)",
    category: "logos",
    defaultWidthMm: 16,
    defaultHeightMm: 10,
    defaultFont: "0",
    defaultStyle: 51,
    defaultDsr: 0,
    dsrTable: "media",
    dsrMax: 255,
  },
  {
    key: "xs-logo-plu",
    ft: 21,
    label: "PLU Logo (DSR 254)",
    category: "logos",
    defaultWidthMm: 16,
    defaultHeightMm: 10,
    defaultFont: "0",
    defaultStyle: 51,
    defaultDsr: 254,
    dsrTable: "media",
    dsrMax: 255,
  },
  {
    key: "xs-logo-safe-handling",
    ft: 21,
    label: "Safe Handling Logo (DSR 255)",
    category: "logos",
    defaultWidthMm: 22,
    defaultHeightMm: 14,
    defaultFont: "0",
    defaultStyle: 51,
    defaultDsr: 255,
    dsrTable: "media",
    dsrMax: 255,
  },
  {
    key: "xs-logo-nutr",
    ft: 21,
    label: "Legacy Nutritional Logo (DSR 253)",
    category: "logos",
    defaultWidthMm: 24,
    defaultHeightMm: 14,
    defaultFont: "0",
    defaultStyle: 51,
    defaultDsr: 253,
    dsrTable: "media",
    dsrMax: 255,
  },
  {
    key: "xs-logo-nutr-supp",
    ft: 21,
    label: "Legacy Suppl. Nutritional Logo (DSR 252)",
    category: "logos",
    defaultWidthMm: 24,
    defaultHeightMm: 12,
    defaultFont: "0",
    defaultStyle: 51,
    defaultDsr: 252,
    dsrTable: "media",
    dsrMax: 255,
  },
  {
    key: "xs-logo-trace",
    ft: 21,
    label: "Traceability Logo (DSR 251)",
    category: "logos",
    defaultWidthMm: 18,
    defaultHeightMm: 10,
    defaultFont: "0",
    defaultStyle: 51,
    defaultDsr: 251,
    dsrTable: "media",
    dsrMax: 255,
  },

  // 7. Drawing Primitives (XS wire FT 26/27, style=52/'4')
  {
    ft: 26,
    label: "Line Draw",
    category: "drawing_primitives",
    defaultWidthMm: 52,
    defaultHeightMm: 1,
    defaultFont: "0",
    defaultStyle: 52,
  },
  {
    ft: 27,
    label: "Box Draw",
    category: "drawing_primitives",
    defaultWidthMm: 52,
    defaultHeightMm: 12,
    defaultFont: "0",
    defaultStyle: 52,
  },
] as const;

export function getFieldTypeMeta(
  ft: number,
  profileId?: ScaleCapabilityId,
  dsr?: number,
): FieldTypeMeta | undefined {
  const matchFromList = (list: readonly FieldTypeMeta[]) => {
    if (ft === 21 && dsr !== undefined && dsr >= 251 && dsr <= 255) {
      return list.find((item) => item.ft === 21 && item.defaultDsr === dsr);
    }
    return list.find((item) => item.ft === ft);
  };
  if (profileId) {
    return matchFromList(SCALE_CAPABILITY_PROFILES[profileId].fieldTypes);
  }
  return matchFromList(LABEL_FIELD_TYPES) ?? matchFromList(XTI_EXTRA_FIELD_TYPES);
}

/**
 * Additional field types supported by Avery Berkel XM / XTi Series (`XM Series_5300.xml`).
 */
export const XTI_EXTRA_FIELD_TYPES: readonly FieldTypeMeta[] = [
  {
    ft: 86,
    label: "PLU Number",
    category: "plu_text",
    defaultWidthMm: 16,
    defaultHeightMm: 5,
    defaultFont: "B",
  },
  {
    ft: 271,
    label: "PLU Text 5",
    category: "plu_text",
    defaultWidthMm: 50,
    defaultHeightMm: 5,
    defaultFont: "1",
  },
  {
    ft: 272,
    label: "PLU Text 6",
    category: "plu_text",
    defaultWidthMm: 50,
    defaultHeightMm: 5,
    defaultFont: "1",
  },
  {
    ft: 40,
    label: "Sales Message 3",
    category: "general_texts",
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFont: "2",
  },
  {
    ft: 41,
    label: "Sales Message 4",
    category: "general_texts",
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFont: "2",
  },
  {
    ft: 42,
    label: "Sales Message 5",
    category: "general_texts",
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFont: "2",
  },
  {
    ft: 23,
    label: "Operator Name",
    category: "general_texts",
    defaultWidthMm: 26,
    defaultHeightMm: 4,
    defaultFont: "2",
  },
  {
    ft: 43,
    label: "Department Name",
    category: "general_texts",
    defaultWidthMm: 26,
    defaultHeightMm: 4,
    defaultFont: "2",
  },
  {
    ft: 52,
    label: "Store Name",
    category: "general_texts",
    defaultWidthMm: 48,
    defaultHeightMm: 6,
    defaultFont: "C",
  },
  {
    ft: 70,
    label: "Date 3",
    category: "dates",
    defaultWidthMm: 22,
    defaultHeightMm: 5,
    defaultFont: "2",
  },
  {
    ft: 47,
    label: "Saving Price",
    category: "price_quantity",
    defaultWidthMm: 20,
    defaultHeightMm: 6,
    defaultFont: "B",
  },
  {
    ft: 303,
    label: "Referenced Barcode",
    category: "barcodes",
    defaultWidthMm: 44,
    defaultHeightMm: 12,
    defaultFont: "2",
    dsrTable: "bcode",
    dsrMax: 99,
  },
  {
    ft: 288,
    label: "PLU Logo 2",
    category: "logos",
    defaultWidthMm: 16,
    defaultHeightMm: 10,
    defaultFont: "0",
  },
  {
    ft: 284,
    label: "Machine Header Logo",
    category: "logos",
    defaultWidthMm: 50,
    defaultHeightMm: 10,
    defaultFont: "0",
  },
  {
    ft: 286,
    label: "Machine Footer Logo",
    category: "logos",
    defaultWidthMm: 50,
    defaultHeightMm: 8,
    defaultFont: "0",
  },
  {
    ft: 302,
    label: "Trace Panel (Trazabilidad)",
    category: "traceability",
    defaultWidthMm: 54,
    defaultHeightMm: 16,
    defaultFont: "1",
  },
  {
    ft: 287,
    label: "Traceability Attribute Value",
    category: "traceability",
    defaultWidthMm: 30,
    defaultHeightMm: 5,
    defaultFont: "2",
  },
  {
    ft: 301,
    label: "Traceability Attribute Text",
    category: "traceability",
    defaultWidthMm: 36,
    defaultHeightMm: 5,
    defaultFont: "2",
  },
] as const;

const XTI_SHARED_FTS = new Set([1, 2, 3, 5, 6, 7, 8, 9, 10, 11]);

const XTI_NATIVE_EQUIVALENTS: readonly FieldTypeMeta[] = [
  {
    ft: 143,
    label: "PLU Text 4",
    category: "plu_text",
    defaultWidthMm: 50,
    defaultHeightMm: 5,
    defaultFont: "1",
  },
  {
    ft: 4,
    label: "Sales Message 1",
    category: "general_texts",
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFont: "2",
  },
  {
    ft: 24,
    label: "Sales Message 2",
    category: "general_texts",
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFont: "2",
  },
  {
    ft: 142,
    label: "Nutritional Text",
    category: "general_texts",
    defaultWidthMm: 50,
    defaultHeightMm: 18,
    defaultFont: "1",
    dsrTable: "nutr",
    dsrMax: 99,
  },
  {
    ft: 17,
    label: "Tare Value",
    category: "price_quantity",
    defaultWidthMm: 16,
    defaultHeightMm: 5,
    defaultFont: "1",
  },
  {
    ft: 54,
    label: "PLU Base Unit Price",
    category: "price_quantity",
    defaultWidthMm: 18,
    defaultHeightMm: 6,
    defaultFont: "B",
  },
  {
    ft: 55,
    label: "Std Total Price",
    category: "price_quantity",
    defaultWidthMm: 22,
    defaultHeightMm: 7,
    defaultFont: "D",
  },
  {
    ft: 56,
    label: "Nominal Weight",
    category: "price_quantity",
    defaultWidthMm: 18,
    defaultHeightMm: 5,
    defaultFont: "2",
  },
  {
    ft: 53,
    label: "Referenced Logo",
    category: "logos",
    defaultWidthMm: 16,
    defaultHeightMm: 10,
    defaultFont: "0",
    dsrTable: "media",
    dsrMax: 99,
  },
  {
    ft: 134,
    label: "PLU Logo 1",
    category: "logos",
    defaultWidthMm: 16,
    defaultHeightMm: 10,
    defaultFont: "0",
  },
  {
    ft: 57,
    label: "Line Draw",
    category: "drawing_primitives",
    defaultWidthMm: 52,
    defaultHeightMm: 1,
    defaultFont: "0",
  },
  {
    ft: 58,
    label: "Box Draw",
    category: "drawing_primitives",
    defaultWidthMm: 52,
    defaultHeightMm: 12,
    defaultFont: "0",
  },
] as const;

export const XTI_PRINTER_SPECS: PrinterSpecs = {
  minWidthMm: 10,
  maxWidthMm: 71,
  minHeightMm: 20,
  maxHeightMm: 150,
  carriageWidthMm: 71,
  printheadWidthMm: 70,
  deadspaceLeftMm: 0,
  deadspaceRightMm: 0,
  deadspaceBottomMm: 0,
  maxPrintHeightMm: 150,
} as const;

export const SCALE_CAPABILITY_PROFILES: Record<ScaleCapabilityId, ScaleCapabilityProfile> = {
  avery_berkel_xs: {
    id: "avery_berkel_xs",
    name: "Avery Berkel XS Series",
    shortName: "XS Series",
    maxSlots: LABEL_MAX_SLOTS,
    allowedOrientations: [0, 1, 2],
    supportsReceipts: false,
    supportsCustomFields: false,
    supportsTraceability: false,
    printer: XS_PRINTER_SPECS,
    categories: LABEL_FIELD_CATEGORIES.filter((c) => c.id !== "traceability"),
    fieldTypes: LABEL_FIELD_TYPES,
  },
  avery_berkel_xti: {
    id: "avery_berkel_xti",
    name: "Avery Berkel XM / XTi Series",
    shortName: "XM / XTi",
    maxSlots: LABEL_MAX_SLOTS,
    allowedOrientations: [0, 1, 2, 3],
    supportsReceipts: true,
    supportsCustomFields: true,
    supportsTraceability: true,
    printer: XTI_PRINTER_SPECS,
    categories: LABEL_FIELD_CATEGORIES,
    fieldTypes: [
      ...LABEL_FIELD_TYPES.filter((ft) => XTI_SHARED_FTS.has(ft.ft)),
      ...XTI_NATIVE_EQUIVALENTS,
      ...XTI_EXTRA_FIELD_TYPES,
    ],
  },
};

export function getScaleCapabilityProfile(id: ScaleCapabilityId): ScaleCapabilityProfile {
  return SCALE_CAPABILITY_PROFILES[id];
}

export interface AbmlFontSpec {
  code: string;
  label: string;
  /** Physical glyph height on thermal paper in millimeters (8 dots/mm = 203 dpi). */
  heightMm: number;
  pxSize: number;
  bold: boolean;
}

/**
 * Complete set of 33 Avery Berkel XS ABML font codes (`0..8`, `A..X`) from `XS Series_8000.xml`.
 */
export const ABML_FONTS: readonly AbmlFontSpec[] = [
  { code: "0", label: "0 — Graphic / None", heightMm: 2.0, pxSize: 10, bold: false },
  { code: "1", label: "1 — Micro (1.0 mm)", heightMm: 1.0, pxSize: 6, bold: false },
  { code: "2", label: "2 — Micro (1.2 mm)", heightMm: 1.2, pxSize: 7, bold: false },
  { code: "3", label: "3 — Tiny (1.3 mm)", heightMm: 1.3, pxSize: 8, bold: false },
  { code: "4", label: "4 — Small (1.5 mm)", heightMm: 1.5, pxSize: 9, bold: false },
  { code: "5", label: "5 — Compact (1.8 mm)", heightMm: 1.8, pxSize: 10, bold: false },
  { code: "6", label: "6 — Medium (2.2 mm)", heightMm: 2.2, pxSize: 11, bold: false },
  { code: "7", label: "7 — Medium Tall (2.6 mm)", heightMm: 2.6, pxSize: 13, bold: false },
  { code: "8", label: "8 — Large (3.0 mm)", heightMm: 3.0, pxSize: 15, bold: false },
  { code: "A", label: "A — Sans Small (1.8 mm)", heightMm: 1.8, pxSize: 10, bold: false },
  { code: "B", label: "B — Sans Medium (2.1 mm)", heightMm: 2.1, pxSize: 11, bold: false },
  { code: "C", label: "C — Sans Title (2.5 mm)", heightMm: 2.5, pxSize: 13, bold: false },
  { code: "D", label: "D — Sans Large (2.7 mm)", heightMm: 2.7, pxSize: 14, bold: false },
  { code: "E", label: "E — Tall Price (4.0 mm)", heightMm: 4.0, pxSize: 20, bold: false },
  { code: "F", label: "F — Extra Tall (4.8 mm)", heightMm: 4.8, pxSize: 24, bold: false },
  { code: "G", label: "G — Bold Small (2.0 mm)", heightMm: 2.0, pxSize: 11, bold: true },
  { code: "H", label: "H — Bold Medium (2.4 mm)", heightMm: 2.4, pxSize: 13, bold: true },
  { code: "I", label: "I — Bold Title (2.8 mm)", heightMm: 2.8, pxSize: 15, bold: true },
  { code: "J", label: "J — Bold Large (3.2 mm)", heightMm: 3.2, pxSize: 16, bold: true },
  { code: "K", label: "K — Bold Tall (3.8 mm)", heightMm: 3.8, pxSize: 19, bold: true },
  { code: "L", label: "L — Bold Extra Tall (4.6 mm)", heightMm: 4.6, pxSize: 23, bold: true },
  { code: "M", label: "M — Condensed Small (1.8 mm)", heightMm: 1.8, pxSize: 10, bold: false },
  { code: "N", label: "N — Condensed Medium (2.2 mm)", heightMm: 2.2, pxSize: 11, bold: false },
  { code: "O", label: "O — Condensed Large (2.8 mm)", heightMm: 2.8, pxSize: 14, bold: false },
  { code: "P", label: "P — Display (3.5 mm)", heightMm: 3.5, pxSize: 18, bold: true },
  { code: "Q", label: "Q — Display Tall (4.2 mm)", heightMm: 4.2, pxSize: 21, bold: true },
  { code: "R", label: "R — Display XL (5.2 mm)", heightMm: 5.2, pxSize: 26, bold: true },
  { code: "S", label: "S — Extended S (2.0 mm)", heightMm: 2.0, pxSize: 10, bold: false },
  { code: "T", label: "T — Extended T (2.5 mm)", heightMm: 2.5, pxSize: 13, bold: false },
  { code: "U", label: "U — Extended U (3.0 mm)", heightMm: 3.0, pxSize: 15, bold: false },
  { code: "V", label: "V — Extended V (3.6 mm)", heightMm: 3.6, pxSize: 18, bold: true },
  { code: "W", label: "W — Extended W (4.4 mm)", heightMm: 4.4, pxSize: 22, bold: true },
  { code: "X", label: "X — Extended X (5.5 mm)", heightMm: 5.5, pxSize: 28, bold: true },
] as const;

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
