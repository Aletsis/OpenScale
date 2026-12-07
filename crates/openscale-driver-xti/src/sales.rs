//! XTi sales & totals decoders (`GTOT`, `DTOT`, `LGTOT`, `OTOT`, `MCTOT`, `PLUTOT`)
//! over `XtraDataPort` (TCP 3002).
//!
//! Verified against `XMP5.1.0.0.DRI` / `XMP5.3.0.0.DRI`. All totals tables accept
//! `TTRC` (`Total Read Control` = period `0` / `1`).

use std::collections::BTreeMap;

use openscale_domain::{
    DeptTotals, GrandTotals, GroupTotals, MachTotals, MoneyCents, OperatorTotals, PluKey, PluTotals,
};
use openscale_driver::DriverError;

fn get_i64(rec: &BTreeMap<String, Vec<u8>>, key: &str) -> i64 {
    rec.get(key)
        .and_then(|b| std::str::from_utf8(b).ok())
        .and_then(|s| s.trim().parse::<i64>().ok())
        .unwrap_or(0)
}

fn get_u32(rec: &BTreeMap<String, Vec<u8>>, key: &str) -> u32 {
    rec.get(key)
        .and_then(|b| std::str::from_utf8(b).ok())
        .and_then(|s| s.trim().parse::<u32>().ok())
        .unwrap_or(0)
}

fn get_u64(rec: &BTreeMap<String, Vec<u8>>, key: &str) -> u64 {
    rec.get(key)
        .and_then(|b| std::str::from_utf8(b).ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(0)
}

pub fn grand_totals_from_xti_record(rec: &BTreeMap<String, Vec<u8>>, period: u8) -> GrandTotals {
    GrandTotals {
        period,
        counter_sales: MoneyCents(get_i64(rec, "CAG")),
        prepack_sales: MoneyCents(get_i64(rec, "PPAG")),
        transactions: get_u32(rec, "TCG"),
        gross_total: MoneyCents(get_i64(rec, "SAG")),
        last_cleared_at: None,
    }
}

pub fn dept_totals_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
    period: u8,
) -> Result<DeptTotals, DriverError> {
    let did = get_u32(rec, "DID");
    Ok(DeptTotals {
        period,
        did,
        counter_sales: MoneyCents(get_i64(rec, "CAG")),
        prepack_sales: MoneyCents(get_i64(rec, "PPAG")),
        transactions: get_u32(rec, "TCG"),
        last_cleared_at: None,
    })
}

pub fn group_totals_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
    period: u8,
    fallback_group_id: u32,
) -> GroupTotals {
    let group_id = rec
        .get("LGID")
        .and_then(|b| std::str::from_utf8(b).ok())
        .and_then(|s| s.trim().parse::<u32>().ok())
        .unwrap_or(fallback_group_id);
    GroupTotals {
        period,
        group_id,
        counter_sales: MoneyCents(get_i64(rec, "CAG")),
        prepack_sales: MoneyCents(get_i64(rec, "PPAG")),
        transactions: get_u32(rec, "TCG"),
        last_cleared_at: None,
    }
}

pub fn operator_totals_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
    period: u8,
    fallback_operator_id: u32,
) -> OperatorTotals {
    let operator_id = rec
        .get("OPID")
        .and_then(|b| std::str::from_utf8(b).ok())
        .and_then(|s| s.trim().parse::<u32>().ok())
        .unwrap_or(fallback_operator_id);
    OperatorTotals {
        period,
        operator_id,
        counter_sales: MoneyCents(get_i64(rec, "CAG")),
        prepack_sales: MoneyCents(get_i64(rec, "PPAG")),
        transactions: get_u32(rec, "TCG"),
    }
}

pub fn mach_totals_from_xti_record(rec: &BTreeMap<String, Vec<u8>>, period: u8) -> MachTotals {
    MachTotals {
        period,
        counter_sales: MoneyCents(get_i64(rec, "CAG")),
        prepack_sales: MoneyCents(get_i64(rec, "PPAG")),
        transactions: get_u32(rec, "TCG"),
        gross_total: MoneyCents(get_i64(rec, "SAG")),
    }
}

pub fn plu_totals_from_xti_record(
    rec: &BTreeMap<String, Vec<u8>>,
    period: u8,
) -> Result<PluTotals, DriverError> {
    let did = get_u32(rec, "DID");
    let plu = get_u64(rec, "PLU");
    let key = PluKey::new(did, plu)?;
    let transactions = get_u32(rec, "TCGX");
    Ok(PluTotals {
        period,
        key,
        transactions,
        counter_sales: MoneyCents(get_i64(rec, "CAGX")),
        counter_quantity: get_u32(rec, "CWIGX"),
        counter_transactions: transactions,
        prepack_sales: MoneyCents(get_i64(rec, "PPAGX")),
        prepack_quantity: get_u32(rec, "PPWIGX"),
        last_cleared_at: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn totals_decoders_parse_xti_fields() {
        let gtot = BTreeMap::from([
            ("CAG".to_string(), b"12500".to_vec()),
            ("PPAG".to_string(), b"3400".to_vec()),
            ("TCG".to_string(), b"14".to_vec()),
            ("SAG".to_string(), b"15900".to_vec()),
        ]);
        let g = grand_totals_from_xti_record(&gtot, 0);
        assert_eq!(g.counter_sales, MoneyCents(12500));
        assert_eq!(g.prepack_sales, MoneyCents(3400));
        assert_eq!(g.transactions, 14);
        assert_eq!(g.gross_total, MoneyCents(15900));

        let plutot = BTreeMap::from([
            ("DID".to_string(), b"1".to_vec()),
            ("PLU".to_string(), b"100".to_vec()),
            ("CAGX".to_string(), b"4500".to_vec()),
            ("CWIGX".to_string(), b"1000".to_vec()),
            ("PPAGX".to_string(), b"0".to_vec()),
            ("PPWIGX".to_string(), b"0".to_vec()),
            ("TCGX".to_string(), b"2".to_vec()),
        ]);
        let p = plu_totals_from_xti_record(&plutot, 1).unwrap();
        assert_eq!(p.key, PluKey::new(1, 100).unwrap());
        assert_eq!(p.counter_sales, MoneyCents(4500));
        assert_eq!(p.counter_quantity, 1000);
        assert_eq!(p.transactions, 2);
    }
}
