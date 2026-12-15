/**
 * Complete MXBusiness "Valores predeterminados de la báscula" (`MACHDEFAULTS_XS SERIES`)
 * catalog, types, defaults, and diff/merge helpers.
 *
 * Wire offsets and encoding verified against `XsMachineParamP8000::Format()` in
 * `mos.dll` (`CMD=24, CVN=8000`, 80 bytes) and `XS Series_8.0.0.0.xml` (`MACH`).
 */

export type MachineDefaultTab = "general" | "labelling_receipt" | "keyboard" | "advanced";

export type MachineDefaultGroup =
  | "general_general"
  | "general_usage"
  | "general_advertising"
  | "lr_general"
  | "lr_labelling"
  | "lr_receipt"
  | "lr_headers_footers"
  | "kb_general"
  | "adv_advanced";

export interface MachineDefaultTabMeta {
  id: MachineDefaultTab;
  label: string;
  groups: Array<{ id: MachineDefaultGroup; label: string }>;
}

export const MACHINE_DEFAULT_TABS: readonly MachineDefaultTabMeta[] = [
  {
    id: "general",
    label: "General",
    groups: [
      { id: "general_general", label: "General" },
      { id: "general_usage", label: "Uso de la máquina" },
      { id: "general_advertising", label: "Publicidad" },
    ],
  },
  {
    id: "labelling_receipt",
    label: "Etiquetado y recibo",
    groups: [
      { id: "lr_general", label: "General" },
      { id: "lr_labelling", label: "Etiquetado" },
      { id: "lr_receipt", label: "Ticket" },
      { id: "lr_headers_footers", label: "Encabezados y pies de página" },
    ],
  },
  {
    id: "keyboard",
    label: "Teclado",
    groups: [{ id: "kb_general", label: "General" }],
  },
  {
    id: "advanced",
    label: "Avanzado",
    groups: [{ id: "adv_advanced", label: "Avanzado" }],
  },
];

/**
 * Full configuration object persisted in `scale_config_profiles.machine_params_json`
 * and exchanged with the Rust `MachineParameters` DTO (`CMD=24, CVN=8000`).
 */
export interface MachineDefaultsConfig {
  // General -> General
  department_id: number;
  default_barcode_id: number;
  forced_tare: number;
  drawer_alarm: boolean;
  default_operator_id: number;

  // General -> Uso de la máquina
  checkout_mode: number;
  pos_mode: boolean;
  self_service_mode: boolean;

  // General -> Publicidad
  advert_id: number;

  // Etiquetado y recibo -> General
  print_mode: number;

  // Etiquetado y recibo -> Etiquetado
  bag_label_print_control: boolean;
  duplicate_label: boolean;
  duplicate_label_count: number;
  one_shot_label_mode: boolean;
  counter_label_type: number;
  default_label_p1: number;
  default_label_p2: number;
  passport_label_format_id: number;
  reprice_label_format_id: number;

  // Etiquetado y recibo -> Ticket
  duplicate_receipt: boolean;
  receipt_barcode_printing: number;
  single_item_receipt: boolean;
  talon_barcode_printing: boolean;
  talon_printing: boolean;

  // Etiquetado y recibo -> Encabezados y pies de página
  footer_media_id: number;
  header_media_id: number;
  header_logo_source_control: number;
  footer_logo_source_control: number;

  // Teclado -> General
  keyboard_design_dedicated_id: number;
  keyboard_design_tk_id: number;
  self_service_keyboard_config: number;

  // Avanzado -> Avanzado
  tear_bar_fitted: boolean;
  drawer_alarm_delay: number;
  network_error_alarm: boolean;
  reprice_total_control: boolean;
  reprice_weight_entry_control: number;
  reprice_barcode_format_id: number;
  passport_barcode_type: number;
  display_logo_type: number;
  display_media_id: number;
  euro_label_printing: number;
  euro_receipt_printing: boolean;
  receipt_left_margin_offset: number;
  receipt_barcode_height: number;
  euro_warning_printing: boolean;
  label_print_speed: number;
  print_key_setup: number;
  symbol_printing: boolean;
  label_detect: boolean;
  print_format_type_p2: number;
  print_format_type_p1: number;
  printer2_print_speed: number;
  printer2_operation_mode: number;
  receipt_print_speed: number;
  label_taken_message_control: number;
  machine_message_id: number;
  key_layout_sales_mode: number;
  key_layout_manager_mode: number;
  payment_mode_keyboard: number;
  label_operation_keyboard: number;
  prepack_operation_keyboard: number;
  receipt_operation_keyboard: number;
  subtotal_mode_keyboard: number;
  eft_system_id: number;
  keyboard_design_user_functions_id: number;
  machine_message_category_id: number;
}

