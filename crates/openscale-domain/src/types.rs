//! Objetos de valor y tipos compartidos usados por todos los modelos de dominio.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::DomainError;

/// Número máximo admitido para un PLU en el catálogo del dominio (14 dígitos).
pub const MAX_PLU_NUMBER: u64 = 99_999_999_999_999;
/// Identificador máximo admitido para un departamento.
pub const MAX_DID: u32 = 999_999;

/// Genera un UUIDv7 ordenado por tiempo.
pub fn new_id() -> Uuid {
    Uuid::now_v7()
}

/// Clave compuesta de PLU: identificador de departamento (`did`) + número de PLU (`plu`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct PluKey {
    /// Identificador DID del departamento.
    pub did: u32,
    /// Número único del PLU dentro del dominio.
    pub plu: u64,
}

impl PluKey {
    /// Valida los identificadores y crea una clave compuesta de PLU.
    pub fn new(did: u32, plu: u64) -> Result<Self, DomainError> {
        if did > MAX_DID {
            return Err(DomainError::InvalidDepartmentId(did));
        }
        if plu == 0 || plu > MAX_PLU_NUMBER {
            return Err(DomainError::InvalidPluNumber(plu));
        }
        Ok(Self { did, plu })
    }
}

/// Importe monetario almacenado en unidades menores (centavos), evitando errores de punto flotante.
#[derive(
    Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
pub struct MoneyCents(pub i64);

impl MoneyCents {
    /// Crea un importe válido, impidiendo valores negativos.
    pub fn new(cents: i64) -> Result<Self, DomainError> {
        if cents < 0 {
            return Err(DomainError::InvalidPrice(cents));
        }
        Ok(Self(cents))
    }

    /// Expone el importe como entero de 64 bits.
    pub fn as_i64(self) -> i64 {
        self.0
    }

    /// Convierte el importe a `u32` cuando cabe en ese tipo y no es negativo.
    pub fn as_u32(self) -> Result<u32, DomainError> {
        u32::try_from(self.0).map_err(|_| DomainError::InvalidPrice(self.0))
    }
}

/// Tipo unificado de precio y pesaje para las familias XS y XTi.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProductType {
    /// Producto vendido por peso.
    #[default]
    ByWeight,
    /// Producto vendido por unidad.
    ByCount,
    /// Conteo negativo o devolución.
    NegativeByCount,
    /// Peso fijo asociado al producto.
    FixedWeight,
    /// Precio fijo independiente del peso.
    FixedPrice,
    /// Peso introducido manualmente.
    ManualWeight,
    /// Producto vendido por volumen.
    ByVolume,
}

/// Estrategia de almacenamiento de tara expuesta por un controlador de báscula.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TareMode {
    /// XS/M-Series referencia una tara almacenada mediante `CID` (0..=39).
    TableReference,
    /// XTi/XTRA almacena el peso directo de la tara en gramos mediante `CTV`.
    DirectGrams,
}

/// Familias de protocolo de báscula compatibles, incluyendo extensiones futuras.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScaleFamily {
    /// Familia Avery Berkel XS/M-Series.
    AveryBerkelXs,
    /// Familia Avery Berkel XTi/XTRA.
    AveryBerkelXti,
}

/// Modo operativo del catálogo maestro según las familias de báscula activas en la tienda.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CatalogFleetMode {
    /// Solo existen básculas XS en la tienda (o el usuario eligió iniciar en modo XS).
    XsOnly,
    /// Solo existen básculas XTi en la tienda (o el usuario eligió iniciar en modo XTi).
    XtiOnly,
    /// Coexisten básculas XS y XTi en la tienda (o el usuario eligió modo mixto).
    Mixed,
}

/// Origen de la determinación del modo de flota activo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FleetModeSource {
    /// Calculado automáticamente a partir de las básculas activas en la BD.
    Scales,
    /// Seleccionado explícitamente por el usuario antes de registrar básculas.
    InitialSetting,
    /// Sin básculas ni configuración inicial aún (requiere selección inicial).
    Default,
}

/// Resumen del modo de flota de la tienda para adaptar validaciones, UI y exportaciones.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FleetModeSummary {
    /// Modo efectivo actual del catálogo.
    pub mode: CatalogFleetMode,
    /// Cómo se determinó el modo.
    pub source: FleetModeSource,
    /// Cantidad de básculas XS activas en la tienda.
    pub xs_count: usize,
    /// Cantidad de básculas XTi activas en la tienda.
    pub xti_count: usize,
    /// Indica si existe al menos una báscula XTi con firmware/schema 5.1 (donde `FT` admite `0..=2`).
    pub has_xti_51: bool,
    /// Verdadero cuando hay 0 básculas activas y aún no se ha guardado un modo inicial.
    pub needs_initial_mode_setup: bool,
    /// Modo inicial guardado en configuración, si existe.
    pub initial_fleet_mode: Option<CatalogFleetMode>,
}

/// Estado actual de conectividad de una báscula registrada.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScaleStatus {
    /// Todavía no se conoce el estado de comunicación.
    #[default]
    Unknown,
    /// La báscula responde y está disponible.
    Online,
    /// La báscula no responde o está desconectada.
    Offline,
    /// Hay una operación de sincronización en curso.
    Syncing,
    /// La comunicación o sincronización encontró un error.
    Error,
}

/// Metadatos comunes multitienda y de sincronización incremental de entidades persistidas.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncMetadata {
    /// Tienda que posee o administra la entidad.
    pub store_id: Uuid,
    /// Versión utilizada para propagar cambios incrementales.
    pub sync_version: i64,
    /// Fecha de la última modificación conocida.
    pub updated_at: DateTime<Utc>,
    /// Marca opcional de eliminación lógica.
    pub deleted_at: Option<DateTime<Utc>>,
}

impl SyncMetadata {
    /// Crea metadatos iniciales para una entidad nueva.
    pub fn new(store_id: Uuid) -> Self {
        Self {
            store_id,
            sync_version: 1,
            updated_at: Utc::now(),
            deleted_at: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_cents_rejects_negative() {
        assert!(MoneyCents::new(-1).is_err());
        let price = MoneyCents::new(4500).unwrap();
        assert_eq!(price.as_i64(), 4500);
        assert_eq!(price.as_u32().unwrap(), 4500);
        assert!(MoneyCents(i64::MAX).as_u32().is_err());
    }

    #[test]
    fn plu_key_validates_bounds() {
        assert!(matches!(
            PluKey::new(0, 0),
            Err(DomainError::InvalidPluNumber(0))
        ));
        assert!(matches!(
            PluKey::new(MAX_DID + 1, 1),
            Err(DomainError::InvalidDepartmentId(_))
        ));
        assert!(matches!(
            PluKey::new(1, MAX_PLU_NUMBER + 1),
            Err(DomainError::InvalidPluNumber(_))
        ));
    }
}
