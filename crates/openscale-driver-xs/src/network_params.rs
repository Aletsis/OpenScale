use encoding_rs::WINDOWS_1252;
use openscale_driver::DriverError;
use serde::{Deserialize, Serialize};

use crate::protocol::decode_cp1252_zstr;

/// Fixed payload length of `NETWORK_PARAMETERS` (`CMD=86, CVN=7700`).
pub const NETWORK_PARAMS_LEN: usize = 21;

/// Fixed payload length of `SCALE_REPORT_HEADER` (`CMD=126, CVN=7200`):
/// 1-byte record ID (`0x01`) + up to 200 CP1252 bytes + NUL terminator.
pub const REPORT_HEADER_PAYLOAD_LEN: usize = 202;
pub const REPORT_HEADER_MAX_BYTES: usize = 200;

/// Fixed payload length of `AUDIT_CONFIG` (`CMD=71, CVN=6200`).
pub const AUDIT_CONFIG_LEN: usize = 4;

fn default_true() -> bool {
    true
}

fn default_one_u8() -> u8 {
    1
}

fn default_operator_role_id() -> u8 {
    9
}

fn default_raw_network() -> Vec<u8> {
    vec![0u8; NETWORK_PARAMS_LEN]
}

fn default_raw_audit() -> Vec<u8> {
    vec![0u8; AUDIT_CONFIG_LEN]
}

/// Complete wrapper for MXBusiness **Network Parameters** (`SYS` table):
///
/// Combines the three Avery Berkel XS / M-Series wire commands verified against
/// `MosNetworkParametersP7700` in MXBusiness (`mos.dll`) and `XS Series_8.0.0.0.xml`:
/// - `CMD=86, CVN=7700` (`NETWORK_PARAMETERS`, 21 bytes)
/// - `CMD=71, CVN=6200` (`AUDIT_CONFIG`, 4 bytes)
/// - `CMD=126, CVN=7200` (`SCALE_REPORT_HEADER`, 202 bytes)
///
/// Preserves untouched bytes in `raw_network` and `raw_audit` when patching individual fields.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NetworkParameters {
    #[serde(default = "default_raw_network")]
    pub raw_network: Vec<u8>,
    #[serde(default = "default_raw_audit")]
    pub raw_audit: Vec<u8>,

    // ── General / General ──────────────────────────────────────────────────────
    /// `AE` (`CMD 86` offset `0x00`): Account Entry — 0=Libre, 1=Validado
    #[serde(default)]
    pub account_entry: u8,
    /// `CNC` (`CMD 86` offset `0x0C`): Customer Numbers Control — 0=Autogenerar, 1=Entrada manual
    #[serde(default)]
    pub customer_numbers_control: u8,
    /// `MMT` (`CMD 86` offset `0x11..0x14`, u32 BE): Maximum Manual Tare (0..995000)
    #[serde(default)]
    pub max_manual_tare: u32,
    /// `OIT` (`CMD 86` offset `0x0D`): Operator Inactivity Timeout (0..60 min)
    #[serde(default)]
    pub operator_inactivity_timeout: u8,
    /// `PPL` (`CMD 86` offset `0x09`): Pre-pack ITEM Lock
    #[serde(default)]
    pub prepack_item_lock: bool,

    // ── General / Configuración de promoción ───────────────────────────────────
    /// `PFIDPPL` (`CMD 86` offset `0x0E` composite): Print Format ID (Promotional Pricing Label, 0..103)
    #[serde(default)]
    pub promo_label_format_id: u8,
    /// `PPFC` (`CMD 86` offset `0x0E` composite): Promo Print Format Control — 0=Usar ART (`0xFF` wire), 1=Usar Promo
    #[serde(default)]
    pub promo_print_format_control: u8,
    /// `BIDPPB` (`CMD 86` offset `0x0F` composite): Barcode Format ID (Promotional Pricing Barcode, 1..32)
    #[serde(default = "default_one_u8")]
    pub promo_barcode_format_id: u8,
    /// `PBC` (`CMD 86` offset `0x0F` composite): Promo Barcode Control — 0=Usar ART (`0x00` wire), 1=Usar Promo
    #[serde(default)]
    pub promo_barcode_control: u8,

    // ── General / Transacciones ────────────────────────────────────────────────
    /// `AMC` (`CMD 71` offset `0x00`, inverted on wire): Audit Mode Configuration — 0=Activado (wire 1), 1=Desactivado (wire 0)
    #[serde(default)]
    pub audit_mode_config: u8,
    /// `PLUTL` (`CMD 86` offset `0x10`): ITEM Transaction Lock
    #[serde(default)]
    pub item_transaction_lock: bool,
    /// `TBC` (`CMD 71` offsets `0x01` & `0x03`): Transaction Buffer Configuration — 0=Circular, 1=Lineal, 2=Lineal con anulación
    #[serde(default)]
    pub transaction_buffer_config: u8,
    /// `TFL` (`CMD 71` offset `0x02`, remapped): Transaction Filter (0..10)
    #[serde(default)]
    pub transaction_filter: u8,

    // ── Ticket / General ───────────────────────────────────────────────────────
    /// `LSD` (`CMD 86` offset `0x08`): Last Subtotal Display
    #[serde(default)]
    pub last_subtotal_display: bool,
    /// `SR` (`CMD 86` offset `0x0B`): Summary Receipts — 0=Sin resumen, 1=Subtotal resumen, 2=Recibo detallado
    #[serde(default)]
    pub summary_receipts: u8,
    /// `TWPOR` (`CMD 86` offset `0x07`): Total Weight Printing On Receipt
    #[serde(default)]
    pub total_weight_printing_on_receipt: bool,

    // ── Informes / General ─────────────────────────────────────────────────────
    /// `SRH` (`CMD 126` offset `0x01..0xC9`): Scale Report Header (max 200 chars CP1252)
    #[serde(default)]
    pub scale_report_header: String,

    // ── Informes / Informes ────────────────────────────────────────────────────
    /// `RCTP` (`CMD 86` offset `0x01`): Report Config Two Periods — 0=Un periodo, 1=Dos periodos
    #[serde(default)]
    pub report_config_two_periods: u8,
    /// `RCDC` (`CMD 86` offset `0x03`): Report Config Detail Cash
    #[serde(default)]
    pub report_config_detail_cash: bool,
    /// `RCFCU` (`CMD 86` offset `0x02`): Report Config Full Cashing Up — 0=No, 1=Sí, 2=Auto
    #[serde(default)]
    pub report_config_full_cashing_up: u8,
    /// `RCPT` (`CMD 86` offset `0x04`): Report Config ITEM Totals (default true)
    #[serde(default = "default_true")]
    pub report_config_item_totals: bool,
    /// `RCPRT` (`CMD 86` offset `0x05`): Report Config Pack Run Totals
    #[serde(default)]
    pub report_config_pack_run_totals: bool,
    /// `SAOSTR` (`CMD 86` offset `0x06`): Sales Amount On Scale Total Reports — 0=Imprimir, 1=Ocultar
    #[serde(default)]
    pub sales_amount_on_scale_total_reports: u8,

    // ── Avanzado / Avanzado ────────────────────────────────────────────────────
    /// `ORID` (`CMD 86` offset `0x0A`): Operator Role ID (0..9, default 9)
    #[serde(default = "default_operator_role_id")]
    pub operator_role_id: u8,
}

