import type {
  Department,
  KeyboardDeployPayload,
  KeyboardDeployTarget,
  KeyboardKeyProgram,
  Plu,
  Scale,
} from "./types.js";

// ---------------------------------------------------------------------------
// Enums & Constants (matching MXBusiness KDE_Capability.xsd & KDE_Design.xsd)
// ---------------------------------------------------------------------------

/** 9-point text alignment (0=TopLeft .. 8=BottomRight, 4=MiddleMiddle). */
export type KeyTextAlignment = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/** Background gradient style. */
export type KeyGradientStyle = 0 | 1 | 2 | 3 | 4 | 5;
// 0=None, 1=Horizontal, 2=Vertical, 3=ForwardDiagonal, 4=ReverseDiagonal, 5=Central

/** Border line style. */
export type KeyBorderStyle = 0 | 1 | 2 | 3 | 4;
// 0=None, 1=Solid, 2=Dash, 3=DashDot, 4=DashDotDot

/** Background image layout. */
export type KeyImageLayout = 0 | 1 | 2 | 3 | 4;
// 0=None, 1=Tile, 2=Centre, 3=Stretch, 4=Zoom

export type PasteSpecialMode = "all" | "style" | "font" | "border" | "operation" | "text";

export type KeyboardOperationCategoryId = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface KeyboardOperationCategory {
  id: KeyboardOperationCategoryId;
  name: string;
  nameEs: string;
}

export const KEYBOARD_OPERATION_CATEGORIES: readonly KeyboardOperationCategory[] = [
  { id: 1, name: "Numeric Keys", nameEs: "Teclas numéricas" },
  { id: 2, name: "Fixed Keys", nameEs: "Teclas fijas" },
  { id: 3, name: "Pre-Pack", nameEs: "Pre-envasado" },
  { id: 4, name: "Standard", nameEs: "Estándar" },
  { id: 5, name: "ECR", nameEs: "ECR / Caja" },
  { id: 6, name: "Traceability", nameEs: "Trazabilidad" },
  { id: 7, name: "Keyboard", nameEs: "Teclado / Menú" },
] as const;

export interface KeyboardOperationDef {
  id: number;
  categoryId: KeyboardOperationCategoryId;
  name: string;
  nameEs: string;
  reference1?: string;
  minRange1?: number;
  maxRange1?: number;
  default1?: number;
  reference2?: string;
  minRange2?: number;
  maxRange2?: number;
  default2?: number;
  tableName?: string;
  /** True when the operation can only be assigned once per keyboard (default false). */
  singleton?: boolean;
  /** Optional Avery Berkel XS scale wire key code from xskeyp9100.def. */
  xsScaleCode?: number;
}

/**
 * Complete MXBusiness Operation catalog extracted from `Operation/Operation.xml`
 * and `Drivers/MXAPI/xskeyp9100.def`.
 */
export const KEYBOARD_OPERATIONS: readonly KeyboardOperationDef[] = [
  // Category 1: Numeric Keys
  { id: 1, categoryId: 1, name: "1", nameEs: "1" },
  { id: 2, categoryId: 1, name: "2", nameEs: "2" },
  { id: 3, categoryId: 1, name: "3", nameEs: "3" },
  { id: 4, categoryId: 1, name: "4", nameEs: "4" },
  { id: 5, categoryId: 1, name: "5", nameEs: "5" },
  { id: 6, categoryId: 1, name: "6", nameEs: "6" },
  { id: 7, categoryId: 1, name: "7", nameEs: "7" },
  { id: 8, categoryId: 1, name: "8", nameEs: "8" },
  { id: 9, categoryId: 1, name: "9", nameEs: "9" },
  { id: 11, categoryId: 1, name: "0", nameEs: "0" },
  { id: 10, categoryId: 1, name: "00", nameEs: "00", xsScaleCode: 51 },
  { id: 12, categoryId: 1, name: "000", nameEs: "000", xsScaleCode: 52 },

  // Category 2: Fixed Keys
  { id: 101, categoryId: 2, name: "Tare", nameEs: "Tara", xsScaleCode: 57 },
  { id: 102, categoryId: 2, name: "Hold", nameEs: "Fijar / Retener", xsScaleCode: 49 },
  { id: 103, categoryId: 2, name: "Void", nameEs: "Anular", xsScaleCode: 55 },
  { id: 104, categoryId: 2, name: "Override", nameEs: "Anular precio", xsScaleCode: 53 },
  { id: 105, categoryId: 2, name: "Return", nameEs: "Devolución", xsScaleCode: 11 },
  { id: 106, categoryId: 2, name: "Tare Verify", nameEs: "Verificar tara" },
  { id: 107, categoryId: 2, name: "Add", nameEs: "Sumar / Añadir", xsScaleCode: 46 },
  { id: 108, categoryId: 2, name: "Total", nameEs: "Total", xsScaleCode: 61 },
  { id: 109, categoryId: 2, name: "Yes", nameEs: "Sí", xsScaleCode: 62 },
  { id: 111, categoryId: 2, name: "Price Base", nameEs: "Base de precio", xsScaleCode: 58 },
  { id: 112, categoryId: 2, name: "Price Base or X2", nameEs: "Base de precio o X2" },
  { id: 113, categoryId: 2, name: "Enter", nameEs: "Entrar", xsScaleCode: 48 },
  { id: 114, categoryId: 2, name: "Clear", nameEs: "Borrar", xsScaleCode: 47 },
  { id: 115, categoryId: 2, name: "Zero", nameEs: "Cero", xsScaleCode: 54 },
  { id: 116, categoryId: 2, name: "Test", nameEs: "Prueba", xsScaleCode: 56 },
  { id: 117, categoryId: 2, name: "Up", nameEs: "Arriba", xsScaleCode: 59 },
  { id: 118, categoryId: 2, name: "Down", nameEs: "Abajo", xsScaleCode: 60 },
  { id: 127, categoryId: 2, name: "x4", nameEs: "x4", xsScaleCode: 43 },

  // Category 3: Pre-Pack
  { id: 129, categoryId: 3, name: "Pre-Pack", nameEs: "Pre-envasado" },
  { id: 131, categoryId: 3, name: "Wrap", nameEs: "Envolver", xsScaleCode: 10 },
  {
    id: 132,
    categoryId: 3,
    name: "Re-wrap",
    nameEs: "Re-envolver",
    reference1: "ID",
    minRange1: 0,
    maxRange1: 2,
    default1: 0,
    tableName: "rewrap",
    xsScaleCode: 8,
  },
  { id: 133, categoryId: 3, name: "Code", nameEs: "Código", xsScaleCode: 30 },
  { id: 134, categoryId: 3, name: "Non Add (Temporary)", nameEs: "No sumar (Temporal)" },
  { id: 317, categoryId: 3, name: "Non Add (Permanent)", nameEs: "No sumar (Permanente)" },
  {
    id: 154,
    categoryId: 3,
    name: "Pack Run Mode",
    nameEs: "Modo lote de empaque",
    xsScaleCode: 37,
  },
  {
    id: 155,
    categoryId: 3,
    name: "Pack Run Review",
    nameEs: "Revisar lote de empaque",
    xsScaleCode: 38,
  },
  {
    id: 226,
    categoryId: 3,
    name: "Pack Run Quick Update",
    nameEs: "Actualización rápida de lote",
    xsScaleCode: 68,
  },
  {
    id: 156,
    categoryId: 3,
    name: "Consecutive Number",
    nameEs: "Número consecutivo",
    xsScaleCode: 39,
  },
  { id: 142, categoryId: 3, name: "Last Pack", nameEs: "Último paquete" },

  // Category 4: Standard
  { id: 314, categoryId: 4, name: "Checkout Operator", nameEs: "Operador de caja" },
  { id: 135, categoryId: 4, name: "Hand Price", nameEs: "Precio manual", xsScaleCode: 26 },
  { id: 136, categoryId: 4, name: "Non Weigh", nameEs: "Sin pesaje", xsScaleCode: 27 },
  { id: 137, categoryId: 4, name: "Negative", nameEs: "Negativo", xsScaleCode: 28 },
  { id: 138, categoryId: 4, name: "Country", nameEs: "País" },
  { id: 139, categoryId: 4, name: "Log On/Off", nameEs: "Iniciar/Cerrar sesión", xsScaleCode: 13 },
  { id: 140, categoryId: 4, name: "Printer Select", nameEs: "Seleccionar impresora" },
  { id: 141, categoryId: 4, name: "Weight Override", nameEs: "Anular peso", xsScaleCode: 32 },
  { id: 144, categoryId: 4, name: "Proportional Tare", nameEs: "Tara proporcional" },
  { id: 145, categoryId: 4, name: "Dual Capacity", nameEs: "Doble capacidad", xsScaleCode: 6 },
  { id: 147, categoryId: 4, name: "PIN", nameEs: "PIN", xsScaleCode: 15 },
  { id: 153, categoryId: 4, name: "Re-Price", nameEs: "Re-etiquetar precio", xsScaleCode: 36 },
  { id: 157, categoryId: 4, name: "Sub-Total", nameEs: "Subtotal", xsScaleCode: 40 },
  { id: 158, categoryId: 4, name: "Customer Number", nameEs: "Número de cliente", xsScaleCode: 41 },
  { id: 159, categoryId: 4, name: "X2", nameEs: "X2", xsScaleCode: 42 },
  { id: 160, categoryId: 4, name: "Open Discount", nameEs: "Descuento libre" },
  { id: 161, categoryId: 4, name: "Open Department (Temporary)", nameEs: "Depto. libre (Temp.)" },
  { id: 315, categoryId: 4, name: "Open Department (Permanent)", nameEs: "Depto. libre (Perm.)" },
  { id: 163, categoryId: 4, name: "PLU Search", nameEs: "Buscar PLU", xsScaleCode: 45 },
  { id: 164, categoryId: 4, name: "Re-Pack", nameEs: "Re-empacar", xsScaleCode: 44 },
  { id: 170, categoryId: 4, name: "Paper Type", nameEs: "Tipo de papel", xsScaleCode: 64 },
  { id: 171, categoryId: 4, name: "Fixed Price", nameEs: "Precio fijo", xsScaleCode: 65 },
  { id: 179, categoryId: 4, name: "Fixed Price (Alt)", nameEs: "Precio fijo (Alt)" },
  {
    id: 209,
    categoryId: 4,
    name: "Discount",
    nameEs: "Descuento",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 20,
    default1: 1,
    tableName: "disc",
  },
  { id: 212, categoryId: 4, name: "Hash", nameEs: "Numeral (#)", xsScaleCode: 12 },
  { id: 213, categoryId: 4, name: "Sub-Total Print", nameEs: "Subtotal imprimir", xsScaleCode: 40 },
  {
    id: 221,
    categoryId: 4,
    name: "Stock Control",
    nameEs: "Control de inventario",
    xsScaleCode: 31,
  },
  { id: 222, categoryId: 4, name: "Barcode Entry", nameEs: "Entrada código de barras" },
  { id: 223, categoryId: 4, name: "Euro Display", nameEs: "Mostrar Euro" },
  {
    id: 224,
    categoryId: 4,
    name: "Print Control",
    nameEs: "Control de impresión",
    xsScaleCode: 67,
  },
  {
    id: 227,
    categoryId: 4,
    name: "Quick Price Promo",
    nameEs: "Promo precio rápido",
    xsScaleCode: 71,
  },
  {
    id: 228,
    categoryId: 4,
    name: "PLU Data Print",
    nameEs: "Imprimir datos PLU",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 10,
    default1: 1,
    tableName: "prnd",
  },
  {
    id: 300,
    categoryId: 4,
    name: "PLU",
    nameEs: "PLU",
    reference1: "Department",
    minRange1: 0,
    maxRange1: 99,
    default1: 0,
    reference2: "PLU Number",
    minRange2: 1,
    maxRange2: 99999999999999,
    default2: 1,
    tableName: "plu",
  },
  {
    id: 301,
    categoryId: 4,
    name: "Department (Temporary)",
    nameEs: "Departamento (Temporal)",
    reference1: "ID",
    minRange1: 0,
    maxRange1: 99,
    default1: 0,
    tableName: "dept",
  },
  {
    id: 316,
    categoryId: 4,
    name: "Department (Permanent)",
    nameEs: "Departamento (Permanente)",
    reference1: "ID",
    minRange1: 0,
    maxRange1: 99,
    default1: 0,
    tableName: "dept",
  },
  {
    id: 302,
    categoryId: 4,
    name: "Operator",
    nameEs: "Operador",
    reference1: "ID",
    minRange1: 0,
    maxRange1: 99,
    default1: 0,
    tableName: "opr",
  },
  {
    id: 303,
    categoryId: 4,
    name: "Tare",
    nameEs: "Tara predefinida",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 39,
    default1: 1,
    tableName: "cont",
  },
  {
    id: 305,
    categoryId: 4,
    name: "Best Seller",
    nameEs: "Más vendido",
    reference1: "ID",
    minRange1: 0,
    maxRange1: 9999,
    default1: 0,
    tableName: "bestseller",
  },
  {
    id: 306,
    categoryId: 4,
    name: "Generic Function",
    nameEs: "Función genérica",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 32767,
    default1: 1,
    tableName: "fnct",
  },
  {
    id: 307,
    categoryId: 4,
    name: "Meal Deal",
    nameEs: "Combo / Oferta",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 32767,
    default1: 1,
    tableName: "mealdeal",
  },
  {
    id: 309,
    categoryId: 4,
    name: "Account",
    nameEs: "Cuenta",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 32767,
    default1: 1,
    tableName: "ldg",
  },
  { id: 310, categoryId: 4, name: "Passive Key", nameEs: "Tecla pasiva" },
  {
    id: 311,
    categoryId: 4,
    name: "Advert",
    nameEs: "Anuncio",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 32767,
    default1: 1,
    tableName: "adv",
  },
  {
    id: 318,
    categoryId: 4,
    name: "PLU Macro",
    nameEs: "Macro PLU",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 99,
    default1: 1,
    tableName: "plumac",
  },
  { id: 319, categoryId: 4, name: "Optical Recognition Key", nameEs: "Reconocimiento óptico" },
  {
    id: 320,
    categoryId: 4,
    name: "Bin Lookup",
    nameEs: "Búsqueda de contenedor",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 999999,
    default1: 1,
    tableName: "blu",
  },

  // Category 5: ECR
  { id: 143, categoryId: 5, name: "Euro Receipt", nameEs: "Recibo Euro" },
  {
    id: 146,
    categoryId: 5,
    name: "Payment",
    nameEs: "Forma de pago",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 15,
    default1: 1,
    tableName: "paykey",
  },
  { id: 162, categoryId: 5, name: "Open Payment", nameEs: "Pago abierto" },
  { id: 201, categoryId: 5, name: "Cash", nameEs: "Efectivo" },
  { id: 202, categoryId: 5, name: "Cheque", nameEs: "Cheque" },
  { id: 203, categoryId: 5, name: "Card", nameEs: "Tarjeta" },
  { id: 204, categoryId: 5, name: "Coupon", nameEs: "Cupón" },
  {
    id: 205,
    categoryId: 5,
    name: "Received on Account",
    nameEs: "Recibido a cuenta",
    xsScaleCode: 25,
  },
  { id: 206, categoryId: 5, name: "Paid Out", nameEs: "Pago / Retiro", xsScaleCode: 24 },
  { id: 207, categoryId: 5, name: "Float", nameEs: "Fondo de caja", xsScaleCode: 22 },
  { id: 208, categoryId: 5, name: "Pick Up", nameEs: "Retiro de efectivo", xsScaleCode: 23 },
  { id: 210, categoryId: 5, name: "No Sale", nameEs: "Sin venta / Abrir cajón", xsScaleCode: 21 },
  { id: 211, categoryId: 5, name: "Refund", nameEs: "Reembolso", xsScaleCode: 14 },
  { id: 214, categoryId: 5, name: "Tax Change", nameEs: "Cambio de impuesto", xsScaleCode: 16 },
  { id: 215, categoryId: 5, name: "Tax Print", nameEs: "Imprimir impuesto", xsScaleCode: 17 },
  { id: 216, categoryId: 5, name: "Currency 1", nameEs: "Moneda 1" },
  { id: 217, categoryId: 5, name: "Currency 2", nameEs: "Moneda 2" },
  { id: 218, categoryId: 5, name: "Currency 3", nameEs: "Moneda 3" },
  { id: 219, categoryId: 5, name: "Currency 4", nameEs: "Moneda 4" },
  { id: 220, categoryId: 5, name: "Currency 5", nameEs: "Moneda 5" },
  { id: 225, categoryId: 5, name: "Re-Open Receipt", nameEs: "Reabrir recibo", xsScaleCode: 66 },

  // Category 6: Traceability
  {
    id: 148,
    categoryId: 6,
    name: "Traceability Record Number",
    nameEs: "Núm. registro trazabilidad",
  },
  { id: 149, categoryId: 6, name: "Passport", nameEs: "Pasaporte", xsScaleCode: 33 },
  {
    id: 150,
    categoryId: 6,
    name: "Preset Traceability",
    nameEs: "Trazabilidad predefinida",
    xsScaleCode: 34,
  },
  { id: 151, categoryId: 6, name: "Pre-Weigh", nameEs: "Pre-pesaje", xsScaleCode: 35 },
  { id: 152, categoryId: 6, name: "Traceability Number", nameEs: "Número de trazabilidad" },

  // Category 7: Keyboard / Menu
  {
    id: 304,
    categoryId: 7,
    name: "Menu",
    nameEs: "Menú / Submenú",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 9999999,
    default1: 1,
    tableName: "dkyb",
  },
  {
    id: 308,
    categoryId: 7,
    name: "Dynamic Keyboard",
    nameEs: "Teclado dinámico",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 9999999,
    default1: 1,
    tableName: "bestseller2",
  },
  {
    id: 999,
    categoryId: 7,
    name: "Back",
    nameEs: "Atrás",
    reference1: "ID",
    minRange1: 1,
    maxRange1: 99,
    default1: 1,
  },
] as const;

