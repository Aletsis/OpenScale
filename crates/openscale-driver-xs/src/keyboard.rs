use openscale_domain::KeyboardKeyProgram;
use openscale_driver::DriverError;

/// Exact payload size of Avery Berkel XS `KEY:WRITE` / `KEY:READONE` (`CMD = 119 / 0x77`, `CVN = 8000`).
/// Verified against `XsKeyProgramP8000::Format()`, `BuildHeader()`, and `ConvertToNetwork()` in `mos.dll`.
pub const KEY_PROGRAM_PAYLOAD_LEN: usize = 56;

/// MXBusiness keyboard type for Avery Berkel XS 58-key dedicated keyboard.
pub const KTY_XS_STANDARD: u8 = 54;
/// MXBusiness keyboard type for Avery Berkel XS TK (tactile, up to 104 keys).
pub const KTY_XS_TK: u8 = 55;
/// MXBusiness keyboard type for dynamic / soft keyboards.
pub const KTY_DYNAMIC_PRIMARY: u8 = 16;
pub const KTY_DYNAMIC_SECONDARY: u8 = 17;

/// Wire offset added to logical key positions (`1..=58`) on XS standard keyboards (`KTY = 54`).
const XS_STANDARD_KP_OFFSET: u16 = 24;

/// Encodes a single `KeyboardKeyProgram` into the 56-byte big-endian wire payload for
/// Avery Berkel XS / M-Series `CMD_KEY_PROGRAM` (`CMD = 119`, `CVN = 8000`, `ACTION = 'D'`).
///
/// Layout (relative to payload start, after the 51-byte `ABcmdheader`):
/// - `0x00..0x04` (`u32 BE`): `KID` (`1` for physical XS `KTY=54/55`, else `keyboard_id`)
/// - `0x04` (`u8`): `physical_flag` (`1` for physical `KTY != 16 && KTY != 17`, `0` for dynamic)
/// - `0x05..0x07` (`u16 BE`): `KP` (wire key position: `kp + 24` for `KTY=54`, `kp` for `KTY=55`)
/// - `0x07` (`u8`): `scale_fn` (XS function code: `0x01`=PLU, `0x02`=Dept, `0x03`=Op, `0x04`=Tare, etc.)
/// - `0x08` (`u8`): `KS` (`1` = active, `0` = inactive/unassigned)
/// - `0x09..0x11` (`u64 BE`): `key_data` (`((DID << 56) | PLU)` for PLU, or numeric target ID)
/// - `0x11..0x30` (`[u8; 31]`): `TRID` (NUL-terminated CP1252 string, zero-padded)
/// - `0x30..0x38` (`u64 BE`): `GTIN` (0 if unused)
pub fn encode_key_program_payload(
    key: &KeyboardKeyProgram,
) -> Result<[u8; KEY_PROGRAM_PAYLOAD_LEN], DriverError> {
    let is_dynamic =
        key.keyboard_type == KTY_DYNAMIC_PRIMARY || key.keyboard_type == KTY_DYNAMIC_SECONDARY;
    let physical_flag: u8 = if is_dynamic { 0 } else { 1 };

    let wire_kid: u32 = if physical_flag != 0 {
        1
    } else {
        key.keyboard_id.max(1)
    };

    let wire_kp: u16 = match key.keyboard_type {
        KTY_XS_STANDARD => {
            if key.key_position < 1 || key.key_position > 58 {
                return Err(DriverError::Protocol {
                    code: None,
                    message: format!(
                        "XS standard keyboard position {} out of range 1..=58",
                        key.key_position
                    ),
                });
            }
            key.key_position + XS_STANDARD_KP_OFFSET
        }
        KTY_XS_TK => {
            if key.key_position < 1 || key.key_position > 104 {
                return Err(DriverError::Protocol {
                    code: None,
                    message: format!(
                        "XS TK keyboard position {} out of range 1..=104",
                        key.key_position
                    ),
                });
            }
            key.key_position
        }
        _ => key.key_position,
    };

    let (scale_fn, key_data): (u8, u64) = match key.operation_id {
        0 => (0x00, 0),
        // PLU (MXBusiness Op 300): key_data = ((DID as u64) << 56) | PLU
        300 => {
            let did = u64::from((key.reference1).min(99));
            let plu = key.reference2 & 0x00FF_FFFF_FFFF_FFFF;
            (0x01, (did << 56) | plu)
        }
        // Department (Temporary 301 / Permanent 316)
        301 | 316 => (0x02, u64::from(key.reference1.min(99))),
        // Operator (302)
        302 => (0x03, u64::from(key.reference1.min(99))),
        // Predefined Tare / Container (303)
        303 => (0x04, u64::from(key.reference1.min(39))),
        // Proportional Tare (144)
        144 => (0x05, u64::from(key.reference1)),
        // Discount (209)
        209 => (0x12, u64::from(key.reference1)),
        // Payment Method (146)
        146 => (0x14, u64::from(key.reference1)),
        // Sub-Menu / Keyboard Link (500)
        500 => (0x3F, u64::from(key.reference1)),
        // Simple key mapped via xskeyp8000.def / xskeyp9100.def
        _ => match key.xs_scale_code {
            Some(code) => (code, 0),
            None => (0x00, 0),
        },
    };

    let key_status: u8 = if key.active && scale_fn != 0 { 1 } else { 0 };

    let mut out = [0u8; KEY_PROGRAM_PAYLOAD_LEN];
    out[0x00..0x04].copy_from_slice(&wire_kid.to_be_bytes());
    out[0x04] = physical_flag;
    out[0x05..0x07].copy_from_slice(&wire_kp.to_be_bytes());
    out[0x07] = scale_fn;
    out[0x08] = key_status;
    out[0x09..0x11].copy_from_slice(&key_data.to_be_bytes());
    // 0x11..0x30 (TRID) and 0x30..0x38 (GTIN) remain zeroed.

    Ok(out)
}