impl Default for NetworkParameters {
    fn default() -> Self {
        Self {
            raw_network: default_raw_network(),
            raw_audit: default_raw_audit(),
            account_entry: 0,
            customer_numbers_control: 0,
            max_manual_tare: 0,
            operator_inactivity_timeout: 0,
            prepack_item_lock: false,
            promo_label_format_id: 0,
            promo_print_format_control: 0,
            promo_barcode_format_id: 1,
            promo_barcode_control: 0,
            audit_mode_config: 0,
            item_transaction_lock: false,
            transaction_buffer_config: 0,
            transaction_filter: 0,
            last_subtotal_display: false,
            summary_receipts: 0,
            total_weight_printing_on_receipt: false,
            scale_report_header: String::new(),
            report_config_two_periods: 0,
            report_config_detail_cash: false,
            report_config_full_cashing_up: 0,
            report_config_item_totals: true,
            report_config_pack_run_totals: false,
            sales_amount_on_scale_total_reports: 0,
            operator_role_id: 9,
        }
    }
}

/// Maps MXBusiness `TFL` value (`0..10`) to XS wire byte (`CMD 71` offset `0x02`).
pub fn encode_transaction_filter(tfl: u8) -> u8 {
    match tfl {
        0 => 0,  // no filter
        1 => 2,  // receipt
        2 => 1,  // label
        3 => 3,  // label and receipt
        4 => 0,  // sales -> 0 on XS P7700
        5 => 5,  // stock
        6 => 0,  // stock and sales -> 0 on XS P7700
        7 => 6,  // account
        8 => 4,  // retail account
        9 => 7,  // pack run
        10 => 8, // subtotal receipts
        _ => 0,
    }
}

