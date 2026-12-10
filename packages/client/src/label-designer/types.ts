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