/// Encodes a 56-byte big-endian wire payload for `KEY:READONE` (`CMD = 119`, `ACTION = 'Q'`, `CVN = 8000`).
pub fn encode_key_read_request(
    keyboard_id: u32,
    keyboard_type: u8,
    key_position: u16,
) -> Result<[u8; KEY_PROGRAM_PAYLOAD_LEN], DriverError> {
    let key = KeyboardKeyProgram {
        keyboard_id,
        keyboard_type,
        key_position,
        operation_id: 0,
        xs_scale_code: None,
        reference1: 0,
        reference2: 0,
        active: false,
    };
    encode_key_program_payload(&key)
}

/// Maps an Avery Berkel XS simple `scale_fn` code back to its MXBusiness operation ID.
///
/// Verified against `MXBusiness/SOLEDAD_5.3.4.3419/Drivers/MXAPI/xskeyp9100.def`.
/// Note: `scale_code = 40` (`SUBTOT_DISP_PRINT`) maps to both `157` and `213`; `157` is used canonically.
pub fn xs_scale_code_to_operation_id(scale_code: u8) -> Option<u16> {
    let op = match scale_code {
        6 => 145,  // DUAL_CAP
        8 => 132,  // REWRAP
        10 => 131, // WRAPPER
        11 => 105, // RETURN
        12 => 212, // HASH
        13 => 139, // LOG_ON_OFF
        14 => 211, // REFUND
        15 => 147, // PIN_CHANGE
        16 => 214, // TAX_CHANGE
        17 => 215, // TAX_PRINT
        21 => 210, // NO_SALE
        22 => 207, // FLOAT
        23 => 208, // PICK_UP
        24 => 206, // PAID_OUT
        25 => 205, // REC_ON_ACC
        26 => 135, // UP_PLU
        27 => 136, // POS_NON_WEIGH
        28 => 137, // NEG_NON_WEIGH
        30 => 133, // CODE
        31 => 221, // STOCK
        32 => 141, // WEIGHT_OVERRIDE
        33 => 149, // CARCASS_PASSPORT
        34 => 150, // EDIT_CARCASS
        35 => 151, // PRE_WEIGH
        36 => 153, // REPRICE
        37 => 154, // PACK_RUN_MODE
        38 => 155, // PACK_RUN_REVIEW
        39 => 156, // CONSECUTIVE_NUM
        40 => 157, // SUBTOT_DISP_PRINT (also 213)
        41 => 158, // CUSTOMER_NUM
        42 => 159, // X2_KEY
        43 => 127, // X4_KEY
        44 => 164, // REPACK
        45 => 163, // PLU_SEARCH
        46 => 107, // ADD
        47 => 114, // CLEAR
        48 => 113, // SALES_ENTER
        49 => 102, // FIX / HOLD
        51 => 10,  // DOUBLE ZERO
        52 => 12,  // TRIPLE ZERO
        53 => 104, // PRICE_OVERRIDE
        54 => 115, // ZERO
        55 => 103, // VOID
        56 => 116, // TEST
        57 => 101, // MANUAL_TARE
        58 => 111, // PRICE_BASE
        59 => 117, // UP_ARROW
        60 => 118, // DOWN_ARROW
        61 => 108, // TOTAL
        62 => 109, // YES
        64 => 170, // PAPER_TYPE
        65 => 171, // FIXED_PRICE
        66 => 225, // REOPEN_RECEIPT
        67 => 224, // PRINTER_DISABLE
        68 => 226, // PACKRUN QUICK UPDATE
        71 => 227, // Quick Price Promo
        _ => return None,
    };
    Some(op)
}