/// Maps XS wire byte (`CMD 71` offset `0x02`) back to MXBusiness `TFL` value (`0..10`).
pub fn decode_transaction_filter(wire: u8) -> u8 {
    match wire {
        0 => 0,
        1 => 2,
        2 => 1,
        3 => 3,
        4 => 8,
        5 => 5,
        6 => 7,
        7 => 9,
        8 => 10,
        _ => 0,
    }
}

impl NetworkParameters {
    /// Decodes the three wire payloads (`CMD 86`, `CMD 126`, `CMD 71`) into a `NetworkParameters` struct.
    pub fn decode(
        network_payload: &[u8],
        report_header_payload: &[u8],
        audit_payload: &[u8],
    ) -> Result<Self, DriverError> {
        if network_payload.len() < NETWORK_PARAMS_LEN {
            return Err(DriverError::Protocol {
                code: None,
                message: format!(
                    "NETWORK_PARAMETERS payload too short: {} bytes (expected >= {NETWORK_PARAMS_LEN})",
                    network_payload.len()
                ),
            });
        }
        if audit_payload.len() < AUDIT_CONFIG_LEN {
            return Err(DriverError::Protocol {
                code: None,
                message: format!(
                    "AUDIT_CONFIG payload too short: {} bytes (expected >= {AUDIT_CONFIG_LEN})",
                    audit_payload.len()
                ),
            });
        }

        let raw_network = network_payload.to_vec();
        let raw_audit = audit_payload.to_vec();

        let (promo_print_format_control, promo_label_format_id) = if raw_network[0x0E] == 0xFF {
            (0, 0)
        } else {
            (1, raw_network[0x0E])
        };

        let (promo_barcode_control, promo_barcode_format_id) = if raw_network[0x0F] == 0x00 {
            (0, 1)
        } else {
            (1, raw_network[0x0F])
        };

        let max_manual_tare = u32::from_be_bytes([
            raw_network[0x11],
            raw_network[0x12],
            raw_network[0x13],
            raw_network[0x14],
        ]);

        let scale_report_header = if report_header_payload.len() > 1 {
            decode_cp1252_zstr(&report_header_payload[1..])
        } else {
            String::new()
        };

        // CMD 71: AMC is inverted (wire 0 -> Disabled=1, wire != 0 -> Enabled=0)
        let audit_mode_config = if raw_audit[0x00] == 0 { 1 } else { 0 };

        // CMD 71: TBC is encoded across bytes 0x01 and 0x03
        let transaction_buffer_config = match (raw_audit[0x01], raw_audit[0x03]) {
            (1, _) => 0, // circular
            (2, 0) => 1, // linear
            (2, 1) => 2, // linear with override
            _ => 0,
        };

        let transaction_filter = decode_transaction_filter(raw_audit[0x02]);

        Ok(Self {
            raw_network: raw_network.clone(),
            raw_audit,
            account_entry: u8::from(raw_network[0x00] != 0),
            report_config_two_periods: u8::from(raw_network[0x01] != 0),
            report_config_full_cashing_up: raw_network[0x02].min(2),
            report_config_detail_cash: raw_network[0x03] != 0,
            report_config_item_totals: raw_network[0x04] != 0,
            report_config_pack_run_totals: raw_network[0x05] != 0,
            sales_amount_on_scale_total_reports: u8::from(raw_network[0x06] != 0),
            total_weight_printing_on_receipt: raw_network[0x07] != 0,
            last_subtotal_display: raw_network[0x08] != 0,
            prepack_item_lock: raw_network[0x09] != 0,
            operator_role_id: raw_network[0x0A].min(9),
            summary_receipts: raw_network[0x0B].min(2),
            customer_numbers_control: u8::from(raw_network[0x0C] != 0),
            operator_inactivity_timeout: raw_network[0x0D].min(60),
            promo_label_format_id,
            promo_print_format_control,
            promo_barcode_format_id,
            promo_barcode_control,
            item_transaction_lock: raw_network[0x10] != 0,
            max_manual_tare,
            scale_report_header,
            audit_mode_config,
            transaction_buffer_config,
            transaction_filter,
        })
    }