export type MachineDefaultKey = keyof MachineDefaultsConfig;

export interface MachineParametersWireDto extends MachineDefaultsConfig {
  raw: number[];
  trace_code?: number;
}

export const DEFAULT_MACHINE_DEFAULTS: MachineDefaultsConfig = {
  // General -> General
  department_id: 0,
  default_barcode_id: 1,
  forced_tare: 0,
  drawer_alarm: false,
  default_operator_id: 0,

  // General -> Uso de la máquina
  checkout_mode: 0,
  pos_mode: false,
  self_service_mode: false,

  // General -> Publicidad
  advert_id: 0,

  // Etiquetado y recibo -> General
  print_mode: 0,

  // Etiquetado y recibo -> Etiquetado
  bag_label_print_control: false,
  duplicate_label: false,
  duplicate_label_count: 1,
  one_shot_label_mode: false,
  counter_label_type: 0,
  default_label_p1: 1,
  default_label_p2: 1,
  passport_label_format_id: 0,
  reprice_label_format_id: 0,

  // Etiquetado y recibo -> Ticket
  duplicate_receipt: false,
  receipt_barcode_printing: 0,
  single_item_receipt: false,
  talon_barcode_printing: false,
  talon_printing: false,

  // Etiquetado y recibo -> Encabezados y pies de página
  footer_media_id: 0,
  header_media_id: 0,
  header_logo_source_control: 1,
  footer_logo_source_control: 1,

  // Teclado -> General
  keyboard_design_dedicated_id: 0,
  keyboard_design_tk_id: 0,
  self_service_keyboard_config: 0,

  // Avanzado -> Avanzado
  tear_bar_fitted: false,
  drawer_alarm_delay: 0,
  network_error_alarm: false,
  reprice_total_control: false,
  reprice_weight_entry_control: 0,
  reprice_barcode_format_id: 0,
  passport_barcode_type: 0,
  display_logo_type: 0,
  display_media_id: 0,
  euro_label_printing: 0,
  euro_receipt_printing: false,
  receipt_left_margin_offset: 0,
  receipt_barcode_height: 20,
  euro_warning_printing: false,
  label_print_speed: 80,
  print_key_setup: 0,
  symbol_printing: false,
  label_detect: true,
  print_format_type_p2: 1,
  print_format_type_p1: 1,
  printer2_print_speed: 100,
  printer2_operation_mode: 1,
  receipt_print_speed: 80,
  label_taken_message_control: 0,
  machine_message_id: 0,
  key_layout_sales_mode: 0,
  key_layout_manager_mode: 0,
  payment_mode_keyboard: 0,
  label_operation_keyboard: 0,
  prepack_operation_keyboard: 0,
  receipt_operation_keyboard: 0,
  subtotal_mode_keyboard: 0,
  eft_system_id: 0,
  keyboard_design_user_functions_id: 0,
  machine_message_category_id: 14,
};

export interface MachineDefaultOption {
  value: number;
  label: string;
}

export interface MachineDefaultFieldSpec {
  key: MachineDefaultKey;
  code: string;
  tab: MachineDefaultTab;
  group: MachineDefaultGroup;
  label: string;
  description: string;
  kind: "number" | "boolean" | "enum";
  /** Byte offset in CMD=24 80-byte buffer, or null if stored only in OpenScale profile/reference. */
  wireOffset: string | null;
  min?: number;
  max?: number;
  unit?: string;
  options?: readonly MachineDefaultOption[];
}

