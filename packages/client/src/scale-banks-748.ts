export interface ScaleSettings748 {
  version: string;
  bank1: string;
  bank2: string;
  bank3: string;
  bank4: string;
}

export type BankNumber = 1 | 2 | 3 | 4;
export type BankCategory = "metrology" | "printing" | "region" | "operation" | "system";
export type BankRiskLevel = "normal" | "caution" | "calibration";

export interface BankOption {
  value: string;
  label: string;
}

export interface BankFieldSpec {
  id: string;
  code: string;
  label: string;
  description: string;
  bank: BankNumber;
  /** 1-based start digit within the 16-digit bank string (1..16). */
  startDigit: number;
  /** Number of digits occupied by this parameter (1 or 2). */
  length: 1 | 2;
  category: BankCategory;
  risk: BankRiskLevel;
  verified: boolean;
  options?: readonly BankOption[];
}

export const BANK_CATEGORIES: ReadonlyArray<{ id: BankCategory; label: string }> = [
  { id: "metrology", label: "Balanza y Capacidad" },
  { id: "printing", label: "Impresión y Etiquetas" },
  { id: "region", label: "Moneda, Idioma y Región" },
  { id: "operation", label: "Operación y Teclado" },
  { id: "system", label: "Sistema y Periféricos" },
];

/**
 * Structured map of Avery Berkel XS / M-Series `#748 Scale Settings` (4 banks × 16 digits).
 * Derived from MXBusiness `XS Series_8.0.0.0.xml` (`SS` table) and verified digit-by-digit
 * against live XS200 (`APP v4.1.7.0 / PROTOCOL 8000`,
 * `0001,8610011020214130,0020020110111000,0110110100111000,0100130010003200`).
 * Every position across all 4 banks is covered so the user can inspect and edit any digit/pair
 * safely while preserving untouched positions.
 */