const OPERATION_MAP = new Map<number, KeyboardOperationDef>(
  KEYBOARD_OPERATIONS.map((op) => [op.id, op]),
);

export function getKeyboardOperation(id: number): KeyboardOperationDef | undefined {
  return OPERATION_MAP.get(id);
}

// ---------------------------------------------------------------------------
// Data Models
// ---------------------------------------------------------------------------

export interface KeyboardPoint {
  x: number;
  y: number;
}

export interface KeyFontModel {
  name: string;
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikeout: boolean;
  colour: string; // #RRGGBB
}

export interface KeyAppearanceModel {
  colour1: string; // #RRGGBB
  colour2: string; // #RRGGBB
  gradientStyle: KeyGradientStyle;
  backgroundImage: string; // filename or data URL
  layout: KeyImageLayout;
}

export interface KeyBorderModel {
  colour: string; // #RRGGBB
  thickness: number; // hundredths of mm or px
  radius: number; // corner radius
  style: KeyBorderStyle;
}

export interface KeyPaddingModel {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface KeyboardKeyModel {
  id: number;
  styleId: number;
  enabled: boolean;
  operationId: number; // 0 = unassigned
  reference1: number;
  reference2: number;
  mainText: string;
  alignment: KeyTextAlignment;
  pluNumber: string;
  letter1: string;
  letter2: string;
  font: KeyFontModel;
  appearance: KeyAppearanceModel;
  border: KeyBorderModel;
  padding: KeyPaddingModel;
  soundFilename: string;
  /** IDs of other keys merged into this key (grouped key). */
  contains: number[];
}

export interface KeyboardOverlayModel {
  backgroundImage: string;
  backgroundImageLayout: KeyImageLayout;
  marginLeft: number;
  marginRight: number;
  marginTop: number;
  marginBottom: number;
  columns: number;
  rows: number;
  horizontalGap: number;
  verticalGap: number;
  keyWidth: number;
  keyHeight: number;
}

export interface KeyboardPageModel {
  reference: number; // Keyboard ID (1..999999)
  name: string;
  unassigned: boolean;
  menuImage?: string;
  mediaId?: string;
  overlay: KeyboardOverlayModel;
  keys: KeyboardKeyModel[];
}

export interface KeyboardDesignModel {
  id: string;
  menuId: number;
  name: string;
  capabilityId: string;
  keyboardType: number;
  pages: number;
  dynamicKeyboardType?: string;
  keyboards: KeyboardPageModel[];
  /** Embedded images keyed by filename (data URLs). */
  images: Record<string, string>;
  updatedAt: string;
}

export interface KeyStylePreset {
  id: number;
  description: string;
  descriptionEs: string;
  colour1: string;
  colour2?: string;
  gradientStyle?: KeyGradientStyle;
  fontColour?: string;
  fontBold?: boolean;
  fontSize?: number;
  borderColour?: string;
  enabled?: boolean;
}

export interface KeyboardCapabilityProfile {
  id: string;
  scaleFamily: "XS" | "M" | "XM" | "IM";
  scaleName: string;
  variantName: string;
  variantNameEs: string;
  version: number;
  keyboardType: number;
  /** Capability filename as referenced in MXBusiness KDE_Design.xsd XML. */
  capabilityFileName: string;
  /** True when dimensions are in pixels (touch screens); false = hundredths of mm. */
  pixels: boolean;
  /** 0 = fixed layout, 2 = dynamic auto-layout (supports add/remove row/col & submenus). */
  autoLayout: 0 | 1 | 2;
  allowGrouping: boolean;
  usesMedia: boolean;
  supportsSubMenus: boolean;
  maxColumns: number;
  maxRows: number;
  defaultColumns: number;
  defaultRows: number;
  outlinePoints: readonly KeyboardPoint[];
  outlineThickness: number;
  defaultOverlay: KeyboardOverlayModel;
  defaultFont: KeyFontModel;
  defaultBorder: KeyBorderModel;
  allowedOperations: readonly number[];
  singularOperations: readonly number[];
  styles: readonly KeyStylePreset[];
  /** Initial key overrides (e.g., XS 58-key QWERTY letter_1 & pre-grouped logo 59+60). */
  initialKeyOverrides?: Record<
    number,
    {
      styleId?: number;
      letter1?: string;
      letter2?: string;
      mainText?: string;
      enabled?: boolean;
      contains?: number[];
    }
  >;
}

// ---------------------------------------------------------------------------
// Operation Sets per Scale Family
// ---------------------------------------------------------------------------

const XS_ALLOWED_OPS: readonly number[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 101, 102, 103, 104, 105, 107, 108, 109, 111, 113, 114, 115,
  116, 117, 118, 127, 131, 132, 133, 134, 135, 136, 137, 139, 141, 143, 144, 145, 146, 147, 148,
  149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 170, 171, 205,
  206, 207, 208, 209, 210, 211, 212, 213, 214, 215, 221, 223, 224, 225, 226, 227, 228, 300, 301,
  302, 303, 314, 315, 316, 317,
];

const M_ALLOWED_OPS: readonly number[] = [
  ...XS_ALLOWED_OPS,
  106,
  112,
  129,
  138,
  140,
  142,
  179,
  201,
  202,
  203,
  204,
  216,
  217,
  218,
  219,
  220,
  222,
  304,
  305,
  306,
  309,
  310,
  311,
];

const XM_MAIN_ALLOWED_OPS: readonly number[] = [
  300, 302, 303, 304, 305, 306, 307, 308, 318, 319, 320, 999,
];

const XM_USER_FN_ALLOWED_OPS: readonly number[] = [
  ...XS_ALLOWED_OPS,
  201,
  202,
  203,
  204,
  304,
  305,
  306,
  307,
  308,
  309,
  310,
  311,
  318,
  319,
  320,
  999,
];

const XM_PAYMENT_ALLOWED_OPS: readonly number[] = [
  143, 146, 162, 201, 202, 203, 204, 205, 206, 207, 208, 210, 211, 214, 215, 216, 217, 218, 219,
  220, 225, 306,
];

const XM_OPERATORS_ALLOWED_OPS: readonly number[] = [302, 304, 306, 139, 147, 314];

const XS_58_KEY_OVERRIDES: Record<
  number,
  { styleId?: number; letter1?: string; mainText?: string; enabled?: boolean; contains?: number[] }
> = {
  2: { letter1: "Q" },
  3: { letter1: "W" },
  4: { letter1: "E" },
  5: { letter1: "R" },
  6: { letter1: "T" },
  7: { letter1: "Y" },
  8: { letter1: "U" },
  9: { letter1: "I" },
  10: { letter1: "O" },
  11: { letter1: "P" },
  12: { letter1: "%" },
  13: { letter1: "+" },
  17: { letter1: "A" },
  18: { letter1: "S" },
  19: { letter1: "D" },
  20: { letter1: "F" },
  21: { letter1: "G" },
  22: { letter1: "H" },
  23: { letter1: "J" },
  24: { letter1: "K" },
  25: { letter1: "L" },
  26: { letter1: ";" },
  27: { letter1: "'" },
  28: { letter1: "#" },
  32: { letter1: "Z" },
  33: { letter1: "X" },
  34: { letter1: "C" },
  35: { letter1: "V" },
  36: { letter1: "B" },
  37: { letter1: "N" },
  38: { letter1: "M" },
  39: { letter1: "," },
  40: { letter1: "." },
  41: { letter1: "/" },
  42: { letter1: "!" },
  49: { letter1: "£" },
  50: { letter1: "€" },
  51: { letter1: "<>" },
  52: { letter1: "<>" },
  53: { letter1: "$" },
  54: { letter1: "Ø" },
  55: { letter1: "*" },
  56: { letter1: "&" },
  59: { styleId: 2, enabled: false, mainText: "XS Series", contains: [60] },
};

const STANDARD_STYLES: readonly KeyStylePreset[] = [
  { id: 1, description: "Standard Key", descriptionEs: "Tecla estándar", colour1: "#FFFFFF" },
  {
    id: 2,
    description: "Disabled Key",
    descriptionEs: "Tecla deshabilitada",
    colour1: "#E5E7EB",
    enabled: false,
  },
  {
    id: 3,
    description: "Function Key",
    descriptionEs: "Tecla de función",
    colour1: "#D81D44",
    fontColour: "#FFFFFF",
    fontBold: true,
  },
  {
    id: 4,
    description: "Numeric Key",
    descriptionEs: "Tecla numérica",
    colour1: "#AFAC93",
    fontColour: "#FFFFFF",
    fontBold: true,
    fontSize: 18,
  },
];

const XM_TOUCH_STYLES: readonly KeyStylePreset[] = [
  {
    id: 1,
    description: "Standard Key",
    descriptionEs: "Tecla estándar",
    colour1: "#FFFFFF",
    colour2: "#C2C2C2",
    gradientStyle: 2,
  },
  {
    id: 304,
    description: "Menu Key",
    descriptionEs: "Tecla de menú",
    colour1: "#EFF6FF",
    colour2: "#BFDBFE",
    gradientStyle: 2,
    borderColour: "#32CC32",
  },
  {
    id: 305,
    description: "Bestseller Key",
    descriptionEs: "Tecla más vendido",
    colour1: "#FEFCE8",
    colour2: "#FDE68A",
    gradientStyle: 2,
    borderColour: "#EEE8AA",
  },
  {
    id: 308,
    description: "Dynamic Key",
    descriptionEs: "Tecla dinámica",
    colour1: "#F0FDF4",
    colour2: "#BBF7D0",
    gradientStyle: 2,
    borderColour: "#40E0D0",
  },
];

// ---------------------------------------------------------------------------
// Built-in Capability Profiles (from MXBusiness Scales/Capabilities/Keyboard Designer)
// ---------------------------------------------------------------------------

export const KEYBOARD_CAPABILITY_PROFILES: readonly KeyboardCapabilityProfile[] = [
  {
    id: "xs_9100_58key",
    scaleFamily: "XS",
    scaleName: "XS Series",
    variantName: "58 Key",
    variantNameEs: "58 Teclas (XS)",
    version: 9100,
    keyboardType: 54,
    capabilityFileName: "XS Series_XX_9100_58 Key.xml",
    pixels: false,
    autoLayout: 0,
    allowGrouping: true,
    usesMedia: false,
    supportsSubMenus: false,
    maxColumns: 15,
    maxRows: 4,
    defaultColumns: 15,
    defaultRows: 4,
    outlineThickness: 100,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 25400, y: 0 },
      { x: 25400, y: 7600 },
      { x: 9700, y: 7600 },
      { x: 9700, y: 8000 },
      { x: 15700, y: 8000 },
      { x: 15700, y: 7600 },
      { x: 0, y: 7600 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 600,
      marginRight: 800,
      marginTop: 300,
      marginBottom: 1100,
      columns: 15,
      rows: 4,
      horizontalGap: 0,
      verticalGap: 0,
      keyWidth: 1610,
      keyHeight: 1610,
    },
    defaultFont: {
      name: "Arial",
      size: 11,
      bold: false,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 50, radius: 0, style: 1 },
    allowedOperations: XS_ALLOWED_OPS,
    singularOperations: [115, 114, 113],
    styles: STANDARD_STYLES,
    initialKeyOverrides: XS_58_KEY_OVERRIDES,
  },
  {
    id: "xs_9100_tk",
    scaleFamily: "XS",
    scaleName: "XS Series",
    variantName: "TK (104 Keys)",
    variantNameEs: "TK Autoservicio (104 Teclas)",
    version: 9100,
    keyboardType: 55,
    capabilityFileName: "XS Series_XX_9100_TK.xml",
    pixels: false,
    autoLayout: 0,
    allowGrouping: true,
    usesMedia: false,
    supportsSubMenus: false,
    maxColumns: 8,
    maxRows: 13,
    defaultColumns: 8,
    defaultRows: 13,
    outlineThickness: 100,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 32500, y: 0 },
      { x: 32500, y: 33000 },
      { x: 0, y: 33000 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 300,
      marginRight: 300,
      marginTop: 300,
      marginBottom: 300,
      columns: 8,
      rows: 13,
      horizontalGap: 300,
      verticalGap: 300,
      keyWidth: 3700,
      keyHeight: 2200,
    },
    defaultFont: {
      name: "Arial",
      size: 12,
      bold: false,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 50, radius: 0, style: 1 },
    allowedOperations: XS_ALLOWED_OPS,
    singularOperations: [],
    styles: STANDARD_STYLES,
  },
  {
    id: "xm_5200_main",
    scaleFamily: "XM",
    scaleName: "XM / XTi Series",
    variantName: "Main Screen (Touch)",
    variantNameEs: "Pantalla Principal (Táctil)",
    version: 5200,
    keyboardType: 60,
    capabilityFileName: "XM Series_XX_5200_Main Screen.xml",
    pixels: true,
    autoLayout: 2,
    allowGrouping: true,
    usesMedia: true,
    supportsSubMenus: true,
    maxColumns: 10,
    maxRows: 10,
    defaultColumns: 4,
    defaultRows: 5,
    outlineThickness: 5,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 1024, y: 0 },
      { x: 1024, y: 600 },
      { x: 0, y: 600 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 8,
      marginRight: 8,
      marginTop: 8,
      marginBottom: 8,
      columns: 4,
      rows: 5,
      horizontalGap: 16,
      verticalGap: 16,
      keyWidth: 141,
      keyHeight: 74,
    },
    defaultFont: {
      name: "DejaVu Sans",
      size: 14,
      bold: true,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 3, radius: 14, style: 1 },
    allowedOperations: XM_MAIN_ALLOWED_OPS,
    singularOperations: [],
    styles: XM_TOUCH_STYLES,
  },
  {
    id: "xm_5200_user_fn",
    scaleFamily: "XM",
    scaleName: "XM / XTi Series",
    variantName: "User Functions (Touch)",
    variantNameEs: "Funciones de Usuario (Táctil)",
    version: 5200,
    keyboardType: 64,
    capabilityFileName: "XM Series_XX_5200_User Functions.xml",
    pixels: true,
    autoLayout: 2,
    allowGrouping: true,
    usesMedia: true,
    supportsSubMenus: true,
    maxColumns: 10,
    maxRows: 10,
    defaultColumns: 4,
    defaultRows: 5,
    outlineThickness: 5,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 1024, y: 0 },
      { x: 1024, y: 600 },
      { x: 0, y: 600 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 8,
      marginRight: 8,
      marginTop: 8,
      marginBottom: 8,
      columns: 4,
      rows: 5,
      horizontalGap: 16,
      verticalGap: 16,
      keyWidth: 141,
      keyHeight: 74,
    },
    defaultFont: {
      name: "DejaVu Sans",
      size: 14,
      bold: true,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 3, radius: 14, style: 1 },
    allowedOperations: XM_USER_FN_ALLOWED_OPS,
    singularOperations: [],
    styles: XM_TOUCH_STYLES,
  },
  {
    id: "xm_5200_more_bar",
    scaleFamily: "XM",
    scaleName: "XM / XTi Series",
    variantName: "More Bar (1×7)",
    variantNameEs: "Barra Más (1×7)",
    version: 5200,
    keyboardType: 61,
    capabilityFileName: "XM Series_XX_5200_More Bar.xml",
    pixels: true,
    autoLayout: 2,
    allowGrouping: false,
    usesMedia: true,
    supportsSubMenus: false,
    maxColumns: 2,
    maxRows: 10,
    defaultColumns: 1,
    defaultRows: 7,
    outlineThickness: 4,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 180, y: 0 },
      { x: 180, y: 600 },
      { x: 0, y: 600 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 8,
      marginRight: 8,
      marginTop: 8,
      marginBottom: 8,
      columns: 1,
      rows: 7,
      horizontalGap: 10,
      verticalGap: 10,
      keyWidth: 160,
      keyHeight: 74,
    },
    defaultFont: {
      name: "DejaVu Sans",
      size: 13,
      bold: true,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 2, radius: 12, style: 1 },
    allowedOperations: XM_USER_FN_ALLOWED_OPS,
    singularOperations: [],
    styles: XM_TOUCH_STYLES,
  },
  {
    id: "xm_5200_payment",
    scaleFamily: "XM",
    scaleName: "XM / XTi Series",
    variantName: "Payment Mode (1×7)",
    variantNameEs: "Modo de Pago (1×7)",
    version: 5200,
    keyboardType: 63,
    capabilityFileName: "XM Series_XX_5200_Payment.xml",
    pixels: true,
    autoLayout: 2,
    allowGrouping: true,
    usesMedia: true,
    supportsSubMenus: false,
    maxColumns: 2,
    maxRows: 10,
    defaultColumns: 1,
    defaultRows: 7,
    outlineThickness: 4,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 600 },
      { x: 0, y: 600 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 8,
      marginRight: 8,
      marginTop: 8,
      marginBottom: 8,
      columns: 1,
      rows: 7,
      horizontalGap: 10,
      verticalGap: 10,
      keyWidth: 180,
      keyHeight: 74,
    },
    defaultFont: {
      name: "DejaVu Sans",
      size: 13,
      bold: true,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 2, radius: 12, style: 1 },
    allowedOperations: XM_PAYMENT_ALLOWED_OPS,
    singularOperations: [],
    styles: XM_TOUCH_STYLES,
  },
  {
    id: "xm_5200_operators",
    scaleFamily: "XM",
    scaleName: "XM / XTi Series",
    variantName: "Operators (Touch)",
    variantNameEs: "Operadores (Táctil)",
    version: 5200,
    keyboardType: 65,
    capabilityFileName: "XM Series_XX_5200_Operators.xml",
    pixels: true,
    autoLayout: 2,
    allowGrouping: true,
    usesMedia: true,
    supportsSubMenus: true,
    maxColumns: 10,
    maxRows: 10,
    defaultColumns: 4,
    defaultRows: 4,
    outlineThickness: 5,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 1024, y: 0 },
      { x: 1024, y: 600 },
      { x: 0, y: 600 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 8,
      marginRight: 8,
      marginTop: 8,
      marginBottom: 8,
      columns: 4,
      rows: 4,
      horizontalGap: 16,
      verticalGap: 16,
      keyWidth: 160,
      keyHeight: 90,
    },
    defaultFont: {
      name: "DejaVu Sans",
      size: 14,
      bold: true,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 3, radius: 14, style: 1 },
    allowedOperations: XM_OPERATORS_ALLOWED_OPS,
    singularOperations: [],
    styles: XM_TOUCH_STYLES,
  },
  {
    id: "xm_5200_fixed",
    scaleFamily: "XM",
    scaleName: "XM / XTi Series",
    variantName: "Fixed Keys (20 Keys)",
    variantNameEs: "Teclas Fijas (20 Teclas)",
    version: 5200,
    keyboardType: 62,
    capabilityFileName: "XM Series_XX_5200_Fixed Keys.xml",
    pixels: false,
    autoLayout: 0,
    allowGrouping: true,
    usesMedia: false,
    supportsSubMenus: false,
    maxColumns: 10,
    maxRows: 2,
    defaultColumns: 10,
    defaultRows: 2,
    outlineThickness: 100,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 20600, y: 0 },
      { x: 20600, y: 4600 },
      { x: 0, y: 4600 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 300,
      marginRight: 300,
      marginTop: 300,
      marginBottom: 300,
      columns: 10,
      rows: 2,
      horizontalGap: 0,
      verticalGap: 0,
      keyWidth: 2000,
      keyHeight: 2000,
    },
    defaultFont: {
      name: "Arial",
      size: 11,
      bold: false,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 50, radius: 0, style: 1 },
    allowedOperations: XM_USER_FN_ALLOWED_OPS,
    singularOperations: [],
    styles: STANDARD_STYLES,
  },
  {
    id: "m_7200_large_m2",
    scaleFamily: "M",
    scaleName: "M Series",
    variantName: "Large M2 Style (117 Keys)",
    variantNameEs: "M2 Grande (117 Teclas)",
    version: 7200,
    keyboardType: 14,
    capabilityFileName: "M Series_UK_7200_Large Flexible M2 Style.xml",
    pixels: false,
    autoLayout: 0,
    allowGrouping: true,
    usesMedia: false,
    supportsSubMenus: false,
    maxColumns: 13,
    maxRows: 9,
    defaultColumns: 13,
    defaultRows: 9,
    outlineThickness: 100,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 24000, y: 0 },
      { x: 24000, y: 17000 },
      { x: 0, y: 17000 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 400,
      marginRight: 400,
      marginTop: 400,
      marginBottom: 400,
      columns: 13,
      rows: 9,
      horizontalGap: 0,
      verticalGap: 0,
      keyWidth: 1780,
      keyHeight: 1800,
    },
    defaultFont: {
      name: "Arial",
      size: 11,
      bold: false,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 50, radius: 0, style: 1 },
    allowedOperations: M_ALLOWED_OPS,
    singularOperations: [115, 114, 113],
    styles: STANDARD_STYLES,
  },
  {
    id: "m_7200_small_m2",
    scaleFamily: "M",
    scaleName: "M Series",
    variantName: "Small M2 Style (65 Keys)",
    variantNameEs: "M2 Pequeño (65 Teclas)",
    version: 7200,
    keyboardType: 15,
    capabilityFileName: "M Series_UK_7200_Small Flexible M2 Style.xml",
    pixels: false,
    autoLayout: 0,
    allowGrouping: true,
    usesMedia: false,
    supportsSubMenus: false,
    maxColumns: 13,
    maxRows: 5,
    defaultColumns: 13,
    defaultRows: 5,
    outlineThickness: 100,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 24000, y: 0 },
      { x: 24000, y: 9800 },
      { x: 0, y: 9800 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 400,
      marginRight: 400,
      marginTop: 400,
      marginBottom: 400,
      columns: 13,
      rows: 5,
      horizontalGap: 0,
      verticalGap: 0,
      keyWidth: 1780,
      keyHeight: 1800,
    },
    defaultFont: {
      name: "Arial",
      size: 11,
      bold: false,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 50, radius: 0, style: 1 },
    allowedOperations: M_ALLOWED_OPS,
    singularOperations: [115, 114, 113],
    styles: STANDARD_STYLES,
  },
  {
    id: "m_7200_tk1",
    scaleFamily: "M",
    scaleName: "M Series",
    variantName: "TK1 (104 Keys)",
    variantNameEs: "TK1 Autoservicio (104 Teclas)",
    version: 7200,
    keyboardType: 12,
    capabilityFileName: "M Series_UK_7200_TK1.xml",
    pixels: false,
    autoLayout: 0,
    allowGrouping: true,
    usesMedia: false,
    supportsSubMenus: false,
    maxColumns: 8,
    maxRows: 13,
    defaultColumns: 8,
    defaultRows: 13,
    outlineThickness: 100,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 32500, y: 0 },
      { x: 32500, y: 33000 },
      { x: 0, y: 33000 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 300,
      marginRight: 300,
      marginTop: 300,
      marginBottom: 300,
      columns: 8,
      rows: 13,
      horizontalGap: 300,
      verticalGap: 300,
      keyWidth: 3700,
      keyHeight: 2200,
    },
    defaultFont: {
      name: "Arial",
      size: 12,
      bold: false,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 50, radius: 0, style: 1 },
    allowedOperations: M_ALLOWED_OPS,
    singularOperations: [],
    styles: STANDARD_STYLES,
  },
  {
    id: "m_7200_12touch",
    scaleFamily: "M",
    scaleName: "M Series",
    variantName: "12 Touch Key (4×6)",
    variantNameEs: "12 Teclas Táctiles (4×6)",
    version: 7200,
    keyboardType: 16,
    capabilityFileName: "M Series_UK_7200_12 Touch Key.xml",
    pixels: true,
    autoLayout: 0,
    allowGrouping: false,
    usesMedia: false,
    supportsSubMenus: true,
    maxColumns: 4,
    maxRows: 6,
    defaultColumns: 4,
    defaultRows: 6,
    outlineThickness: 2,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 480, y: 0 },
      { x: 480, y: 320 },
      { x: 0, y: 320 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 8,
      marginRight: 8,
      marginTop: 8,
      marginBottom: 8,
      columns: 4,
      rows: 6,
      horizontalGap: 6,
      verticalGap: 6,
      keyWidth: 112,
      keyHeight: 46,
    },
    defaultFont: {
      name: "Arial",
      size: 12,
      bold: true,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 2, radius: 6, style: 1 },
    allowedOperations: M_ALLOWED_OPS,
    singularOperations: [],
    styles: STANDARD_STYLES,
  },
  {
    id: "im_7300_single",
    scaleFamily: "IM",
    scaleName: "IM Series",
    variantName: "Single (42 Keys)",
    variantNameEs: "Simple (42 Teclas)",
    version: 7300,
    keyboardType: 50,
    capabilityFileName: "IM Series_UK_7300_Single.xml",
    pixels: false,
    autoLayout: 0,
    allowGrouping: true,
    usesMedia: false,
    supportsSubMenus: false,
    maxColumns: 6,
    maxRows: 7,
    defaultColumns: 6,
    defaultRows: 7,
    outlineThickness: 100,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 10200, y: 0 },
      { x: 10200, y: 12000 },
      { x: 0, y: 12000 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 300,
      marginRight: 300,
      marginTop: 300,
      marginBottom: 300,
      columns: 6,
      rows: 7,
      horizontalGap: 0,
      verticalGap: 0,
      keyWidth: 1600,
      keyHeight: 1620,
    },
    defaultFont: {
      name: "Arial",
      size: 11,
      bold: false,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 50, radius: 0, style: 1 },
    allowedOperations: M_ALLOWED_OPS,
    singularOperations: [],
    styles: STANDARD_STYLES,
  },
  {
    id: "im_7300_tk1",
    scaleFamily: "IM",
    scaleName: "IM Series",
    variantName: "TK1 (80 Keys)",
    variantNameEs: "TK1 (80 Teclas)",
    version: 7300,
    keyboardType: 52,
    capabilityFileName: "IM Series_UK_7300_TK1.xml",
    pixels: false,
    autoLayout: 0,
    allowGrouping: true,
    usesMedia: false,
    supportsSubMenus: false,
    maxColumns: 10,
    maxRows: 8,
    defaultColumns: 10,
    defaultRows: 8,
    outlineThickness: 100,
    outlinePoints: [
      { x: 0, y: 0 },
      { x: 31000, y: 0 },
      { x: 31000, y: 21000 },
      { x: 0, y: 21000 },
    ],
    defaultOverlay: {
      backgroundImage: "",
      backgroundImageLayout: 2,
      marginLeft: 300,
      marginRight: 300,
      marginTop: 300,
      marginBottom: 300,
      columns: 10,
      rows: 8,
      horizontalGap: 200,
      verticalGap: 200,
      keyWidth: 2860,
      keyHeight: 2350,
    },
    defaultFont: {
      name: "Arial",
      size: 12,
      bold: false,
      italic: false,
      underline: false,
      strikeout: false,
      colour: "#000000",
    },
    defaultBorder: { colour: "#000000", thickness: 50, radius: 0, style: 1 },
    allowedOperations: M_ALLOWED_OPS,
    singularOperations: [],
    styles: STANDARD_STYLES,
  },
];

