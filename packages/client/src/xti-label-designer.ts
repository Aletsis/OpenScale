import type { BarcodeSvgLayout } from "./barcode-renderer.js";
import type { LabelFieldCategory, LabelFieldCategoryMeta } from "./label-designer/types.js";
import type { BarcodeFormat, LabelFormat, Plu, StoredText } from "./types.js";
import {
  encodeXtiBarcodeToBars,
  parseXtiBarcodeDefinition,
  resolveXtiBarcode,
} from "./xti-barcode-renderer.js";

/**
 * Physical printer limits for Avery Berkel XM / XTi Series (`XM Series_Printer.xml`, `XM Series_5300.xml`).
 */
export const XTI_LABEL_LIMITS = {
  minPfid: 1,
  maxPfid: 99,
  maxFields: 50,
  maxDescLen: 250,
  minWidthMm: 10,
  maxWidthMm: 71,
  minHeightMm: 20,
  maxHeightMm: 150,
  carriageWidthHundredths: 7100,
  printheadWidthHundredths: 7000,
} as const;

export const XTI_TRUETYPE_FONTS = [
  "DejaVu Sans",
  "DejaVu Sans Mono",
  "DejaVu Serif",
  "DejaVu Serif Condensed",
  "Gnuolane Free",
  "Steelfish",
  "Arial",
  "Carlito",
  "Courier New",
  "Droid Sans",
  "FreeMono",
  "Lucida Sans",
  "Tahoma",
  "Times New Roman",
  "Amatic SC",
  "URW Bookman L",
] as const;

export type XtiTrueTypeFont = (typeof XTI_TRUETYPE_FONTS)[number] | string;

/** 9-point Avery Berkel XTi `FAL` alignment codes from `XM Series_5300.xml`. */
export const XTI_ALIGNMENTS = [
  { code: 3, label: "Superior izquierda", h: "left", v: "top" },
  { code: 6, label: "Superior centro", h: "center", v: "top" },
  { code: 1, label: "Superior derecha", h: "right", v: "top" },
  { code: 7, label: "Centro izquierda", h: "left", v: "middle" },
  { code: 9, label: "Centrado", h: "center", v: "middle" },
  { code: 8, label: "Centro derecha", h: "right", v: "middle" },
  { code: 4, label: "Inferior izquierda", h: "left", v: "bottom" },
  { code: 5, label: "Inferior centro", h: "center", v: "bottom" },
  { code: 2, label: "Inferior derecha", h: "right", v: "bottom" },
] as const;

export type XtiAlignmentCode = (typeof XTI_ALIGNMENTS)[number]["code"];

export const XTI_DATA_TYPES = [
  { value: 0, label: "0 — Formato de etiqueta" },
  { value: 1, label: "1 — Formato de datos" },
  { value: 2, label: "2 — Código de barras" },
  { value: 3, label: "3 — Mapa de bits / Logo" },
  { value: 4, label: "4 — Línea" },
  { value: 5, label: "5 — Recuadro (Caja)" },
  { value: 6, label: "6 — Peso neto" },
  { value: 7, label: "7 — Sección" },
  { value: 8, label: "8 — Diseño de etiqueta" },
  { value: 9, label: "9 — Legal superior" },
  { value: 10, label: "10 — Legal lateral" },
] as const;

export const XTI_VARIABLE_LENGTH_MODES = [
  { value: 0, label: "Desactivado" },
  { value: 1, label: "Expandir campo al texto" },
  { value: 2, label: "Reducir campo al texto" },
  { value: 3, label: "Reducir texto al campo" },
] as const;

export interface XtiStationeryPreset {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  gapMm: number;
  continuous: boolean;
}

export const XTI_STATIONERY_PRESETS: readonly XtiStationeryPreset[] = [
  {
    id: "58x40",
    name: "58 × 40 mm (Estándar)",
    widthMm: 58,
    heightMm: 40,
    gapMm: 2,
    continuous: false,
  },
  {
    id: "58x60",
    name: "58 × 60 mm (Mediana)",
    widthMm: 58,
    heightMm: 60,
    gapMm: 2,
    continuous: false,
  },
  {
    id: "59x40",
    name: "59 × 40 mm (XS/XTi)",
    widthMm: 59,
    heightMm: 40,
    gapMm: 2,
    continuous: false,
  },
  {
    id: "59x60",
    name: "59 × 60 mm (Mediana)",
    widthMm: 59,
    heightMm: 60,
    gapMm: 2,
    continuous: false,
  },
  {
    id: "59x80",
    name: "59 × 80 mm (Larga)",
    widthMm: 59,
    heightMm: 80,
    gapMm: 2,
    continuous: false,
  },
  {
    id: "59x100",
    name: "59 × 100 mm (MXBusiness)",
    widthMm: 59,
    heightMm: 100,
    gapMm: 2,
    continuous: false,
  },
  {
    id: "70x40",
    name: "70 × 40 mm (Ancha)",
    widthMm: 70,
    heightMm: 40,
    gapMm: 2,
    continuous: false,
  },
  {
    id: "70x60",
    name: "70 × 60 mm (Ancha Mediana)",
    widthMm: 70,
    heightMm: 60,
    gapMm: 2,
    continuous: false,
  },
  {
    id: "70x100",
    name: "70 × 100 mm (Demo / Continua)",
    widthMm: 70,
    heightMm: 100,
    gapMm: 0,
    continuous: true,
  },
] as const;

export type XtiFieldCategory = LabelFieldCategory | "custom";

export const XTI_FIELD_CATEGORIES: readonly (
  | LabelFieldCategoryMeta
  | { id: "custom"; label: string }
)[] = [
  { id: "plu_text", label: "Texto PLU" },
  { id: "price_quantity", label: "Precio y Cantidad" },
  { id: "dates", label: "Fechas" },
  { id: "barcodes", label: "Códigos de Barras" },
  { id: "general_texts", label: "Textos Generales" },
  { id: "logos", label: "Logos" },
  { id: "drawing_primitives", label: "Dibujo" },
  { id: "traceability", label: "Trazabilidad" },
  { id: "custom", label: "Texto Fijo / Macro" },
] as const;

export interface XtiDsrOption {
  value: string;
  label: string;
}

export interface XtiFieldTypeSpec {
  key: string;
  fieldType: number;
  label: string;
  category: XtiFieldCategory;
  defaultDsr: string;
  defaultFt: number;
  defaultWidthMm: number;
  defaultHeightMm: number;
  defaultFnh: number; // hundredths of mm (e.g. 300 = 3.0 mm)
  defaultFwg: number; // 400 normal, 701 bold
  defaultFal: number; // FAL alignment code
  defaultFb?: number;
  dsrOptions?: readonly XtiDsrOption[];
  dsrTable?: "bcode" | "msg" | "media" | "nutr";
  dsrMax?: number;
  editableDsr?: boolean;
}

const SYM_TQ_OPTIONS: readonly XtiDsrOption[] = [
  { value: "%%+.'TRNLN_TQ'!FL%%", label: "Por defecto (con unidad)" },
  { value: "%%+.'TRNLN_TQ'!FS%% %%+.'TRNLN_TQ'!FN%%", label: "Símbolo a la izquierda" },
  { value: "%%+.'TRNLN_TQ'!FN%% %%+.'TRNLN_TQ'!FS%%", label: "Símbolo a la derecha" },
  { value: "%%+.'TRNLN_TQ'!FN%%", label: "Solo número (sin unidad)" },
];

const SYM_TP_OPTIONS: readonly XtiDsrOption[] = [
  { value: "%%+.'TRNLN_TP'!FL%%", label: "Por defecto (con moneda)" },
  { value: "%%+.'TRNLN_TP'!FS%% %%+.'TRNLN_TP'!FN%%", label: "Símbolo a la izquierda" },
  { value: "%%+.'TRNLN_TP'!FN%% %%+.'TRNLN_TP'!FS%%", label: "Símbolo a la derecha" },
  { value: "%%+.'TRNLN_TP'!FN%%", label: "Solo número (sin moneda)" },
];

const SYM_TUP_OPTIONS: readonly XtiDsrOption[] = [
  { value: "%%+.'TRNLN_TUP'!FL%%", label: "Por defecto (con moneda)" },
  { value: "%%+.'TRNLN_TUP'!FS%% %%+.'TRNLN_TUP'!FN%%", label: "Símbolo a la izquierda" },
  { value: "%%+.'TRNLN_TUP'!FN%% %%+.'TRNLN_TUP'!FS%%", label: "Símbolo a la derecha" },
  { value: "%%+.'TRNLN_TUP'!FN%%", label: "Solo número (sin moneda)" },
];

