//! Modelos normalizados de ventas capturados desde las básculas.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::types::{MoneyCents, PluKey};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Totales generales de ventas para un período de una báscula.
pub struct GrandTotals {
    /// Período contable `0` o `1`.
    pub period: u8,
    /// Ventas registradas en contador.
    pub counter_sales: MoneyCents,
    /// Ventas registradas en prepack.
    pub prepack_sales: MoneyCents,
    /// Número total de transacciones.
    pub transactions: u32,
    /// Suma total de contador y prepack.
    pub gross_total: MoneyCents,
    /// Momento textual del último borrado, si fue informado por la báscula.
    pub last_cleared_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Totales agrupados por departamento.
pub struct DeptTotals {
    /// Período contable `0` o `1`.
    pub period: u8,
    /// Identificador numérico del departamento.
    pub did: u32,
    /// Ventas registradas en contador.
    pub counter_sales: MoneyCents,
    /// Ventas registradas en prepack.
    pub prepack_sales: MoneyCents,
    /// Número de transacciones del departamento.
    pub transactions: u32,
    /// Momento textual del último borrado, si fue informado.
    pub last_cleared_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Totales agrupados por grupo de productos.
pub struct GroupTotals {
    /// Período contable `0` o `1`.
    pub period: u8,
    /// Identificador numérico del grupo.
    pub group_id: u32,
    /// Ventas registradas en contador.
    pub counter_sales: MoneyCents,
    /// Ventas registradas en prepack.
    pub prepack_sales: MoneyCents,
    /// Número de transacciones del grupo.
    pub transactions: u32,
    /// Momento textual del último borrado, si fue informado.
    pub last_cleared_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Totales agrupados por operador.
pub struct OperatorTotals {
    /// Período contable `0` o `1`.
    pub period: u8,
    /// Identificador numérico del operador.
    pub operator_id: u32,
    /// Ventas registradas en contador.
    pub counter_sales: MoneyCents,
    /// Ventas registradas en prepack.
    pub prepack_sales: MoneyCents,
    /// Número de transacciones del operador.
    pub transactions: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Totales generales específicos de la máquina para un período.
pub struct MachTotals {
    /// Período contable `0` o `1`.
    pub period: u8,
    /// Ventas registradas en contador.
    pub counter_sales: MoneyCents,
    /// Ventas registradas en prepack.
    pub prepack_sales: MoneyCents,
    /// Número de transacciones de la máquina.
    pub transactions: u32,
    /// Suma total de contador y prepack.
    pub gross_total: MoneyCents,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Totales detallados de un PLU dentro de un período.
pub struct PluTotals {
    /// Período contable `0` o `1`.
    pub period: u8,
    /// Clave compuesta de departamento y número de PLU.
    pub key: PluKey,
    /// Número total de transacciones del PLU.
    pub transactions: u32,
    /// Importe vendido en contador.
    pub counter_sales: MoneyCents,
    /// Cantidad vendida en contador.
    pub counter_quantity: u32,
    /// Número de transacciones en contador.
    pub counter_transactions: u32,
    /// Importe vendido en prepack.
    pub prepack_sales: MoneyCents,
    /// Cantidad vendida en prepack.
    pub prepack_quantity: u32,
    /// Momento textual del último borrado, si fue informado.
    pub last_cleared_at: Option<String>,
}

/// Reporte completo de ventas capturado en un instante de una báscula para el período `0` o `1`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleSalesReport {
    /// Identificador de la báscula que produjo el reporte.
    pub scale_id: Uuid,
    /// Período de ventas capturado.
    pub period: u8,
    /// Momento exacto de la captura.
    pub captured_at: DateTime<Utc>,
    /// Totales generales, cuando la báscula los informa.
    pub grand_totals: Option<GrandTotals>,
    /// Totales de máquina, cuando están disponibles.
    pub mach_totals: Option<MachTotals>,
    /// Totales desglosados por departamento.
    pub dept_totals: Vec<DeptTotals>,
    /// Totales desglosados por PLU.
    pub plu_totals: Vec<PluTotals>,
}