export const BANK_748_FIELDS: readonly BankFieldSpec[] = [
  // --- BANK 1 (16 digits) ---
  {
    id: "b1_capf",
    code: "CAPF",
    label: "Marcador capacidad",
    description:
      "La capacidad de la célula de carga de la balanza. (Banco 1, dígito 1 (solo lectura en MXBusiness)).",
    bank: 1,
    startDigit: 1,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Definido por el usuario" },
      { value: "1", label: "1 — 25Lb X 1/8" },
      { value: "2", label: "2 — 30lb x 0.01" },
      { value: "3", label: "3 — 50lb x 0.01" },
      { value: "4", label: "4 — 6Kg X 1G" },
      { value: "5", label: "5 — 6Kg X 2G" },
      { value: "6", label: "6 — 6Kg Prom" },
      { value: "7", label: "7 — 12Kg X 2G" },
      { value: "8", label: "8 — 15Kg X 5G" },
      { value: "9", label: "9 — 15Kg Prom" },
      { value: "A", label: "A — 25Kg X 5G" },
      { value: "B", label: "B — 30Kg X 5G" },
      { value: "C", label: "C — 30Kg Prom" },
      { value: "D", label: "D — 30Lb/15Kg" },
      { value: "E", label: "E — 60Kg X 20G" },
      { value: "F", label: "F — 150Kg X 50G" },
      { value: "G", label: "G — 300Kg X 100G" },
      { value: "H", label: "H — 6Kg X 1G Baj" },
      { value: "I", label: "I — 6Kg X 2G Baj" },
      { value: "J", label: "J — 6Kg Prom baj" },
      { value: "K", label: "K — 12Kg X 2G Baj" },
      { value: "L", label: "L — 15Kg X 5G Baj" },
      { value: "M", label: "M — 15Kg Prom baj" },
      { value: "N", label: "N — 25Kg X 5G Baj" },
      { value: "O", label: "O — 30Kg X 5G Baj" },
      { value: "P", label: "P — 30Kg Prom baj" },
      { value: "Q", label: "Q — 60Kg X 20G Baj" },
      { value: "R", label: "R — 150Kg X 50 Baj" },
      { value: "S", label: "S — 300Kg Baj" },
      { value: "T", label: "T — 60Kg X 10G Baj" },
    ],
  },
  {
    id: "b1_ts",
    code: "TS",
    label: "Sistema de tara",
    description:
      "Marcador que describe el comportamiento de las taras en una báscula. (Banco 1, dígito 2 (solo lectura en MXBusiness)).",
    bank: 1,
    startDigit: 2,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Gratis" },
      { value: "1", label: "1 — Libre, graduado" },
      { value: "2", label: "2 — Libre, acumulado, graduado" },
      { value: "3", label: "3 — Libre, acumulado, graduado, proporcional" },
      { value: "4", label: "4 — Libre, almacenado" },
      { value: "5", label: "5 — Libre, graduado, almacenado" },
      { value: "6", label: "6 — Libre, graduado, acumulado, almacenado" },
      { value: "7", label: "7 — Libre, graduado, acumulado, proporcional, almacenado" },
    ],
  },
  {
    id: "b1_td",
    code: "TD",
    label: "Visualizar Tara",
    description:
      "Marcador que indica el formato de visualización de tara en una báscula. (Banco 1, dígito 3 (solo lectura en MXBusiness)).",
    bank: 1,
    startDigit: 3,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Visualización sin tara" },
      { value: "1", label: "1 — Visualización de peso negativo" },
      { value: "2", label: "2 — Visualización sólo de tara separada" },
      { value: "3", label: "3 — Tara y peso en negativo por separado" },
    ],
  },
  {
    id: "b1_mwc",
    code: "MWC",
    label: "Cambio de peso mínimo",
    description:
      "Un indicador que describe el cambio de peso mínimo antes de que la balanza registre un cambio de peso. (Banco 1, dígito 4).",
    bank: 1,
    startDigit: 4,
    length: 1,
    category: "metrology",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — División por 1 de cambio de peso mínimo" },
      { value: "1", label: "1 — División por 4 de cambio de peso mínimo" },
      { value: "2", label: "2 — División por 10 de cambio de peso mínimo" },
      { value: "3", label: "3 — División por 20 de cambio de peso mínimo" },
      { value: "4", label: "4 — Mín. Retorno de peso de báscula a valor menor que el mínimo" },
    ],
  },
  {
    id: "b1_bbz",
    code: "BBZ",
    label: "Pitido por debajo de cero",
    description:
      "Un indicador que describe si la balanza debe emitir un pitido cuando el peso esté por debajo de cero; por ejemplo, si se ha extraído el platillo de peso mientras la balanza está encendida. (Banco 1, dígito 5).",
    bank: 1,
    startDigit: 5,
    length: 1,
    category: "metrology",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Sin pitido por debajo de cero" },
      { value: "1", label: "1 — Pitido por debajo de cero" },
    ],
  },
  {
    id: "b1_net",
    code: "NET",
    label: "Asignación de tiempo para la introducción numérica",
    description:
      "Un indicador que describe si la pantalla de la balanza debe pasar a tiempo de espera cuando la unidad prevé una entrada de datos numéricos, pero el operador no efectúa ninguna entrada. \\ (Banco 1, dígito 6).",
    bank: 1,
    startDigit: 6,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Tiempo límite para no suprimir la indicación automática numérica" },
      { value: "1", label: "1 — Tiempo límite para suprimir la indicación automática numérica" },
    ],
  },
  {
    id: "b1_par",
    code: "PAR",
    label: "Acceso automático PLU",
    description:
      "Un indicador que describe el intervalo de tiempo tras el cual la balanza solicita automáticamente al PLU introducido por el operador. Esta configuración solo entrará en efecto si el operador no pulsa la tecla INTRO, ya que esta acción normalmente hace aparecer al PLU. (Banco 1, dígito 7).",
    bank: 1,
    startDigit: 7,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — 0.6 Seg" },
      { value: "2", label: "2 — 1,0 Seg" },
      { value: "3", label: "3 — 0,3 Seg" },
      { value: "4", label: "4 — 0,4 Seg" },
      { value: "5", label: "5 — 0,5 Seg" },
      { value: "6", label: "6 — 2,0 Seg" },
      { value: "7", label: "7 — 3,0 Seg" },
      { value: "8", label: "8 — 4,0 Seg" },
      { value: "9", label: "9 — 5,0 Seg" },
    ],
  },
  {
    id: "b1_rtp",
    code: "RTP",
    label: "Impresión de impuesto en recibo",
    description:
      "Un indicador que determina cómo se debe imprimir la información de impuestos en el recibo. (Banco 1, dígito 8).",
    bank: 1,
    startDigit: 8,
    length: 1,
    category: "printing",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Ninguno" },
      { value: "1", label: "1 — Impuestos totales" },
      { value: "2", label: "2 — Impuestos individualizados" },
    ],
  },
  {
    id: "b1_wft",
    code: "WFT",
    label: "Tipo de filtro para peso",
    description:
      "Marcador que indica qué cantidad de filtro se aplicará a la lectura del peso antes de que éste se presente a la vista del operador de la báscula o el cliente. (Banco 1, dígito 9 (solo lectura en MXBusiness)).",
    bank: 1,
    startDigit: 9,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Tiempo de estabilización 0,2 segundos (71.2 Hz)" },
      { value: "1", label: "1 — Tiempo de estabilización 0,5 segundos (71.2 Hz)" },
      { value: "2", label: "2 — Tiempo de estabilización 1,0 segundos (71.2 Hz)" },
      { value: "3", label: "3 — Tiempo de estabilización 1,9 segundos (71.2 Hz)" },
      { value: "4", label: "4 — Tiempo de estabilización 0,2 segundos (81,2 Hz)" },
      { value: "5", label: "5 — Tiempo de estabilización 0,5 segundos (81,2 Hz)" },
      { value: "6", label: "6 — Tiempo de estabilización 1,0 segundos (81,2 Hz)" },
      { value: "7", label: "7 — Tiempo de estabilización 1,9 segundos (81,2 Hz)" },
    ],
  },
  {
    id: "b1_pbsc",
    code: "PBSC",
    label: "Control de balanza con base al precio",
    description:
      "Un parámetro que controla el tamaño de la unidad en el que ya se ha fijado el precio de venta para los artículos pesados. (Banco 1, dígito 10).",
    bank: 1,
    startDigit: 10,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Base de precio individual Lb o Kg" },
      { value: "1", label: "1 — Base de precio individual cuarto de Lb o 100G" },
      { value: "2", label: "2 — Base de precio dual Lb o Kg" },
      { value: "3", label: "3 — Base de precio dual cuarto de Lb o 100G" },
    ],
  },
  {
    id: "b1_pm",
    code: "PM",
    label: "Modo de la impresora",
    description:
      "Un indicador que determina si la impresora debe funcionar en modo de recibo y/o etiqueta. (Banco 1, dígito 11).",
    bank: 1,
    startDigit: 11,
    length: 1,
    category: "printing",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Sin impresora ajustada" },
      { value: "1", label: "1 — Impresora sólo de recibos" },
      { value: "2", label: "2 — Impresora sólo de etiquetas" },
      { value: "3", label: "3 — Impresora de etiquetas y recibos" },
    ],
  },
  {
    id: "b1_dsm",
    code: "DSM",
    label: "Modo predefinido de ventas",
    description: "El modo de venta predeterminado de la balanza. (Banco 1, dígito 12).",
    bank: 1,
    startDigit: 12,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Modo de precio manual, pesaje" },
      { value: "1", label: "1 — Modo PLU, pesaje" },
      { value: "2", label: "2 — Modo de precio manual, sin pesaje" },
      { value: "3", label: "3 — Modo PLU, sin pesaje" },
    ],
  },
  {
    id: "b1_afm",
    code: "AFM",
    label: "Modo de función de suma",
    description:
      "Indicador que describe el comportamiento de la función de suma en la balanza. (Banco 1, dígito 13).",
    bank: 1,
    startDigit: 13,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Imprimir etiqueta A por transacción + etiqueta total A" },
      { value: "2", label: "2 — Imprimir sólo la etiqueta total A" },
      { value: "3", label: "3 — Imprimir sólo el recibo final A" },
      { value: "4", label: "4 — Imprimir etiqueta A por transacción + recibo final A" },
    ],
  },
  {
    id: "b1_dtf",
    code: "DTF",
    label: "Formato de fecha",
    description:
      "Controla la forma en que se imprimen las fechas. Por ejemplo, 13 de diciembre de 1996 se imprime 13 DIC 96 utilizando el formato alfabético, o 13/12/96 utilizando el formato numérico. Banco 1 Dígito, 14 (Banco 1, dígito 14).",
    bank: 1,
    startDigit: 14,
    length: 1,
    category: "printing",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Alfa con separador &apos;-&apos;" },
      { value: "1", label: "1 — Numérico con separador &apos;-&apos;" },
      { value: "2", label: "2 — Alfa con separador &apos;.&apos;" },
      { value: "3", label: "3 — Numérico con separador &apos;.&apos;" },
    ],
  },
  {
    id: "b1_dor",
    code: "DOR",
    label: "Fecha de pedido",
    description: "la impresión del orden de la fecha. (Banco 1, dígito 15).",
    bank: 1,
    startDigit: 15,
    length: 1,
    category: "printing",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Aammdd" },
      { value: "3", label: "3 — Mmddaa" },
      { value: "5", label: "5 — Ddmmaa" },
      { value: "6", label: "6 — aaaammdd" },
      { value: "B", label: "B — Ddmmaaaa" },
      { value: "C", label: "C — Mmddaaaa" },
    ],
  },
  {
    id: "b1_mtsn",
    code: "MTSN",
    label: "Número máximo de secuencia de transacción",
    description:
      "El número de secuencia de la transacción se utiliza en el modo de recibo para crear un ID de recibo único. Este parámetro especifica su valor máximo. (Banco 1, dígito 16).",
    bank: 1,
    startDigit: 16,
    length: 1,
    category: "printing",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — 999999" },
      { value: "1", label: "1 — 99999" },
      { value: "2", label: "2 — 9999" },
      { value: "3", label: "3 — 999" },
      { value: "4", label: "4 — 99" },
      { value: "5", label: "5 — 9" },
    ],
  },
  // --- BANK 2 (16 digits) ---
  {
    id: "b2_pfpf",
    code: "PFPF",
    label: "Formato de impresión de campos de precio",
    description:
      "Parámetro que determina el formato de impresión de los campos de precio total y unitario. (Banco 2, dígito 1 (solo lectura en MXBusiness)).",
    bank: 2,
    startDigit: 1,
    length: 1,
    category: "printing",
    risk: "caution",
    verified: true,
    options: [
      {
        value: "0",
        label:
          "0 — Precio unitario de 6 dígitos, precio total de 6 dígitos, sin ceros a la izquierda",
      },
      {
        value: "1",
        label:
          "1 — Precio unitario de 6 dígitos, precio total de 6 dígitos, con ceros a la izquierda",
      },
      {
        value: "2",
        label:
          "2 — Precio unitario de 5 dígitos, precio total de 6 dígitos, sin ceros a la izquierda",
      },
      {
        value: "3",
        label:
          "3 — Precio unitario de 8 dígitos, precio total de 8 dígitos, sin ceros a la izquierda",
      },
    ],
  },
  {
    id: "b2_tlpr",
    code: "TLPR",
    label: "Redondeo del precio en línea de transacción",
    description:
      "El redondeo del precio total para cada línea de transacción del recibo. (Banco 2, dígito 2 (solo lectura en MXBusiness)).",
    bank: 2,
    startDigit: 2,
    length: 1,
    category: "region",
    risk: "caution",
    verified: true,
    options: [
      { value: "0", label: "0 — Totales/Redondeo de transacción a 1" },
      { value: "1", label: "1 — Totales/Redondeo de transacción a 5" },
      { value: "2", label: "2 — Totales/Redondeo de transacción a 10" },
      { value: "3", label: "3 — Totales/Redondeo de transacción a 25" },
      { value: "4", label: "4 — Totales/Redondeo de transacción a 50" },
      { value: "5", label: "5 — Totales/Transacción - Redondear a 100" },
    ],
  },
  {
    id: "b2_dppf",
    code: "DPPF",
    label: "Formato de impresión de decimales",
    description:
      "Parámetro que determina la cantidad de lugares decimales utilizados para imprimir campos de precios unitario y de totales. (Banco 2, dígito 3 (solo lectura en MXBusiness)).",
    bank: 2,
    startDigit: 3,
    length: 1,
    category: "region",
    risk: "caution",
    verified: true,
    options: [
      { value: "0", label: "0 — 0 decimales" },
      { value: "1", label: "1 — 1 decimal" },
      { value: "2", label: "2 — 2 decimales" },
      { value: "3", label: "3 — 3 decimales" },
      { value: "4", label: "4 — Sin espacios para decimales en el precio unitario, 1 en total" },
      { value: "5", label: "5 — Separadores de miles" },
    ],
  },
  {
    id: "b2_dpsy",
    code: "DPSY",
    label: "Símbolo del punto decimal",
    description:
      "Marcador que indica la representación de punto decimal que se va a utilizar en la impresión. (Banco 2, dígito 4 (solo lectura en MXBusiness)).",
    bank: 2,
    startDigit: 4,
    length: 1,
    category: "region",
    risk: "caution",
    verified: true,
    options: [
      { value: "0", label: "0 — Punto" },
      { value: "1", label: "1 — Coma" },
      { value: "2", label: "2 — Coma invertida árabe" },
    ],
  },
  {
    id: "b2_csy",
    code: "CSY",
    label: "ID del símbolo de divisa",
    description:
      "Referencia (ID de símbolo de moneda) a la cadena de texto que se imprime junto a los importes. (Banco 2, dígitos 5–6 (solo lectura en MXBusiness)).",
    bank: 2,
    startDigit: 5,
    length: 2,
    category: "region",
    risk: "caution",
    verified: true,
    options: [
      { value: "00", label: "00 — Definido por el usuario" },
      { value: "01", label: "01 — Libra esterlina Reino Unido £" },
      { value: "02", label: "02 — Dólar $" },
      { value: "03", label: "03 — Rand sudafricano R" },
      { value: "04", label: "04 — Franco F" },
      { value: "05", label: "05 — Corona Kr" },
      { value: "06", label: "06 — Marco alemán Dm" },
      { value: "07", label: "07 — Chelín austríaco S" },
      { value: "08", label: "08 — Franco suizo Fr" },
      { value: "09", label: "09 — Florín holandés F" },
      { value: "10", label: "10 — Lira Italiana L" },
      { value: "11", label: "11 — Pesos colombiano o Pulas de Botswana P" },
      { value: "12", label: "12 — Lilangeni Swazilandia E" },
      { value: "13", label: "13 — Kina Papua Nueva Guinea K" },
      { value: "14", label: "14 — Loti Lesotho M" },
      { value: "15", label: "15 — Dalasi gambiano D" },
      { value: "16", label: "16 — Ringgits malayos Rm" },
      { value: "17", label: "17 — Lempria hondureña L" },
      { value: "18", label: "18 — Dólar mexicano N$" },
      { value: "19", label: "19 — Escudo portugués Esc" },
      { value: "20", label: "20 — Peseta española Pta" },
      { value: "21", label: "21 — Rupia indonesia Rp" },
      { value: "22", label: "22 — Marco finlandés Mk" },
      { value: "23", label: "23 — Dracma griega" },
      { value: "24", label: "24 — Rial saudí Sr" },
      { value: "25", label: "25 — Zloty polaco" },
      { value: "26", label: "26 — Kopruny Checo" },
      { value: "27", label: "27 — Corona eslovaca Sk" },
      { value: "28", label: "28 — Corona danesa Kr" },
      { value: "29", label: "29 — Dirham de Emiratos Árabes Unidos Dhs" },
      { value: "30", label: "30 — Won coreano" },
      { value: "31", label: "31 — Baht tailandés Bt" },
      { value: "32", label: "32 — Peseta española Pts" },
      { value: "33", label: "33 — Krooni Estonia Eek" },
      { value: "34", label: "34 — Lita lituana Lt" },
      { value: "35", label: "35 — Símbolo del euro €" },
      { value: "36", label: "36 — Euro sin símbolo" },
      { value: "37", label: "37 — Real brasileño R$" },
      { value: "38", label: "38 — Balboa panameño B" },
      { value: "39", label: "39 — Desconocido C" },
      { value: "40", label: "40 — Quetzal guatemalteco Q" },
      { value: "41", label: "41 — Lira turca Tl" },
      { value: "42", label: "42 — Franco belga Bfr" },
      { value: "43", label: "43 — Dinar baharaniani Bd" },
      { value: "44", label: "44 — Libra egipcia Le" },
      { value: "45", label: "45 — Dinar jordano Jd" },
      { value: "46", label: "46 — Dinar kuwatí Kd" },
      { value: "47", label: "47 — Lira libanesa Ll" },
      { value: "48", label: "48 — Rial omaní Ro" },
      { value: "49", label: "49 — Rial qatarí Qr" },
      { value: "50", label: "50 — Rial saudí Sr" },
      { value: "51", label: "51 — Rial yemení Yr" },
      { value: "52", label: "52 — Forint húngaro Ft" },
      { value: "53", label: "53 — Kuna croata Kn" },
      { value: "54", label: "54 — Lira maltesa Lm" },
      { value: "55", label: "55 — Chelín keniano Ksh" },
      { value: "56", label: "56 — Nuevo leu rumano Ron" },
      { value: "57", label: "57 — Antiguo leu rumano Rol" },
      { value: "58", label: "58 — Leu rumano antiguo o nuevo Lei" },
    ],
  },
  {
    id: "b2_rtpr",
    code: "RTPR",
    label: "Redondeo del precio total del recibo",
    description:
      "El redondeo del precio total para el recibo entero. (Banco 2, dígito 7 (solo lectura en MXBusiness)).",
    bank: 2,
    startDigit: 7,
    length: 1,
    category: "region",
    risk: "caution",
    verified: true,
    options: [
      { value: "0", label: "0 — Redondear a 1" },
      { value: "1", label: "1 — Redondear a 5" },
      { value: "2", label: "2 — Redondear a 10" },
      { value: "3", label: "3 — Redondear a 25" },
      { value: "4", label: "4 — Redondear a 50" },
      { value: "5", label: "5 — Redondear a 100" },
    ],
  },
  {
    id: "b2_sdy",
    code: "SDY",
    label: "Pantalla de subtotal",
    description:
      "Un valor que determina si el subtotal debe aparecer en la pantalla de la balanza o no. (Banco 2, dígito 8).",
    bank: 2,
    startDigit: 8,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b2_sdt",
    code: "SDT",
    label: "Tiempo de muestra de subtotal",
    description:
      "La longitud de tiempo antes de que la pantalla de subtotales entre en descanso. (Banco 2, dígito 9).",
    bank: 2,
    startDigit: 9,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Tiempo límite de subtotal 1 seg" },
      { value: "1", label: "1 — Tiempo límite de subtotal 2 seg" },
      { value: "2", label: "2 — Tiempo límite de subtotal 3 seg" },
      { value: "3", label: "3 — Tiempo límite de subtotal 4 seg" },
      { value: "4", label: "4 — Tiempo límite de subtotal 5 seg" },
    ],
  },
  {
    id: "b2_phm",
    code: "PHM",
    label: "Control del cabezal de impresora",
    description:
      "Un valor que determina si se debe supervisar la resistencia al punto del cabezal de impresión y cómo hacerlo. (Banco 2, dígito 10).",
    bank: 2,
    startDigit: 10,
    length: 1,
    category: "printing",
    risk: "normal",
    verified: true,
    options: [
      {
        value: "0",
        label: "0 — Desconexión del monitor de puntos, desconexión del ahorro de puntos",
      },
      {
        value: "1",
        label:
          "1 — Activación del monitor de puntos, desactivación del ahorro de puntos, diferencia de 30 minutos",
      },
      {
        value: "2",
        label:
          "2 — Activación del monitor de puntos, desactivación del ahorro de puntos, diferencia de 4 horas",
      },
      {
        value: "3",
        label:
          "3 — Activación del monitor de puntos, activación del ahorro de puntos, diferencia de 30 minutos",
      },
      {
        value: "4",
        label:
          "4 — Activación del monitor de puntos, activación del ahorro de puntos, diferencia de 4 horas",
      },
    ],
  },
  {
    id: "b2_td1",
    code: "TD1",
    label: "Campo de impresión de fecha y hora 1",
    description:
      "Valor que determina si la hora debe imprimirse en el campo de impresión Fecha 1 o no (Banco 2, dígito 11).",
    bank: 2,
    startDigit: 11,
    length: 1,
    category: "printing",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b2_lzs",
    code: "LZS",
    label: "Supresión del cero no significativo",
    description:
      "Valor que determina si deben imprimirse los ceros al principio o no. (Banco 2, dígito 12).",
    bank: 2,
    startDigit: 12,
    length: 1,
    category: "printing",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — No suprimir los ceros a la izquierda" },
      { value: "1", label: "1 — Suprimir los ceros a la izquierda" },
    ],
  },
  {
    id: "b2_pbs",
    code: "PBS",
    label: "Cajas impresas",
    description:
      "Valor que determina si los campos de cuadros deben imprimirse en las etiquetas o no. (Banco 2, dígito 13).",
    bank: 2,
    startDigit: 13,
    length: 1,
    category: "printing",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b2_osfm",
    code: "OSFM",
    label: "Modo de función en “una fase”",
    description:
      "Un valor que determina si la balanza debe permanecer en modo de devolución/reembolso después de haber realizado una operación de devolución/reembolso. (Banco 2, dígito 14).",
    bank: 2,
    startDigit: 14,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b2_dws",
    code: "DWS",
    label: "Filtro de la ventana dinámica",
    description: "Filtro de la ventana dinámica (Banco 2, dígito 15 (solo lectura en MXBusiness)).",
    bank: 2,
    startDigit: 15,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — 1 Div" },
      { value: "2", label: "2 — 2 Divs" },
      { value: "3", label: "3 — 3 Divs" },
      { value: "4", label: "4 — 4 Divs" },
      { value: "5", label: "5 — 5 Divs" },
    ],
  },
  {
    id: "b2_d16",
    code: "B2_16",
    label: "Reservado Banco 2 (d16)",
    description: "Dígito reservado / sin uso en XS Series (Banco 2, dígito 16).",
    bank: 2,
    startDigit: 16,
    length: 1,
    category: "system",
    risk: "caution",
    verified: false,
  },
  // --- BANK 3 (16 digits) ---
  {
    id: "b3_br",
    code: "BR",
    label: "Variación de equilibrio",
    description:
      "Valor que determina si la báscula debe permitir al operador balancear/volver a cero el peso cuando el peso de la bandeja se encuentra dentro de cierto rango de la capacidad de la báscula. (Banco 3, dígito 1 (solo lectura en MXBusiness)).",
    bank: 3,
    startDigit: 1,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — 4%" },
      { value: "1", label: "1 — 10%" },
    ],
  },
  {
    id: "b3_bapu",
    code: "BAPU",
    label: "Equilibrado al encender",
    description:
      "Valor que determina si la báscula debe balancearse/equilibrarse al inicio. (Banco 3, dígito 2 (solo lectura en MXBusiness)).",
    bank: 3,
    startDigit: 2,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b3_lsbz",
    code: "LSBZ",
    label: "Balance automático bajo cero",
    description:
      "Si una báscula está activada, y el peso está por debajo de cero, el sistema de la máquina tiene la capacidad de equilibrarse de forma automática (volver a cero) si el peso es estable y dentro de un cierto rango. Este parámetro activa/desactiva esta función (Banco 3, dígito 3 (solo lectura en MXBusiness)).",
    bank: 3,
    startDigit: 3,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b3_rzt",
    code: "RZT",
    label: "Reducción para estabilización a cero",
    description:
      "Cuando se utiliza una báscula in situ, se va acumulando suciedad en la bandeja y los distintos componentes de pesaje. Por lo tanto, la referencia de peso cero evoluciona con el tiempo. Esta evolución está permitida por ciertas autoridades relevantes de peso y medidas, siempre que se produzca dentro de un rango determinado. Esta configuración determina si la evolución está autorizada o no por una autoridad específica de peso y medidas. (Banco 3, dígito 4 (solo lectura en MXBusiness)).",
    bank: 3,
    startDigit: 4,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b3_rtm",
    code: "RTM",
    label: "Retener modo de tara",
    description:
      "Esta configuración especifica si la balanza debe retener la tara después de cada operación de pesaje. (Banco 3, dígito 5).",
    bank: 3,
    startDigit: 5,
    length: 1,
    category: "metrology",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b3_mtc",
    code: "MTC",
    label: "Cancelar tara manual",
    description:
      "Esta configuración determina qué teclas se pueden usar para cancelar un peso de taras. (Banco 3, dígito 6 (solo lectura en MXBusiness)).",
    bank: 3,
    startDigit: 6,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Ninguno" },
      { value: "1", label: "1 — Tecla de tara" },
      { value: "2", label: "2 — Tecla cero" },
      { value: "3", label: "3 — Tecla cero y de tara" },
    ],
  },
  {
    id: "b3_pino",
    code: "PINO",
    label: "Operación NTEP de bloqueo de precio",
    description:
      "Esta configuración determina cuándo se puede completar una transacción según las taras. (Banco 3, dígito 7 (solo lectura en MXBusiness)).",
    bank: 3,
    startDigit: 7,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Bloqueo de precio/tara" },
      { value: "2", label: "2 — Operación Ntep" },
    ],
  },
  {
    id: "b3_fko",
    code: "FKO",
    label: "Opción de fijar tecla",
    description: "Este valor determina el comportamiento de la tecla FIJAR. (Banco 3, dígito 8).",
    bank: 3,
    startDigit: 8,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Precio unitario y tara fija" },
      { value: "1", label: "1 — Sólo tara fija" },
    ],
  },
  {
    id: "b3_ocd",
    code: "OCD",
    label: "Abrir cajón para cero total",
    description:
      "Un valor que determina si una caja registradora conectada a una balanza debe abrir o no cuando el precio total es cero. (Banco 3, dígito 9).",
    bank: 3,
    startDigit: 9,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b3_p1p2",
    code: "P1P2",
    label: "Posición de cambio de precio 1 por precio 2",
    description:
      "Valor utilizado para conversión a euros. Este valor determina si, cuando la balanza se ha convertido a euros, los campos Precio 1 y Precio 2 deben cambiar de posición, de manera que el euro (ahora la moneda principal) aparece como el principal precio total, mientras que la moneda antigua; por ejemplo, francos, aparece como información como moneda secundaria. (Banco 3, dígito 10).",
    bank: 3,
    startDigit: 10,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b3_rtcs",
    code: "RTCS",
    label: "Símbolo de la divisa del total del recibo",
    description:
      "Esta configuración determina si el símbolo de la moneda debe imprimirse junto al precio total del recibo o no (Banco 3, dígito 11 (solo lectura en MXBusiness)).",
    bank: 3,
    startDigit: 11,
    length: 1,
    category: "printing",
    risk: "caution",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b3_mpw",
    code: "MPW",
    label: "Peso mínimo preenvasado",
    description:
      "El peso mínimo autorizado a registrar cuando la báscula funciona en modo de preenvasados. (Banco 3, dígito 12 (solo lectura en MXBusiness)).",
    bank: 3,
    startDigit: 12,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — 1 División" },
      { value: "1", label: "1 — 20 Divisiones" },
    ],
  },
  {
    id: "b3_pat",
    code: "PAT",
    label: "El preenvasado permite taras",
    description:
      "Configuración que determina si se pueden admitir las taras cuando la báscula funciona en modo de preenvasados. (Banco 3, dígito 13 (solo lectura en MXBusiness)).",
    bank: 3,
    startDigit: 13,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b3_tpz",
    code: "TPZ",
    label: "Tecla de triple cero",
    description:
      "Valor ue determina si la tecla triple cero debe estar activada o desactivada. (Banco 3, dígito 14).",
    bank: 3,
    startDigit: 14,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b3_tsm",
    code: "TSM",
    label: "Sistema impositivo",
    description:
      "Un valor que describe si el precio impreso en etiquetas/recibos incluye o no impuestos. (Banco 3, dígito 15).",
    bank: 3,
    startDigit: 15,
    length: 1,
    category: "region",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Inclusivo" },
      { value: "1", label: "1 — Exclusivo" },
      { value: "2", label: "2 — Sólo los Pos inclusivos" },
      { value: "3", label: "3 — Sólo los Pos exclusivos" },
    ],
  },
  {
    id: "b3_trid",
    code: "TRID",
    label: "Referencia impositiva en la descripción PLU",
    description:
      "Valor que determina si el número de referencia impositiva debe imprimirse en la descripción del PLU o no. (Banco 3, dígito 16).",
    bank: 3,
    startDigit: 16,
    length: 1,
    category: "printing",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  // --- BANK 4 (16 digits) ---
  {
    id: "b4_lnr",
    code: "LNR",
    label: "Referencia numérica de idioma",
    description: "Referencia numérica a la tabla de idiomas de la báscula. (Banco 4, dígitos 1–2).",
    bank: 4,
    startDigit: 1,
    length: 2,
    category: "region",
    risk: "normal",
    verified: true,
    options: [
      { value: "00", label: "00 — Inglés (UK)" },
      { value: "01", label: "01 — Español" },
      { value: "02", label: "02 — Rsa" },
      { value: "03", label: "03 — Francés" },
      { value: "04", label: "04 — Alemán" },
      { value: "05", label: "05 — Italiano" },
      { value: "06", label: "06 — Holandés" },
      { value: "07", label: "07 — Danés" },
      { value: "08", label: "08 — Polaco" },
      { value: "09", label: "09 — Checo" },
      { value: "10", label: "10 — Portugués" },
      { value: "11", label: "11 — Finés" },
      { value: "12", label: "12 — Noruego" },
      { value: "13", label: "13 — Turco" },
      { value: "14", label: "14 — Griego" },
      { value: "15", label: "15 — Croata" },
      { value: "16", label: "16 — Húngaro" },
      { value: "17", label: "17 — Sueco" },
      { value: "18", label: "18 — Árabe" },
      { value: "19", label: "19 — Inglés (EE.UU.)" },
      { value: "20", label: "20 — Rumano" },
      { value: "21", label: "21 — Estonio" },
      { value: "22", label: "22 — Búlgaro" },
      { value: "23", label: "23 — Ruso" },
      { value: "24", label: "24 — Ucraniano" },
      { value: "25", label: "25 — Inglés (AR)" },
      { value: "26", label: "26 — Hebreo" },
    ],
  },
  {
    id: "b4_klsm",
    code: "KLSM",
    label: "Disposición de tecla - Modo de ventas",
    description:
      "Configuración de la máquina que indica la disposición del teclado cuando se usa en modo Ventas. (Banco 4, dígito 3).",
    bank: 4,
    startDigit: 3,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [{ value: "6", label: "6 — Xs" }],
  },
  {
    id: "b4_klmm",
    code: "KLMM",
    label: "Disposición de tecla - Modo administrador",
    description:
      "Configuración de la máquina que indica la disposición del teclado cuando se usa en modo Administrador. (Banco 4, dígito 4).",
    bank: 4,
    startDigit: 4,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "K", label: "K — Xs Abcdef" },
      { value: "L", label: "L — Xs Turco" },
      { value: "M", label: "M — Xs Griego" },
      { value: "N", label: "N — Hebreo" },
      { value: "O", label: "O — Xs Cirílico" },
      { value: "P", label: "P — Xs Árabe" },
    ],
  },
  {
    id: "b4_ras",
    code: "RAS",
    label: "Algoritmo de recibo",
    description:
      "Esta configuración determina qué algoritmo se usa para calcular recibos. (Banco 4, dígito 5 (solo lectura en MXBusiness)).",
    bank: 4,
    startDigit: 5,
    length: 1,
    category: "printing",
    risk: "caution",
    verified: true,
    options: [
      { value: "0", label: "0 — Sólo cuenta + art. precio, múltiples artículos" },
      { value: "1", label: "1 — Todos los precios, múltiples artículos" },
      { value: "2", label: "2 — Sólo cuenta + art. precio, múltiples artículos" },
      { value: "3", label: "3 — Todos los precios, múltiples artículos" },
      { value: "4", label: "4 — Igual que en la opción 2" },
    ],
  },
  {
    id: "b4_rfs",
    code: "RFS",
    label: "Formatos de recibo",
    description:
      "Esta configuración determina el formato del recibo impreso por la báscula. (Banco 4, dígito 6 (solo lectura en MXBusiness)).",
    bank: 4,
    startDigit: 6,
    length: 1,
    category: "printing",
    risk: "caution",
    verified: true,
    options: [
      { value: "0", label: "0 — Formato italiano, que incluye el peso de tara" },
      { value: "1", label: "1 — Línea 1" },
      { value: "2", label: "2 — Como 1 salvo la línea 3" },
      { value: "3", label: "3 — Línea de símbolos Línea 1" },
      { value: "4", label: "4 — Símbolos para cada transacción" },
      {
        value: "5",
        label: "5 — Como 2 salvo el símbolo  'X' && 'artículos', sustitución por  '@' && 'Un'",
      },
      {
        value: "6",
        label: "6 — Como 5 salvo la zona de descripción, limitada a un ancho inferior",
      },
      { value: "7", label: "7 — Múltiples encabezados línea peso-precio" },
    ],
  },
  {
    id: "b4_rfc",
    code: "RFC",
    label: "Formato de recibo - condensado",
    description:
      "Valor que determina si el recibo debe imprimirse usando la menor cantidad de papel posible o no. (Banco 4, dígito 7).",
    bank: 4,
    startDigit: 7,
    length: 1,
    category: "printing",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b4_cc",
    code: "CC",
    label: "Cambio de cálculo",
    description:
      "Valor que define si la balanza debe calcular el vuelto que debe entregarse al cliente cuando se realiza una transacción en efectivo. Si esta opción está desactivada, significa que el cliente debe suministrar el cambio correcto. (Banco 4, dígito 8).",
    bank: 4,
    startDigit: 8,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b4_dep",
    code: "DEP",
    label: "Acceso directo a preenvasado",
    description:
      "Un valor que define si la clave FIX autoriza la balanza al operador entrar al modo prepack. (Banco 4, dígito 9).",
    bank: 4,
    startDigit: 9,
    length: 1,
    category: "operation",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b4_nwms",
    code: "NWMS",
    label: "Sistema de medida de peso nominal",
    description:
      "Inicialmente reservada para uso interno de MP (no para el uso directo de integraciones). Banco 4 dígitos 10 Tenga en cuenta que en XM un valor de 0 significa que no está definido (Banco 4, dígito 10 (solo lectura en MXBusiness)).",
    bank: 4,
    startDigit: 10,
    length: 1,
    category: "metrology",
    risk: "calibration",
    verified: true,
    options: [
      { value: "0", label: "0 — Kg" },
      { value: "1", label: "1 — Lb" },
      { value: "2", label: "2 — G" },
      { value: "3", label: "3 — Onza" },
      { value: "4", label: "4 — Oz y Lb/Oz" },
    ],
  },
  {
    id: "b4_usatp",
    code: "USATP",
    label: "Leyenda estadounidense del precio total",
    description:
      "Un valor que define si la leyenda de un precio total debe imprimirse cuando la referencia de lenguaje numérico está establecida en 19 =Inglés (EUA). (Banco 4, dígito 11 (solo lectura en MXBusiness)).",
    bank: 4,
    startDigit: 11,
    length: 1,
    category: "printing",
    risk: "caution",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    id: "b4_bca",
    code: "BCA",
    label: "Regresar al algoritmo de cálculo",
    description:
      "Esta configuración determina qué algoritmo de retro-cálculo se puede usar para calcular precios unitarios retro-calculados. (Banco 4, dígito 12 (solo lectura en MXBusiness)).",
    bank: 4,
    startDigit: 12,
    length: 1,
    category: "operation",
    risk: "caution",
    verified: true,
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Uso del peso neto (por 100 g)" },
      { value: "2", label: "2 — Uso del peso real (danés)" },
      { value: "3", label: "3 — Uso del peso neto (por Kg)" },
      { value: "4", label: "4 — Determinado por tipo de producto" },
    ],
  },
  {
    id: "b4_cre",
    code: "CRE",
    label: "Referencia del país",
    description:
      "Código de país / región para reglas metrológicas y formatos comerciales. (Banco 4, dígitos 13–14).",
    bank: 4,
    startDigit: 13,
    length: 2,
    category: "region",
    risk: "caution",
    verified: true,
    options: [
      { value: "00", label: "00 — UK" },
      { value: "01", label: "01 — España" },
      { value: "02", label: "02 — Sudáfrica" },
      { value: "03", label: "03 — Francia" },
      { value: "04", label: "04 — Alemania" },
      { value: "05", label: "05 — Italia" },
      { value: "06", label: "06 — Holanda" },
      { value: "07", label: "07 — Dinamarca" },
      { value: "08", label: "08 — Polonia" },
      { value: "09", label: "09 — República Checa" },
      { value: "10", label: "10 — Portugal" },
      { value: "11", label: "11 — Finlandia" },
      { value: "12", label: "12 — Noruega" },
      { value: "13", label: "13 — Turquía" },
      { value: "14", label: "14 — Grecia" },
      { value: "15", label: "15 — Croacia" },
      { value: "16", label: "16 — Hungría" },
      { value: "17", label: "17 — Suecia" },
      { value: "18", label: "18 — Arabia Saudí" },
      { value: "19", label: "19 — Exportación general" },
      { value: "20", label: "20 — Indonesia" },
      { value: "21", label: "21 — Australia" },
      { value: "22", label: "22 — Nueva Zelanda" },
      { value: "23", label: "23 — EE.UU." },
      { value: "24", label: "24 — Irlanda" },
      { value: "25", label: "25 — Emiratos Árabes Unidos" },
      { value: "26", label: "26 — Canadá" },
      { value: "27", label: "27 — Malasia" },
      { value: "28", label: "28 — Zimbabwe" },
      { value: "29", label: "29 — Lituania" },
      { value: "30", label: "30 — Estonia" },
      { value: "31", label: "31 — Egipto" },
      { value: "32", label: "32 — México" },
      { value: "33", label: "33 — Panamá" },
      { value: "34", label: "34 — Bélgica" },
      { value: "35", label: "35 — Suiza" },
      { value: "36", label: "36 — Austria" },
      { value: "37", label: "37 — Túnez" },
      { value: "38", label: "38 — Rumania" },
      { value: "39", label: "39 — Bulgaria" },
      { value: "40", label: "40 — Rusia" },
      { value: "41", label: "41 — Ucrania" },
      { value: "42", label: "42 — Israel" },
    ],
  },
  {
    id: "b4_fsa",
    code: "FSA",
    label: "Algoritmo del cliente habitual",
    description:
      "El algoritmo utilizado para calcular el precio cuando se vende un artículo mediante la promoción de cliente frecuente. Banco 4 Dígito,15 (Banco 4, dígito 15 (solo lectura en MXBusiness)).",
    bank: 4,
    startDigit: 15,
    length: 1,
    category: "operation",
    risk: "caution",
    verified: true,
    options: [
      { value: "0", label: "0 — Calcular precio a partir del peso impreso" },
      { value: "1", label: "1 — Calcular precio a partir del peso calculado previamente" },
      {
        value: "2",
        label: "2 — Calcular precio a partir del peso guardado y calculado previamente",
      },
      { value: "3", label: "3 — Esquema de precios 3 de cliente habitual" },
    ],
  },
  {
    id: "b4_ndt",
    code: "NDT",
    label: "Tipo de pantalla numérica",
    description: "El tipo de visualización numérica. (Banco 4, dígito 16).",
    bank: 4,
    startDigit: 16,
    length: 1,
    category: "region",
    risk: "normal",
    verified: true,
    options: [
      { value: "0", label: "0 — Inglés" },
      { value: "1", label: "1 — Hindi" },
    ],
  },
];