const SYM_TPTWS_OPTIONS: readonly XtiDsrOption[] = [
  { value: "%%+.'TRNLN_TPTWS'!FL%%", label: "Por defecto" },
  { value: "%%+.'TRNLN_TPTWS'!FS%% %%+.'TRNLN_TPTWS'!FN%%", label: "Símbolo a la izquierda" },
  { value: "%%+.'TRNLN_TPTWS'!FN%% %%+.'TRNLN_TPTWS'!FS%%", label: "Símbolo a la derecha" },
  { value: "%%+.'TRNLN_TPTWS'!FN%%", label: "Solo número" },
];

const SYM_FA_OPTIONS: readonly XtiDsrOption[] = [
  { value: "%%+.'TRNLN_FA'!FL%%", label: "Por defecto" },
  { value: "%%+.'TRNLN_FA'!FS%% %%+.'TRNLN_FA'!FN%%", label: "Símbolo a la izquierda" },
  { value: "%%+.'TRNLN_FA'!FN%% %%+.'TRNLN_FA'!FS%%", label: "Símbolo a la derecha" },
  { value: "%%+.'TRNLN_FA'!FN%%", label: "Solo número" },
];

const SYM_TTV_OPTIONS: readonly XtiDsrOption[] = [
  { value: "%%+.'TRNLN_TTV'!FL%%", label: "Por defecto" },
  { value: "%%+.'TRNLN_TTV'!FS%% %%+.'TRNLN_TTV'!FN%%", label: "Símbolo a la izquierda" },
  { value: "%%+.'TRNLN_TTV'!FN%% %%+.'TRNLN_TTV'!FS%%", label: "Símbolo a la derecha" },
  { value: "%%+.'TRNLN_TTV'!FN%%", label: "Solo número" },
];

const JULIAN_DATE_OPTIONS: readonly XtiDsrOption[] = [
  { value: "%%+!NOW!D'%j'%%", label: "Número de día juliano" },
  { value: "%%+!NOW!D'%n'%%", label: "Minutos desde medianoche" },
  { value: "%%+!NOW!D'%#n'%%", label: "Minutos desde medianoche (sin ceros)" },
  { value: "%%+!NOW!D'%o'%%", label: "Segundos desde medianoche" },
  { value: "%%+!NOW!D'%#o'%%", label: "Segundos desde medianoche (sin ceros)" },
];

/**
 * Complete Avery Berkel XM / XTi field catalog verified against `XM Series_5300.xml`.
 */