export function getKeyboardCapabilityProfile(id: string): KeyboardCapabilityProfile {
  const found = KEYBOARD_CAPABILITY_PROFILES.find((p) => p.id === id);
  if (found) return found;
  const fallback = KEYBOARD_CAPABILITY_PROFILES[0];
  if (!fallback) throw new Error("No keyboard capability profiles registered.");
  return fallback;
}

export function findCapabilityByTypeOrFile(
  keyboardType: number,
  capabilityFileName?: string,
): KeyboardCapabilityProfile {
  if (capabilityFileName) {
    const byFile = KEYBOARD_CAPABILITY_PROFILES.find(
      (p) => p.capabilityFileName.toLowerCase() === capabilityFileName.toLowerCase(),
    );
    if (byFile) {
      return byFile;
    }
  }
  const byType = KEYBOARD_CAPABILITY_PROFILES.find((p) => p.keyboardType === keyboardType);
  return byType ?? getKeyboardCapabilityProfile("xs_9100_58key");
}

// ---------------------------------------------------------------------------
// Color Helpers (.NET signed 32-bit ARGB <-> #RRGGBB)
// ---------------------------------------------------------------------------

export function argbIntToHex(argb: number): string {
  const unsigned = argb >>> 0;
  const r = (unsigned >> 16) & 0xff;
  const g = (unsigned >> 8) & 0xff;
  const b = unsigned & 0xff;
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b
    .toString(16)
    .padStart(2, "0")}`.toUpperCase();
}

export function hexToArgbInt(hex: string): number {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(clean)) {
    return -1; // white fallback
  }
  const rgb = Number.parseInt(clean, 16);
  const argb = 0xff000000 | rgb | 0; // signed 32-bit int
  return argb;
}

// ---------------------------------------------------------------------------
// Design & Key Creation
// ---------------------------------------------------------------------------

export function createDefaultKey(
  id: number,
  capability: KeyboardCapabilityProfile,
): KeyboardKeyModel {
  const override = capability.initialKeyOverrides?.[id];
  const styleId = override?.styleId ?? 1;
  const style = capability.styles.find((s) => s.id === styleId) ?? capability.styles[0];

  return {
    id,
    styleId,
    enabled: override?.enabled ?? style?.enabled ?? true,
    operationId: 0,
    reference1: 0,
    reference2: 0,
    mainText: override?.mainText ?? "",
    alignment: 4,
    pluNumber: "",
    letter1: override?.letter1 ?? "",
    letter2: override?.letter2 ?? "",
    font: {
      ...capability.defaultFont,
      colour: style?.fontColour ?? capability.defaultFont.colour,
      bold: style?.fontBold ?? capability.defaultFont.bold,
      size: style?.fontSize ?? capability.defaultFont.size,
    },
    appearance: {
      colour1: style?.colour1 ?? "#FFFFFF",
      colour2: style?.colour2 ?? "#E5E7EB",
      gradientStyle: style?.gradientStyle ?? 0,
      backgroundImage: "",
      layout: 2,
    },
    border: {
      ...capability.defaultBorder,
      colour: style?.borderColour ?? capability.defaultBorder.colour,
    },
    padding: { left: 2, top: 2, right: 2, bottom: 2 },
    soundFilename: "",
    contains: override?.contains ? [...override.contains] : [],
  };
}

export function createKeyboardPage(
  capability: KeyboardCapabilityProfile,
  reference: number,
  name: string,
  unassigned = false,
): KeyboardPageModel {
  const cols = capability.defaultColumns;
  const rows = capability.defaultRows;
  const total = cols * rows;
  const keys: KeyboardKeyModel[] = [];

  for (let id = 1; id <= total; id += 1) {
    keys.push(createDefaultKey(id, capability));
  }

  // Remove child keys that are pre-grouped into another key (e.g. XS 58-key key 60 inside 59)
  const containedIds = new Set<number>();
  for (const key of keys) {
    for (const childId of key.contains) {
      containedIds.add(childId);
    }
  }
  const filteredKeys = keys.filter((k) => !containedIds.has(k.id));

  return {
    reference,
    name,
    unassigned,
    overlay: { ...capability.defaultOverlay },
    keys: filteredKeys,
  };
}

export function createKeyboardDesign(
  capabilityId: string,
  name: string,
  menuId = 1,
): KeyboardDesignModel {
  const capability = getKeyboardCapabilityProfile(capabilityId);
  const safeName = name.trim() || `${capability.scaleName} ${capability.variantName}`;
  const rootPage = createKeyboardPage(capability, menuId, safeName, false);
  return {
    id: `kbd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    menuId,
    name: safeName,
    capabilityId: capability.id,
    keyboardType: capability.keyboardType,
    pages: 1,
    keyboards: [rootPage],
    images: {},
    updatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Geometry & Grid Layout Computation