export const MACHINE_DEFAULT_FIELDS: readonly MachineDefaultFieldSpec[] = [
  // =========================================================================
  // 1. GENERAL -> GENERAL
  // =========================================================================
  {
    key: "department_id",
    code: "DID",
    tab: "general",
    group: "general_general",
    label: "ID de departamento",
    description: "Departamento predeterminado asociado a la báscula (0–99).",
    kind: "number",
    wireOffset: "CMD 40 / 121",
    min: 0,
    max: 99,
  },
  {
    key: "default_barcode_id",
    code: "BIDLD",
    tab: "general",
    group: "general_general",
    label: "ID del formato de código de barras (etiqueta predefinida)",
    description: "Formato de código de barras predeterminado para etiquetas (0–32).",
    kind: "number",
    wireOffset: "0x0C",
    min: 0,
    max: 32,
  },
  {
    key: "forced_tare",
    code: "FT",
    tab: "general",
    group: "general_general",
    label: "Tara forzosa",
    description: "Controla la obligatoriedad y comportamiento de la tara al pesar.",
    kind: "enum",
    wireOffset: "0x14",
    options: [
      { value: 0, label: "Sin restricciones" },
      { value: 1, label: "Siempre debe seleccionarse una tara" },
      { value: 2, label: "La tara manual no puede ser sobrescrita por la tara del PLU" },
    ],
  },
  {
    key: "drawer_alarm",
    code: "DAL",
    tab: "general",
    group: "general_general",
    label: "Alarma de cajón",
    description: "Activa la alarma acústica cuando el cajón portamonedas queda abierto.",
    kind: "boolean",
    wireOffset: "0x1A",
  },
  {
    key: "default_operator_id",
    code: "OPIDD",
    tab: "general",
    group: "general_general",
    label: "ID de usuario (predefinido)",
    description: "ID del operador predeterminado al iniciar sesión en la báscula (0–99).",
    kind: "number",
    wireOffset: "0x1E",
    min: 0,
    max: 99,
  },

  // =========================================================================
  // 1. GENERAL -> USO DE LA MÁQUINA
  // =========================================================================
  {
    key: "checkout_mode",
    code: "CKMD",
    tab: "general",
    group: "general_usage",
    label: "Modo de caja registradora",
    description: "Habilita el funcionamiento de la báscula como caja registradora.",
    kind: "enum",
    wireOffset: "0x18",
    options: [
      { value: 0, label: "No" },
      { value: 1, label: "Sí" },
      { value: 2, label: "Sí, pero sin fondo de caja" },
    ],
  },
  {
    key: "pos_mode",
    code: "POSM",
    tab: "general",
    group: "general_usage",
    label: "Modo PoS",
    description: "Activa la integración en modo Punto de Venta (PoS).",
    kind: "boolean",
    wireOffset: "0x19",
  },
  {
    key: "self_service_mode",
    code: "SSM",
    tab: "general",
    group: "general_usage",
    label: "Modo de autoservicio",
    description: "Activa el modo de operación de autoservicio para clientes.",
    kind: "boolean",
    wireOffset: "0x20",
  },

  // =========================================================================
  // 1. GENERAL -> PUBLICIDAD
  // =========================================================================
  {
    key: "advert_id",
    code: "AID",
    tab: "general",
    group: "general_advertising",
    label: "ID anuncio",
    description: "Identificador del anuncio publicitario predeterminado (0–99).",
    kind: "number",
    wireOffset: "CMD 44",
    min: 0,
    max: 99,
  },

  // =========================================================================
  // 2. ETIQUETADO Y RECIBO -> GENERAL
  // =========================================================================
  {
    key: "print_mode",
    code: "PTM",
    tab: "labelling_receipt",
    group: "lr_general",
    label: "Modo de impresión",
    description: "Controla cómo y cuándo se imprimen las etiquetas en la báscula.",
    kind: "enum",
    wireOffset: "0x09",
    options: [
      { value: 0, label: "Bajo demanda / Mostrador" },
      { value: 1, label: "Inmediato" },
      { value: 2, label: "Pre-envasado" },
    ],
  },

  // =========================================================================
  // 2. ETIQUETADO Y RECIBO -> ETIQUETADO
  // =========================================================================
  {
    key: "bag_label_print_control",
    code: "BGLPC",
    tab: "labelling_receipt",
    group: "lr_labelling",
    label: "Control de impresión de etiquetas de bolsa",
    description: "Activa o desactiva la impresión de etiquetas de bolsa.",
    kind: "boolean",
    wireOffset: "0x24",
  },
  {
    key: "duplicate_label",
    code: "DL",
    tab: "labelling_receipt",
    group: "lr_labelling",
    label: "Etiqueta duplicada",
    description: "Imprime copias adicionales de cada etiqueta emitida.",
    kind: "boolean",
    wireOffset: "0x27",
  },
  {
    key: "duplicate_label_count",
    code: "DLC",
    tab: "labelling_receipt",
    group: "lr_labelling",
    label: "Cuenta duplicada de etiqueta",
    description: "Número de etiquetas duplicadas a imprimir cuando está activo (0–9).",
    kind: "number",
    wireOffset: "0x27",
    min: 0,
    max: 9,
  },
  {
    key: "one_shot_label_mode",
    code: "OSLM",
    tab: "labelling_receipt",
    group: "lr_labelling",
    label: 'Modo de etiquetas en "una fase"',
    description: "Regresa automáticamente al modo de recibo tras imprimir una etiqueta.",
    kind: "boolean",
    wireOffset: "0x28",
  },
  {
    key: "counter_label_type",
    code: "LTYCSM",
    tab: "labelling_receipt",
    group: "lr_labelling",
    label: "Tipo de etiqueta (modo de servicio de caja)",
    description: "Define si se usa etiqueta precortada (separada) o papel continuo.",
    kind: "enum",
    wireOffset: "0x08",
    options: [
      { value: 0, label: "Separada" },
      { value: 1, label: "Continua" },
    ],
  },
  {
    key: "default_label_p1",
    code: "PFIDDP1",
    tab: "labelling_receipt",
    group: "lr_labelling",
    label: "ID del formato de impresión (impresora predefinida de etiquetas 1)",
    description: "Formato de etiqueta por defecto para la impresora 1 (0–99).",
    kind: "number",
    wireOffset: "0x05",
    min: 0,
    max: 99,
  },
  {
    key: "default_label_p2",
    code: "PFIDDP2",
    tab: "labelling_receipt",
    group: "lr_labelling",
    label: "ID del formato de impresión (impresora predefinida de etiquetas 2)",
    description: "Formato de etiqueta por defecto para la impresora 2 (0–99).",
    kind: "number",
    wireOffset: "0x07",
    min: 0,
    max: 99,
  },
  {
    key: "passport_label_format_id",
    code: "PFIDPL",
    tab: "labelling_receipt",
    group: "lr_labelling",
    label: "ID del formato de impresión (etiqueta de pasaporte)",
    description: "Formato de etiqueta usado para etiquetas de pasaporte/trazabilidad (0–99).",
    kind: "number",
    wireOffset: "0x1F",
    min: 0,
    max: 99,
  },
  {
    key: "reprice_label_format_id",
    code: "PFIDRP",
    tab: "labelling_receipt",
    group: "lr_labelling",
    label: "ID del formato de impresión (nuevo precio)",
    description: "Formato de etiqueta para re-etiquetado de nuevo precio (0–99).",
    kind: "number",
    wireOffset: "0x29",
    min: 0,
    max: 99,
  },

  // =========================================================================
  // 2. ETIQUETADO Y RECIBO -> TICKET
  // =========================================================================
  {
    key: "duplicate_receipt",
    code: "DR",
    tab: "labelling_receipt",
    group: "lr_receipt",
    label: "Duplicar recibo",
    description: "Imprime una copia duplicada del ticket al finalizar la venta.",
    kind: "boolean",
    wireOffset: "0x17",
  },
  {
    key: "receipt_barcode_printing",
    code: "RBP",
    tab: "labelling_receipt",
    group: "lr_receipt",
    label: "Impresión del código de barras del recibo",
    description: "Determina si se imprime código de barras al final de los recibos.",
    kind: "enum",
    wireOffset: "0x0D",
    options: [
      { value: 0, label: "No imprimir código de barras en recibos" },
      { value: 1, label: "Sí, imprimir código de barras en recibos" },
      { value: 2, label: "Sí, solo en recibos de subtotal" },
    ],
  },
  {
    key: "single_item_receipt",
    code: "SIR",
    tab: "labelling_receipt",
    group: "lr_receipt",
    label: "Recibo para un único artículo",
    description: "Permite emitir recibo automáticamente para transacciones de un solo artículo.",
    kind: "boolean",
    wireOffset: "0x0B",
  },
  {
    key: "talon_barcode_printing",
    code: "TBP",
    tab: "labelling_receipt",
    group: "lr_receipt",
    label: "Impresión del código de barras del talón",
    description: "Imprime código de barras en el talón del recibo.",
    kind: "boolean",
    wireOffset: "0x0E",
  },
  {
    key: "talon_printing",
    code: "TLP",
    tab: "labelling_receipt",
    group: "lr_receipt",
    label: "Impresión del talón",
    description: "Habilita la impresión de talón adicional en los tickets.",
    kind: "boolean",
    wireOffset: "0x0F",
  },

  // =========================================================================
  // 2. ETIQUETADO Y RECIBO -> ENCABEZADOS Y PIES DE PÁGINA
  // =========================================================================
  {
    key: "footer_media_id",
    code: "MEIDMF",
    tab: "labelling_receipt",
    group: "lr_headers_footers",
    label: "ID de medios (Pie página máquina) (General)",
    description:
      "ID del logotipo de pie de página cuando el control de fuente usa el ID de máquina (0–99).",
    kind: "number",
    wireOffset: "0x23",
    min: 0,
    max: 99,
  },
  {
    key: "header_media_id",
    code: "MEIDMH",
    tab: "labelling_receipt",
    group: "lr_headers_footers",
    label: "ID de medios (Encabezado máquina) (General)",
    description:
      "ID del logotipo de encabezado cuando el control de fuente usa el ID de máquina (0–99).",
    kind: "number",
    wireOffset: "0x22",
    min: 0,
    max: 99,
  },
  {
    key: "header_logo_source_control",
    code: "HLSC",
    tab: "labelling_receipt",
    group: "lr_headers_footers",
    label: "Control de fuente de logotipo de encabezado",
    description: "Selecciona si el logotipo de encabezado viene del ID de máquina o de la tabla.",
    kind: "enum",
    wireOffset: "0x22",
    options: [
      { value: 0, label: "Usar ID de logotipo en parámetros de máquina" },
      { value: 1, label: "Usar logotipo marcado como encabezado en la tabla de logos" },
    ],
  },
  {
    key: "footer_logo_source_control",
    code: "FLSC",
    tab: "labelling_receipt",
    group: "lr_headers_footers",
    label: "Ctr fuente logo pie",
    description: "Selecciona si el logotipo de pie viene del ID de máquina o de la tabla.",
    kind: "enum",
    wireOffset: "0x23",
    options: [
      { value: 0, label: "Usar ID de logotipo en parámetros de máquina" },
      { value: 1, label: "Usar logotipo marcado como pie en la tabla de logos" },
    ],
  },

  // =========================================================================
  // 3. TECLADO -> GENERAL
  // =========================================================================
  {
    key: "keyboard_design_dedicated_id",
    code: "KDIDD",
    tab: "keyboard",
    group: "kb_general",
    label: "ID de diseño de teclado (teclas dedicadas)",
    description: "ID de referencia del diseño de teclado de teclas dedicadas.",
    kind: "number",
    wireOffset: null,
    min: 0,
    max: 999999,
  },
  {
    key: "keyboard_design_tk_id",
    code: "KDIDTK",
    tab: "keyboard",
    group: "kb_general",
    label: "ID de diseño de teclado (TK)",
    description: "ID de referencia del diseño de teclado de teclas táctiles (TK).",
    kind: "number",
    wireOffset: null,
    min: 0,
    max: 999999,
  },
  {
    key: "self_service_keyboard_config",
    code: "SSMKC",
    tab: "keyboard",
    group: "kb_general",
    label: "Configuración del teclado de modo de autoservicio",
    description: "Define qué teclados permanecen activos en modo de autoservicio.",
    kind: "enum",
    wireOffset: "0x21",
    options: [
      { value: 0, label: "Solo TK" },
      { value: 1, label: "TK y estándar" },
    ],
  },

  // =========================================================================
  // 4. AVANZADO -> AVANZADO
  // =========================================================================
  {
    key: "tear_bar_fitted",
    code: "TBRF",
    tab: "advanced",
    group: "adv_advanced",
    label: "Ajustado a barra de corte",
    description: "Indica si la impresora tiene instalada barra de corte manual.",
    kind: "boolean",
    wireOffset: "0x4E",
  },
  {
    key: "drawer_alarm_delay",
    code: "DAD",
    tab: "advanced",
    group: "adv_advanced",
    label: "Retraso de la alarma del cajón",
    description: "Tiempo de espera en segundos antes de activar la alarma de cajón abierto (0–60).",
    kind: "number",
    wireOffset: "0x1B",
    min: 0,
    max: 60,
    unit: "s",
  },
  {
    key: "network_error_alarm",
    code: "NEA",
    tab: "advanced",
    group: "adv_advanced",
    label: "Alarma de error de red",
    description: "Emite una alerta cuando la báscula detecta un error de comunicación en red.",
    kind: "boolean",
    wireOffset: "0x1C",
  },
  {
    key: "reprice_total_control",
    code: "RPTC",
    tab: "advanced",
    group: "adv_advanced",
    label: "Control del total de nuevos precios",
    description: "Define si las operaciones de nuevo precio se acumulan en totales.",
    kind: "boolean",
    wireOffset: "0x2C",
  },
  {
    key: "reprice_weight_entry_control",
    code: "RWEC",
    tab: "advanced",
    group: "adv_advanced",
    label: "Control de indicación de peso de nuevos precios",
    description:
      "Determina si el peso para re-etiquetar precio se introduce manualmente o se pesa.",
    kind: "enum",
    wireOffset: "0x2B",
    options: [
      { value: 0, label: "Entrada manual" },
      { value: 1, label: "Pesado en báscula" },
    ],
  },
  {
    key: "reprice_barcode_format_id",
    code: "BIDRP",
    tab: "advanced",
    group: "adv_advanced",
    label: "ID del formato de código de barras (nuevo precio)",
    description: "Formato de código de barras aplicado a etiquetas de nuevo precio (0–32).",
    kind: "number",
    wireOffset: "0x2A",
    min: 0,
    max: 32,
  },
  {
    key: "passport_barcode_type",
    code: "PBT",
    tab: "advanced",
    group: "adv_advanced",
    label: "Tipo de código de barras de pasaporte",
    description: "Simbología de código de barras usada en etiquetas de pasaporte.",
    kind: "enum",
    wireOffset: "0x2D",
    options: [
      { value: 0, label: "Code 128" },
      { value: 1, label: "PDF417" },
      { value: 2, label: "Databar Expanded" },
    ],
  },
  {
    key: "display_logo_type",
    code: "DLT",
    tab: "advanced",
    group: "adv_advanced",
    label: "Mostrar tipo de logotipo",
    description: "Contenido mostrado en la pantalla de cliente en reposo.",
    kind: "enum",
    wireOffset: "0x35",
    options: [
      { value: 0, label: "Logotipo predefinido" },
      { value: 1, label: "Logotipo de usuario" },
      { value: 2, label: "Mensaje de ventas" },
    ],
  },
  {
    key: "display_media_id",
    code: "MEIDD",
    tab: "advanced",
    group: "adv_advanced",
    label: "ID de medios (Visualización) (General)",
    description: "ID del logotipo o medio mostrado en la pantalla de la báscula (0–99).",
    kind: "number",
    wireOffset: "0x36",
    min: 0,
    max: 99,
  },
  {
    key: "euro_label_printing",
    code: "ELP",
    tab: "advanced",
    group: "adv_advanced",
    label: "Impresión de etiqueta en euros",
    description: "Controla la impresión de precios convertidos en euros en etiquetas.",
    kind: "enum",
    wireOffset: "0x11",
    options: [
      { value: 0, label: "Ninguno" },
      { value: 1, label: "Precios unitario y total" },
      { value: 2, label: "Solo precio total" },
    ],
  },
  {
    key: "euro_receipt_printing",
    code: "ERP",
    tab: "advanced",
    group: "adv_advanced",
    label: "Impresión de recibo en euros",
    description: "Imprime importes equivalentes en euros en los recibos.",
    kind: "boolean",
    wireOffset: "0x10",
  },
  {
    key: "receipt_left_margin_offset",
    code: "RLMO",
    tab: "advanced",
    group: "adv_advanced",
    label: "Ajuste del margen izquierdo del recibo",
    description: "Desplazamiento del margen izquierdo al imprimir tickets (0–99).",
    kind: "number",
    wireOffset: "0x26",
    min: 0,
    max: 99,
  },
  {
    key: "receipt_barcode_height",
    code: "RBH",
    tab: "advanced",
    group: "adv_advanced",
    label: "Altura del código de barras del recibo",
    description: "Altura del código de barras impreso en recibos (5–20 mm).",
    kind: "number",
    wireOffset: "0x4B",
    min: 5,
    max: 20,
    unit: "mm",
  },
  {
    key: "euro_warning_printing",
    code: "EWP",
    tab: "advanced",
    group: "adv_advanced",
    label: "Impresión de aviso de euro",
    description: "Imprime el texto informativo de conversión a euro.",
    kind: "boolean",
    wireOffset: "0x12",
  },
  {
    key: "label_print_speed",
    code: "LPS",
    tab: "advanced",
    group: "adv_advanced",
    label: "Velocidad de impresión de etiquetas",
    description: "Velocidad del motor térmico al imprimir etiquetas (30–100%).",
    kind: "number",
    wireOffset: "0x2F..0x30",
    min: 30,
    max: 100,
    unit: "%",
  },
  {
    key: "print_key_setup",
    code: "PKS",
    tab: "advanced",
    group: "adv_advanced",
    label: "Configuración de tecla de impresión",
    description: "Tecla asignada para disparar la impresión.",
    kind: "enum",
    wireOffset: "0x2E",
    options: [
      { value: 0, label: "Tecla Total" },
      { value: 1, label: "Tecla Subtotal" },
    ],
  },
  {
    key: "symbol_printing",
    code: "SYP",
    tab: "advanced",
    group: "adv_advanced",
    label: "Impresión del símbolo",
    description: "Activa la impresión de símbolos gráficos configurados.",
    kind: "boolean",
    wireOffset: "0x0A",
  },
  {
    key: "label_detect",
    code: "LDT",
    tab: "advanced",
    group: "adv_advanced",
    label: "Detección de etiqueta",
    description: "Habilita el sensor óptico de etiqueta tomada antes de imprimir la siguiente.",
    kind: "boolean",
    wireOffset: "0x13",
  },
  {
    key: "print_format_type_p2",
    code: "LFTP2",
    tab: "advanced",
    group: "adv_advanced",
    label: "Tipo de formato de impresión (impresora 2)",
    description: "Tipo de formato de etiqueta utilizado por la impresora 2.",
    kind: "enum",
    wireOffset: "0x06",
    options: [
      { value: 0, label: "Cerrado (predefinido)" },
      { value: 1, label: "Abierto (programable)" },
    ],
  },
  {
    key: "print_format_type_p1",
    code: "LFTP1",
    tab: "advanced",
    group: "adv_advanced",
    label: "Tipo de formato de impresión (impresora 1)",
    description: "Tipo de formato de etiqueta utilizado por la impresora 1.",
    kind: "enum",
    wireOffset: "0x04",
    options: [
      { value: 0, label: "Cerrado (predefinido)" },
      { value: 1, label: "Abierto (programable)" },
    ],
  },
  {
    key: "printer2_print_speed",
    code: "PPS",
    tab: "advanced",
    group: "adv_advanced",
    label: "Velocidad de impresión de impresora 2",
    description: "Velocidad del motor térmico de la impresora 2 (30–100%).",
    kind: "number",
    wireOffset: "0x33..0x34",
    min: 30,
    max: 100,
    unit: "%",
  },
  {
    key: "printer2_operation_mode",
    code: "P2OM",
    tab: "advanced",
    group: "adv_advanced",
    label: "Modo de funcionamiento de impresora 2",
    description: "Define qué tipos de documentos imprime la segunda impresora.",
    kind: "enum",
    wireOffset: "0x25",
    options: [
      { value: 0, label: "Desactivado" },
      { value: 1, label: "Recibo e informe" },
      { value: 2, label: "Etiqueta" },
      { value: 3, label: "Recibo, informe y etiqueta" },
    ],
  },
  {
    key: "receipt_print_speed",
    code: "RPS",
    tab: "advanced",
    group: "adv_advanced",
    label: "Velocidad de impresión de recibo",
    description: "Velocidad del motor térmico al imprimir recibos (30–140%).",
    kind: "number",
    wireOffset: "0x31..0x32",
    min: 30,
    max: 140,
    unit: "%",
  },
  {
    key: "label_taken_message_control",
    code: "LTMC",
    tab: "advanced",
    group: "adv_advanced",
    label: "Control de mensaje de recogida de etiqueta",
    description:
      'Controla si se muestra el aviso "Retire etiqueta" cuando la detección de etiqueta está activa.',
    kind: "enum",
    wireOffset: "0x4D",
    options: [
      { value: 0, label: "Mensaje activado" },
      { value: 1, label: "Mensaje desactivado" },
    ],
  },
  {
    key: "machine_message_id",
    code: "STRIDMM",
    tab: "advanced",
    group: "adv_advanced",
    label: "ID de mensaje (mensaje de máquina)",
    description: "ID del mensaje de ventas asociado a la máquina (0–99).",
    kind: "number",
    wireOffset: "0x1D",
    min: 0,
    max: 99,
  },
  {
    key: "key_layout_sales_mode",
    code: "KLSM",
    tab: "advanced",
    group: "adv_advanced",
    label: "Disposición de tecla - Modo de ventas",
    description: "Disposición del teclado físico durante la operación de ventas.",
    kind: "enum",
    wireOffset: "0x15",
    options: [
      { value: 0, label: "M Europeo tecla precio" },
      { value: 1, label: "M Europeo tecla doble" },
      { value: 2, label: "M EE.UU." },
      { value: 3, label: "M2 Europeo tecla precio" },
      { value: 4, label: "M2 Europeo tecla doble" },
      { value: 5, label: "M2 EE.UU." },
    ],
  },
  {
    key: "key_layout_manager_mode",
    code: "KLMM",
    tab: "advanced",
    group: "adv_advanced",
    label: "Disposición de tecla - Modo administrador",
    description: "Disposición del teclado físico en modo administrador.",
    kind: "enum",
    wireOffset: "0x16",
    options: [
      { value: 0, label: "M series QWERTY" },
      { value: 1, label: "M series ABCDEF" },
      { value: 2, label: "M series Griego" },
      { value: 3, label: "M series Turco" },
      { value: 4, label: "M series Árabe" },
      { value: 5, label: "M2 series QWERTY" },
      { value: 6, label: "M2 series ABCDEF" },
      { value: 7, label: "M2 series Griego" },
      { value: 8, label: "M2 series Turco" },
      { value: 9, label: "M2 series Árabe" },
      { value: 10, label: "M2 series Cirílico" },
    ],
  },
  {
    key: "payment_mode_keyboard",
    code: "PMK",
    tab: "advanced",
    group: "adv_advanced",
    label: "ID de teclado (Modo de pago)",
    description: "ID de teclado activo en modo de pago (0–999999).",
    kind: "number",
    wireOffset: "0x47..0x4A",
    min: 0,
    max: 999999,
  },
  {
    key: "label_operation_keyboard",
    code: "LOK",
    tab: "advanced",
    group: "adv_advanced",
    label: "Teclado de funcionamiento de etiqueta",
    description: "ID de teclado usado durante operaciones de etiqueta (0–999999).",
    kind: "number",
    wireOffset: "0x3B..0x3E",
    min: 0,
    max: 999999,
  },
  {
    key: "prepack_operation_keyboard",
    code: "POK",
    tab: "advanced",
    group: "adv_advanced",
    label: "Teclado de operación de pre-envasado",
    description: "ID de teclado usado en modo pre-envasado (0–999999).",
    kind: "number",
    wireOffset: "0x3F..0x42",
    min: 0,
    max: 999999,
  },
  {
    key: "receipt_operation_keyboard",
    code: "ROK",
    tab: "advanced",
    group: "adv_advanced",
    label: "Teclado de operación de recibo",
    description: "ID de teclado usado en modo recibo (0–999999).",
    kind: "number",
    wireOffset: "0x37..0x3A",
    min: 0,
    max: 999999,
  },
  {
    key: "subtotal_mode_keyboard",
    code: "SMK",
    tab: "advanced",
    group: "adv_advanced",
    label: "Teclado de modo subtotal",
    description: "ID de teclado usado en modo subtotal (0–999999).",
    kind: "number",
    wireOffset: "0x43..0x46",
    min: 0,
    max: 999999,
  },
  {
    key: "eft_system_id",
    code: "EFTID",
    tab: "advanced",
    group: "adv_advanced",
    label: "ID de sistema EFT (transferencia electrónica de fondos)",
    description: "Identificador del terminal/sistema EFT conectado (0–10).",
    kind: "number",
    wireOffset: "0x4F",
    min: 0,
    max: 10,
  },
  {
    key: "keyboard_design_user_functions_id",
    code: "KDIDU",
    tab: "advanced",
    group: "adv_advanced",
    label: "ID de diseño de teclado (Funciones de usuario)",
    description: "ID de referencia del diseño de teclado para funciones de usuario.",
    kind: "number",
    wireOffset: null,
    min: 0,
    max: 999999,
  },
  {
    key: "machine_message_category_id",
    code: "STTIDMM",
    tab: "advanced",
    group: "adv_advanced",
    label: "ID de categoría de mensaje (mensaje de máquina)",
    description: "Categoría de tabla de mensajes usada para el mensaje de máquina.",
    kind: "enum",
    wireOffset: null,
    options: [{ value: 14, label: "14 — Mensaje de ventas" }],
  },
];