export const XTI_AWX_FIELD_CATALOG: readonly XtiFieldTypeSpec[] = [
  // 1. PLU Texts
  {
    key: "plu_text_1",
    fieldType: 1,
    label: "Texto PLU 1 (Descripción)",
    category: "plu_text",
    defaultDsr: "%%+PLUTEXT[].GPTA1%%",
    defaultFt: 1,
    defaultWidthMm: 52,
    defaultHeightMm: 8,
    defaultFnh: 350,
    defaultFwg: 701,
    defaultFal: 9,
  },
  {
    key: "plu_text_2",
    fieldType: 2,
    label: "Texto PLU 2 (Ingredientes)",
    category: "plu_text",
    defaultDsr: "%%+PLUTEXT[].GPTA2%%",
    defaultFt: 1,
    defaultWidthMm: 52,
    defaultHeightMm: 7,
    defaultFnh: 240,
    defaultFwg: 400,
    defaultFal: 3,
  },
  {
    key: "plu_text_3",
    fieldType: 3,
    label: "Texto PLU 3",
    category: "plu_text",
    defaultDsr: "%%+PLUTEXT[].GPTA3%%",
    defaultFt: 1,
    defaultWidthMm: 52,
    defaultHeightMm: 6,
    defaultFnh: 220,
    defaultFwg: 400,
    defaultFal: 3,
  },
  {
    key: "plu_text_4",
    fieldType: 143,
    label: "Texto PLU 4",
    category: "plu_text",
    defaultDsr: "%%+PLUTEXT[].GPTA4%%",
    defaultFt: 1,
    defaultWidthMm: 52,
    defaultHeightMm: 5,
    defaultFnh: 220,
    defaultFwg: 400,
    defaultFal: 3,
  },
  {
    key: "plu_text_5",
    fieldType: 271,
    label: "Texto PLU 5",
    category: "plu_text",
    defaultDsr: "%%+PLUTEXT[].GPTA5%%",
    defaultFt: 1,
    defaultWidthMm: 52,
    defaultHeightMm: 5,
    defaultFnh: 220,
    defaultFwg: 400,
    defaultFal: 3,
  },
  {
    key: "plu_text_6",
    fieldType: 272,
    label: "Texto PLU 6",
    category: "plu_text",
    defaultDsr: "%%+PLUTEXT[].GPTA6%%",
    defaultFt: 1,
    defaultWidthMm: 52,
    defaultHeightMm: 5,
    defaultFnh: 220,
    defaultFwg: 400,
    defaultFal: 3,
  },
  {
    key: "plu_num",
    fieldType: 86,
    label: "Número de PLU",
    category: "plu_text",
    defaultDsr: "%%+.PLU_PLU%%",
    defaultFt: 0,
    defaultWidthMm: 16,
    defaultHeightMm: 5,
    defaultFnh: 260,
    defaultFwg: 400,
    defaultFal: 9,
  },
  {
    key: "add_label_text",
    fieldType: 300,
    label: "Texto Etiqueta Acumulada",
    category: "plu_text",
    defaultDsr:
      "%%+!IF %%+.TRN_SIFLG%% ,%%+PLUTEXT[].GPTA1%%,%%+MSG[%%+.MACH_STRIDSON%%,%%+.MACH_STTIDSON%%].ST1%%",
    defaultFt: 1,
    defaultWidthMm: 52,
    defaultHeightMm: 8,
    defaultFnh: 300,
    defaultFwg: 400,
    defaultFal: 5,
  },

  // 2. Price & Quantity
  {
    key: "unit_price",
    fieldType: 7,
    label: "Precio Unitario",
    category: "price_quantity",
    defaultDsr: "%%+.'TRNLN_TUP'!FL%%",
    defaultFt: 0,
    defaultWidthMm: 18,
    defaultHeightMm: 7,
    defaultFnh: 360,
    defaultFwg: 701,
    defaultFal: 5,
    defaultFb: 1,
    dsrOptions: SYM_TUP_OPTIONS,
  },
  {
    key: "total_qty",
    fieldType: 8,
    label: "Peso / Cantidad",
    category: "price_quantity",
    defaultDsr: "%%+.'TRNLN_TQ'!FL%%",
    defaultFt: 0,
    defaultWidthMm: 18,
    defaultHeightMm: 7,
    defaultFnh: 360,
    defaultFwg: 701,
    defaultFal: 5,
    defaultFb: 1,
    dsrOptions: SYM_TQ_OPTIONS,
  },
  {
    key: "total_price",
    fieldType: 9,
    label: "Precio Total",
    category: "price_quantity",
    defaultDsr: "%%+.'TRNLN_TP'!FL%%",
    defaultFt: 0,
    defaultWidthMm: 22,
    defaultHeightMm: 8,
    defaultFnh: 420,
    defaultFwg: 701,
    defaultFal: 5,
    defaultFb: 1,
    dsrOptions: SYM_TP_OPTIONS,
  },
  {
    key: "base_unit_price",
    fieldType: 54,
    label: "Precio Base PLU",
    category: "price_quantity",
    defaultDsr: "%%+.'PLU_P1OBJ'%%",
    defaultFt: 0,
    defaultWidthMm: 18,
    defaultHeightMm: 6,
    defaultFnh: 300,
    defaultFwg: 400,
    defaultFal: 5,
    dsrOptions: [
      { value: "%%+.'PLU_P1OBJ'%%", label: "Con símbolo" },
      { value: "%%+.'PLU_P1OBJ'!FN%%", label: "Sin símbolo" },
    ],
  },
  {
    key: "std_total_price",
    fieldType: 55,
    label: "Precio Total Estándar",
    category: "price_quantity",
    defaultDsr: "%%+.'TRNLN_TPTWS'!FL%%",
    defaultFt: 0,
    defaultWidthMm: 20,
    defaultHeightMm: 7,
    defaultFnh: 340,
    defaultFwg: 400,
    defaultFal: 5,
    dsrOptions: SYM_TPTWS_OPTIONS,
  },
  {
    key: "saving_price",
    fieldType: 47,
    label: "Ahorro / Descuento",
    category: "price_quantity",
    defaultDsr: "%%+.'TRNLN_FA'!FL%%",
    defaultFt: 0,
    defaultWidthMm: 18,
    defaultHeightMm: 6,
    defaultFnh: 300,
    defaultFwg: 701,
    defaultFal: 5,
    dsrOptions: SYM_FA_OPTIONS,
  },
  {
    key: "tare_value",
    fieldType: 17,
    label: "Valor de Tara",
    category: "price_quantity",
    defaultDsr: "%%+.'TRNLN_TTV'!FL%%",
    defaultFt: 0,
    defaultWidthMm: 16,
    defaultHeightMm: 5,
    defaultFnh: 240,
    defaultFwg: 400,
    defaultFal: 5,
    dsrOptions: SYM_TTV_OPTIONS,
  },
  {
    key: "nominal_weight",
    fieldType: 56,
    label: "Peso Neto Nominal",
    category: "price_quantity",
    defaultDsr: "%%+.TRNLN_NET%%",
    defaultFt: 0,
    defaultWidthMm: 18,
    defaultHeightMm: 5,
    defaultFnh: 260,
    defaultFwg: 400,
    defaultFal: 5,
  },

  // 3. Dates
  {
    key: "date_1",
    fieldType: 5,
    label: "Fecha 1 (Empaque / Venta)",
    category: "dates",
    defaultDsr: "%%+.TRNLN_DOV1%%",
    defaultFt: 0,
    defaultWidthMm: 24,
    defaultHeightMm: 5,
    defaultFnh: 280,
    defaultFwg: 400,
    defaultFal: 5,
  },
  {
    key: "date_2",
    fieldType: 6,
    label: "Fecha 2 (Caducidad)",
    category: "dates",
    defaultDsr: "%%+.TRNLN_DOV2%%",
    defaultFt: 0,
    defaultWidthMm: 24,
    defaultHeightMm: 5,
    defaultFnh: 280,
    defaultFwg: 400,
    defaultFal: 5,
  },
  {
    key: "date_3",
    fieldType: 70,
    label: "Fecha 3 (Consumo Preferente)",
    category: "dates",
    defaultDsr: "%%+.TRNLN_DOV3%%",
    defaultFt: 0,
    defaultWidthMm: 24,
    defaultHeightMm: 5,
    defaultFnh: 280,
    defaultFwg: 400,
    defaultFal: 5,
  },
  {
    key: "julian_date",
    fieldType: 404,
    label: "Fecha Juliana / Hora",
    category: "dates",
    defaultDsr: "%%+!NOW!D'%j'%%",
    defaultFt: 0,
    defaultWidthMm: 20,
    defaultHeightMm: 5,
    defaultFnh: 260,
    defaultFwg: 400,
    defaultFal: 5,
    dsrOptions: JULIAN_DATE_OPTIONS,
  },

  // 4. Barcodes
  {
    key: "barcode",
    fieldType: 10,
    label: "Código de Barras (PLU)",
    category: "barcodes",
    defaultDsr: "",
    defaultFt: 2,
    defaultWidthMm: 48,
    defaultHeightMm: 13,
    defaultFnh: 300,
    defaultFwg: 400,
    defaultFal: 5,
    editableDsr: true,
  },
  {
    key: "referenced_barcode",
    fieldType: 303,
    label: "Código de Barras Referenciado",
    category: "barcodes",
    defaultDsr: "1",
    defaultFt: 2,
    defaultWidthMm: 48,
    defaultHeightMm: 13,
    defaultFnh: 300,
    defaultFwg: 400,
    defaultFal: 5,
    dsrTable: "bcode",
    dsrMax: 32,
  },

  // 5. General Texts
  {
    key: "sales_msg_1",
    fieldType: 4,
    label: "Mensaje de Venta 1",
    category: "general_texts",
    defaultDsr: "%%+MSG[%%+.PLU_STRID1%%,%%+.PLU_STTID1%%].ST1%%",
    defaultFt: 1,
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFnh: 260,
    defaultFwg: 400,
    defaultFal: 5,
  },
  {
    key: "sales_msg_2",
    fieldType: 24,
    label: "Mensaje de Venta 2",
    category: "general_texts",
    defaultDsr: "%%+MSG[%%+.PLU_STRID2%%,%%+.PLU_STTID2%%].ST1%%",
    defaultFt: 1,
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFnh: 260,
    defaultFwg: 400,
    defaultFal: 5,
  },
  {
    key: "store_name",
    fieldType: 52,
    label: "Nombre de Tienda",
    category: "general_texts",
    defaultDsr: "%%+MSG[%%+.MACH_STRIDS%%,%%+.MACH_STTIDS%%].ST1%%",
    defaultFt: 1,
    defaultWidthMm: 48,
    defaultHeightMm: 6,
    defaultFnh: 320,
    defaultFwg: 701,
    defaultFal: 9,
  },
  {
    key: "dept_name",
    fieldType: 43,
    label: "Nombre de Departamento",
    category: "general_texts",
    defaultDsr: "%%+DEPT[%%+.PLU_DID%%].DESC%%",
    defaultFt: 1,
    defaultWidthMm: 32,
    defaultHeightMm: 5,
    defaultFnh: 260,
    defaultFwg: 400,
    defaultFal: 5,
  },
  {
    key: "operator_name",
    fieldType: 23,
    label: "Nombre de Operador",
    category: "general_texts",
    defaultDsr: "%%+OPR[%%+.OPR_OPID%%].ONM%%",
    defaultFt: 1,
    defaultWidthMm: 30,
    defaultHeightMm: 5,
    defaultFnh: 240,
    defaultFwg: 400,
    defaultFal: 5,
  },
  {
    key: "referenced_msg",
    fieldType: 11,
    label: "Texto Almacenado (MSG)",
    category: "general_texts",
    defaultDsr: "1",
    defaultFt: 1,
    defaultWidthMm: 48,
    defaultHeightMm: 5,
    defaultFnh: 240,
    defaultFwg: 400,
    defaultFal: 5,
    dsrTable: "msg",
    dsrMax: 999999,
  },
  {
    key: "nutritional_text",
    fieldType: 142,
    label: "Texto Nutrimental",
    category: "general_texts",
    defaultDsr: "0",
    defaultFt: 1,
    defaultWidthMm: 48,
    defaultHeightMm: 16,
    defaultFnh: 220,
    defaultFwg: 400,
    defaultFal: 3,
    dsrTable: "nutr",
    dsrMax: 99,
  },

  // 6. Logos
  {
    key: "referenced_logo",
    fieldType: 53,
    label: "Logo Referenciado (MEDIA)",
    category: "logos",
    defaultDsr: "1",
    defaultFt: 3,
    defaultWidthMm: 20,
    defaultHeightMm: 10,
    defaultFnh: 300,
    defaultFwg: 400,
    defaultFal: 5,
    dsrTable: "media",
    dsrMax: 99,
  },
  {
    key: "plu_logo_1",
    fieldType: 134,
    label: "Logo PLU 1",
    category: "logos",
    defaultDsr: "%%+PLUICONS[%%+.PLU_DID%%,%%+.PLU_PLU%%,'1'].IID%%",
    defaultFt: 3,
    defaultWidthMm: 16,
    defaultHeightMm: 10,
    defaultFnh: 300,
    defaultFwg: 400,
    defaultFal: 5,
  },
  {
    key: "machine_header_logo",
    fieldType: 284,
    label: "Logo Encabezado de Báscula",
    category: "logos",
    defaultDsr: "%%+MEDIA[%%+.MACH_IIDMH%%].MEID%%",
    defaultFt: 3,
    defaultWidthMm: 48,
    defaultHeightMm: 10,
    defaultFnh: 300,
    defaultFwg: 400,
    defaultFal: 5,
  },
  {
    key: "machine_footer_logo",
    fieldType: 286,
    label: "Logo Pie de Báscula",
    category: "logos",
    defaultDsr: "%%+MEDIA[%%+.MACH_IIDMF%%].MEID%%",
    defaultFt: 3,
    defaultWidthMm: 48,
    defaultHeightMm: 8,
    defaultFnh: 300,
    defaultFwg: 400,
    defaultFal: 5,
  },

  // 7. Drawing Primitives
  {
    key: "line",
    fieldType: 57,
    label: "Línea Separadora",
    category: "drawing_primitives",
    defaultDsr: "",
    defaultFt: 4,
    defaultWidthMm: 52,
    defaultHeightMm: 0.5,
    defaultFnh: 300,
    defaultFwg: 400,
    defaultFal: 5,
  },
  {
    key: "box",
    fieldType: 58,
    label: "Recuadro (Caja)",
    category: "drawing_primitives",
    defaultDsr: "",
    defaultFt: 5,
    defaultWidthMm: 52,
    defaultHeightMm: 12,
    defaultFnh: 300,
    defaultFwg: 400,
    defaultFal: 5,
    defaultFb: 1,
  },

  // 8. Traceability
  {
    key: "trace_panel",
    fieldType: 302,
    label: "Panel de Trazabilidad",
    category: "traceability",
    defaultDsr: "%%+.TRACE_TT1%%",
    defaultFt: 0,
    defaultWidthMm: 52,
    defaultHeightMm: 12,
    defaultFnh: 240,
    defaultFwg: 400,
    defaultFal: 3,
  },
  {
    key: "trace_attr_value",
    fieldType: 287,
    label: "Valor Atributo Trazabilidad",
    category: "traceability",
    defaultDsr: "0",
    defaultFt: 0,
    defaultWidthMm: 30,
    defaultHeightMm: 5,
    defaultFnh: 240,
    defaultFwg: 400,
    defaultFal: 3,
  },
  {
    key: "trace_attr_text",
    fieldType: 301,
    label: "Texto Atributo Trazabilidad",
    category: "traceability",
    defaultDsr: "0",
    defaultFt: 0,
    defaultWidthMm: 34,
    defaultHeightMm: 5,
    defaultFnh: 240,
    defaultFwg: 400,
    defaultFal: 3,
  },

  // 9. Custom / Generic Field (Static Text or Custom Macro)
  {
    key: "static_text",
    fieldType: 251,
    label: "Texto Fijo / Macro Personalizada",
    category: "custom",
    defaultDsr: "TEXTO FIJO",
    defaultFt: 0,
    defaultWidthMm: 26,
    defaultHeightMm: 4.5,
    defaultFnh: 260,
    defaultFwg: 701,
    defaultFal: 9,
    editableDsr: true,
  },
] as const;