// ---------------------------------------------------------------------------

export interface KeyRect {
  keyId: number;
  x: number;
  y: number;
  width: number;
  height: number;
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
}

export interface CanvasBounds {
  width: number;
  height: number;
}

export function getOverlayCanvasBounds(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): CanvasBounds {
  let maxX = 0;
  let maxY = 0;
  for (const pt of capability.outlinePoints) {
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  const ov = keyboard.overlay;
  const gridW =
    ov.marginLeft +
    ov.marginRight +
    ov.columns * ov.keyWidth +
    Math.max(0, ov.columns - 1) * ov.horizontalGap;
  const gridH =
    ov.marginTop +
    ov.marginBottom +
    ov.rows * ov.keyHeight +
    Math.max(0, ov.rows - 1) * ov.verticalGap;

  return {
    width: Math.max(maxX, gridW, 100),
    height: Math.max(maxY, gridH, 100),
  };
}

export function keyIdToRowCol(keyId: number, columns: number): { row: number; col: number } {
  const idx = Math.max(0, keyId - 1);
  return {
    row: Math.floor(idx / columns),
    col: idx % columns,
  };
}

export function computeKeyRects(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): KeyRect[] {
  const ov = keyboard.overlay;
  const cols = Math.max(1, ov.columns);
  const rows = Math.max(1, ov.rows);

  // For dynamic auto-layout (XM Touch), fit keys neatly inside outline bounds
  let cellW = ov.keyWidth;
  let cellH = ov.keyHeight;
  if (capability.autoLayout === 2) {
    const bounds = getOverlayCanvasBounds(keyboard, capability);
    const availW =
      bounds.width - ov.marginLeft - ov.marginRight - Math.max(0, cols - 1) * ov.horizontalGap;
    const availH =
      bounds.height - ov.marginTop - ov.marginBottom - Math.max(0, rows - 1) * ov.verticalGap;
    if (availW > 0 && availH > 0) {
      cellW = Math.floor(availW / cols);
      cellH = Math.floor(availH / rows);
    }
  }

  const rects: KeyRect[] = [];
  for (const key of keyboard.keys) {
    const allIds = [key.id, ...key.contains];
    let minRow = Number.POSITIVE_INFINITY;
    let maxRow = Number.NEGATIVE_INFINITY;
    let minCol = Number.POSITIVE_INFINITY;
    let maxCol = Number.NEGATIVE_INFINITY;

    for (const id of allIds) {
      const { row, col } = keyIdToRowCol(id, cols);
      if (row < minRow) minRow = row;
      if (row > maxRow) maxRow = row;
      if (col < minCol) minCol = col;
      if (col > maxCol) maxCol = col;
    }

    const rowSpan = maxRow - minRow + 1;
    const colSpan = maxCol - minCol + 1;
    const x = ov.marginLeft + minCol * (cellW + ov.horizontalGap);
    const y = ov.marginTop + minRow * (cellH + ov.verticalGap);
    const width = colSpan * cellW + (colSpan - 1) * ov.horizontalGap;
    const height = rowSpan * cellH + (rowSpan - 1) * ov.verticalGap;

    rects.push({
      keyId: key.id,
      x,
      y,
      width,
      height,
      row: minRow,
      col: minCol,
      rowSpan,
      colSpan,
    });
  }

  return rects;
}

// ---------------------------------------------------------------------------
// Grouping & Ungrouping Keys (MXBusiness Group Keys / Ungroup Key)
// ---------------------------------------------------------------------------

export interface GroupCheckResult {
  allowed: boolean;
  reason?: string;
}

export function canGroupKeys(
  keyboard: KeyboardPageModel,
  selectedIds: number[],
  capability: KeyboardCapabilityProfile,
): GroupCheckResult {
  if (!capability.allowGrouping) {
    return { allowed: false, reason: "Grouping is not allowed for this keyboard type." };
  }
  if (selectedIds.length < 2) {
    return { allowed: false, reason: "Select at least two keys to group." };
  }

  const selectedKeys = keyboard.keys.filter((k) => selectedIds.includes(k.id));
  if (selectedKeys.length !== selectedIds.length) {
    return { allowed: false, reason: "Some selected keys were not found." };
  }

  // MXBusiness rule: singular operations cannot be grouped
  for (const key of selectedKeys) {
    if (capability.singularOperations.includes(key.operationId)) {
      return {
        allowed: false,
        reason: "One or more selected keys have a singular operation and cannot be grouped.",
      };
    }
  }

  // Must form a complete contiguous rectangle of grid cells
  const cols = Math.max(1, keyboard.overlay.columns);
  const allCells = new Set<number>();
  let minRow = Number.POSITIVE_INFINITY;
  let maxRow = Number.NEGATIVE_INFINITY;
  let minCol = Number.POSITIVE_INFINITY;
  let maxCol = Number.NEGATIVE_INFINITY;

  for (const key of selectedKeys) {
    for (const cellId of [key.id, ...key.contains]) {
      allCells.add(cellId);
      const { row, col } = keyIdToRowCol(cellId, cols);
      if (row < minRow) minRow = row;
      if (row > maxRow) maxRow = row;
      if (col < minCol) minCol = col;
      if (col > maxCol) maxCol = col;
    }
  }

  const expectedCount = (maxRow - minRow + 1) * (maxCol - minCol + 1);
  if (allCells.size !== expectedCount) {
    return {
      allowed: false,
      reason: "Selected keys must form a contiguous rectangle to be grouped.",
    };
  }

  return { allowed: true };
}

export function groupKeys(
  keyboard: KeyboardPageModel,
  selectedIds: number[],
  capability: KeyboardCapabilityProfile,
): { keyboard: KeyboardPageModel; mergedKeyId: number } | null {
  const check = canGroupKeys(keyboard, selectedIds, capability);
  if (!check.allowed) {
    return null;
  }

  const selectedKeys = keyboard.keys.filter((k) => selectedIds.includes(k.id));
  const allCellIds: number[] = [];
  for (const k of selectedKeys) {
    allCellIds.push(k.id, ...k.contains);
  }
  allCellIds.sort((a, b) => a - b);

  const primaryId = allCellIds[0] ?? selectedKeys[0]?.id ?? 1;
  const primarySource = selectedKeys.find((k) => k.id === primaryId) ?? selectedKeys[0];
  if (!primarySource) {
    return null;
  }
  const mergedKey: KeyboardKeyModel = {
    ...primarySource,
    id: primaryId,
    contains: allCellIds.slice(1),
  };

  const selectedSet = new Set(selectedIds);
  const remainingKeys = keyboard.keys.filter((k) => !selectedSet.has(k.id));
  remainingKeys.push(mergedKey);
  remainingKeys.sort((a, b) => a.id - b.id);

  return {
    keyboard: { ...keyboard, keys: remainingKeys },
    mergedKeyId: primaryId,
  };
}

export function ungroupKey(
  keyboard: KeyboardPageModel,
  keyId: number,
  capability: KeyboardCapabilityProfile,
): KeyboardPageModel {
  const target = keyboard.keys.find((k) => k.id === keyId);
  if (!target || target.contains.length === 0) {
    return keyboard;
  }

  const restoredChildren = target.contains.map((childId) => createDefaultKey(childId, capability));
  const updatedPrimary: KeyboardKeyModel = { ...target, contains: [] };

  const nextKeys = keyboard.keys
    .map((k) => (k.id === keyId ? updatedPrimary : k))
    .concat(restoredChildren)
    .sort((a, b) => a.id - b.id);

  return { ...keyboard, keys: nextKeys };
}

// ---------------------------------------------------------------------------
// Dynamic Rows / Columns (auto_layout = 2, XM Touch)
// ---------------------------------------------------------------------------

export function addKeyboardRow(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): KeyboardPageModel {
  if (capability.autoLayout !== 2 || keyboard.overlay.rows >= capability.maxRows) {
    return keyboard;
  }
  const cols = keyboard.overlay.columns;
  const newRowIdx = keyboard.overlay.rows;
  const newKeys: KeyboardKeyModel[] = [];
  for (let c = 0; c < cols; c += 1) {
    const id = newRowIdx * cols + c + 1;
    newKeys.push(createDefaultKey(id, capability));
  }
  return {
    ...keyboard,
    overlay: { ...keyboard.overlay, rows: keyboard.overlay.rows + 1 },
    keys: [...keyboard.keys, ...newKeys].sort((a, b) => a.id - b.id),
  };
}

export function removeKeyboardRow(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): { keyboard: KeyboardPageModel; error?: string } {
  if (capability.autoLayout !== 2 || keyboard.overlay.rows <= 1) {
    return { keyboard };
  }
  const cols = keyboard.overlay.columns;
  const lastRowStartId = (keyboard.overlay.rows - 1) * cols + 1;

  // Check if any grouped key spans across the boundary into the last row
  const hasGroupedInLastRow = keyboard.keys.some(
    (k) =>
      k.contains.length > 0 &&
      (k.id >= lastRowStartId || k.contains.some((c) => c >= lastRowStartId)),
  );
  if (hasGroupedInLastRow) {
    return {
      keyboard,
      error: "Ungroup the grouped keys in the last row before removing it.",
    };
  }

  return {
    keyboard: {
      ...keyboard,
      overlay: { ...keyboard.overlay, rows: keyboard.overlay.rows - 1 },
      keys: keyboard.keys.filter((k) => k.id < lastRowStartId),
    },
  };
}

export function addKeyboardColumn(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): { keyboard: KeyboardPageModel; error?: string } {
  if (capability.autoLayout !== 2 || keyboard.overlay.columns >= capability.maxColumns) {
    return { keyboard };
  }
  const oldCols = keyboard.overlay.columns;
  const newCols = oldCols + 1;
  const rows = keyboard.overlay.rows;

  const remapId = (id: number): number => {
    const { row, col } = keyIdToRowCol(id, oldCols);
    return row * newCols + col + 1;
  };

  const remappedKeys = keyboard.keys.map((k) => ({
    ...k,
    id: remapId(k.id),
    contains: k.contains.map(remapId),
  }));

  for (let r = 0; r < rows; r += 1) {
    const newId = r * newCols + newCols;
    remappedKeys.push(createDefaultKey(newId, capability));
  }

  return {
    keyboard: {
      ...keyboard,
      overlay: { ...keyboard.overlay, columns: newCols },
      keys: remappedKeys.sort((a, b) => a.id - b.id),
    },
  };
}

export function removeKeyboardColumn(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): { keyboard: KeyboardPageModel; error?: string } {
  if (capability.autoLayout !== 2 || keyboard.overlay.columns <= 1) {
    return { keyboard };
  }
  const oldCols = keyboard.overlay.columns;
  const newCols = oldCols - 1;

  const inLastCol = (id: number): boolean => keyIdToRowCol(id, oldCols).col === oldCols - 1;
  const hasGroupedInLastCol = keyboard.keys.some(
    (k) => k.contains.length > 0 && (inLastCol(k.id) || k.contains.some(inLastCol)),
  );
  if (hasGroupedInLastCol) {
    return {
      keyboard,
      error: "Ungroup the grouped keys in the last column before removing it.",
    };
  }

  const remapId = (id: number): number => {
    const { row, col } = keyIdToRowCol(id, oldCols);
    return row * newCols + col + 1;
  };

  const nextKeys = keyboard.keys
    .filter((k) => !inLastCol(k.id))
    .map((k) => ({
      ...k,
      id: remapId(k.id),
      contains: k.contains.map(remapId),
    }))
    .sort((a, b) => a.id - b.id);

  return {
    keyboard: {
      ...keyboard,
      overlay: { ...keyboard.overlay, columns: newCols },
      keys: nextKeys,
    },
  };
}

// ---------------------------------------------------------------------------
// Clipboard / Paste Special, Styles, Clear & Auto-Fit Text
// ---------------------------------------------------------------------------

export function pasteKeyProperties(
  target: KeyboardKeyModel,
  source: KeyboardKeyModel,
  mode: PasteSpecialMode,
): KeyboardKeyModel {
  switch (mode) {
    case "style":
      return {
        ...target,
        styleId: source.styleId,
        appearance: { ...source.appearance },
        border: { ...source.border },
        font: { ...source.font },
        padding: { ...source.padding },
        alignment: source.alignment,
      };
    case "font":
      return { ...target, font: { ...source.font } };
    case "border":
      return { ...target, border: { ...source.border } };
    case "operation":
      return {
        ...target,
        enabled: source.enabled,
        operationId: source.operationId,
        reference1: source.reference1,
        reference2: source.reference2,
        soundFilename: source.soundFilename,
      };
    case "text":
      return {
        ...target,
        mainText: source.mainText,
        alignment: source.alignment,
        pluNumber: source.pluNumber,
        letter1: source.letter1,
        letter2: source.letter2,
      };
    case "all":
      return {
        ...target,
        styleId: source.styleId,
        enabled: source.enabled,
        operationId: source.operationId,
        reference1: source.reference1,
        reference2: source.reference2,
        mainText: source.mainText,
        alignment: source.alignment,
        pluNumber: source.pluNumber,
        letter1: source.letter1,
        letter2: source.letter2,
        font: { ...source.font },
        appearance: { ...source.appearance },
        border: { ...source.border },
        padding: { ...source.padding },
        soundFilename: source.soundFilename,
      };
  }
}

export function clearKeyStyle(
  key: KeyboardKeyModel,
  capability: KeyboardCapabilityProfile,
): KeyboardKeyModel {
  const fresh = createDefaultKey(key.id, capability);
  return {
    ...key,
    styleId: 1,
    font: fresh.font,
    appearance: fresh.appearance,
    border: fresh.border,
    padding: fresh.padding,
    alignment: 4,
  };
}

export function clearKeyOperation(key: KeyboardKeyModel): KeyboardKeyModel {
  return {
    ...key,
    operationId: 0,
    reference1: 0,
    reference2: 0,
    pluNumber: "",
  };
}

export function applyStylePreset(key: KeyboardKeyModel, preset: KeyStylePreset): KeyboardKeyModel {
  return {
    ...key,
    styleId: preset.id,
    enabled: preset.enabled ?? key.enabled,
    appearance: {
      ...key.appearance,
      colour1: preset.colour1,
      colour2: preset.colour2 ?? key.appearance.colour2,
      gradientStyle: preset.gradientStyle ?? 0,
    },
    font: {
      ...key.font,
      colour: preset.fontColour ?? key.font.colour,
      bold: preset.fontBold ?? key.font.bold,
      size: preset.fontSize ?? key.font.size,
    },
    border: {
      ...key.border,
      colour: preset.borderColour ?? key.border.colour,
    },
  };
}

export function autoFitKeyFontSize(
  text: string,
  rectWidthUnits: number,
  rectHeightUnits: number,
  isPixels: boolean,
): number {
  const clean = text.trim();
  if (!clean) {
    return 11;
  }
  const widthPx = isPixels ? rectWidthUnits : (rectWidthUnits / 100) * 3.78;
  const heightPx = isPixels ? rectHeightUnits : (rectHeightUnits / 100) * 3.78;
  const lines = clean.split(/\r?\n/);
  const longestLine = Math.max(...lines.map((l) => l.length), 1);

  const byWidth = (widthPx * 0.82) / (longestLine * 0.6);
  const byHeight = (heightPx * 0.72) / Math.max(lines.length, 1);
  const computed = Math.floor(Math.min(byWidth, byHeight));
  return Math.max(6, Math.min(28, computed));
}

// ---------------------------------------------------------------------------
// Menu System / Submenu Management
// ---------------------------------------------------------------------------

export function findNextSubMenuReference(design: KeyboardDesignModel): number {
  const used = new Set(design.keyboards.map((k) => k.reference));
  let candidate = Math.max(1, design.menuId + 1);
  while (used.has(candidate)) {
    candidate += 1;
  }
  return candidate;
}

export function createSubMenuInDesign(
  design: KeyboardDesignModel,
  name: string,
  unassigned = true,
): { design: KeyboardDesignModel; subMenu: KeyboardPageModel } {
  const capability = getKeyboardCapabilityProfile(design.capabilityId);
  const ref = findNextSubMenuReference(design);
  const subMenu = createKeyboardPage(capability, ref, name.trim() || `Submenu ${ref}`, unassigned);
  return {
    design: {
      ...design,
      keyboards: [...design.keyboards, subMenu],
      updatedAt: new Date().toISOString(),
    },
    subMenu,
  };
}

export function assignSubMenuToKey(
  design: KeyboardDesignModel,
  parentReference: number,
  keyId: number,
  subMenuReference: number,
): KeyboardDesignModel {
  const subMenu = design.keyboards.find((k) => k.reference === subMenuReference);
  if (!subMenu) {
    return design;
  }
  return {
    ...design,
    keyboards: design.keyboards.map((kb) => {
      if (kb.reference === subMenuReference) {
        return { ...kb, unassigned: false };
      }
      if (kb.reference === parentReference) {
        return {
          ...kb,
          keys: kb.keys.map((k) =>
            k.id === keyId
              ? {
                  ...k,
                  operationId: 304,
                  reference1: subMenuReference,
                  reference2: 0,
                  mainText: k.mainText || subMenu.name,
                }
              : k,
          ),
        };
      }
      return kb;
    }),
    updatedAt: new Date().toISOString(),
  };
}

export function deleteSubMenuFromDesign(
  design: KeyboardDesignModel,
  subMenuReference: number,
): KeyboardDesignModel {
  // Never delete root keyboard (index 0)
  const rootKb = design.keyboards[0];
  if (design.keyboards.length <= 1 || !rootKb || rootKb.reference === subMenuReference) {
    return design;
  }
  return {
    ...design,
    keyboards: design.keyboards
      .filter((kb) => kb.reference !== subMenuReference)
      .map((kb) => ({
        ...kb,
        keys: kb.keys.map((k) =>
          k.operationId === 304 && k.reference1 === subMenuReference ? clearKeyOperation(k) : k,
        ),
      })),
    updatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Validation (with Problem Key Reference for Flash Highlighting)
// ---------------------------------------------------------------------------

export interface KeyboardValidationIssue {
  severity: "error" | "warning";
  keyboardReference: number;
  keyId?: number;
  code: string;
  message: string;
}

export interface KeyboardReferenceContext {
  plus?: readonly Plu[];
  departments?: readonly Department[];
}

export function validateKeyboardDesign(
  design: KeyboardDesignModel,
  ctx?: KeyboardReferenceContext,
): KeyboardValidationIssue[] {
  const issues: KeyboardValidationIssue[] = [];
  const capability = getKeyboardCapabilityProfile(design.capabilityId);

  if (!design.name.trim()) {
    issues.push({
      severity: "error",
      keyboardReference: design.keyboards[0]?.reference ?? design.menuId,
      code: "BLANK_NAME",
      message: "Keyboard design name cannot be blank.",
    });
  } else if (design.name.length > 100) {
    issues.push({
      severity: "error",
      keyboardReference: design.keyboards[0]?.reference ?? design.menuId,
      code: "NAME_TOO_LONG",
      message: "Keyboard design name cannot exceed 100 characters.",
    });
  }

  if (design.menuId < 1 || design.menuId > 999999) {
    issues.push({
      severity: "error",
      keyboardReference: design.menuId,
      code: "INVALID_MENU_ID",
      message: "Menu / Keyboard reference ID must be between 1 and 999999.",
    });
  }

  const pluSet = ctx?.plus ? new Set(ctx.plus.map((p) => `${p.key.did}:${p.key.plu}`)) : null;
  const deptSet = ctx?.departments ? new Set(ctx.departments.map((d) => d.did)) : null;
  const subMenuRefs = new Set(design.keyboards.map((kb) => kb.reference));

  for (const kb of design.keyboards) {
    if (kb.keys.length === 0) {
      issues.push({
        severity: "error",
        keyboardReference: kb.reference,
        code: "NO_KEYS",
        message: `Keyboard "${kb.name}" must contain at least one key.`,
      });
      continue;
    }

    const singularSeen = new Map<number, number>();

    for (const key of kb.keys) {
      if (key.operationId === 0) {
        continue;
      }

      const op = getKeyboardOperation(key.operationId);
      if (!op) {
        issues.push({
          severity: "error",
          keyboardReference: kb.reference,
          keyId: key.id,
          code: "UNKNOWN_OPERATION",
          message: `Key #${key.id}: Unknown operation ID ${key.operationId}.`,
        });
        continue;
      }

      if (!capability.allowedOperations.includes(key.operationId)) {
        issues.push({
          severity: "warning",
          keyboardReference: kb.reference,
          keyId: key.id,
          code: "UNSUPPORTED_OPERATION",
          message: `Key #${key.id}: Operation "${op.name}" (${op.id}) is not supported by ${capability.scaleName} ${capability.variantName}.`,
        });
      }

      if (capability.singularOperations.includes(key.operationId)) {
        if (singularSeen.has(key.operationId)) {
          issues.push({
            severity: "error",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "DUPLICATE_SINGULAR",
            message: `Key #${key.id}: Singular operation "${op.name}" is already assigned to Key #${singularSeen.get(key.operationId)}.`,
          });
        } else {
          singularSeen.set(key.operationId, key.id);
        }
        if (key.contains.length > 0) {
          issues.push({
            severity: "error",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "SINGULAR_GROUPED",
            message: `Key #${key.id}: Singular operation "${op.name}" cannot be assigned to a grouped key.`,
          });
        }
      }

      if (op.minRange1 !== undefined && op.maxRange1 !== undefined) {
        if (key.reference1 < op.minRange1 || key.reference1 > op.maxRange1) {
          issues.push({
            severity: "error",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "REF1_OUT_OF_RANGE",
            message: `Key #${key.id}: ${op.reference1 ?? "Reference 1"} (${key.reference1}) must be between ${op.minRange1} and ${op.maxRange1}.`,
          });
        }
      }

      if (op.minRange2 !== undefined && op.maxRange2 !== undefined) {
        if (key.reference2 < op.minRange2 || key.reference2 > op.maxRange2) {
          issues.push({
            severity: "error",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "REF2_OUT_OF_RANGE",
            message: `Key #${key.id}: ${op.reference2 ?? "Reference 2"} (${key.reference2}) must be between ${op.minRange2} and ${op.maxRange2}.`,
          });
        }
      }

      // Cross-check live OpenScale DB references
      if (op.id === 300 && pluSet && pluSet.size > 0) {
        const composite = `${key.reference1}:${key.reference2}`;
        if (!pluSet.has(composite)) {
          issues.push({
            severity: "warning",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "MISSING_PLU",
            message: `Key #${key.id}: PLU ${key.reference1}-${key.reference2} does not exist in catalog.`,
          });
        }
      }

      if ((op.id === 301 || op.id === 316) && deptSet && deptSet.size > 0) {
        if (!deptSet.has(key.reference1)) {
          issues.push({
            severity: "warning",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "MISSING_DEPT",
            message: `Key #${key.id}: Department ${key.reference1} does not exist.`,
          });
        }
      }

      if (op.id === 304 && !subMenuRefs.has(key.reference1)) {
        issues.push({
          severity: "error",
          keyboardReference: kb.reference,
          keyId: key.id,
          code: "MISSING_SUBMENU",
          message: `Key #${key.id}: Referenced Submenu #${key.reference1} was not found.`,
        });
      }
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Convert Design Between Keyboard Profiles
// ---------------------------------------------------------------------------

export interface KeyboardConversionResult {
  design: KeyboardDesignModel;
  warnings: string[];
  mappedKeys: number;
  droppedKeys: number;
}

export function convertKeyboardDesign(
  source: KeyboardDesignModel,
  targetCapabilityId: string,
): KeyboardConversionResult {
  const targetCap = getKeyboardCapabilityProfile(targetCapabilityId);
  const warnings: string[] = [];
  let mappedKeys = 0;
  let droppedKeys = 0;

  const convertedKeyboards: KeyboardPageModel[] = source.keyboards.map((srcKb, idx) => {
    const freshKb = createKeyboardPage(targetCap, srcKb.reference, srcKb.name, srcKb.unassigned);
    if (idx > 0 && !targetCap.supportsSubMenus) {
      warnings.push(
        `Submenu "${srcKb.name}" may not be supported on ${targetCap.scaleName} ${targetCap.variantName}.`,
      );
    }

    const srcById = new Map(srcKb.keys.map((k) => [k.id, k]));
    const hasGrouped = srcKb.keys.some((k) => k.contains.length > 0);
    if (hasGrouped) {
      warnings.push(
        `Source keyboard "${srcKb.name}" contains grouped keys; converted layout may not match exactly.`,
      );
    }

    const targetIds = new Set(freshKb.keys.map((k) => k.id));
    for (const srcKey of srcKb.keys) {
      if (!targetIds.has(srcKey.id) && (srcKey.operationId !== 0 || srcKey.mainText.trim())) {
        droppedKeys += 1;
      }
    }

    const nextKeys = freshKb.keys.map((dstKey) => {
      const srcKey = srcById.get(dstKey.id);
      if (!srcKey) {
        return dstKey;
      }
      mappedKeys += 1;
      let opId = srcKey.operationId;
      let ref1 = srcKey.reference1;
      let ref2 = srcKey.reference2;
      if (opId !== 0 && !targetCap.allowedOperations.includes(opId)) {
        warnings.push(
          `Key #${dstKey.id}: Operation ${opId} is not supported on ${targetCap.variantName} and was cleared.`,
        );
        opId = 0;
        ref1 = 0;
        ref2 = 0;
      }
      return {
        ...dstKey,
        enabled: srcKey.enabled,
        operationId: opId,
        reference1: ref1,
        reference2: ref2,
        mainText: srcKey.mainText,
        alignment: srcKey.alignment,
        pluNumber: srcKey.pluNumber,
        font: { ...srcKey.font },
        appearance: { ...srcKey.appearance },
        border: { ...srcKey.border },
        padding: { ...srcKey.padding },
        soundFilename: srcKey.soundFilename,
      };
    });

    return {
      ...freshKb,
      keys: nextKeys,
    };
  });

  return {
    design: {
      ...source,
      id: `kbd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      capabilityId: targetCap.id,
      keyboardType: targetCap.keyboardType,
      keyboards: convertedKeyboards,
      updatedAt: new Date().toISOString(),
    },
    warnings,
    mappedKeys,
    droppedKeys,
  };
}

// ---------------------------------------------------------------------------
// MXBusiness KDE_Design.xsd XML Serializer & Parser (.kdd / .xml)
// ---------------------------------------------------------------------------

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXml(value: string): string {
  return value
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

/**
 * Serializes a KeyboardDesignModel into MXBusiness `KDE_Design.xsd` compatible XML.
 */
export function serializeKeyboardDesignToXml(design: KeyboardDesignModel): string {
  const capability = getKeyboardCapabilityProfile(design.capabilityId);
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="utf-8"?>');
  const dynAttr = design.dynamicKeyboardType
    ? ` dynamic_keyboard_type="${escapeXml(design.dynamicKeyboardType)}"`
    : "";
  lines.push(
    `<menu id="${design.menuId}" capability="${escapeXml(capability.capabilityFileName)}" type="${capability.keyboardType}" name="${escapeXml(design.name)}" pages="${design.pages}"${dynAttr}>`,
  );

  for (const kb of design.keyboards) {
    const menuImgAttr = kb.menuImage ? ` menu_image="${escapeXml(kb.menuImage)}"` : "";
    const mediaIdAttr = kb.mediaId ? ` media_id="${escapeXml(kb.mediaId)}"` : "";
    lines.push(
      `  <keyboard reference="${kb.reference}" name="${escapeXml(kb.name)}" unassigned="${kb.unassigned ? "true" : "false"}"${menuImgAttr}${mediaIdAttr}>`,
    );
    lines.push("    <properties>");
    lines.push(
      `      <property type="general" name="capability_id">${escapeXml(design.capabilityId)}</property>`,
    );
    lines.push("    </properties>");

    lines.push("    <overlay>");
    lines.push(
      `      <property type="background_image" name="filename">${escapeXml(kb.overlay.backgroundImage)}</property>`,
    );
    lines.push(
      `      <property type="background_image" name="layout">${kb.overlay.backgroundImageLayout}</property>`,
    );
    lines.push(`      <property type="margin" name="left">${kb.overlay.marginLeft}</property>`);
    lines.push(`      <property type="margin" name="right">${kb.overlay.marginRight}</property>`);
    lines.push(`      <property type="margin" name="top">${kb.overlay.marginTop}</property>`);
    lines.push(`      <property type="margin" name="bottom">${kb.overlay.marginBottom}</property>`);
    lines.push(`      <property type="key_layout" name="columns">${kb.overlay.columns}</property>`);
    lines.push(`      <property type="key_layout" name="rows">${kb.overlay.rows}</property>`);
    lines.push(
      `      <property type="key_layout" name="horizontal_gap">${kb.overlay.horizontalGap}</property>`,
    );
    lines.push(
      `      <property type="key_layout" name="vertical_gap">${kb.overlay.verticalGap}</property>`,
    );
    lines.push(`      <property type="key_layout" name="width">${kb.overlay.keyWidth}</property>`);
    lines.push(
      `      <property type="key_layout" name="height">${kb.overlay.keyHeight}</property>`,
    );
    lines.push("    </overlay>");

    lines.push("    <keys>");
    for (const key of kb.keys) {
      lines.push(`      <key id="${key.id}">`);
      lines.push(
        `        <property type="appearance" name="background_image">${escapeXml(key.appearance.backgroundImage)}</property>`,
      );
      lines.push(
        `        <property type="appearance" name="layout">${key.appearance.layout}</property>`,
      );
      lines.push(
        `        <property type="appearance" name="colour1">${hexToArgbInt(key.appearance.colour1)}</property>`,
      );
      lines.push(
        `        <property type="appearance" name="colour2">${hexToArgbInt(key.appearance.colour2)}</property>`,
      );
      lines.push(
        `        <property type="appearance" name="gradient_style">${key.appearance.gradientStyle}</property>`,
      );
      lines.push(
        `        <property type="behaviour" name="enabled">${key.enabled ? "true" : "false"}</property>`,
      );
      lines.push(
        `        <property type="behaviour" name="operation_id">${key.operationId}</property>`,
      );
      lines.push(
        `        <property type="behaviour" name="reference_1">${key.reference1}</property>`,
      );
      lines.push(
        `        <property type="behaviour" name="reference_2">${key.reference2}</property>`,
      );
      lines.push(
        `        <property type="border" name="colour">${hexToArgbInt(key.border.colour)}</property>`,
      );
      lines.push(
        `        <property type="border" name="thickness">${key.border.thickness}</property>`,
      );
      lines.push(`        <property type="border" name="radius">${key.border.radius}</property>`);
      lines.push(`        <property type="border" name="style">${key.border.style}</property>`);
      lines.push(
        `        <property type="font" name="name">${escapeXml(key.font.name)}</property>`,
      );
      lines.push(`        <property type="font" name="size">${key.font.size}</property>`);
      lines.push(
        `        <property type="font" name="bold">${key.font.bold ? "true" : "false"}</property>`,
      );
      lines.push(
        `        <property type="font" name="italic">${key.font.italic ? "true" : "false"}</property>`,
      );
      lines.push(
        `        <property type="font" name="underline">${key.font.underline ? "true" : "false"}</property>`,
      );
      lines.push(
        `        <property type="font" name="strikeout">${key.font.strikeout ? "true" : "false"}</property>`,
      );
      lines.push(
        `        <property type="font" name="colour">${hexToArgbInt(key.font.colour)}</property>`,
      );
      lines.push(
        `        <property type="text" name="main_text">${escapeXml(key.mainText)}</property>`,
      );
      lines.push(`        <property type="text" name="alignment">${key.alignment}</property>`);
      lines.push(
        `        <property type="text" name="plu_number">${escapeXml(key.pluNumber)}</property>`,
      );
      lines.push(
        `        <property type="text" name="letter_1">${escapeXml(key.letter1)}</property>`,
      );
      lines.push(
        `        <property type="text" name="letter_2">${escapeXml(key.letter2)}</property>`,
      );
      lines.push(`        <property type="padding" name="left">${key.padding.left}</property>`);
      lines.push(`        <property type="padding" name="top">${key.padding.top}</property>`);
      lines.push(`        <property type="padding" name="right">${key.padding.right}</property>`);
      lines.push(`        <property type="padding" name="bottom">${key.padding.bottom}</property>`);
      lines.push(
        `        <property type="sound" name="filename">${escapeXml(key.soundFilename)}</property>`,
      );
      if (key.contains.length > 0) {
        lines.push("        <contains>");
        for (const childId of key.contains) {
          lines.push(`          <key id="${childId}"/>`);
        }
        lines.push("        </contains>");
      }
      lines.push("      </key>");
    }
    lines.push("    </keys>");
    lines.push("    <thumbnail></thumbnail>");
    lines.push("  </keyboard>");
  }

  const imageEntries = Object.entries(design.images);
  if (imageEntries.length > 0) {
    lines.push("  <images>");
    for (const [filename, dataUrl] of imageEntries) {
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
      lines.push(`    <image filename="${escapeXml(filename)}">${base64}</image>`);
    }
    lines.push("  </images>");
  }

  lines.push("</menu>");
  return lines.join("\n");
}

function readXmlAttr(tag: string, attr: string): string | undefined {
  const re = new RegExp(`\\b${attr}\\s*=\\s*"([^"]*)"`, "i");
  const m = tag.match(re);
  return m?.[1] !== undefined ? unescapeXml(m[1]) : undefined;
}

function parsePropertiesMap(block: string): Map<string, string> {
  const map = new Map<string, string>();
  const propRe = /<property\b([^>]*)>([\s\S]*?)<\/property>/gi;
  let m: RegExpExecArray | null = propRe.exec(block);
  while (m !== null) {
    const attrs = m[1] ?? "";
    const type = readXmlAttr(attrs, "type") ?? "";
    const name = readXmlAttr(attrs, "name") ?? "";
    map.set(`${type}:${name}`, unescapeXml(m[2] ?? ""));
    m = propRe.exec(block);
  }
  return map;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const v = value.trim().toLowerCase();
  return v === "true" || v === "1";
}

function parseIntOr(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number.parseInt(value, 10);
  return Number.isNaN(n) ? fallback : n;
}

function parseColorOr(value: string | undefined, fallback: string): string {
  if (!value || !value.trim()) return fallback;
  if (value.trim().startsWith("#")) return value.trim().toUpperCase();
  const num = Number.parseInt(value, 10);
  return Number.isNaN(num) ? fallback : argbIntToHex(num);
}

/**
 * Parses an MXBusiness `KDE_Design.xsd` XML string into a KeyboardDesignModel.
 */
export function parseKeyboardDesignFromXml(xml: string): KeyboardDesignModel {
  const menuMatch = xml.match(/<menu\b([^>]*)>/i);
  if (!menuMatch) {
    throw new Error("Invalid MXBusiness keyboard XML: missing <menu> root element.");
  }

  const menuAttrs = menuMatch[1] ?? "";
  const menuId = parseIntOr(readXmlAttr(menuAttrs, "id"), 1);
  const capabilityFile = readXmlAttr(menuAttrs, "capability") ?? "";
  const keyboardType = parseIntOr(readXmlAttr(menuAttrs, "type"), 54);
  const name = readXmlAttr(menuAttrs, "name") ?? "Imported Keyboard";
  const pages = parseIntOr(readXmlAttr(menuAttrs, "pages"), 1);
  const dynamicKeyboardType = readXmlAttr(menuAttrs, "dynamic_keyboard_type");

  const capability = findCapabilityByTypeOrFile(keyboardType, capabilityFile);

  const keyboards: KeyboardPageModel[] = [];
  const kbRe = /<keyboard\b([^>]*)>([\s\S]*?)<\/keyboard>/gi;
  let kbMatch: RegExpExecArray | null = kbRe.exec(xml);
  while (kbMatch !== null) {
    const kbAttrs = kbMatch[1] ?? "";
    const kbBody = kbMatch[2] ?? "";

    const reference = parseIntOr(readXmlAttr(kbAttrs, "reference"), menuId);
    const kbName = readXmlAttr(kbAttrs, "name") ?? name;
    const unassigned = parseBool(readXmlAttr(kbAttrs, "unassigned"), false);
    const menuImage = readXmlAttr(kbAttrs, "menu_image");
    const mediaId = readXmlAttr(kbAttrs, "media_id");

    const overlayMatch = kbBody.match(/<overlay\b[^>]*>([\s\S]*?)<\/overlay>/i);
    const ovProps = overlayMatch?.[1]
      ? parsePropertiesMap(overlayMatch[1])
      : new Map<string, string>();
    const overlay: KeyboardOverlayModel = {
      backgroundImage: ovProps.get("background_image:filename") ?? "",
      backgroundImageLayout: parseIntOr(
        ovProps.get("background_image:layout"),
        capability.defaultOverlay.backgroundImageLayout,
      ) as KeyImageLayout,
      marginLeft: parseIntOr(ovProps.get("margin:left"), capability.defaultOverlay.marginLeft),
      marginRight: parseIntOr(ovProps.get("margin:right"), capability.defaultOverlay.marginRight),
      marginTop: parseIntOr(ovProps.get("margin:top"), capability.defaultOverlay.marginTop),
      marginBottom: parseIntOr(
        ovProps.get("margin:bottom"),
        capability.defaultOverlay.marginBottom,
      ),
      columns: parseIntOr(ovProps.get("key_layout:columns"), capability.defaultOverlay.columns),
      rows: parseIntOr(ovProps.get("key_layout:rows"), capability.defaultOverlay.rows),
      horizontalGap: parseIntOr(
        ovProps.get("key_layout:horizontal_gap"),
        capability.defaultOverlay.horizontalGap,
      ),
      verticalGap: parseIntOr(
        ovProps.get("key_layout:vertical_gap"),
        capability.defaultOverlay.verticalGap,
      ),
      keyWidth: parseIntOr(ovProps.get("key_layout:width"), capability.defaultOverlay.keyWidth),
      keyHeight: parseIntOr(ovProps.get("key_layout:height"), capability.defaultOverlay.keyHeight),
    };

    const keys: KeyboardKeyModel[] = [];
    const keysMatch = kbBody.match(/<keys\b[^>]*>([\s\S]*?)<\/keys>/i);
    const keysBody = keysMatch?.[1];
    if (keysBody !== undefined) {
      // Match outer <key id="N">...</key> without breaking on nested <contains><key id="M"/></contains>
      const keyRe = /<key\b([^>]*)>([\s\S]*?)<\/key>/gi;
      let kMatch: RegExpExecArray | null = keyRe.exec(keysBody);
      while (kMatch !== null) {
        const keyId = parseIntOr(readXmlAttr(kMatch[1] ?? "", "id"), keys.length + 1);
        const keyBody = kMatch[2] ?? "";
        const props = parsePropertiesMap(keyBody);
        const base = createDefaultKey(keyId, capability);

        const contains: number[] = [];
        const containsMatch = keyBody.match(/<contains\b[^>]*>([\s\S]*?)<\/contains>/i);
        const containsBody = containsMatch?.[1];
        if (containsBody !== undefined) {
          const childRe = /<key\b([^>]*)\/?>/gi;
          let cMatch: RegExpExecArray | null = childRe.exec(containsBody);
          while (cMatch !== null) {
            const cid = parseIntOr(readXmlAttr(cMatch[1] ?? "", "id"), -1);
            if (cid > 0) contains.push(cid);
            cMatch = childRe.exec(containsBody);
          }
        }

        keys.push({
          ...base,
          enabled: parseBool(props.get("behaviour:enabled"), base.enabled),
          operationId: parseIntOr(props.get("behaviour:operation_id"), base.operationId),
          reference1: parseIntOr(props.get("behaviour:reference_1"), base.reference1),
          reference2: parseIntOr(props.get("behaviour:reference_2"), base.reference2),
          mainText: props.get("text:main_text") ?? base.mainText,
          alignment: parseIntOr(props.get("text:alignment"), base.alignment) as KeyTextAlignment,
          pluNumber: props.get("text:plu_number") ?? base.pluNumber,
          letter1: props.get("text:letter_1") ?? base.letter1,
          letter2: props.get("text:letter_2") ?? base.letter2,
          font: {
            name: props.get("font:name") ?? base.font.name,
            size: parseIntOr(props.get("font:size"), base.font.size),
            bold: parseBool(props.get("font:bold"), base.font.bold),
            italic: parseBool(props.get("font:italic"), base.font.italic),
            underline: parseBool(props.get("font:underline"), base.font.underline),
            strikeout: parseBool(props.get("font:strikeout"), base.font.strikeout),
            colour: parseColorOr(props.get("font:colour"), base.font.colour),
          },
          appearance: {
            backgroundImage:
              props.get("appearance:background_image") ?? base.appearance.backgroundImage,
            layout: parseIntOr(
              props.get("appearance:layout"),
              base.appearance.layout,
            ) as KeyImageLayout,
            colour1: parseColorOr(props.get("appearance:colour1"), base.appearance.colour1),
            colour2: parseColorOr(props.get("appearance:colour2"), base.appearance.colour2),
            gradientStyle: parseIntOr(
              props.get("appearance:gradient_style"),
              base.appearance.gradientStyle,
            ) as KeyGradientStyle,
          },
          border: {
            colour: parseColorOr(props.get("border:colour"), base.border.colour),
            thickness: parseIntOr(props.get("border:thickness"), base.border.thickness),
            radius: parseIntOr(props.get("border:radius"), base.border.radius),
            style: parseIntOr(props.get("border:style"), base.border.style) as KeyBorderStyle,
          },
          padding: {
            left: parseIntOr(props.get("padding:left"), base.padding.left),
            top: parseIntOr(props.get("padding:top"), base.padding.top),
            right: parseIntOr(props.get("padding:right"), base.padding.right),
            bottom: parseIntOr(props.get("padding:bottom"), base.padding.bottom),
          },
          soundFilename: props.get("sound:filename") ?? base.soundFilename,
          contains,
        });

        kMatch = keyRe.exec(keysBody);
      }
    }

    keyboards.push({
      reference,
      name: kbName,
      unassigned,
      menuImage,
      mediaId,
      overlay,
      keys,
    });

    kbMatch = kbRe.exec(xml);
  }

  const images: Record<string, string> = {};
  const imgRe = /<image\b([^>]*)>([\s\S]*?)<\/image>/gi;
  let imgMatch: RegExpExecArray | null = imgRe.exec(xml);
  while (imgMatch !== null) {
    const filename = readXmlAttr(imgMatch[1] ?? "", "filename");
    const content = (imgMatch[2] ?? "").trim();
    if (filename && content) {
      const ext =
        filename.toLowerCase().endsWith(".jpg") || filename.toLowerCase().endsWith(".jpeg")
          ? "image/jpeg"
          : "image/png";
      images[filename] = content.startsWith("data:") ? content : `data:${ext};base64,${content}`;
    }
    imgMatch = imgRe.exec(xml);
  }

  if (keyboards.length === 0) {
    keyboards.push(createKeyboardPage(capability, menuId, name, false));
  }

  return {
    id: `kbd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    menuId,
    name,
    capabilityId: capability.id,
    keyboardType: capability.keyboardType,
    pages,
    dynamicKeyboardType,
    keyboards,
    images,
    updatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Visual CSS Helpers (shared by Canvas and Print Output)
// ---------------------------------------------------------------------------

export function keyBackgroundCss(appearance: KeyAppearanceModel): string {
  switch (appearance.gradientStyle) {
    case 1:
      return `linear-gradient(90deg, ${appearance.colour1}, ${appearance.colour2})`;
    case 2:
      return `linear-gradient(180deg, ${appearance.colour1}, ${appearance.colour2})`;
    case 3:
      return `linear-gradient(135deg, ${appearance.colour1}, ${appearance.colour2})`;
    case 4:
      return `linear-gradient(225deg, ${appearance.colour1}, ${appearance.colour2})`;
    case 5:
      return `radial-gradient(circle, ${appearance.colour1}, ${appearance.colour2})`;
    default:
      return appearance.colour1;
  }
}

export function keyBorderStyleCss(style: KeyBorderStyle): string {
  switch (style) {
    case 0:
      return "none";
    case 2:
      return "dashed";
    case 3:
    case 4:
      return "dotted";
    default:
      return "solid";
  }
}

export function keyAlignmentFlexCss(alignment: KeyTextAlignment): {
  justifyContent: string;
  alignItems: string;
  textAlign: "left" | "center" | "right";
} {
  const row = Math.floor(alignment / 3);
  const col = alignment % 3;
  const alignItems = row === 0 ? "flex-start" : row === 2 ? "flex-end" : "center";
  const justifyContent = col === 0 ? "flex-start" : col === 2 ? "flex-end" : "center";
  const textAlign = col === 0 ? "left" : col === 2 ? "right" : "center";
  return { justifyContent, alignItems, textAlign };
}

// ---------------------------------------------------------------------------
// Print Design HTML Generator (1:1 mm physical overlay + Cutting Guides)
// ---------------------------------------------------------------------------

export interface KeyboardPrintOptions {
  orientation: "portrait" | "landscape";
  /** Calibrated print width in mm (defaults to physical capability width). */
  widthMm: number;
  printCuttingGuides: boolean;
  showDecorations: boolean;
}

export function getNaturalOverlayWidthMm(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): number {
  const bounds = getOverlayCanvasBounds(keyboard, capability);
  if (capability.pixels) {
    // 96 DPI approx conversion for touch screen preview printouts
    return Math.round((bounds.width / 96) * 25.4 * 10) / 10;
  }
  return Math.round((bounds.width / 100) * 10) / 10;
}

export function renderKeyboardPrintHtml(
  design: KeyboardDesignModel,
  keyboard: KeyboardPageModel,
  options: KeyboardPrintOptions,
): string {
  const capability = getKeyboardCapabilityProfile(design.capabilityId);
  const bounds = getOverlayCanvasBounds(keyboard, capability);
  const rects = computeKeyRects(keyboard, capability);
  const keyMap = new Map(keyboard.keys.map((k) => [k.id, k]));

  const scaleToMm = options.widthMm / bounds.width;
  const heightMm = bounds.height * scaleToMm;

  const outlineSvgPoints = capability.outlinePoints
    .map((p) => `${(p.x * scaleToMm).toFixed(2)},${(p.y * scaleToMm).toFixed(2)}`)
    .join(" ");

  const keysHtml = rects
    .map((r) => {
      const k = keyMap.get(r.keyId);
      if (!k) return "";
      const leftMm = (r.x * scaleToMm).toFixed(2);
      const topMm = (r.y * scaleToMm).toFixed(2);
      const wMm = (r.width * scaleToMm).toFixed(2);
      const hMm = (r.height * scaleToMm).toFixed(2);
      const align = keyAlignmentFlexCss(k.alignment);
      const borderWidthMm = Math.max(0.15, k.border.thickness * scaleToMm).toFixed(2);
      const radiusMm = (k.border.radius * scaleToMm).toFixed(2);
      const bgCss = keyBackgroundCss(k.appearance);
      const borderStyle = keyBorderStyleCss(k.border.style);
      const imgUrl = k.appearance.backgroundImage
        ? (design.images[k.appearance.backgroundImage] ?? k.appearance.backgroundImage)
        : "";
      const bgImgStyle = imgUrl
        ? `background-image:url('${imgUrl}');background-size:${k.appearance.layout === 3 ? "100% 100%" : k.appearance.layout === 4 ? "contain" : "auto"};background-repeat:${k.appearance.layout === 1 ? "repeat" : "no-repeat"};background-position:center;`
        : "";
      const deco = options.showDecorations
        ? `${k.letter1 ? `<span style="position:absolute;top:0.5mm;left:0.8mm;font-size:6pt;font-weight:700;color:#333;">${escapeXml(k.letter1)}</span>` : ""}${k.letter2 ? `<span style="position:absolute;top:0.5mm;right:0.8mm;font-size:6pt;font-weight:700;color:#333;">${escapeXml(k.letter2)}</span>` : ""}${k.pluNumber ? `<span style="position:absolute;bottom:0.4mm;right:0.8mm;font-size:6pt;color:#444;">${escapeXml(k.pluNumber)}</span>` : ""}`
        : "";
      const textDecoration = [
        k.font.underline ? "underline" : "",
        k.font.strikeout ? "line-through" : "",
      ]
        .filter(Boolean)
        .join(" ");

      return `<div style="position:absolute;box-sizing:border-box;left:${leftMm}mm;top:${topMm}mm;width:${wMm}mm;height:${hMm}mm;background:${bgCss};${bgImgStyle}border:${borderWidthMm}mm ${borderStyle} ${k.border.colour};border-radius:${radiusMm}mm;display:flex;align-items:${align.alignItems};justify-content:${align.justifyContent};text-align:${align.textAlign};padding:${(k.padding.top * 0.25).toFixed(1)}mm ${(k.padding.right * 0.25).toFixed(1)}mm ${(k.padding.bottom * 0.25).toFixed(1)}mm ${(k.padding.left * 0.25).toFixed(1)}mm;overflow:hidden;opacity:${k.enabled ? "1" : "0.65"};">${deco}<span style="font-family:'${escapeXml(k.font.name)}',sans-serif;font-size:${k.font.size}pt;font-weight:${k.font.bold ? "700" : "400"};font-style:${k.font.italic ? "italic" : "normal"};text-decoration:${textDecoration || "none"};color:${k.font.colour};line-height:1.15;word-break:break-word;">${escapeXml(k.mainText)}</span></div>`;
    })
    .join("\n");

  const cuttingGuidesSvg = options.printCuttingGuides
    ? `<svg style="position:absolute;left:-5mm;top:-5mm;width:${(options.widthMm + 10).toFixed(2)}mm;height:${(heightMm + 10).toFixed(2)}mm;pointer-events:none;" viewBox="-5 -5 ${(options.widthMm + 10).toFixed(2)} ${(heightMm + 10).toFixed(2)}">
      <polygon points="${outlineSvgPoints}" fill="none" stroke="#000" stroke-width="0.35" stroke-dasharray="2,1.5"/>
      <line x1="-4" y1="0" x2="-1" y2="0" stroke="#000" stroke-width="0.25"/>
      <line x1="0" y1="-4" x2="0" y2="-1" stroke="#000" stroke-width="0.25"/>
      <line x1="${(options.widthMm + 1).toFixed(2)}" y1="0" x2="${(options.widthMm + 4).toFixed(2)}" y2="0" stroke="#000" stroke-width="0.25"/>
      <line x1="${options.widthMm.toFixed(2)}" y1="-4" x2="${options.widthMm.toFixed(2)}" y2="-1" stroke="#000" stroke-width="0.25"/>
      <line x1="-4" y1="${heightMm.toFixed(2)}" x2="-1" y2="${heightMm.toFixed(2)}" stroke="#000" stroke-width="0.25"/>
      <line x1="0" y1="${(heightMm + 1).toFixed(2)}" x2="0" y2="${(heightMm + 4).toFixed(2)}" stroke="#000" stroke-width="0.25"/>
      <line x1="${(options.widthMm + 1).toFixed(2)}" y1="${heightMm.toFixed(2)}" x2="${(options.widthMm + 4).toFixed(2)}" y2="${heightMm.toFixed(2)}" stroke="#000" stroke-width="0.25"/>
      <line x1="${options.widthMm.toFixed(2)}" y1="${(heightMm + 1).toFixed(2)}" x2="${options.widthMm.toFixed(2)}" y2="${(heightMm + 4).toFixed(2)}" stroke="#000" stroke-width="0.25"/>
    </svg>`
    : "";

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<title>${escapeXml(design.name)} — ${escapeXml(keyboard.name)}</title>
<style>
  @page { size: A4 ${options.orientation}; margin: 10mm; }
  body { margin: 0; padding: 8mm; font-family: Arial, sans-serif; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .header { font-size: 9pt; color: #555; margin-bottom: 6mm; display: flex; justify-content: space-between; }
  .sheet { position: relative; width: ${options.widthMm.toFixed(2)}mm; height: ${heightMm.toFixed(2)}mm; margin: 4mm auto; }
</style>
</head>
<body>
  <div class="header">
    <span><strong>${escapeXml(design.name)}</strong> — ${escapeXml(keyboard.name)} (Ref #${keyboard.reference})</span>
    <span>${escapeXml(capability.scaleName)} ${escapeXml(capability.variantName)} | ${options.widthMm.toFixed(1)} × ${heightMm.toFixed(1)} mm</span>
  </div>
  <div class="sheet">
    ${cuttingGuidesSvg}
    ${keysHtml}
  </div>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Scale Deployment Helpers (XS CMD 68 + XTi DKYB:WRITE + Target Resolution)
// ---------------------------------------------------------------------------

/**
 * Converts a `KeyboardDesignModel` into a wire-ready `KeyboardDeployPayload`
 * for both Avery Berkel XS (`CMD_KEY_PROGRAM`, key-by-key) and XTi (`DKYB:WRITE`, XML).
 *
 * Only non-absorbed (visible) keys are emitted. When `includeUnassigned` is true
 * (default), unassigned keys are also sent with `operation_id = 0` so previously
 * programmed slots on the scale are cleanly cleared.
 */
export function buildKeyboardDeployPayload(
  design: KeyboardDesignModel,
  options?: { includeUnassigned?: boolean },
): KeyboardDeployPayload {
  const includeUnassigned = options?.includeUnassigned ?? true;
  const capability = getKeyboardCapabilityProfile(design.capabilityId);
  const kty = capability.keyboardType;
  const keys: KeyboardKeyProgram[] = [];

  for (const kb of design.keyboards) {
    const keyboardId = kb.reference || design.menuId || 1;
    const absorbedIds = new Set(kb.keys.flatMap((key) => key.contains));
    for (const k of kb.keys) {
      if (absorbedIds.has(k.id)) continue;
      if (!includeUnassigned && k.operationId === 0) continue;

      const op = k.operationId > 0 ? getKeyboardOperation(k.operationId) : undefined;
      keys.push({
        keyboard_id: keyboardId,
        keyboard_type: kty,
        key_position: k.id,
        operation_id: k.operationId,
        xs_scale_code: op?.xsScaleCode ?? null,
        reference1: k.reference1 ?? 0,
        reference2: k.reference2 ?? 0,
        active: k.enabled && k.operationId > 0,
      });
    }
  }

  return {
    design_id: design.id,
    design_name: design.name,
    menu_id: design.menuId || 1,
    keyboard_type: kty,
    keys,
    xml: serializeKeyboardDesignToXml(design),
  };
}

/**
 * Filters a list of registered scales according to a `KeyboardDeployTarget`
 * (`branch`, `department`, `branch_department`, or `individual`).
 * Mirrors `OpenScaleApp::resolve_keyboard_target_scales` on the Rust backend.
 */
export function filterScalesForKeyboardTarget(
  scales: readonly Scale[],
  target: KeyboardDeployTarget,
): Scale[] {
  switch (target.mode) {
    case "branch":
      return scales.filter((s) => s.branch_id === target.branch_id);
    case "department":
      return scales.filter((s) => s.department_id === target.department_id);
    case "branch_department":
      return scales.filter(
        (s) => s.branch_id === target.branch_id && s.department_id === target.department_id,
      );
    case "individual": {
      const seen = new Set<string>();
      const byId = new Map(scales.map((s) => [s.id, s]));
      const out: Scale[] = [];
      for (const id of target.scale_ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const found = byId.get(id);
        if (found) out.push(found);
      }
      return out;
    }
  }
}

export interface OperatorKeyAssignmentInput {
  operatorId: number;
  keyboardType: number;
  keyPosition: number;
  label?: string;
}

export interface ApplyOperatorKeysResult {
  design: KeyboardDesignModel;
  appliedCount: number;
  skippedCount: number;
}

/**
 * Applies operator key assignments (Operation 302) onto a saved `KeyboardDesignModel`'s
 * primary keyboard when `assignment.keyboardType` matches the design's `keyboardType`.
 */
export function applyOperatorKeysToDesign(
  design: KeyboardDesignModel,
  assignments: readonly OperatorKeyAssignmentInput[],
): ApplyOperatorKeysResult {
  const capability = getKeyboardCapabilityProfile(design.capabilityId);
  const designKty = design.keyboardType || capability.keyboardType;
  const primary = design.keyboards[0];
  if (!primary) {
    return { design, appliedCount: 0, skippedCount: assignments.length };
  }

  const absorbedIds = new Set(primary.keys.flatMap((k) => k.contains));
  const byPos = new Map<number, OperatorKeyAssignmentInput>();
  let skippedCount = 0;

  for (const a of assignments) {
    if (a.keyboardType !== designKty) {
      skippedCount += 1;
      continue;
    }
    if (absorbedIds.has(a.keyPosition)) {
      skippedCount += 1;
      continue;
    }
    byPos.set(a.keyPosition, a);
  }

  if (byPos.size === 0) {
    return { design, appliedCount: 0, skippedCount };
  }

  let appliedCount = 0;
  const matchedPositions = new Set<number>();
  const nextKeys = primary.keys.map((k) => {
    const a = byPos.get(k.id);
    if (!a) return k;
    matchedPositions.add(k.id);
    appliedCount += 1;
    const label = a.label?.trim() || `Op. ${a.operatorId}`;
    return {
      ...k,
      operationId: 302,
      reference1: a.operatorId,
      reference2: 0,
      mainText: label,
      enabled: true,
    };
  });

  skippedCount += byPos.size - matchedPositions.size;

  const nextDesign: KeyboardDesignModel = {
    ...design,
    updatedAt: new Date().toISOString(),
    keyboards: [{ ...primary, keys: nextKeys }, ...design.keyboards.slice(1)],
  };

  return { design: nextDesign, appliedCount, skippedCount };
}