    /// Encodes the 21-byte payload for `CMD=86, CVN=7700` (`NETWORK_PARAMETERS`).
    pub fn encode_network_payload(&self) -> Vec<u8> {
        let mut buf = if self.raw_network.len() >= NETWORK_PARAMS_LEN {
            self.raw_network[..NETWORK_PARAMS_LEN].to_vec()
        } else {
            let mut v = vec![0u8; NETWORK_PARAMS_LEN];
            let copy_len = self.raw_network.len().min(NETWORK_PARAMS_LEN);
            v[..copy_len].copy_from_slice(&self.raw_network[..copy_len]);
            v
        };

        buf[0x00] = u8::from(self.account_entry != 0);
        buf[0x01] = u8::from(self.report_config_two_periods != 0);
        buf[0x02] = self.report_config_full_cashing_up.min(2);
        buf[0x03] = u8::from(self.report_config_detail_cash);
        buf[0x04] = u8::from(self.report_config_item_totals);
        buf[0x05] = u8::from(self.report_config_pack_run_totals);
        buf[0x06] = u8::from(self.sales_amount_on_scale_total_reports != 0);
        buf[0x07] = u8::from(self.total_weight_printing_on_receipt);
        buf[0x08] = u8::from(self.last_subtotal_display);
        buf[0x09] = u8::from(self.prepack_item_lock);
        buf[0x0A] = self.operator_role_id.min(9);
        buf[0x0B] = self.summary_receipts.min(2);
        buf[0x0C] = u8::from(self.customer_numbers_control != 0);
        buf[0x0D] = self.operator_inactivity_timeout.min(60);
        buf[0x0E] = if self.promo_print_format_control == 0 {
            0xFF
        } else {
            self.promo_label_format_id.min(103)
        };
        buf[0x0F] = if self.promo_barcode_control == 0 {
            0x00
        } else {
            self.promo_barcode_format_id.clamp(1, 32)
        };
        buf[0x10] = u8::from(self.item_transaction_lock);
        buf[0x11..0x15].copy_from_slice(&self.max_manual_tare.min(995_000).to_be_bytes());
        buf
    }

    /// Encodes the 202-byte payload for `CMD=126, CVN=7200` (`SCALE_REPORT_HEADER`).
    pub fn encode_report_header_payload(&self) -> Vec<u8> {
        let mut buf = vec![0u8; REPORT_HEADER_PAYLOAD_LEN];
        buf[0] = 0x01;
        let (encoded, _, _) = WINDOWS_1252.encode(&self.scale_report_header);
        let bytes: Vec<u8> = encoded
            .iter()
            .copied()
            .filter(|&b| b != 0)
            .take(REPORT_HEADER_MAX_BYTES)
            .collect();
        buf[1..1 + bytes.len()].copy_from_slice(&bytes);
        buf[1 + bytes.len()] = 0x00;
        buf
    }