/// Decodes a 56-byte big-endian response payload from `KEY:READONE` (`CMD = 119`, `ACTION = 'Q'`, `CVN = 8000`)
/// into a [`KeyboardKeyProgram`].
pub fn decode_key_program_payload(
    raw: &[u8],
    keyboard_type: u8,
) -> Result<KeyboardKeyProgram, DriverError> {
    if raw.len() < KEY_PROGRAM_PAYLOAD_LEN {
        return Err(DriverError::Protocol {
            code: None,
            message: format!(
                "KEY:READONE payload too short: {} bytes (expected {KEY_PROGRAM_PAYLOAD_LEN})",
                raw.len()
            ),
        });
    }

    let wire_kid = u32::from_be_bytes([raw[0x00], raw[0x01], raw[0x02], raw[0x03]]);
    let wire_kp = u16::from_be_bytes([raw[0x05], raw[0x06]]);
    let scale_fn = raw[0x07];
    let key_status = raw[0x08];
    let key_data = u64::from_be_bytes([
        raw[0x09], raw[0x0A], raw[0x0B], raw[0x0C], raw[0x0D], raw[0x0E], raw[0x0F], raw[0x10],
    ]);

    let key_position = match keyboard_type {
        KTY_XS_STANDARD => {
            if wire_kp <= XS_STANDARD_KP_OFFSET {
                return Err(DriverError::Protocol {
                    code: None,
                    message: format!(
                        "XS standard wire key position {wire_kp} below offset {XS_STANDARD_KP_OFFSET}"
                    ),
                });
            }
            wire_kp - XS_STANDARD_KP_OFFSET
        }
        _ => wire_kp,
    };

    let (operation_id, xs_scale_code, reference1, reference2) = match scale_fn {
        0x00 => (0, None, 0, 0),
        0x01 => {
            let did = (key_data >> 56) as u32;
            let plu = key_data & 0x00FF_FFFF_FFFF_FFFF;
            (300, None, did, plu)
        }
        0x02 => (301, None, key_data as u32, 0),
        0x03 => (302, None, key_data as u32, 0),
        0x04 => (303, None, key_data as u32, 0),
        0x05 => (144, None, key_data as u32, 0),
        0x12 => (209, None, key_data as u32, 0),
        0x14 => (146, None, key_data as u32, 0),
        0x3F => (500, None, key_data as u32, 0),
        code => (
            xs_scale_code_to_operation_id(code).unwrap_or(0),
            Some(code),
            0,
            0,
        ),
    };

    Ok(KeyboardKeyProgram {
        keyboard_id: wire_kid.max(1),
        keyboard_type,
        key_position,
        operation_id,
        xs_scale_code,
        reference1,
        reference2,
        active: key_status != 0 && scale_fn != 0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_xs_58key_plu_assignment_with_24_offset() {
        let key = KeyboardKeyProgram {
            keyboard_id: 5,
            keyboard_type: KTY_XS_STANDARD,
            key_position: 1,
            operation_id: 300,
            xs_scale_code: None,
            reference1: 2,
            reference2: 105,
            active: true,
        };
        let buf = encode_key_program_payload(&key).unwrap();
        assert_eq!(buf.len(), 56);
        // Physical XS keyboard forces KID = 1, physical_flag = 1
        assert_eq!(u32::from_be_bytes([buf[0], buf[1], buf[2], buf[3]]), 1);
        assert_eq!(buf[4], 1);
        // Logical key 1 -> wire position 25 (1 + 24)
        assert_eq!(u16::from_be_bytes([buf[5], buf[6]]), 25);
        // PLU scale_fn = 0x01, active = 1
        assert_eq!(buf[7], 0x01);
        assert_eq!(buf[8], 1);
        // key_data = ((2u64 << 56) | 105)
        let expected_data = (2u64 << 56) | 105u64;
        assert_eq!(
            u64::from_be_bytes(buf[0x09..0x11].try_into().unwrap()),
            expected_data
        );
    }

    #[test]
    fn encodes_xs_tk_key_without_offset() {
        let key = KeyboardKeyProgram {
            keyboard_id: 1,
            keyboard_type: KTY_XS_TK,
            key_position: 72,
            operation_id: 301,
            xs_scale_code: None,
            reference1: 4,
            reference2: 0,
            active: true,
        };
        let buf = encode_key_program_payload(&key).unwrap();
        assert_eq!(u16::from_be_bytes([buf[5], buf[6]]), 72);
        assert_eq!(buf[7], 0x02); // Department
        assert_eq!(buf[8], 1);
        assert_eq!(u64::from_be_bytes(buf[0x09..0x11].try_into().unwrap()), 4);
    }

    #[test]
    fn encodes_simple_function_and_unassigned_key() {
        let tare_key = KeyboardKeyProgram {
            keyboard_id: 1,
            keyboard_type: KTY_XS_STANDARD,
            key_position: 10,
            operation_id: 101,
            xs_scale_code: Some(57),
            reference1: 0,
            reference2: 0,
            active: true,
        };
        let buf = encode_key_program_payload(&tare_key).unwrap();
        assert_eq!(u16::from_be_bytes([buf[5], buf[6]]), 34);
        assert_eq!(buf[7], 57);
        assert_eq!(buf[8], 1);

        let cleared = KeyboardKeyProgram {
            operation_id: 0,
            xs_scale_code: Some(57),
            ..tare_key
        };
        let cleared_buf = encode_key_program_payload(&cleared).unwrap();
        assert_eq!(cleared_buf[7], 0);
        assert_eq!(cleared_buf[8], 0);
    }

    #[test]
    fn encodes_dynamic_keyboards_and_boundary_positions() {
        for (kty, kid, expected_kid) in [
            (KTY_DYNAMIC_PRIMARY, 0u32, 1u32),
            (KTY_DYNAMIC_SECONDARY, 4u32, 4u32),
        ] {
            let key = KeyboardKeyProgram {
                keyboard_id: kid,
                keyboard_type: kty,
                key_position: 12,
                operation_id: 300,
                xs_scale_code: None,
                reference1: 1,
                reference2: 50,
                active: true,
            };
            let buf = encode_key_program_payload(&key).unwrap();
            assert_eq!(
                u32::from_be_bytes([buf[0], buf[1], buf[2], buf[3]]),
                expected_kid
            );
            assert_eq!(buf[4], 0); // dynamic -> physical_flag = 0
            assert_eq!(u16::from_be_bytes([buf[5], buf[6]]), 12);
        }

        // XS standard boundaries: 0 rejected, 1 & 58 accepted, 59 rejected
        let mut std_key = KeyboardKeyProgram {
            keyboard_id: 1,
            keyboard_type: KTY_XS_STANDARD,
            key_position: 0,
            operation_id: 300,
            xs_scale_code: None,
            reference1: 1,
            reference2: 1,
            active: true,
        };
        assert!(encode_key_program_payload(&std_key).is_err());
        std_key.key_position = 58;
        let buf58 = encode_key_program_payload(&std_key).unwrap();
        assert_eq!(u16::from_be_bytes([buf58[5], buf58[6]]), 82);

        // XS TK boundaries: 0 rejected, 1 & 104 accepted, 105 rejected
        let mut tk_key = KeyboardKeyProgram {
            keyboard_type: KTY_XS_TK,
            key_position: 0,
            ..std_key
        };
        assert!(encode_key_program_payload(&tk_key).is_err());
        tk_key.key_position = 1;
        let buf1 = encode_key_program_payload(&tk_key).unwrap();
        assert_eq!(u16::from_be_bytes([buf1[5], buf1[6]]), 1);
        tk_key.key_position = 104;
        let buf104 = encode_key_program_payload(&tk_key).unwrap();
        assert_eq!(u16::from_be_bytes([buf104[5], buf104[6]]), 104);
        tk_key.key_position = 105;
        assert!(encode_key_program_payload(&tk_key).is_err());
    }

    #[test]
    fn encodes_all_parameterized_operation_codes() {
        let cases: &[(u16, u32, u8, u64)] = &[
            (302, 7, 0x03, 7),   // Operator
            (303, 12, 0x04, 12), // Predefined Tare
            (144, 5, 0x05, 5),   // Proportional Tare
            (209, 3, 0x12, 3),   // Discount
            (146, 2, 0x14, 2),   // Payment Method
            (500, 9, 0x3F, 9),   // Sub-Menu / Keyboard Link
        ];
        for &(op_id, ref1, expected_fn, expected_data) in cases {
            let key = KeyboardKeyProgram {
                keyboard_id: 1,
                keyboard_type: KTY_XS_STANDARD,
                key_position: 5,
                operation_id: op_id,
                xs_scale_code: None,
                reference1: ref1,
                reference2: 0,
                active: true,
            };
            let buf = encode_key_program_payload(&key).unwrap();
            assert_eq!(buf[7], expected_fn, "op_id={op_id}");
            assert_eq!(buf[8], 1, "op_id={op_id}");
            assert_eq!(
                u64::from_be_bytes(buf[0x09..0x11].try_into().unwrap()),
                expected_data,
                "op_id={op_id}"
            );
        }
    }

    #[test]
    fn rejects_out_of_range_xs_standard_position() {
        let bad = KeyboardKeyProgram {
            keyboard_id: 1,
            keyboard_type: KTY_XS_STANDARD,
            key_position: 59,
            operation_id: 300,
            xs_scale_code: None,
            reference1: 1,
            reference2: 1,
            active: true,
        };
        assert!(encode_key_program_payload(&bad).is_err());
    }

    #[test]
    fn round_trips_encode_and_decode_for_parameterized_and_simple_keys() {
        let cases = vec![
            KeyboardKeyProgram {
                keyboard_id: 1,
                keyboard_type: KTY_XS_STANDARD,
                key_position: 1,
                operation_id: 300,
                xs_scale_code: None,
                reference1: 3,
                reference2: 450,
                active: true,
            },
            KeyboardKeyProgram {
                keyboard_id: 1,
                keyboard_type: KTY_XS_STANDARD,
                key_position: 14,
                operation_id: 301,
                xs_scale_code: None,
                reference1: 5,
                reference2: 0,
                active: true,
            },
            KeyboardKeyProgram {
                keyboard_id: 1,
                keyboard_type: KTY_XS_STANDARD,
                key_position: 22,
                operation_id: 302,
                xs_scale_code: None,
                reference1: 7,
                reference2: 0,
                active: true,
            },
            KeyboardKeyProgram {
                keyboard_id: 1,
                keyboard_type: KTY_XS_STANDARD,
                key_position: 30,
                operation_id: 101,
                xs_scale_code: Some(57),
                reference1: 0,
                reference2: 0,
                active: true,
            },
            KeyboardKeyProgram {
                keyboard_id: 1,
                keyboard_type: KTY_XS_TK,
                key_position: 88,
                operation_id: 500,
                xs_scale_code: None,
                reference1: 4,
                reference2: 0,
                active: true,
            },
        ];

        for expected in cases {
            let wire = encode_key_program_payload(&expected).unwrap();
            let decoded = decode_key_program_payload(&wire, expected.keyboard_type).unwrap();
            assert_eq!(decoded, expected);
        }

        let req = encode_key_read_request(1, KTY_XS_STANDARD, 5).unwrap();
        assert_eq!(u32::from_be_bytes([req[0], req[1], req[2], req[3]]), 1);
        assert_eq!(req[4], 1);
        assert_eq!(u16::from_be_bytes([req[5], req[6]]), 29);
        assert_eq!(req[7], 0);
        assert_eq!(req[8], 0);
        assert!(decode_key_program_payload(&req[..10], KTY_XS_STANDARD).is_err());
    }

    #[test]
    fn maps_every_xskeyp9100_scale_code_to_expected_operation_id() {
        let all_codes: &[(u8, u16)] = &[
            (6, 145),
            (8, 132),
            (10, 131),
            (11, 105),
            (12, 212),
            (13, 139),
            (14, 211),
            (15, 147),
            (16, 214),
            (17, 215),
            (21, 210),
            (22, 207),
            (23, 208),
            (24, 206),
            (25, 205),
            (26, 135),
            (27, 136),
            (28, 137),
            (30, 133),
            (31, 221),
            (32, 141),
            (33, 149),
            (34, 150),
            (35, 151),
            (36, 153),
            (37, 154),
            (38, 155),
            (39, 156),
            (40, 157),
            (41, 158),
            (42, 159),
            (43, 127),
            (44, 164),
            (45, 163),
            (46, 107),
            (47, 114),
            (48, 113),
            (49, 102),
            (51, 10),
            (52, 12),
            (53, 104),
            (54, 115),
            (55, 103),
            (56, 116),
            (57, 101),
            (58, 111),
            (59, 117),
            (60, 118),
            (61, 108),
            (62, 109),
            (64, 170),
            (65, 171),
            (66, 225),
            (67, 224),
            (68, 226),
            (71, 227),
        ];
        for &(scale_code, expected_op) in all_codes {
            assert_eq!(
                xs_scale_code_to_operation_id(scale_code),
                Some(expected_op),
                "scale_code={scale_code}"
            );
        }
        assert_eq!(xs_scale_code_to_operation_id(0), None);
        assert_eq!(xs_scale_code_to_operation_id(255), None);
    }
}