export function getXtiFieldTypeSpec(fieldType: number): XtiFieldTypeSpec | undefined {
  return XTI_AWX_FIELD_CATALOG.find((item) => item.fieldType === fieldType);
}

/**
 * Editable field inside an Avery Berkel XTi `.awx` (`<SCALE_LABEL>`) XML document.
 * Coordinates (`x1`, `x2`, `y1`, `y2`) and `fnh` / `fbt` are stored in hundredths of mm
 * (`100 = 1.00 mm`), using a bottom-left origin (`y1 >= y2`, `y = 0` at bottom edge).
 */
export interface XtiLabelField {
  id: string;
  fieldType: number;
  seid: number;
  fdo: number; // 0, 90, 180, 270 degrees
  x1: number; // hundredths of mm
  x2: number; // hundredths of mm
  y1: number; // hundredths of mm (top edge, bottom-left origin)
  y2: number; // hundredths of mm (bottom edge, bottom-left origin)
  fu: number; // 0 | 1 underline
  fi: number; // 0 | 1 italic
  fb: number; // 0 | 1 show border
  fbt: number; // border thickness (hundredths of mm)
  fnt: XtiTrueTypeFont;
  bc: number; // ARGB signed 32-bit int (-1 = white, -16777216 = black)
  fc: number; // ARGB signed 32-bit int (-16777216 = black, -1 = white)
  fnh: number; // font height in hundredths of mm (300 = 3.0 mm)
  fwg: number; // 400 normal, 701 bold
  fal: number; // 1..9 alignment
  dsr: string; // data source macro / literal / table ref
  ft: number; // data type (0..10)
  wr: number; // 0 | 1 word wrap
  fvl: number; // 0..3 variable length
  /** Preserved unknown child tags for lossless XML roundtrip. */
  extraTags?: Record<string, string>;
}

export interface XtiLabelDocument {
  pfid: number; // label_id (1..99)
  name: string;
  units: string; // "0.1mm"
  receiptDesign: boolean;
  validLabel: boolean;
  scaleCapFile: string;
  printerCapFile: string;
  continuous: boolean;
  rollWidth: number; // hundredths of mm (e.g. 5800 = 58 mm)
  labelHeight: number; // hundredths of mm (e.g. 4000 = 40 mm)
  marginLeft: number; // hundredths of mm
  marginRight: number; // hundredths of mm
  gap: number; // hundredths of mm
  carriageWidth: number; // printer CW
  printheadWidth: number; // printer PW
  fixedOrientation: number; // <FO> 0, 90, 180, 270
  description: string; // <DESC>
  fields: XtiLabelField[];
}

export interface XtiLabelDefEnvelope {
  family: "avery_berkel_xti";
  ft2: number;
  gap: number;
  clobfile: string;
  xml: string;
}

let nextFieldCounter = 1;
export function nextXtiFieldId(): string {
  return `xti-f-${nextFieldCounter++}`;
}

export function xtiHundredthsToMm(v: number): number {
  return Math.round(v) / 100;
}

export function xtiMmToHundredths(mm: number): number {
  return Math.max(0, Math.round(mm * 100));
}

export function isXtiFieldInverted(field: Pick<XtiLabelField, "bc" | "fc">): boolean {
  return field.bc === -16777216 || field.bc === 0;
}

export function getXtiAlignmentMeta(fal: number) {
  return XTI_ALIGNMENTS.find((a) => a.code === fal) ?? XTI_ALIGNMENTS[7]; // default 5 = Bottom Centered
}

export interface XtiScreenRectMm {
  leftMm: number;
  topMm: number;
  widthMm: number;
  heightMm: number;
}

/**
 * Converts an XTi field bounding box (hundredths of mm, bottom-left origin) into
 * top-left screen coordinates in millimeters.
 */
export function xtiFieldToScreenRectMm(
  field: Pick<XtiLabelField, "x1" | "x2" | "y1" | "y2">,
  labelHeightMm: number,
): XtiScreenRectMm {
  const xMin = xtiHundredthsToMm(Math.min(field.x1, field.x2));
  const xMax = xtiHundredthsToMm(Math.max(field.x1, field.x2));
  const yMin = xtiHundredthsToMm(Math.min(field.y1, field.y2));
  const yMax = xtiHundredthsToMm(Math.max(field.y1, field.y2));
  return {
    leftMm: xMin,
    topMm: labelHeightMm - yMax,
    widthMm: Math.max(0.5, xMax - xMin),
    heightMm: Math.max(0.5, yMax - yMin),
  };
}

