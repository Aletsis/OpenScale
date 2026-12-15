use openscale_driver::DriverError;
use serde::{Deserialize, Serialize};

pub const MACHINE_PARAMS_LEN: usize = 80;
/// Offset of default department ID (`DID`, `0..=99`) in `ASSETINFO` (`CMD=121, CVN=8000`) payload.
pub const ASSETINFO_DEPT_ID_OFFSET: usize = 0x87;
/// Length of the `MACHINE_DEPT_ASSIGN` (`CMD=40, CVN=11`) table (32 machine slots, `MID 0..=31`).
pub const DEPT_ASSIGN_LEN: usize = 32;
/// Length of the `ADVERT_ASSIGN` (`CMD=44, CVN=11`) write payload (32 machine slots + trailing `0x30` byte).
pub const ADVERT_ASSIGN_LEN: usize = 33;

fn default_true() -> bool {
    true
}

fn default_one_u8() -> u8 {
    1
}

fn default_print_speed() -> u16 {
    100
}

fn default_receipt_barcode_height() -> u8 {
    20
}

/// Complete 80-byte wrapper for `MACHINE_PARAMETERS` (`CMD=24, CVN=8000`).
///
/// Every offset, endianness, and flag polarity is verified against
/// `XsMachineParamP8000::Format()` in MXBusiness (`mos.dll`) and
/// `XS Series_8.0.0.0.xml` (`MACH` table).
///
/// Preserves all untouched/reserved bytes (`raw`) when patching individual parameters.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MachineParameters {
    #[serde(default = "default_raw")]
    pub raw: Vec<u8>,

    // 0x00..0x03 (u32 BE): TRC — Trace Code (0..9999)
    #[serde(default)]
    pub trace_code: u32,

    // 0x04 (u8): LFTP1 — Print Format Type (Printer 1): 0=Closed, 1=Open
    #[serde(default = "default_one_u8")]
    pub print_format_type_p1: u8,
    // 0x05 (u8): PFIDDP1 — Print Format ID (Label Default Printer 1): 0..99
    #[serde(default)]
    pub default_label_p1: u8,
    // 0x06 (u8): LFTP2 — Print Format Type (Printer 2): 0=Closed, 1=Open
    #[serde(default = "default_one_u8")]
    pub print_format_type_p2: u8,
    // 0x07 (u8): PFIDDP2 — Print Format ID (Label Default Printer 2): 0..99
    #[serde(default)]
    pub default_label_p2: u8,
    // 0x08 (u8, inverted on wire): LTYCSM — Label Type (Counter Service Mode): 0=Separate (wire 1), 1=Continuous (wire 0)
    #[serde(default)]
    pub counter_label_type: u8,
    // 0x09 (u8): PTM — Print Mode: 0=On Request, 1=Immediate, 2=Pre-pack
    #[serde(default)]
    pub print_mode: u8,
    // 0x0A (bool): SYP — Symbol Printing
    #[serde(default)]
    pub symbol_printing: bool,
    // 0x0B (bool): SIR — Single Item Receipt
    #[serde(default)]
    pub single_item_receipt: bool,
    // 0x0C (u8): BIDLD — Barcode Format ID (Label Default): 0..32
    #[serde(default)]
    pub default_barcode_id: u8,
    // 0x0D (u8): RBP — Receipt Barcode Printing: 0=No, 1=Yes, 2=Subtotal receipts only
    #[serde(default)]
    pub receipt_barcode_printing: u8,
    // 0x0E (bool): TBP — Talon Barcode Printing
    #[serde(default)]
    pub talon_barcode_printing: bool,
    // 0x0F (bool): TLP — Talon Printing
    #[serde(default)]
    pub talon_printing: bool,
    // 0x10 (bool): ERP — Euro Receipt Printing
    #[serde(default)]
    pub euro_receipt_printing: bool,
    // 0x11 (u8): ELP — Euro Label Printing: 0=None, 1=Unit & Total, 2=Total only
    #[serde(default)]
    pub euro_label_printing: u8,
    // 0x12 (bool): EWP — Euro Warning Printing
    #[serde(default)]
    pub euro_warning_printing: bool,
    // 0x13 (bool): LDT — Label Detect
    #[serde(default = "default_true")]
    pub label_detect: bool,
    // 0x14 (u8): FT — Forced Tare: 0=No restrictions, 1=Always required, 2=Manual not overridden by PLU
    #[serde(default)]
    pub forced_tare: u8,
    // 0x15 (u8): KLSM — Key Layout - Sales Mode (0..5)
    #[serde(default)]
    pub key_layout_sales_mode: u8,
    // 0x16 (u8): KLMM — Key Layout - Manager Mode (0..10)
    #[serde(default)]
    pub key_layout_manager_mode: u8,
    // 0x17 (bool): DR — Duplicate Receipt
    #[serde(default)]
    pub duplicate_receipt: bool,
    // 0x18 (u8): CKMD — Checkout Mode: 0=No, 1=Yes, 2=Yes without float
    #[serde(default)]
    pub checkout_mode: u8,
    // 0x19 (bool): POSM — PoS Mode
    #[serde(default)]
    pub pos_mode: bool,
    // 0x1A (bool): DAL — Drawer Alarm
    #[serde(default)]
    pub drawer_alarm: bool,
    // 0x1B (u8): DAD — Drawer Alarm Delay (0..60 s)
    #[serde(default)]
    pub drawer_alarm_delay: u8,
    // 0x1C (bool): NEA — Network Error Alarm
    #[serde(default)]
    pub network_error_alarm: bool,
    // 0x1D (u8): STRIDMM — Message ID (Machine Message): 0..99
    #[serde(default)]
    pub machine_message_id: u8,
    // 0x1E (u8): OPIDD — Operator ID (Default): 0..99
    #[serde(default)]
    pub default_operator_id: u8,
    // 0x1F (u8): PFIDPL — Print Format ID (Passport Label): 0..99
    #[serde(default)]
    pub passport_label_format_id: u8,
    // 0x20 (bool): SSM — Self Service Mode
    #[serde(default)]
    pub self_service_mode: bool,
    // 0x21 (u8): SSMKC — Self Service Mode Keyboard Configuration: 0=TK only, 1=TK and standard
    #[serde(default)]
    pub self_service_keyboard_config: u8,
    // 0x22 (u8): HLSC + MEIDMH — Wire 0xFF if HLSC==1 (header table), else MEIDMH (0..99)
    #[serde(default = "default_one_u8")]
    pub header_logo_source_control: u8,
    #[serde(default)]
    pub header_media_id: u8,
    // 0x23 (u8): FLSC + MEIDMF — Wire 0xFF if FLSC==1 (footer table), else MEIDMF (0..99)
    #[serde(default = "default_one_u8")]
    pub footer_logo_source_control: u8,
    #[serde(default)]
    pub footer_media_id: u8,
    // 0x24 (bool): BGLPC — Bag Label Print Control
    #[serde(default)]
    pub bag_label_print_control: bool,
    // 0x25 (u8): P2OM — Printer 2 Operation Mode: 0=Disabled, 1=Receipt & Report, 2=Label, 3=All
    #[serde(default = "default_one_u8")]
    pub printer2_operation_mode: u8,
    // 0x26 (u8): RLMO — Receipt Left Margin Offset (0..99)
    #[serde(default)]
    pub receipt_left_margin_offset: u8,
    // 0x27 (u8): DL + DLC — Wire 0 if !DL, else DLC (0..9)
    #[serde(default)]
    pub duplicate_label: bool,
    #[serde(default = "default_one_u8")]
    pub duplicate_label_count: u8,
    // 0x28 (bool): OSLM — One Shot Label Mode
    #[serde(default)]
    pub one_shot_label_mode: bool,
    // 0x29 (u8): PFIDRP — Print Format ID (Re-price): 0..99
    #[serde(default)]
    pub reprice_label_format_id: u8,
    // 0x2A (u8): BIDRP — Barcode Format ID (Re-price): 0..32
    #[serde(default)]
    pub reprice_barcode_format_id: u8,
    // 0x2B (u8): RWEC — Re-price Weight Entry Control: 0=Manual, 1=Weighed
    #[serde(default)]
    pub reprice_weight_entry_control: u8,
    // 0x2C (bool): RPTC — Re-price Total Control
    #[serde(default)]
    pub reprice_total_control: bool,
    // 0x2D (u8): PBT — Passport Barcode Type: 0=Code 128, 1=PDF417, 2=Databar Expanded
    #[serde(default)]
    pub passport_barcode_type: u8,
    // 0x2E (u8): PKS — Print Key Setup: 0=Total Key, 1=Sub Total Key
    #[serde(default)]
    pub print_key_setup: u8,
    // 0x2F..0x30 (u16 BE): LPS — Label Print Speed (30..100%)
    #[serde(default = "default_print_speed")]
    pub label_print_speed: u16,
    // 0x31..0x32 (u16 BE): RPS — Receipt Print Speed (30..140%)
    #[serde(default = "default_print_speed")]
    pub receipt_print_speed: u16,
    // 0x33..0x34 (u16 BE): PPS — Printer 2 Print Speed (30..100%)
    #[serde(default = "default_print_speed")]
    pub printer2_print_speed: u16,
    // 0x35 (u8): DLT — Display Logo Type: 0=Default logo, 1=User logo, 2=Sales message
    #[serde(default)]
    pub display_logo_type: u8,
    // 0x36 (u8): MEIDD — Media ID (Display) (General): 0..99
    #[serde(default)]
    pub display_media_id: u8,
    // 0x37..0x3A (u32 BE): ROK — Receipt Operation Keyboard (0..999999)
    #[serde(default)]
    pub receipt_operation_keyboard: u32,
    // 0x3B..0x3E (u32 BE): LOK — Label Operation Keyboard (0..999999)
    #[serde(default)]
    pub label_operation_keyboard: u32,
    // 0x3F..0x42 (u32 BE): POK — Pre-pack Operation Keyboard (0..999999)
    #[serde(default)]
    pub prepack_operation_keyboard: u32,
    // 0x43..0x46 (u32 BE): SMK — Sub-total Mode Keyboard (0..999999)
    #[serde(default)]
    pub subtotal_mode_keyboard: u32,
    // 0x47..0x4A (u32 BE): PMK — Keyboard ID (Payment Mode) (0..999999)
    #[serde(default)]
    pub payment_mode_keyboard: u32,
    // 0x4B (u8): RBH — Receipt Barcode Height (5..20)
    #[serde(default = "default_receipt_barcode_height")]
    pub receipt_barcode_height: u8,
    // 0x4D (u8, inverted on wire): LTMC — Label Taken Message Control: 0=Enabled (wire 1), 1=Disabled (wire 0)
    #[serde(default)]
    pub label_taken_message_control: u8,
    // 0x4E (bool): TBRF — Tear Bar Fitted
    #[serde(default)]
    pub tear_bar_fitted: bool,
    // 0x4F (u8): EFTID — EFT System ID (0..10)
    #[serde(default)]
    pub eft_system_id: u8,

    // DID — Default Department ID (0..99).
    // Read from ASSETINFO (`CMD=121, CVN=8000`, payload offset `0x87`) and written via
    // MACHINE_DEPT_ASSIGN (`CMD=40, CVN=11`, 32-byte table indexed by machine `net_id` 0..=31).
    #[serde(default)]
    pub department_id: u8,

    // AID — Default Advert ID (0..99).
    // Read and written via ADVERT_ASSIGN (`CMD=44, CVN=11`, 32 machine slots indexed by `net_id` 0..=31).
    #[serde(default)]
    pub advert_id: u8,
}

