import type {
  KeyBorderStyle,
  KeyGradientStyle,
  KeyImageLayout,
  KeyTextAlignment,
} from "./operations-catalog.js";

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
  /** Optional branch scope (`null` / `undefined` = global store template). */
  branchId?: string | null;
  /** Optional source scale ID when imported from a scale. */
  sourceScaleId?: string | null;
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