function escapeXmlAttr(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function unescapeXml(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function readAttr(tagFragment: string, attr: string): string | null {
  const m = new RegExp(`\\b${attr}="([^"]*)"`, "i").exec(tagFragment);
  return m?.[1] !== undefined ? unescapeXml(m[1]) : null;
}

function readTagText(xml: string, tag: string): string | null {
  const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(xml);
  return m?.[1] !== undefined ? unescapeXml(m[1].trim()) : null;
}

function readTagNumber(xml: string, tag: string, fallback: number): number {
  const raw = readTagText(xml, tag);
  if (raw === null || raw === "") {
    return fallback;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

const KNOWN_FIELD_TAGS = new Set([
  "SEID",
  "FDO",
  "X1",
  "X2",
  "Y1",
  "Y2",
  "FU",
  "FI",
  "FB",
  "FBT",
  "FNT",
  "BC",
  "FC",
  "FNH",
  "FWG",
  "FAL",
  "DSR",
  "FT",
  "WR",
  "FVL",
]);

/**
 * Parses an Avery Berkel XTi `.awx` (`<SCALE_LABEL>`) XML document into a structured `XtiLabelDocument`.
 */
export function parseXtiAwxXml(xml: string, fallbackPfid = 1): XtiLabelDocument {
  const rootMatch = /<SCALE_LABEL\b([^>]*)>/i.exec(xml);
  const rootAttrs = rootMatch?.[1] ?? "";

  const name = readAttr(rootAttrs, "name") || `Etiqueta XTi #${fallbackPfid}`;
  const units = readAttr(rootAttrs, "units") || "0.1mm";
  const receiptDesign = (readAttr(rootAttrs, "receipt_design") || "false").toLowerCase() === "true";
  const validLabel = (readAttr(rootAttrs, "valid_label") || "true").toLowerCase() !== "false";
  const parsedId = Number(readAttr(rootAttrs, "label_id"));
  const pfid =
    Number.isFinite(parsedId) && parsedId >= 1 && parsedId <= 120 ? parsedId : fallbackPfid;
  const scaleCapFile =
    readAttr(rootAttrs, "scale_cap_file") ||
    "[REPLACEME]\\Capabilities\\Label Designer\\Scales\\XM Series_5300.xml";
  const printerCapFile =
    readAttr(rootAttrs, "printer_cap_file") ||
    "[REPLACEME]\\Capabilities\\Label Designer\\Printers\\XM Series_Printer.xml";

  const statMatch = /<STATIONERY\b([^>]*)>([\s\S]*?)<\/STATIONERY>/i.exec(xml);
  const statAttrs = statMatch?.[1] ?? "";
  const statBody = statMatch?.[2] ?? xml;
  const continuous =
    (
      readAttr(statAttrs, "continous") ||
      readAttr(statAttrs, "continuous") ||
      "false"
    ).toLowerCase() === "true";

  const rollWidth = readTagNumber(statBody, "ROLL_WIDTH", 5800);
  const labelHeight = readTagNumber(statBody, "LABEL_HEIGHT", 4000);
  const marginLeft = readTagNumber(statBody, "MARGIN_LEFT", 0);
  const marginRight = readTagNumber(statBody, "MARGIN_RIGHT", 0);
  const gap = readTagNumber(statBody, "GAP", 200);

  const printerMatch = /<PRINTER\b[^>]*>([\s\S]*?)<\/PRINTER>/i.exec(xml);
  const printerBody = printerMatch?.[1] ?? "";
  const carriageWidth = readTagNumber(printerBody, "CW", XTI_LABEL_LIMITS.carriageWidthHundredths);
  const printheadWidth = readTagNumber(
    printerBody,
    "PW",
    XTI_LABEL_LIMITS.printheadWidthHundredths,
  );

  const attrsMatch = /<ATTRIBUTES\b[^>]*>([\s\S]*?)<\/ATTRIBUTES>/i.exec(xml);
  const attrsBody = attrsMatch?.[1] ?? "";
  const foMatch = /<FO\b([^>]*)\/?>/i.exec(attrsBody);
  const fixedOrientation = Number(readAttr(foMatch?.[1] ?? "", "value") ?? "0") || 0;
  const descMatch = /<DESC\b([^>]*)\/?>/i.exec(attrsBody);
  const description = readAttr(descMatch?.[1] ?? "", "value") ?? name;

  const fields: XtiLabelField[] = [];
  const fieldsMatch = /<FIELDS\b[^>]*>([\s\S]*?)<\/FIELDS>/i.exec(xml);
  const fieldsBody = fieldsMatch?.[1] ?? "";
  const fieldRegex = /<FIELD\b([^>]*)>([\s\S]*?)<\/FIELD>/gi;
  let fm = fieldRegex.exec(fieldsBody);
  while (fm !== null) {
    const fAttrs = fm[1] ?? "";
    const fBody = fm[2] ?? "";
    const fieldType = Number(readAttr(fAttrs, "field_type") ?? "251") || 251;

    const tags: Record<string, string> = {};
    const extraTags: Record<string, string> = {};
    const childRegex = /<([A-Za-z0-9_]+)\b([^>]*)\/?>/g;
    let cm = childRegex.exec(fBody);
    while (cm !== null) {
      const tagName = (cm[1] ?? "").toUpperCase();
      const val = readAttr(cm[2] ?? "", "value");
      if (val !== null) {
        if (KNOWN_FIELD_TAGS.has(tagName)) {
          tags[tagName] = val;
        } else if (cm[1]) {
          extraTags[cm[1]] = val;
        }
      }
      cm = childRegex.exec(fBody);
    }

    const num = (key: string, def: number): number => {
      const v = tags[key];
      if (v === undefined || v === "") return def;
      const parsed = Number(v);
      return Number.isFinite(parsed) ? parsed : def;
    };

    fields.push({
      id: nextXtiFieldId(),
      fieldType,
      seid: num("SEID", 0),
      fdo: num("FDO", 0),
      x1: num("X1", 100),
      x2: num("X2", 2500),
      y1: num("Y1", Math.max(600, labelHeight - 200)),
      y2: num("Y2", Math.max(100, labelHeight - 800)),
      fu: num("FU", 0),
      fi: num("FI", 0),
      fb: num("FB", 0),
      fbt: num("FBT", 0),
      fnt: tags.FNT || "DejaVu Sans",
      bc: num("BC", -1),
      fc: num("FC", -16777216),
      fnh: num("FNH", 300),
      fwg: num("FWG", 400),
      fal: num("FAL", 5),
      dsr: tags.DSR ?? "",
      ft: num("FT", 0),
      wr: num("WR", 0),
      fvl: num("FVL", 0),
      ...(Object.keys(extraTags).length > 0 ? { extraTags } : {}),
    });

    fm = fieldRegex.exec(fieldsBody);
  }

  return {
    pfid,
    name,
    units,
    receiptDesign,
    validLabel,
    scaleCapFile,
    printerCapFile,
    continuous,
    rollWidth,
    labelHeight,
    marginLeft,
    marginRight,
    gap,
    carriageWidth,
    printheadWidth,
    fixedOrientation,
    description,
    fields,
  };
}

/**
 * Serializes an `XtiLabelDocument` into an official Avery Berkel XTi `.awx` (`<SCALE_LABEL>`) XML string.
 */
export function serializeXtiAwxXml(doc: XtiLabelDocument): string {
  const safeName = escapeXmlAttr(doc.name || `Etiqueta XTi ${doc.pfid}`);
  const safeDesc = escapeXmlAttr(doc.description || doc.name || `Etiqueta XTi ${doc.pfid}`);
  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<SCALE_LABEL name="${safeName}" units="${escapeXmlAttr(doc.units || "0.1mm")}" receipt_design="${doc.receiptDesign ? "true" : "false"}" scale_cap_file="${escapeXmlAttr(doc.scaleCapFile)}" printer_cap_file="${escapeXmlAttr(doc.printerCapFile)}" valid_label="${doc.validLabel ? "true" : "false"}" label_id="${doc.pfid}" trace_image="" zoom="100" hscroll="0" vscroll="0">`,
    `  <STATIONERY continous="${doc.continuous ? "true" : "false"}" name="${Math.round(doc.rollWidth)} x ${Math.round(doc.labelHeight)}">`,
    `    <ROLL_WIDTH>${Math.round(doc.rollWidth)}</ROLL_WIDTH>`,
    `    <LABEL_HEIGHT>${Math.round(doc.labelHeight)}</LABEL_HEIGHT>`,
    `    <MARGIN_LEFT>${Math.round(doc.marginLeft)}</MARGIN_LEFT>`,
    `    <MARGIN_RIGHT>${Math.round(doc.marginRight)}</MARGIN_RIGHT>`,
    `    <GAP>${Math.round(doc.gap)}</GAP>`,
    "    <IMAGE></IMAGE>",
    "  </STATIONERY>",
    "  <PRINTER>",
    `    <CW>${Math.round(doc.carriageWidth)}</CW>`,
    `    <PW>${Math.round(doc.printheadWidth)}</PW>`,
    "  </PRINTER>",
    "  <ATTRIBUTES>",
    `    <FO value="${doc.fixedOrientation}" />`,
    `    <DESC value="${safeDesc}" />`,
    "  </ATTRIBUTES>",
    "  <SECTIONS>",
    `    <SECTION id="0" x1="0" y1="0" x2="${Math.round(doc.rollWidth)}" y2="${Math.round(doc.labelHeight)}" />`,
    "  </SECTIONS>",
  ];

  if (doc.fields.length === 0) {
    lines.push("  <FIELDS />");
  } else {
    lines.push("  <FIELDS>");
    for (const f of doc.fields) {
      lines.push(`    <FIELD field_type="${f.fieldType}">`);
      lines.push(`      <SEID value="${f.seid}" />`);
      lines.push(`      <FDO value="${f.fdo}" />`);
      lines.push(`      <X1 value="${Math.round(f.x1)}" />`);
      lines.push(`      <X2 value="${Math.round(f.x2)}" />`);
      lines.push(`      <Y1 value="${Math.round(f.y1)}" />`);
      lines.push(`      <Y2 value="${Math.round(f.y2)}" />`);
      lines.push(`      <FU value="${f.fu ? 1 : 0}" />`);
      lines.push(`      <FI value="${f.fi ? 1 : 0}" />`);
      lines.push(`      <FB value="${f.fb ? 1 : 0}" />`);
      lines.push(`      <FBT value="${Math.round(f.fbt)}" />`);
      lines.push(`      <FNT value="${escapeXmlAttr(f.fnt || "DejaVu Sans")}" />`);
      lines.push(`      <BC value="${Math.round(f.bc)}" />`);
      lines.push(`      <FC value="${Math.round(f.fc)}" />`);
      lines.push(`      <FNH value="${Math.round(f.fnh)}" />`);
      lines.push(`      <FWG value="${Math.round(f.fwg)}" />`);
      lines.push(`      <FAL value="${Math.round(f.fal)}" />`);
      lines.push(`      <DSR value="${escapeXmlAttr(f.dsr)}" />`);
      lines.push(`      <FT value="${Math.round(f.ft)}" />`);
      lines.push(`      <WR value="${f.wr ? 1 : 0}" />`);
      lines.push(`      <FVL value="${Math.round(f.fvl)}" />`);
      if (f.extraTags) {
        for (const [k, v] of Object.entries(f.extraTags)) {
          lines.push(`      <${k} value="${escapeXmlAttr(v)}" />`);
        }
      }
      lines.push("    </FIELD>");
    }
    lines.push("  </FIELDS>");
  }

  lines.push("</SCALE_LABEL>");
  return lines.join("\n");
}

export function createXtiFieldFromSpec(
  spec: XtiFieldTypeSpec,
  doc: Pick<XtiLabelDocument, "rollWidth" | "labelHeight">,
  offsetIndex = 0,
): XtiLabelField {
  const widthH = Math.min(
    xtiMmToHundredths(spec.defaultWidthMm),
    Math.max(400, doc.rollWidth - 200),
  );
  const heightH = Math.min(
    xtiMmToHundredths(spec.defaultHeightMm),
    Math.max(200, doc.labelHeight - 200),
  );
  const shift = (offsetIndex % 6) * 150;
  const x1 = Math.min(Math.max(100, 100 + shift), Math.max(100, doc.rollWidth - widthH));
  const x2 = Math.min(doc.rollWidth, x1 + widthH);
  const y1 = Math.max(heightH, doc.labelHeight - 200 - shift);
  const y2 = Math.max(0, y1 - heightH);

  return {
    id: nextXtiFieldId(),
    fieldType: spec.fieldType,
    seid: 0,
    fdo: 0,
    x1,
    x2,
    y1,
    y2,
    fu: 0,
    fi: 0,
    fb: spec.defaultFb ?? 0,
    fbt: 0,
    fnt: "DejaVu Sans",
    bc: -1,
    fc: -16777216,
    fnh: spec.defaultFnh,
    fwg: spec.defaultFwg,
    fal: spec.defaultFal,
    dsr: spec.defaultDsr,
    ft: spec.defaultFt,
    wr: 0,
    fvl: 0,
  };
}

export function createBlankXtiLabel(
  pfid = 1,
  widthMm = 58,
  heightMm = 40,
  name?: string,
): XtiLabelDocument {
  const labelName = name ?? `Etiqueta XTi #${pfid}`;
  return {
    pfid,
    name: labelName,
    units: "0.1mm",
    receiptDesign: false,
    validLabel: true,
    scaleCapFile: "[REPLACEME]\\Capabilities\\Label Designer\\Scales\\XM Series_5300.xml",
    printerCapFile: "[REPLACEME]\\Capabilities\\Label Designer\\Printers\\XM Series_Printer.xml",
    continuous: false,
    rollWidth: xtiMmToHundredths(widthMm),
    labelHeight: xtiMmToHundredths(heightMm),
    marginLeft: 100,
    marginRight: 0,
    gap: 200,
    carriageWidth: XTI_LABEL_LIMITS.carriageWidthHundredths,
    printheadWidth: XTI_LABEL_LIMITS.printheadWidthHundredths,
    fixedOrientation: 0,
    description: labelName,
    fields: [],
  };
}

export function createStandardXtiRetailLabel(
  pfid = 1,
  name = "Etiqueta XTi Estándar",
): XtiLabelDocument {
  const doc = createBlankXtiLabel(pfid, 58, 40, name);
  const baseField = (
    partial: Partial<XtiLabelField> &
      Pick<XtiLabelField, "fieldType" | "x1" | "x2" | "y1" | "y2" | "dsr" | "ft">,
  ): XtiLabelField => ({
    id: nextXtiFieldId(),
    seid: 0,
    fdo: 0,
    fu: 0,
    fi: 0,
    fb: 0,
    fbt: 0,
    fnt: "DejaVu Sans",
    bc: -1,
    fc: -16777216,
    fnh: 300,
    fwg: 400,
    fal: 5,
    wr: 0,
    fvl: 0,
    ...partial,
  });

  doc.fields = [
    // PLU Description (top)
    baseField({
      fieldType: 1,
      x1: 200,
      x2: 5600,
      y1: 3850,
      y2: 3150,
      fnh: 340,
      fwg: 701,
      fal: 9,
      dsr: "%%+PLUTEXT[].GPTA1%%",
      ft: 1,
      wr: 1,
    }),
    // Headers: PRECIO/KG | PESO | TOTAL
    baseField({
      fieldType: 251,
      x1: 200,
      x2: 1900,
      y1: 3050,
      y2: 2700,
      fnh: 200,
      fwg: 701,
      fal: 9,
      fb: 1,
      dsr: "PRECIO/KG",
      ft: 0,
    }),
    baseField({
      fieldType: 251,
      x1: 1900,
      x2: 3600,
      y1: 3050,
      y2: 2700,
      fnh: 200,
      fwg: 701,
      fal: 9,
      fb: 1,
      dsr: "PESO",
      ft: 0,
    }),
    baseField({
      fieldType: 251,
      x1: 3600,
      x2: 5600,
      y1: 3050,
      y2: 2700,
      fnh: 200,
      fwg: 701,
      fal: 9,
      fb: 1,
      bc: -16777216,
      fc: -1,
      dsr: "TOTAL",
      ft: 0,
    }),
    // Values: Unit Price | Weight | Total Price
    baseField({
      fieldType: 7,
      x1: 200,
      x2: 1900,
      y1: 2700,
      y2: 2050,
      fnh: 320,
      fwg: 701,
      fal: 9,
      fb: 1,
      dsr: "%%+.'TRNLN_TUP'!FL%%",
      ft: 0,
    }),
    baseField({
      fieldType: 8,
      x1: 1900,
      x2: 3600,
      y1: 2700,
      y2: 2050,
      fnh: 320,
      fwg: 701,
      fal: 9,
      fb: 1,
      dsr: "%%+.'TRNLN_TQ'!FL%%",
      ft: 0,
    }),
    baseField({
      fieldType: 9,
      x1: 3600,
      x2: 5600,
      y1: 2700,
      y2: 2050,
      fnh: 380,
      fwg: 701,
      fal: 9,
      fb: 1,
      dsr: "%%+.'TRNLN_TP'!FL%%",
      ft: 0,
    }),
    // Dates
    baseField({
      fieldType: 5,
      x1: 200,
      x2: 2800,
      y1: 1950,
      y2: 1550,
      fnh: 220,
      fal: 7,
      dsr: "%%+.TRNLN_DOV1%%",
      ft: 0,
    }),
    baseField({
      fieldType: 6,
      x1: 2900,
      x2: 5600,
      y1: 1950,
      y2: 1550,
      fnh: 220,
      fal: 8,
      dsr: "%%+.TRNLN_DOV2%%",
      ft: 0,
    }),
    // Barcode (bottom)
    baseField({
      fieldType: 10,
      x1: 400,
      x2: 5400,
      y1: 1450,
      y2: 200,
      fnh: 280,
      fal: 5,
      dsr: "",
      ft: 2,
    }),
  ];

  return doc;
}

export function parseXtiLabelEnvelope(fmt: LabelFormat): XtiLabelDefEnvelope {
  try {
    const parsed = JSON.parse(fmt.definition_json) as Partial<XtiLabelDefEnvelope>;
    return {
      family: "avery_berkel_xti",
      ft2: typeof parsed.ft2 === "number" ? parsed.ft2 : 0,
      gap: typeof parsed.gap === "number" ? parsed.gap : 200,
      clobfile: parsed.clobfile || `label_${fmt.pfid}.awx`,
      xml: parsed.xml ?? fmt.raw_xml ?? "",
    };
  } catch {
    return {
      family: "avery_berkel_xti",
      ft2: 0,
      gap: 200,
      clobfile: `label_${fmt.pfid}.awx`,
      xml: fmt.raw_xml ?? fmt.definition_json,
    };
  }
}

export function xtiDocToLabelFormat(
  doc: XtiLabelDocument,
  meta: {
    id?: string | null;
    storeId: string;
    ft2: number;
    clobfile: string;
    existing?: LabelFormat | null;
  },
): LabelFormat {
  const safePfid = Math.max(XTI_LABEL_LIMITS.minPfid, Math.min(XTI_LABEL_LIMITS.maxPfid, doc.pfid));
  const normalizedDoc: XtiLabelDocument = { ...doc, pfid: safePfid };
  const xml = serializeXtiAwxXml(normalizedDoc);
  const safeFile = meta.clobfile.trim() || `label_${safePfid}.awx`;
  const now = new Date().toISOString();

  return {
    id: meta.id ?? meta.existing?.id ?? crypto.randomUUID(),
    family: "avery_berkel_xti",
    pfid: safePfid,
    name: normalizedDoc.name.trim() || `Etiqueta XTi #${safePfid}`,
    width_tenths_mm: Math.round(normalizedDoc.rollWidth / 10),
    height_tenths_mm: Math.round(normalizedDoc.labelHeight / 10),
    definition_json: JSON.stringify({
      family: "avery_berkel_xti",
      ft2: meta.ft2,
      gap: normalizedDoc.gap,
      clobfile: safeFile,
      xml,
    } satisfies XtiLabelDefEnvelope),
    raw_binary: null,
    raw_xml: xml,
    meta: meta.existing
      ? {
          ...meta.existing.meta,
          sync_version: meta.existing.meta.sync_version + 1,
          updated_at: now,
        }
      : {
          store_id: meta.storeId,
          sync_version: 1,
          updated_at: now,
          deleted_at: null,
        },
  };
}

export function cloneXtiLabelDocument(doc: XtiLabelDocument): XtiLabelDocument {
  return {
    ...doc,
    fields: doc.fields.map((f) => ({
      ...f,
      ...(f.extraTags ? { extraTags: { ...f.extraTags } } : {}),
    })),
  };
}

// ---------------------------------------------------------------------------
// Live Preview Resolution
// ---------------------------------------------------------------------------

export interface XtiFieldPreview {
  text: string;
  isBarcode: boolean;
  isLogo: boolean;
  isLine: boolean;
  isBox: boolean;
  barcodeBars?: BarcodeSvgLayout;
}

export function resolveXtiFieldPreview(
  field: XtiLabelField,
  plu: Plu | null,
  sampleWeightKg = 0.5,
  storedTexts?: readonly StoredText[],
  barcodeFormats?: readonly BarcodeFormat[],
): XtiFieldPreview {
  const isLine = field.ft === 4 || field.fieldType === 57;
  const isBox = field.ft === 5 || field.fieldType === 58;
  const isBarcode = field.ft === 2 || field.fieldType === 10 || field.fieldType === 303;
  const isLogo =
    field.ft === 3 ||
    field.fieldType === 53 ||
    field.fieldType === 134 ||
    field.fieldType === 284 ||
    field.fieldType === 286 ||
    field.fieldType === 288;

  if (isLine || isBox) {
    return { text: "", isBarcode: false, isLogo: false, isLine, isBox };
  }

  if (isBarcode) {
    const refBid =
      field.fieldType === 303 && /^\d+$/.test(field.dsr.trim())
        ? Number(field.dsr.trim())
        : (plu?.barcode_format_id ?? 1);
    const fmt = barcodeFormats?.find((b) => b.bid === refBid);
    let code = plu?.ean?.replace(/\D/g, "") || "2101001003505";
    let bt = 0;
    if (fmt) {
      const def = parseXtiBarcodeDefinition(fmt);
      bt = def.bt;
      const resolved = resolveXtiBarcode(def, plu, sampleWeightKg);
      if (resolved.code) code = resolved.code;
    }
    const bars = encodeXtiBarcodeToBars(code, bt);
    return {
      text: code,
      isBarcode: true,
      isLogo: false,
      isLine: false,
      isBox: false,
      barcodeBars: bars,
    };
  }

  if (isLogo) {
    let label = "LOGO";
    if (field.fieldType === 53) label = `LOGO #${field.dsr || "1"}`;
    else if (field.fieldType === 134) label = "LOGO PLU 1";
    else if (field.fieldType === 284) label = "LOGO ENCABEZADO";
    else if (field.fieldType === 286) label = "LOGO PIE";
    else if (field.fieldType === 288) label = "LOGO PLU 2";
    return { text: label, isBarcode: false, isLogo: true, isLine: false, isBox: false };
  }

  const unitPrice = (plu?.price_1 ?? 7000) / 100;
  const totalPrice = unitPrice * sampleWeightKg;
  const dsr = field.dsr.trim();

  // Format numeric price/weight respecting !FN (no symbol), !FS (symbol), !FL (default)
  const formatPrice = (val: number, expr: string): string => {
    const numStr = val.toFixed(2);
    if (expr.includes("!FN") && !expr.includes("!FS")) return numStr;
    if (expr.includes("!FN%% %%+") && expr.includes("!FS")) return `${numStr} $`;
    return `$${numStr}`;
  };
  const formatQty = (val: number, expr: string): string => {
    const unit = plu?.product_type === "by_count" ? "pza" : "kg";
    const numStr = plu?.product_type === "by_count" ? "1" : val.toFixed(3);
    if (expr.includes("!FN") && !expr.includes("!FS")) return numStr;
    if (expr.includes("!FS%% %%+") && expr.includes("!FN")) return `${unit} ${numStr}`;
    return `${numStr} ${unit}`;
  };

  let text = "";
  switch (field.fieldType) {
    case 1:
    case 300:
      text = plu?.description || "ALITA DE POLLO ADOBADA";
      break;
    case 2:
      text = plu?.text_areas[0] || "Ingredientes: pollo fresco, especias, sal";
      break;
    case 3:
      text = plu?.text_areas[1] || "Conservar en refrigeración 0–4 °C";
      break;
    case 143:
      text = plu?.text_areas[2] || "Texto PLU 4";
      break;
    case 271:
    case 272:
    case 273:
    case 274:
    case 275:
    case 276:
    case 277:
    case 278:
      text = plu?.text_areas[field.fieldType - 268] || `Texto PLU ${field.fieldType - 266}`;
      break;
    case 86:
      text = `PLU ${plu?.key.plu ?? 101}`;
      break;
    case 7:
    case 54:
      text = formatPrice(unitPrice, dsr);
      break;
    case 8:
      text = formatQty(sampleWeightKg, dsr);
      break;
    case 9:
    case 55:
      text = formatPrice(totalPrice, dsr);
      break;
    case 47:
      text = formatPrice(5, dsr);
      break;
    case 17:
      text = `${((plu?.tare_grams ?? 15) / 1000).toFixed(3)} kg`;
      break;
    case 56:
      text = `${sampleWeightKg.toFixed(3)} kg`;
      break;
    case 5: {
      const d = new Date();
      text = `EMP ${d.toISOString().slice(0, 10)}`;
      break;
    }
    case 6: {
      const d = new Date(Date.now() + (plu?.date_offset_1 ?? 7) * 86_400_000);
      text = `CAD ${d.toISOString().slice(0, 10)}`;
      break;
    }
    case 70: {
      const d = new Date(Date.now() + 14 * 86_400_000);
      text = `F3 ${d.toISOString().slice(0, 10)}`;
      break;
    }
    case 404:
      text = "J-345";
      break;
    case 4:
      text = "Gracias por su compra";
      break;
    case 24:
      text = "Mensaje de venta 2";
      break;
    case 52:
      text = "MI TIENDA";
      break;
    case 43:
      text = `Depto ${plu?.key.did ?? 1}`;
      break;
    case 23:
      text = "Operador 1";
      break;
    case 11: {
      const id = Number(dsr) || 1;
      const found = storedTexts?.find((t) => t.text_id === id);
      text = found?.content || `MSG #${id}`;
      break;
    }
    case 142:
      text = dsr && dsr !== "0" ? `Nutrición #${dsr}` : "Información Nutrimental";
      break;
    case 302:
      text = "Lote: 2026-A • Origen: MX";
      break;
    case 287:
      text = "LOTE-2026A";
      break;
    case 301:
      text = "Origen: México";
      break;
    default: {
      if (!dsr) {
        text = `Campo #${field.fieldType}`;
      } else if (!dsr.includes("%%")) {
        text = dsr;
      } else if (dsr.includes("GPTA1")) {
        text = plu?.description || "ALITA DE POLLO";
      } else if (dsr.includes("TRNLN_TP")) {
        text = formatPrice(totalPrice, dsr);
      } else if (dsr.includes("TRNLN_TUP")) {
        text = formatPrice(unitPrice, dsr);
      } else if (dsr.includes("TRNLN_TQ")) {
        text = formatQty(sampleWeightKg, dsr);
      } else if (dsr.includes("MSG[")) {
        const m = /MSG\[(\d+),(\d+)\]/i.exec(dsr);
        const found = m ? storedTexts?.find((t) => t.text_id === Number(m[2])) : undefined;
        text = found?.content || dsr;
      } else {
        text = dsr;
      }
      break;
    }
  }

  return { text, isBarcode: false, isLogo: false, isLine: false, isBox: false };
}

// ---------------------------------------------------------------------------
// CAD Alignment, Distribution, Size Match & Validation
// ---------------------------------------------------------------------------

export type XtiAlignMode = "left" | "center-h" | "right" | "top" | "center-v" | "bottom";
export type XtiDistributeAxis = "horizontal" | "vertical";
export type XtiSizeMatchMode = "width" | "height";

function getBounds(f: XtiLabelField) {
  const xMin = Math.min(f.x1, f.x2);
  const xMax = Math.max(f.x1, f.x2);
  const yMin = Math.min(f.y1, f.y2);
  const yMax = Math.max(f.y1, f.y2);
  return { xMin, xMax, yMin, yMax, w: xMax - xMin, h: yMax - yMin };
}

export function alignXtiFields(
  fields: readonly XtiLabelField[],
  selectedIds: readonly string[],
  mode: XtiAlignMode,
  rollWidth: number,
  labelHeight: number,
): XtiLabelField[] {
  const selected = fields.filter((f) => selectedIds.includes(f.id));
  if (selected.length === 0) return [...fields];

  const single = selected.length === 1;
  const bounds = selected.map(getBounds);
  const refLeft = single ? 0 : Math.min(...bounds.map((b) => b.xMin));
  const refRight = single ? rollWidth : Math.max(...bounds.map((b) => b.xMax));
  const refCenterX = Math.round((refLeft + refRight) / 2);
  const refBottom = single ? 0 : Math.min(...bounds.map((b) => b.yMin));
  const refTop = single ? labelHeight : Math.max(...bounds.map((b) => b.yMax));
  const refCenterY = Math.round((refBottom + refTop) / 2);

  return fields.map((f) => {
    if (!selectedIds.includes(f.id)) return f;
    const b = getBounds(f);
    let nx1 = b.xMin;
    let nx2 = b.xMax;
    let ny1 = b.yMax;
    let ny2 = b.yMin;
    switch (mode) {
      case "left":
        nx1 = refLeft;
        nx2 = refLeft + b.w;
        break;
      case "center-h":
        nx1 = Math.round(refCenterX - b.w / 2);
        nx2 = nx1 + b.w;
        break;
      case "right":
        nx2 = refRight;
        nx1 = Math.max(0, refRight - b.w);
        break;
      case "top":
        ny1 = refTop;
        ny2 = Math.max(0, refTop - b.h);
        break;
      case "center-v":
        ny2 = Math.max(0, Math.round(refCenterY - b.h / 2));
        ny1 = ny2 + b.h;
        break;
      case "bottom":
        ny2 = refBottom;
        ny1 = refBottom + b.h;
        break;
    }
    return { ...f, x1: nx1, x2: nx2, y1: ny1, y2: ny2 };
  });
}

export function distributeXtiFields(
  fields: readonly XtiLabelField[],
  selectedIds: readonly string[],
  axis: XtiDistributeAxis,
): XtiLabelField[] {
  const selected = fields.filter((f) => selectedIds.includes(f.id));
  if (selected.length < 3) return [...fields];

  const sorted = [...selected].sort((a, b) => {
    const ba = getBounds(a);
    const bb = getBounds(b);
    return axis === "horizontal" ? ba.xMin - bb.xMin : bb.yMax - ba.yMax;
  });

  const firstItem = sorted[0];
  const lastItem = sorted[sorted.length - 1];
  if (!firstItem || !lastItem) return [...fields];
  const first = getBounds(firstItem);
  const last = getBounds(lastItem);
  const updates = new Map<string, XtiLabelField>();

  if (axis === "horizontal") {
    const totalW = sorted.reduce((acc, f) => acc + getBounds(f).w, 0);
    const span = last.xMax - first.xMin;
    const gap = (span - totalW) / (sorted.length - 1);
    let cursor = first.xMin;
    for (const f of sorted) {
      const b = getBounds(f);
      const nx1 = Math.round(cursor);
      updates.set(f.id, { ...f, x1: nx1, x2: nx1 + b.w });
      cursor += b.w + gap;
    }
  } else {
    const totalH = sorted.reduce((acc, f) => acc + getBounds(f).h, 0);
    const span = first.yMax - last.yMin;
    const gap = (span - totalH) / (sorted.length - 1);
    let cursorTop = first.yMax;
    for (const f of sorted) {
      const b = getBounds(f);
      const ny1 = Math.round(cursorTop);
      updates.set(f.id, { ...f, y1: ny1, y2: Math.max(0, ny1 - b.h) });
      cursorTop -= b.h + gap;
    }
  }

  return fields.map((f) => updates.get(f.id) ?? f);
}

export function matchXtiFieldSize(
  fields: readonly XtiLabelField[],
  selectedIds: readonly string[],
  anchorId: string,
  mode: XtiSizeMatchMode,
): XtiLabelField[] {
  const anchor = fields.find((f) => f.id === anchorId);
  if (!anchor || selectedIds.length < 2) return [...fields];
  const ab = getBounds(anchor);

  return fields.map((f) => {
    if (!selectedIds.includes(f.id) || f.id === anchorId) return f;
    const b = getBounds(f);
    if (mode === "width") {
      return { ...f, x1: b.xMin, x2: b.xMin + ab.w };
    }
    return { ...f, y1: b.yMax, y2: Math.max(0, b.yMax - ab.h) };
  });
}

export function isXtiFieldOffLabel(
  f: Pick<XtiLabelField, "x1" | "x2" | "y1" | "y2">,
  rollWidth: number,
  labelHeight: number,
): boolean {
  const xMin = Math.min(f.x1, f.x2);
  const xMax = Math.max(f.x1, f.x2);
  const yMin = Math.min(f.y1, f.y2);
  const yMax = Math.max(f.y1, f.y2);
  return xMin < 0 || xMax > rollWidth + 5 || yMin < 0 || yMax > labelHeight + 5;
}

export function findOverlappingXtiFieldIds(fields: readonly XtiLabelField[]): Set<string> {
  const overlapping = new Set<string>();
  const content = fields.filter(
    (f) => f.ft !== 4 && f.ft !== 5 && f.fieldType !== 57 && f.fieldType !== 58,
  );
  for (let i = 0; i < content.length; i++) {
    const a = content[i];
    if (!a) continue;
    const ba = getBounds(a);
    for (let j = i + 1; j < content.length; j++) {
      const b = content[j];
      if (!b) continue;
      const bb = getBounds(b);
      if (ba.xMin < bb.xMax && ba.xMax > bb.xMin && ba.yMin < bb.yMax && ba.yMax > bb.yMin) {
        overlapping.add(a.id);
        overlapping.add(b.id);
      }
    }
  }
  return overlapping;
}

export interface XtiLabelValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function validateXtiLabel(doc: XtiLabelDocument): XtiLabelValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (doc.pfid < XTI_LABEL_LIMITS.minPfid || doc.pfid > XTI_LABEL_LIMITS.maxPfid) {
    errors.push(`PFID debe estar entre ${XTI_LABEL_LIMITS.minPfid} y ${XTI_LABEL_LIMITS.maxPfid}.`);
  }
  const widthMm = xtiHundredthsToMm(doc.rollWidth);
  const heightMm = xtiHundredthsToMm(doc.labelHeight);
  if (widthMm < XTI_LABEL_LIMITS.minWidthMm || widthMm > XTI_LABEL_LIMITS.maxWidthMm) {
    errors.push(
      `El ancho debe estar entre ${XTI_LABEL_LIMITS.minWidthMm} mm y ${XTI_LABEL_LIMITS.maxWidthMm} mm.`,
    );
  }
  if (heightMm < XTI_LABEL_LIMITS.minHeightMm || heightMm > XTI_LABEL_LIMITS.maxHeightMm) {
    errors.push(
      `El alto debe estar entre ${XTI_LABEL_LIMITS.minHeightMm} mm y ${XTI_LABEL_LIMITS.maxHeightMm} mm.`,
    );
  }
  if (doc.fields.length > XTI_LABEL_LIMITS.maxFields) {
    errors.push(`No puede exceder ${XTI_LABEL_LIMITS.maxFields} campos en una etiqueta XTi.`);
  }
  if (doc.name.length > XTI_LABEL_LIMITS.maxDescLen) {
    errors.push(`El nombre excede ${XTI_LABEL_LIMITS.maxDescLen} caracteres.`);
  }

  let offLabel = 0;
  for (const f of doc.fields) {
    if (isXtiFieldOffLabel(f, doc.rollWidth, doc.labelHeight)) {
      offLabel++;
    }
  }
  if (offLabel > 0) {
    warnings.push(`${offLabel} campo(s) fuera de los límites de la etiqueta.`);
  }
  const overlapping = findOverlappingXtiFieldIds(doc.fields);
  if (overlapping.size > 0) {
    warnings.push(`${overlapping.size} campo(s) se solapan entre sí.`);
  }

  return { valid: errors.length === 0, errors, warnings };
}
