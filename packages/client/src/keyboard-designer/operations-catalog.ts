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