fn default_raw() -> Vec<u8> {
    vec![0u8; MACHINE_PARAMS_LEN]
}

impl MachineParameters {
    pub fn decode(bytes: &[u8]) -> Result<Self, DriverError> {
        if bytes.len() < MACHINE_PARAMS_LEN {
            return Err(DriverError::Protocol {
                code: None,
                message: format!(
                    "MACHINE_PARAMETERS payload too short: {} bytes (expected {MACHINE_PARAMS_LEN})",
                    bytes.len()
                ),
            });
        }
        let raw = bytes[..MACHINE_PARAMS_LEN].to_vec();

        let (header_logo_source_control, header_media_id) = if raw[0x22] == 0xFF {
            (1, 0)
        } else {
            (0, raw[0x22])
        };
        let (footer_logo_source_control, footer_media_id) = if raw[0x23] == 0xFF {
            (1, 0)
        } else {
            (0, raw[0x23])
        };
        let (duplicate_label, duplicate_label_count) = if raw[0x27] > 0 {
            (true, raw[0x27])
        } else {
            (false, 1)
        };

        Ok(Self {
            trace_code: u32::from_be_bytes([raw[0x00], raw[0x01], raw[0x02], raw[0x03]]),
            print_format_type_p1: raw[0x04],
            default_label_p1: raw[0x05],
            print_format_type_p2: raw[0x06],
            default_label_p2: raw[0x07],
            // LTYCSM: wire 1 = separate (0), wire 0 = continuous (1)
            counter_label_type: u8::from(raw[0x08] == 0),
            print_mode: raw[0x09],
            symbol_printing: raw[0x0A] != 0,
            single_item_receipt: raw[0x0B] != 0,
            default_barcode_id: raw[0x0C],
            receipt_barcode_printing: raw[0x0D],
            talon_barcode_printing: raw[0x0E] != 0,
            talon_printing: raw[0x0F] != 0,
            euro_receipt_printing: raw[0x10] != 0,
            euro_label_printing: raw[0x11],
            euro_warning_printing: raw[0x12] != 0,
            label_detect: raw[0x13] != 0,
            forced_tare: raw[0x14],
            key_layout_sales_mode: raw[0x15],
            key_layout_manager_mode: raw[0x16],
            duplicate_receipt: raw[0x17] != 0,
            checkout_mode: raw[0x18],
            pos_mode: raw[0x19] != 0,
            drawer_alarm: raw[0x1A] != 0,
            drawer_alarm_delay: raw[0x1B],
            network_error_alarm: raw[0x1C] != 0,
            machine_message_id: raw[0x1D],
            default_operator_id: raw[0x1E],
            passport_label_format_id: raw[0x1F],
            self_service_mode: raw[0x20] != 0,
            self_service_keyboard_config: raw[0x21],
            header_logo_source_control,
            header_media_id,
            footer_logo_source_control,
            footer_media_id,
            bag_label_print_control: raw[0x24] != 0,
            printer2_operation_mode: raw[0x25],
            receipt_left_margin_offset: raw[0x26],
            duplicate_label,
            duplicate_label_count,
            one_shot_label_mode: raw[0x28] != 0,
            reprice_label_format_id: raw[0x29],
            reprice_barcode_format_id: raw[0x2A],
            reprice_weight_entry_control: raw[0x2B],
            reprice_total_control: raw[0x2C] != 0,
            passport_barcode_type: raw[0x2D],
            print_key_setup: raw[0x2E],
            label_print_speed: u16::from_be_bytes([raw[0x2F], raw[0x30]]),
            receipt_print_speed: u16::from_be_bytes([raw[0x31], raw[0x32]]),
            printer2_print_speed: u16::from_be_bytes([raw[0x33], raw[0x34]]),
            display_logo_type: raw[0x35],
            display_media_id: raw[0x36],
            receipt_operation_keyboard: u32::from_be_bytes([
                raw[0x37], raw[0x38], raw[0x39], raw[0x3A],
            ]),
            label_operation_keyboard: u32::from_be_bytes([
                raw[0x3B], raw[0x3C], raw[0x3D], raw[0x3E],
            ]),
            prepack_operation_keyboard: u32::from_be_bytes([
                raw[0x3F], raw[0x40], raw[0x41], raw[0x42],
            ]),
            subtotal_mode_keyboard: u32::from_be_bytes([
                raw[0x43], raw[0x44], raw[0x45], raw[0x46],
            ]),
            payment_mode_keyboard: u32::from_be_bytes([raw[0x47], raw[0x48], raw[0x49], raw[0x4A]]),
            receipt_barcode_height: raw[0x4B],
            // LTMC: wire 1 = message enabled (0), wire 0 = message disabled (1)
            label_taken_message_control: u8::from(raw[0x4D] == 0),
            tear_bar_fitted: raw[0x4E] != 0,
            eft_system_id: raw[0x4F],
            department_id: 0,
            advert_id: 0,
            raw,
        })
    }