export const DEFAULT_BANKS_748: ScaleSettings748 = {
  version: "0001",
  bank1: "8610011020214130",
  bank2: "0020020110111000",
  bank3: "0110110100111000",
  bank4: "0100130010003200",
};

export function getBankString(settings: ScaleSettings748, bank: BankNumber): string {
  const raw =
    bank === 1
      ? settings.bank1
      : bank === 2
        ? settings.bank2
        : bank === 3
          ? settings.bank3
          : settings.bank4;
  return raw.padEnd(16, "0").slice(0, 16);
}

export function readBankFieldValue(settings: ScaleSettings748, field: BankFieldSpec): string {
  const bankStr = getBankString(settings, field.bank);
  const idx = field.startDigit - 1;
  return bankStr.slice(idx, idx + field.length);
}

export function writeBankFieldValue(
  settings: ScaleSettings748,
  field: BankFieldSpec,
  nextValue: string,
): ScaleSettings748 {
  const clean = nextValue.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  const padded = clean.padStart(field.length, "0").slice(-field.length);
  const bankStr = getBankString(settings, field.bank);
  const idx = field.startDigit - 1;
  const updatedBank = bankStr.slice(0, idx) + padded + bankStr.slice(idx + field.length);

  return {
    ...settings,
    bank1: field.bank === 1 ? updatedBank : settings.bank1,
    bank2: field.bank === 2 ? updatedBank : settings.bank2,
    bank3: field.bank === 3 ? updatedBank : settings.bank3,
    bank4: field.bank === 4 ? updatedBank : settings.bank4,
  };
}

export interface BankFieldDiff {
  field: BankFieldSpec;
  before: string;
  after: string;
}

export function diffBanks748(
  baseline: ScaleSettings748,
  current: ScaleSettings748,
): BankFieldDiff[] {
  const diffs: BankFieldDiff[] = [];
  for (const field of BANK_748_FIELDS) {
    const before = readBankFieldValue(baseline, field);
    const after = readBankFieldValue(current, field);
    if (before !== after) {
      diffs.push({ field, before, after });
    }
  }
  return diffs;
}