export interface MachineDefaultDiff {
  field: MachineDefaultFieldSpec;
  before: number | boolean;
  after: number | boolean;
}

/**
 * Merges a partial/legacy persisted config object with `DEFAULT_MACHINE_DEFAULTS`.
 */
export function normalizeMachineDefaults(
  partial?: Partial<MachineDefaultsConfig> | null,
): MachineDefaultsConfig {
  return {
    ...DEFAULT_MACHINE_DEFAULTS,
    ...(partial ?? {}),
  };
}

/**
 * Computes field-level diffs between a baseline config and a candidate config.
 */
export function diffMachineDefaults(
  baseline: MachineDefaultsConfig,
  current: MachineDefaultsConfig,
): MachineDefaultDiff[] {
  const diffs: MachineDefaultDiff[] = [];
  for (const field of MACHINE_DEFAULT_FIELDS) {
    const before = baseline[field.key];
    const after = current[field.key];
    if (before !== after) {
      diffs.push({ field, before, after });
    }
  }
  return diffs;
}

/**
 * Clamps a numeric value to a field's configured min/max range (if present).
 */
export function clampMachineDefaultNumber(
  field: MachineDefaultFieldSpec,
  rawValue: number,
): number {
  const safe = Number.isFinite(rawValue) ? Math.trunc(rawValue) : (field.min ?? 0);
  const lo = field.min !== undefined ? Math.max(field.min, safe) : safe;
  return field.max !== undefined ? Math.min(field.max, lo) : lo;
}