    /// Patches all typed fields back into the preserved 80-byte buffer.
    pub fn encode(&self) -> Result<[u8; MACHINE_PARAMS_LEN], DriverError> {
        if self.raw.len() < MACHINE_PARAMS_LEN {
            return Err(DriverError::Protocol {
                code: None,
                message: format!(
                    "MACHINE_PARAMETERS raw buffer too short: {} bytes",
                    self.raw.len()
                ),
            });
        }
        let mut out = [0u8; MACHINE_PARAMS_LEN];
        out.copy_from_slice(&self.raw[..MACHINE_PARAMS_LEN]);

        out[0x00..0x04].copy_from_slice(&self.trace_code.to_be_bytes());
        out[0x04] = self.print_format_type_p1;
        out[0x05] = self.default_label_p1;
        out[0x06] = self.print_format_type_p2;
        out[0x07] = self.default_label_p2;
        // LTYCSM: 0 (separate) -> wire 1, 1 (continuous) -> wire 0
        out[0x08] = u8::from(self.counter_label_type == 0);
        out[0x09] = self.print_mode;
        out[0x0A] = u8::from(self.symbol_printing);
        out[0x0B] = u8::from(self.single_item_receipt);
        out[0x0C] = self.default_barcode_id;
        out[0x0D] = self.receipt_barcode_printing;
        out[0x0E] = u8::from(self.talon_barcode_printing);
        out[0x0F] = u8::from(self.talon_printing);
        out[0x10] = u8::from(self.euro_receipt_printing);
        out[0x11] = self.euro_label_printing;
        out[0x12] = u8::from(self.euro_warning_printing);
        out[0x13] = u8::from(self.label_detect);
        out[0x14] = self.forced_tare;
        out[0x15] = self.key_layout_sales_mode;
        out[0x16] = self.key_layout_manager_mode;
        out[0x17] = u8::from(self.duplicate_receipt);
        out[0x18] = self.checkout_mode;
        out[0x19] = u8::from(self.pos_mode);
        out[0x1A] = u8::from(self.drawer_alarm);
        out[0x1B] = self.drawer_alarm_delay;
        out[0x1C] = u8::from(self.network_error_alarm);
        out[0x1D] = self.machine_message_id;
        out[0x1E] = self.default_operator_id;
        out[0x1F] = self.passport_label_format_id;
        out[0x20] = u8::from(self.self_service_mode);
        out[0x21] = self.self_service_keyboard_config;
        out[0x22] = if self.header_logo_source_control != 0 {
            0xFF
        } else {
            self.header_media_id
        };
        out[0x23] = if self.footer_logo_source_control != 0 {
            0xFF
        } else {
            self.footer_media_id
        };
        out[0x24] = u8::from(self.bag_label_print_control);
        out[0x25] = self.printer2_operation_mode;
        out[0x26] = self.receipt_left_margin_offset;
        out[0x27] = if self.duplicate_label {
            self.duplicate_label_count
        } else {
            0
        };
        out[0x28] = u8::from(self.one_shot_label_mode);
        out[0x29] = self.reprice_label_format_id;
        out[0x2A] = self.reprice_barcode_format_id;
        out[0x2B] = self.reprice_weight_entry_control;
        out[0x2C] = u8::from(self.reprice_total_control);
        out[0x2D] = self.passport_barcode_type;
        out[0x2E] = self.print_key_setup;
        out[0x2F..0x31].copy_from_slice(&self.label_print_speed.to_be_bytes());
        out[0x31..0x33].copy_from_slice(&self.receipt_print_speed.to_be_bytes());
        out[0x33..0x35].copy_from_slice(&self.printer2_print_speed.to_be_bytes());
        out[0x35] = self.display_logo_type;
        out[0x36] = self.display_media_id;
        out[0x37..0x3B].copy_from_slice(&self.receipt_operation_keyboard.to_be_bytes());
        out[0x3B..0x3F].copy_from_slice(&self.label_operation_keyboard.to_be_bytes());
        out[0x3F..0x43].copy_from_slice(&self.prepack_operation_keyboard.to_be_bytes());
        out[0x43..0x47].copy_from_slice(&self.subtotal_mode_keyboard.to_be_bytes());
        out[0x47..0x4B].copy_from_slice(&self.payment_mode_keyboard.to_be_bytes());
        out[0x4B] = self.receipt_barcode_height;
        // 0x4C preserved from self.raw
        // LTMC: 0 (message enabled) -> wire 1, 1 (message disabled) -> wire 0
        out[0x4D] = u8::from(self.label_taken_message_control == 0);
        out[0x4E] = u8::from(self.tear_bar_fitted);
        out[0x4F] = self.eft_system_id;

        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn machine_parameters_preserves_reserved_byte_on_roundtrip() {
        let mut raw = [0u8; MACHINE_PARAMS_LEN];
        raw[0x4C] = 0xAB; // reserved byte
        raw[0x09] = 2; // Pre-pack
        raw[0x20] = 1; // Self-service
        raw[0x2F..0x31].copy_from_slice(&80u16.to_be_bytes()); // Label print speed 80%
        raw[0x31..0x33].copy_from_slice(&140u16.to_be_bytes()); // Receipt print speed 140%

        let mut params = MachineParameters::decode(&raw).unwrap();
        assert_eq!(params.print_mode, 2);
        assert!(params.self_service_mode);
        assert_eq!(params.label_print_speed, 80);
        assert_eq!(params.receipt_print_speed, 140);

        params.print_mode = 0; // On request
        let encoded = params.encode().unwrap();
        assert_eq!(encoded[0x4C], 0xAB);
        assert_eq!(encoded[0x09], 0);
        assert_eq!(encoded[0x20], 1);
        assert_eq!(u16::from_be_bytes([encoded[0x2F], encoded[0x30]]), 80);
        assert_eq!(u16::from_be_bytes([encoded[0x31], encoded[0x32]]), 140);
    }

    #[test]
    fn encodes_and_decodes_inverted_and_composite_fields_per_mos_dll() {
        let mut raw = [0u8; MACHINE_PARAMS_LEN];
        raw[0x08] = 1; // LTYCSM separate -> MX 0
        raw[0x22] = 0xFF; // HLSC=1 (header table)
        raw[0x23] = 7; // FLSC=0, MEIDMF=7
        raw[0x27] = 3; // DL=true, DLC=3
        raw[0x37..0x3B].copy_from_slice(&123_456u32.to_be_bytes()); // ROK
        raw[0x4B] = 18; // RBH
        raw[0x4D] = 1; // LTMC enabled -> MX 0
        raw[0x4F] = 5; // EFTID

        let mut params = MachineParameters::decode(&raw).unwrap();
        assert_eq!(params.counter_label_type, 0);
        assert_eq!(params.header_logo_source_control, 1);
        assert_eq!(params.header_media_id, 0);
        assert_eq!(params.footer_logo_source_control, 0);
        assert_eq!(params.footer_media_id, 7);
        assert!(params.duplicate_label);
        assert_eq!(params.duplicate_label_count, 3);
        assert_eq!(params.receipt_operation_keyboard, 123_456);
        assert_eq!(params.receipt_barcode_height, 18);
        assert_eq!(params.label_taken_message_control, 0);
        assert_eq!(params.eft_system_id, 5);

        // Flip inverted and composite fields and re-encode
        params.counter_label_type = 1; // continuous -> wire 0
        params.header_logo_source_control = 0;
        params.header_media_id = 12;
        params.footer_logo_source_control = 1;
        params.duplicate_label = false;
        params.label_taken_message_control = 1; // disabled -> wire 0

        let encoded = params.encode().unwrap();
        assert_eq!(encoded[0x08], 0);
        assert_eq!(encoded[0x22], 12);
        assert_eq!(encoded[0x23], 0xFF);
        assert_eq!(encoded[0x27], 0);
        assert_eq!(encoded[0x4D], 0);
    }

    #[test]
    fn rejects_short_payloads() {
        assert!(MachineParameters::decode(&[0u8; 10]).is_err());
        let mut p = MachineParameters::decode(&[0u8; MACHINE_PARAMS_LEN]).unwrap();
        p.raw = vec![0u8; 10];
        assert!(p.encode().is_err());
    }

    #[test]
    fn serde_defaults_match_mxbusiness_spec() {
        let params: MachineParameters = serde_json::from_str("{}").unwrap();
        assert_eq!(params.raw, vec![0u8; MACHINE_PARAMS_LEN]);
        assert!(params.label_detect);
        assert_eq!(params.print_format_type_p1, 1);
        assert_eq!(params.print_format_type_p2, 1);
        assert_eq!(params.header_logo_source_control, 1);
        assert_eq!(params.footer_logo_source_control, 1);
        assert_eq!(params.printer2_operation_mode, 1);
        assert_eq!(params.duplicate_label_count, 1);
        assert_eq!(params.label_print_speed, 100);
        assert_eq!(params.receipt_print_speed, 100);
        assert_eq!(params.printer2_print_speed, 100);
        assert_eq!(params.receipt_barcode_height, 20);
        assert!(params.encode().is_ok());
    }

    #[test]
    fn decodes_and_encodes_all_boolean_and_composite_zero_states() {
        // All-zero buffer: every boolean flag must decode to false, and
        // raw[0x27] == 0 must decode to duplicate_label=false, count=1.
        let zeros = [0u8; MACHINE_PARAMS_LEN];
        let p = MachineParameters::decode(&zeros).unwrap();
        assert!(!p.symbol_printing);
        assert!(!p.single_item_receipt);
        assert!(!p.talon_barcode_printing);
        assert!(!p.talon_printing);
        assert!(!p.euro_receipt_printing);
        assert!(!p.euro_warning_printing);
        assert!(!p.label_detect);
        assert!(!p.duplicate_receipt);
        assert!(!p.pos_mode);
        assert!(!p.drawer_alarm);
        assert!(!p.network_error_alarm);
        assert!(!p.self_service_mode);
        assert!(!p.bag_label_print_control);
        assert!(!p.one_shot_label_mode);
        assert!(!p.reprice_total_control);
        assert!(!p.tear_bar_fitted);
        assert!(!p.duplicate_label);
        assert_eq!(p.duplicate_label_count, 1);
        assert_eq!(p.counter_label_type, 1);
        assert_eq!(p.label_taken_message_control, 1);

        // Set every boolean byte to 1 and verify decode + roundtrip encode.
        let mut ones = [0u8; MACHINE_PARAMS_LEN];
        for offset in [
            0x0A, 0x0B, 0x0E, 0x0F, 0x10, 0x12, 0x13, 0x17, 0x19, 0x1A, 0x1C, 0x20, 0x24, 0x28,
            0x2C, 0x4E,
        ] {
            ones[offset] = 1;
        }
        let p = MachineParameters::decode(&ones).unwrap();
        assert!(p.symbol_printing);
        assert!(p.single_item_receipt);
        assert!(p.talon_barcode_printing);
        assert!(p.talon_printing);
        assert!(p.euro_receipt_printing);
        assert!(p.euro_warning_printing);
        assert!(p.label_detect);
        assert!(p.duplicate_receipt);
        assert!(p.pos_mode);
        assert!(p.drawer_alarm);
        assert!(p.network_error_alarm);
        assert!(p.self_service_mode);
        assert!(p.bag_label_print_control);
        assert!(p.one_shot_label_mode);
        assert!(p.reprice_total_control);
        assert!(p.tear_bar_fitted);
        assert_eq!(p.encode().unwrap(), ones);
    }
}