    /// Encodes the 4-byte payload for `CMD=71, CVN=6200` (`AUDIT_CONFIG`).
    pub fn encode_audit_payload(&self) -> Vec<u8> {
        let mut buf = if self.raw_audit.len() >= AUDIT_CONFIG_LEN {
            self.raw_audit[..AUDIT_CONFIG_LEN].to_vec()
        } else {
            vec![0u8; AUDIT_CONFIG_LEN]
        };

        // AMC: MXBusiness 0=Enabled -> wire 1; 1=Disabled -> wire 0
        buf[0x00] = u8::from(self.audit_mode_config == 0);

        // TBC: 0=Circular -> (1,1), 1=Linear -> (2,0), 2=Linear w/ override -> (2,1)
        let (buf_mode, buf_override) = match self.transaction_buffer_config {
            0 => (1, 1),
            1 => (2, 0),
            2 => (2, 1),
            _ => (1, 1),
        };
        buf[0x01] = buf_mode;
        buf[0x02] = encode_transaction_filter(self.transaction_filter);
        buf[0x03] = buf_override;
        buf
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn network_parameters_full_roundtrip() {
        let params = NetworkParameters {
            account_entry: 1,
            customer_numbers_control: 1,
            max_manual_tare: 125_500,
            operator_inactivity_timeout: 15,
            prepack_item_lock: true,
            promo_label_format_id: 42,
            promo_print_format_control: 1,
            promo_barcode_format_id: 17,
            promo_barcode_control: 1,
            audit_mode_config: 1, // Disabled -> wire 0
            item_transaction_lock: true,
            transaction_buffer_config: 1, // Linear -> (2, 0)
            transaction_filter: 8,        // retail account -> wire 4
            last_subtotal_display: true,
            summary_receipts: 2,
            total_weight_printing_on_receipt: true,
            scale_report_header: "SUCURSAL CENTRO - INFORME ESPAÑOL".to_string(),
            report_config_two_periods: 1,
            report_config_detail_cash: true,
            report_config_full_cashing_up: 2,
            report_config_item_totals: false,
            report_config_pack_run_totals: true,
            sales_amount_on_scale_total_reports: 1,
            operator_role_id: 5,
            ..Default::default()
        };

        let net = params.encode_network_payload();
        let hdr = params.encode_report_header_payload();
        let aud = params.encode_audit_payload();

        assert_eq!(net.len(), NETWORK_PARAMS_LEN);
        assert_eq!(hdr.len(), REPORT_HEADER_PAYLOAD_LEN);
        assert_eq!(aud.len(), AUDIT_CONFIG_LEN);
        assert_eq!(hdr[0], 0x01);
        assert_eq!(net[0x0E], 42);
        assert_eq!(net[0x0F], 17);
        assert_eq!(&net[0x11..0x15], &125_500u32.to_be_bytes());
        assert_eq!(aud, vec![0, 2, 4, 0]);

        let decoded = NetworkParameters::decode(&net, &hdr, &aud).unwrap();
        assert_eq!(decoded.account_entry, 1);
        assert_eq!(decoded.customer_numbers_control, 1);
        assert_eq!(decoded.max_manual_tare, 125_500);
        assert_eq!(decoded.operator_inactivity_timeout, 15);
        assert!(decoded.prepack_item_lock);
        assert_eq!(decoded.promo_print_format_control, 1);
        assert_eq!(decoded.promo_label_format_id, 42);
        assert_eq!(decoded.promo_barcode_control, 1);
        assert_eq!(decoded.promo_barcode_format_id, 17);
        assert_eq!(decoded.audit_mode_config, 1);
        assert!(decoded.item_transaction_lock);
        assert_eq!(decoded.transaction_buffer_config, 1);
        assert_eq!(decoded.transaction_filter, 8);
        assert!(decoded.last_subtotal_display);
        assert_eq!(decoded.summary_receipts, 2);
        assert!(decoded.total_weight_printing_on_receipt);
        assert_eq!(
            decoded.scale_report_header,
            "SUCURSAL CENTRO - INFORME ESPAÑOL"
        );
        assert_eq!(decoded.report_config_two_periods, 1);
        assert!(decoded.report_config_detail_cash);
        assert_eq!(decoded.report_config_full_cashing_up, 2);
        assert!(!decoded.report_config_item_totals);
        assert!(decoded.report_config_pack_run_totals);
        assert_eq!(decoded.sales_amount_on_scale_total_reports, 1);
        assert_eq!(decoded.operator_role_id, 5);
    }

    #[test]
    fn promo_composites_use_sentinel_when_disabled() {
        let params = NetworkParameters {
            promo_print_format_control: 0,
            promo_label_format_id: 55,
            promo_barcode_control: 0,
            promo_barcode_format_id: 12,
            ..Default::default()
        };
        let net = params.encode_network_payload();
        assert_eq!(net[0x0E], 0xFF);
        assert_eq!(net[0x0F], 0x00);

        let decoded = NetworkParameters::decode(&net, &[1, 0], &[1, 1, 0, 1]).unwrap();
        assert_eq!(decoded.promo_print_format_control, 0);
        assert_eq!(decoded.promo_label_format_id, 0);
        assert_eq!(decoded.promo_barcode_control, 0);
        assert_eq!(decoded.promo_barcode_format_id, 1);
    }

    #[test]
    fn audit_buffer_and_filter_mappings() {
        for (tbc, expected) in [(0u8, (1u8, 1u8)), (1, (2, 0)), (2, (2, 1))] {
            let p = NetworkParameters {
                audit_mode_config: 0, // Enabled -> wire 1
                transaction_buffer_config: tbc,
                ..Default::default()
            };
            let aud = p.encode_audit_payload();
            assert_eq!(aud[0], 1);
            assert_eq!((aud[1], aud[3]), expected);
            let dec = NetworkParameters::decode(&[0u8; NETWORK_PARAMS_LEN], &[1, 0], &aud).unwrap();
            assert_eq!(dec.audit_mode_config, 0);
            assert_eq!(dec.transaction_buffer_config, tbc);
        }

        // Roundtrip all bijective TFL values
        for tfl in [0u8, 1, 2, 3, 5, 7, 8, 9, 10] {
            let wire = encode_transaction_filter(tfl);
            assert_eq!(decode_transaction_filter(wire), tfl);
        }
        // XS P7700 collapses 4 (sales) and 6 (stock & sales) to wire 0
        assert_eq!(encode_transaction_filter(4), 0);
        assert_eq!(encode_transaction_filter(6), 0);
    }

    #[test]
    fn decode_rejects_short_payloads() {
        assert!(NetworkParameters::decode(&[0u8; 5], &[1, 0], &[0u8; 4]).is_err());
        assert!(NetworkParameters::decode(&[0u8; NETWORK_PARAMS_LEN], &[1, 0], &[0u8; 2]).is_err());
    }
}
