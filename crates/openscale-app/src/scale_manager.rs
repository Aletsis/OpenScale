//! Per-scale Tokio actors that serialize access to drivers and broadcast connection events.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use openscale_domain::{
    BarcodeFormat, Department, KeyboardDeployPayload, LabelFormat, MediaAsset, MoneyCents, Plu,
    PluKey, Scale, ScaleFamily, ScaleKeyboardSnapshot, ScaleOperatorRecord, ScaleSalesReport,
    StoredText, Tare, TaxRate,
};
use openscale_driver::{
    ConnectionState, DiscoveredScale, DriverCapabilities, DriverError, ScaleDateTime, ScaleDriver,
    ScaleDriverFactory, ScaleEvent, ScaleInfo,
};
use tokio::sync::{RwLock, broadcast, mpsc, oneshot};
use uuid::Uuid;

use crate::error::AppError;

enum ScaleCommand {
    Connect(oneshot::Sender<Result<ScaleInfo, DriverError>>),
    Disconnect(oneshot::Sender<Result<(), DriverError>>),
    Ping(oneshot::Sender<Result<(), DriverError>>),
    GetInfo(oneshot::Sender<Result<ScaleInfo, DriverError>>),
    HealthCheck(oneshot::Sender<Result<(), DriverError>>),
    GetDateTime(oneshot::Sender<Result<ScaleDateTime, DriverError>>),
    SetDateTime(ScaleDateTime, oneshot::Sender<Result<(), DriverError>>),
    ReadPlu(PluKey, oneshot::Sender<Result<Option<Plu>, DriverError>>),
    ListPlus(
        Option<PluKey>,
        Option<PluKey>,
        oneshot::Sender<Result<Vec<Plu>, DriverError>>,
    ),
    CountPlus(oneshot::Sender<Result<u64, DriverError>>),
    UpsertPlu(Box<Plu>, oneshot::Sender<Result<(), DriverError>>),
    ChangePrice {
        key: PluKey,
        p1: MoneyCents,
        p2: Option<MoneyCents>,
        p3: Option<MoneyCents>,
        reply: oneshot::Sender<Result<(), DriverError>>,
    },
    DeletePlu(PluKey, oneshot::Sender<Result<(), DriverError>>),
    UpsertDepartment(Department, oneshot::Sender<Result<(), DriverError>>),
    DeleteDepartment(u32, oneshot::Sender<Result<(), DriverError>>),
    UpsertTare(Tare, oneshot::Sender<Result<(), DriverError>>),
    UpsertTaxRate(TaxRate, oneshot::Sender<Result<(), DriverError>>),
    UpsertStoredText(StoredText, u8, oneshot::Sender<Result<(), DriverError>>),
    UpsertBarcodeFormat(BarcodeFormat, oneshot::Sender<Result<(), DriverError>>),
    SetDefaultBarcodeFormat(u16, oneshot::Sender<Result<(), DriverError>>),
    UpsertLabelFormat(LabelFormat, oneshot::Sender<Result<(), DriverError>>),
    UploadKeyboardDesign(
        KeyboardDeployPayload,
        oneshot::Sender<Result<usize, DriverError>>,
    ),
    ReadKeyboardDesign(
        u32,
        oneshot::Sender<Result<Option<ScaleKeyboardSnapshot>, DriverError>>,
    ),
    ListKeyboardDesigns(oneshot::Sender<Result<Vec<ScaleKeyboardSnapshot>, DriverError>>),
    ListDepartments(oneshot::Sender<Result<Vec<Department>, DriverError>>),
    ListTares(oneshot::Sender<Result<Vec<Tare>, DriverError>>),
    ListTaxRates(oneshot::Sender<Result<Vec<TaxRate>, DriverError>>),
    ListStoredTexts(oneshot::Sender<Result<Vec<StoredText>, DriverError>>),
    ListBarcodeFormats(oneshot::Sender<Result<Vec<BarcodeFormat>, DriverError>>),
    ListLabelFormats(oneshot::Sender<Result<Vec<LabelFormat>, DriverError>>),
    ListMediaAssets(oneshot::Sender<Result<Vec<MediaAsset>, DriverError>>),
    ReadOperator(
        u8,
        oneshot::Sender<Result<Option<ScaleOperatorRecord>, DriverError>>,
    ),
    UpsertOperator(
        ScaleOperatorRecord,
        oneshot::Sender<Result<(), DriverError>>,
    ),
    ListOperators(oneshot::Sender<Result<Vec<ScaleOperatorRecord>, DriverError>>),
    CaptureSalesReport(u8, oneshot::Sender<Result<ScaleSalesReport, DriverError>>),
    ReadMachineConfigJson(
        Option<String>,
        oneshot::Sender<Result<serde_json::Value, DriverError>>,
    ),
    WriteMachineConfigJson(
        Option<String>,
        serde_json::Value,
        oneshot::Sender<Result<serde_json::Value, DriverError>>,
    ),
    ReadNetworkConfigJson(oneshot::Sender<Result<serde_json::Value, DriverError>>),
    WriteNetworkConfigJson(
        serde_json::Value,
        oneshot::Sender<Result<serde_json::Value, DriverError>>,
    ),
    ListLocalPrintersJson(oneshot::Sender<Result<serde_json::Value, DriverError>>),
    WriteLocalPrinterJson(
        u32,
        serde_json::Value,
        oneshot::Sender<Result<serde_json::Value, DriverError>>,
    ),
    ListPrintersJson(oneshot::Sender<Result<serde_json::Value, DriverError>>),
    ReadAssetInfoJson(oneshot::Sender<Result<serde_json::Value, DriverError>>),
    ReadDiagnosticsJson(oneshot::Sender<Result<serde_json::Value, DriverError>>),
    RebootScale(String, oneshot::Sender<Result<(), DriverError>>),
    ListOperatorRolesJson(oneshot::Sender<Result<serde_json::Value, DriverError>>),
    ListLabelFormatRecordsJson(oneshot::Sender<Result<serde_json::Value, DriverError>>),
    ReadLabelFormatRecordJson(u8, oneshot::Sender<Result<serde_json::Value, DriverError>>),
    WriteLabelFormatRecordJson(serde_json::Value, oneshot::Sender<Result<(), DriverError>>),
}

/// Handle for sending serialized commands to a single scale's dedicated Tokio actor.
///
/// Each method sends a command to the actor and waits for its corresponding driver result.
#[derive(Clone)]
pub struct ScaleHandle {
    scale_id: Uuid,
    capabilities: DriverCapabilities,
    tx: mpsc::Sender<ScaleCommand>,
}

impl ScaleHandle {
    pub fn scale_id(&self) -> Uuid {
        self.scale_id
    }

    pub fn capabilities(&self) -> &DriverCapabilities {
        &self.capabilities
    }

    pub async fn connect(&self) -> Result<ScaleInfo, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::Connect(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn disconnect(&self) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::Disconnect(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn ping(&self) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::Ping(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn get_info(&self) -> Result<ScaleInfo, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::GetInfo(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    /// Verifies live network reachability by pinging an active session or reconnecting if needed.
    pub async fn health_check(&self) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::HealthCheck(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn get_datetime(&self) -> Result<ScaleDateTime, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::GetDateTime(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn set_datetime(&self, dt: ScaleDateTime) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::SetDateTime(dt, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn read_plu(&self, key: PluKey) -> Result<Option<Plu>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ReadPlu(key, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_plus(
        &self,
        from: Option<PluKey>,
        to: Option<PluKey>,
    ) -> Result<Vec<Plu>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListPlus(from, to, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn count_plus(&self) -> Result<u64, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::CountPlus(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn upsert_plu(&self, plu: Plu) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::UpsertPlu(Box::new(plu), tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn change_price(
        &self,
        key: PluKey,
        p1: MoneyCents,
        p2: Option<MoneyCents>,
        p3: Option<MoneyCents>,
    ) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ChangePrice {
                key,
                p1,
                p2,
                p3,
                reply: tx,
            })
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn delete_plu(&self, key: PluKey) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::DeletePlu(key, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn upsert_department(&self, dept: Department) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::UpsertDepartment(dept, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn delete_department(&self, did: u32) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::DeleteDepartment(did, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn upsert_tare(&self, tare: Tare) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::UpsertTare(tare, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn upsert_tax_rate(&self, tax: TaxRate) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::UpsertTaxRate(tax, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn upsert_stored_text(&self, text: StoredText, table: u8) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::UpsertStoredText(text, table, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn upsert_barcode_format(&self, fmt: BarcodeFormat) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::UpsertBarcodeFormat(fmt, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn set_default_barcode_format(&self, bid: u16) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::SetDefaultBarcodeFormat(bid, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn upsert_label_format(&self, fmt: LabelFormat) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::UpsertLabelFormat(fmt, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn upload_keyboard_design(
        &self,
        payload: KeyboardDeployPayload,
    ) -> Result<usize, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::UploadKeyboardDesign(payload, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn read_keyboard_design(
        &self,
        menu_id: u32,
    ) -> Result<Option<ScaleKeyboardSnapshot>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ReadKeyboardDesign(menu_id, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_keyboard_designs(&self) -> Result<Vec<ScaleKeyboardSnapshot>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListKeyboardDesigns(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_departments(&self) -> Result<Vec<Department>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListDepartments(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_tares(&self) -> Result<Vec<Tare>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListTares(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_tax_rates(&self) -> Result<Vec<TaxRate>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListTaxRates(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_stored_texts(&self) -> Result<Vec<StoredText>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListStoredTexts(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_barcode_formats(&self) -> Result<Vec<BarcodeFormat>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListBarcodeFormats(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_label_formats(&self) -> Result<Vec<LabelFormat>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListLabelFormats(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_media_assets(&self) -> Result<Vec<MediaAsset>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListMediaAssets(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn read_operator(
        &self,
        operator_id: u8,
    ) -> Result<Option<ScaleOperatorRecord>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ReadOperator(operator_id, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn upsert_operator(&self, operator: ScaleOperatorRecord) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::UpsertOperator(operator, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_operators(&self) -> Result<Vec<ScaleOperatorRecord>, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListOperators(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn capture_sales_report(&self, period: u8) -> Result<ScaleSalesReport, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::CaptureSalesReport(period, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn read_machine_config_json(
        &self,
        machine_id: Option<String>,
    ) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ReadMachineConfigJson(machine_id, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn write_machine_config_json(
        &self,
        machine_id: Option<String>,
        payload: serde_json::Value,
    ) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::WriteMachineConfigJson(
                machine_id, payload, tx,
            ))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn read_network_config_json(&self) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ReadNetworkConfigJson(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn write_network_config_json(
        &self,
        payload: serde_json::Value,
    ) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::WriteNetworkConfigJson(payload, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_local_printers_json(&self) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListLocalPrintersJson(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn write_local_printer_json(
        &self,
        printer_id: u32,
        payload: serde_json::Value,
    ) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::WriteLocalPrinterJson(printer_id, payload, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_printers_json(&self) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListPrintersJson(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn read_asset_info_json(&self) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ReadAssetInfoJson(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn read_diagnostics_json(&self) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ReadDiagnosticsJson(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn reboot_scale(&self, mode: String) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::RebootScale(mode, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_operator_roles_json(&self) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListOperatorRolesJson(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn list_label_format_records_json(&self) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ListLabelFormatRecordsJson(tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn read_label_format_record_json(
        &self,
        pfid: u8,
    ) -> Result<serde_json::Value, AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::ReadLabelFormatRecordJson(pfid, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }

    pub async fn write_label_format_record_json(
        &self,
        payload: serde_json::Value,
    ) -> Result<(), AppError> {
        let (tx, rx) = oneshot::channel();
        self.tx
            .send(ScaleCommand::WriteLabelFormatRecordJson(payload, tx))
            .await
            .map_err(|_| AppError::ActorUnavailable)?;
        Ok(rx.await.map_err(|_| AppError::ActorUnavailable)??)
    }
}

/// Fallback driver used only when `ScaleManager::new()` is constructed without a factory
/// (for unit tests that subsequently inject mock drivers via `register_driver`).
struct UnconfiguredDriver {
    capabilities: DriverCapabilities,
}

#[async_trait]
impl ScaleDriver for UnconfiguredDriver {
    fn capabilities(&self) -> DriverCapabilities {
        self.capabilities.clone()
    }

    async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
        Err(DriverError::ConnectionFailed(
            "no ScaleDriverFactory configured".to_string(),
        ))
    }

    async fn disconnect(&mut self) -> Result<(), DriverError> {
        Ok(())
    }

    async fn ping(&mut self) -> Result<(), DriverError> {
        Err(DriverError::NotConnected)
    }

    async fn get_info(&mut self) -> Result<ScaleInfo, DriverError> {
        Err(DriverError::NotConnected)
    }

    async fn get_datetime(&mut self) -> Result<ScaleDateTime, DriverError> {
        Err(DriverError::NotConnected)
    }

    async fn set_datetime(&mut self, _dt: ScaleDateTime) -> Result<(), DriverError> {
        Err(DriverError::NotConnected)
    }

    async fn read_plu(&mut self, _key: PluKey) -> Result<Option<Plu>, DriverError> {
        Err(DriverError::NotConnected)
    }

    async fn list_plus(
        &mut self,
        _from: Option<PluKey>,
        _to: Option<PluKey>,
    ) -> Result<Vec<Plu>, DriverError> {
        Err(DriverError::NotConnected)
    }

    async fn count_plus(&mut self) -> Result<u64, DriverError> {
        Err(DriverError::NotConnected)
    }

    async fn upsert_plu(&mut self, _plu: &Plu) -> Result<(), DriverError> {
        Err(DriverError::NotConnected)
    }

    async fn change_price(
        &mut self,
        _key: PluKey,
        _price_1: MoneyCents,
        _price_2: Option<MoneyCents>,
        _price_3: Option<MoneyCents>,
    ) -> Result<(), DriverError> {
        Err(DriverError::NotConnected)
    }

    async fn delete_plu(&mut self, _key: PluKey) -> Result<(), DriverError> {
        Err(DriverError::NotConnected)
    }
}

struct UnconfiguredDriverFactory;

#[async_trait]
impl ScaleDriverFactory for UnconfiguredDriverFactory {
    fn create_driver(&self, scale: &Scale, _io_timeout: Duration) -> Box<dyn ScaleDriver> {
        let capabilities = match scale.family {
            ScaleFamily::AveryBerkelXs => DriverCapabilities::xs_default(),
            ScaleFamily::AveryBerkelXti => DriverCapabilities::xti_default(),
        };
        Box::new(UnconfiguredDriver { capabilities })
    }

    fn create_driver_for_endpoint(
        &self,
        family: ScaleFamily,
        _host: &str,
        _port: Option<u16>,
        _io_timeout: Duration,
    ) -> Box<dyn ScaleDriver> {
        let capabilities = match family {
            ScaleFamily::AveryBerkelXs => DriverCapabilities::xs_default(),
            ScaleFamily::AveryBerkelXti => DriverCapabilities::xti_default(),
        };
        Box::new(UnconfiguredDriver { capabilities })
    }

    async fn discover_scales(
        &self,
        _timeout: Duration,
        _extra_xs_targets: &[SocketAddr],
        _extra_xti_targets: &[SocketAddr],
    ) -> Result<Vec<DiscoveredScale>, DriverError> {
        Ok(Vec::new())
    }
}

fn default_data_port(family: ScaleFamily) -> u16 {
    match family {
        ScaleFamily::AveryBerkelXs => 3001,
        ScaleFamily::AveryBerkelXti => 3002,
    }
}

type EndpointKey = (ScaleFamily, String, u16);
type EndpointMap = Arc<RwLock<HashMap<EndpointKey, Uuid>>>;

/// Manages a pool of persistent scale actors (one Tokio task per registered scale).
///
/// The actor owns its driver, ensuring that concurrent callers cannot issue overlapping
/// operations against a driver that is not designed for concurrent access.
#[derive(Clone)]
pub struct ScaleManager {
    actors: Arc<RwLock<HashMap<Uuid, ScaleHandle>>>,
    endpoints: EndpointMap,
    events: broadcast::Sender<ScaleEvent>,
    driver_factory: Arc<dyn ScaleDriverFactory>,
}

impl Default for ScaleManager {
    fn default() -> Self {
        Self::new()
    }
}

impl ScaleManager {
    pub fn new() -> Self {
        Self::with_driver_factory(Arc::new(UnconfiguredDriverFactory))
    }

    pub fn with_driver_factory(driver_factory: Arc<dyn ScaleDriverFactory>) -> Self {
        let (events, _) = broadcast::channel(256);
        Self {
            actors: Arc::new(RwLock::new(HashMap::new())),
            endpoints: Arc::new(RwLock::new(HashMap::new())),
            events,
            driver_factory,
        }
    }

    pub fn driver_factory(&self) -> &dyn ScaleDriverFactory {
        self.driver_factory.as_ref()
    }

    pub fn driver_factory_arc(&self) -> Arc<dyn ScaleDriverFactory> {
        self.driver_factory.clone()
    }

    pub fn subscribe(&self) -> broadcast::Receiver<ScaleEvent> {
        self.events.subscribe()
    }

    pub fn emit_connection_changed(
        &self,
        scale_id: Uuid,
        state: ConnectionState,
        message: Option<String>,
    ) {
        let _ = self.events.send(ScaleEvent::ConnectionChanged {
            scale_id,
            state,
            message,
        });
    }

    pub fn emit_identity_conflict(
        &self,
        scale_id: Uuid,
        ip_address: String,
        expected_serial: String,
        actual_serial: String,
    ) {
        let _ = self.events.send(ScaleEvent::IdentityConflict {
            scale_id,
            ip_address,
            expected_serial,
            actual_serial,
        });
    }

    pub fn emit_sync_retried(&self, scale_id: Uuid, sent: usize, failed: usize) {
        let _ = self.events.send(ScaleEvent::SyncRetried {
            scale_id,
            sent,
            failed,
        });
    }

    /// Registers a scale using the injected `ScaleDriverFactory` port.
    pub async fn register_scale(&self, scale: &Scale) -> ScaleHandle {
        let driver = self
            .driver_factory
            .create_driver(scale, Duration::from_secs(5));
        let handle = self.register_driver(scale.id, driver).await;
        let mut endpoints = self.endpoints.write().await;
        endpoints.retain(|_, id| *id != scale.id);
        endpoints.insert(
            (
                scale.family,
                scale.ip_address.trim().to_string(),
                scale.data_port,
            ),
            scale.id,
        );
        handle
    }

    /// Returns the persistent actor handle matching `(family, host, port)` if registered.
    pub async fn get_by_endpoint(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
    ) -> Option<ScaleHandle> {
        let resolved_port = port.unwrap_or_else(|| default_data_port(family));
        let key = (family, host.trim().to_string(), resolved_port);
        let scale_id = self.endpoints.read().await.get(&key).copied()?;
        self.actors.read().await.get(&scale_id).cloned()
    }

    /// Registers a custom `ScaleDriver` instance (also used for deterministic unit tests).
    pub async fn register_driver(
        &self,
        scale_id: Uuid,
        driver: Box<dyn ScaleDriver>,
    ) -> ScaleHandle {
        let capabilities = driver.capabilities();
        let (tx, rx) = mpsc::channel(64);
        let events = self.events.clone();

        let handle = ScaleHandle {
            scale_id,
            capabilities,
            tx,
        };
        let previous = self.actors.write().await.insert(scale_id, handle.clone());

        tokio::spawn(async move {
            // Release the prior connection before the new actor touches the device; some XS
            // devices allow only one TCP client at a time. Waiting here, rather than under the
            // `actors` lock, keeps a busy scale from stalling every other scale.
            if let Some(previous) = previous {
                let _ = previous.disconnect().await;
            }
            run_scale_actor(scale_id, driver, rx, events).await;
        });

        handle
    }

    pub async fn get(&self, scale_id: Uuid) -> Result<ScaleHandle, AppError> {
        self.actors
            .read()
            .await
            .get(&scale_id)
            .cloned()
            .ok_or(AppError::ScaleNotRegistered(scale_id))
    }

    pub async fn unregister(&self, scale_id: Uuid) {
        self.endpoints.write().await.retain(|_, id| *id != scale_id);
        // Bind first so the lock guard is dropped before waiting on the (possibly busy) scale.
        let removed = self.actors.write().await.remove(&scale_id);
        if let Some(handle) = removed {
            let _ = handle.disconnect().await;
        }
    }
}

/// Delivers scale events to `on_event` until every sender is dropped.
///
/// A slow consumer that falls behind the broadcast buffer loses the oldest events but keeps
/// receiving new ones, instead of going silent for the rest of the session.
pub async fn forward_scale_events(
    mut events: broadcast::Receiver<ScaleEvent>,
    mut on_event: impl FnMut(ScaleEvent),
) {
    loop {
        match events.recv().await {
            Ok(event) => on_event(event),
            Err(broadcast::error::RecvError::Lagged(skipped)) => {
                tracing::warn!(
                    skipped,
                    "Scale event consumer lagged; oldest events dropped"
                );
            }
            Err(broadcast::error::RecvError::Closed) => break,
        }
    }
}

async fn run_scale_actor(
    scale_id: Uuid,
    mut driver: Box<dyn ScaleDriver>,
    mut rx: mpsc::Receiver<ScaleCommand>,
    events: broadcast::Sender<ScaleEvent>,
) {
    // Keep driver calls sequential while allowing multiple application tasks to enqueue work.
    let emit = |state: ConnectionState, message: Option<String>| {
        let _ = events.send(ScaleEvent::ConnectionChanged {
            scale_id,
            state,
            message,
        });
    };

    while let Some(cmd) = rx.recv().await {
        match cmd {
            ScaleCommand::Connect(reply) => {
                emit(ConnectionState::Connecting, None);
                let res = driver.connect().await;
                match &res {
                    Ok(_) => emit(ConnectionState::Connected, None),
                    Err(err) => emit(ConnectionState::Error, Some(err.to_string())),
                }
                let _ = reply.send(res);
            }
            ScaleCommand::Disconnect(reply) => {
                let res = driver.disconnect().await;
                emit(ConnectionState::Disconnected, None);
                let _ = reply.send(res);
            }
            ScaleCommand::Ping(reply) => {
                let _ = reply.send(driver.ping().await);
            }
            ScaleCommand::GetInfo(reply) => {
                let _ = reply.send(driver.get_info().await);
            }
            ScaleCommand::HealthCheck(reply) => {
                let res = match driver.ping().await {
                    Ok(()) => Ok(()),
                    Err(
                        DriverError::NotConnected
                        | DriverError::Io(_)
                        | DriverError::Timeout
                        | DriverError::ConnectionFailed(_),
                    ) => driver.connect().await.map(|_| ()),
                    Err(err) => Err(err),
                };
                let _ = reply.send(res);
            }
            ScaleCommand::GetDateTime(reply) => {
                let _ = reply.send(driver.get_datetime().await);
            }
            ScaleCommand::SetDateTime(dt, reply) => {
                let _ = reply.send(driver.set_datetime(dt).await);
            }
            ScaleCommand::ReadPlu(key, reply) => {
                let _ = reply.send(driver.read_plu(key).await);
            }
            ScaleCommand::ListPlus(from, to, reply) => {
                let _ = reply.send(driver.list_plus(from, to).await);
            }
            ScaleCommand::CountPlus(reply) => {
                let _ = reply.send(driver.count_plus().await);
            }
            ScaleCommand::UpsertPlu(plu, reply) => {
                let _ = reply.send(driver.upsert_plu(&plu).await);
            }
            ScaleCommand::ChangePrice {
                key,
                p1,
                p2,
                p3,
                reply,
            } => {
                let _ = reply.send(driver.change_price(key, p1, p2, p3).await);
            }
            ScaleCommand::DeletePlu(key, reply) => {
                let _ = reply.send(driver.delete_plu(key).await);
            }
            ScaleCommand::UpsertDepartment(dept, reply) => {
                let _ = reply.send(driver.upsert_department(&dept).await);
            }
            ScaleCommand::DeleteDepartment(did, reply) => {
                let _ = reply.send(driver.delete_department(did).await);
            }
            ScaleCommand::UpsertTare(tare, reply) => {
                let _ = reply.send(driver.upsert_tare(&tare).await);
            }
            ScaleCommand::UpsertTaxRate(tax, reply) => {
                let _ = reply.send(driver.upsert_tax_rate(&tax).await);
            }
            ScaleCommand::UpsertStoredText(text, table, reply) => {
                let _ = reply.send(driver.upsert_stored_text(&text, table).await);
            }
            ScaleCommand::UpsertBarcodeFormat(fmt, reply) => {
                let _ = reply.send(driver.upsert_barcode_format(&fmt).await);
            }
            ScaleCommand::SetDefaultBarcodeFormat(bid, reply) => {
                let _ = reply.send(driver.set_default_barcode_format(bid).await);
            }
            ScaleCommand::UpsertLabelFormat(fmt, reply) => {
                let _ = reply.send(driver.upsert_label_format(&fmt).await);
            }
            ScaleCommand::UploadKeyboardDesign(payload, reply) => {
                let _ = reply.send(driver.upload_keyboard_design(&payload).await);
            }
            ScaleCommand::ReadKeyboardDesign(menu_id, reply) => {
                let _ = reply.send(driver.read_keyboard_design(menu_id).await);
            }
            ScaleCommand::ListKeyboardDesigns(reply) => {
                let _ = reply.send(driver.list_keyboard_designs().await);
            }
            ScaleCommand::ListDepartments(reply) => {
                let _ = reply.send(driver.list_departments().await);
            }
            ScaleCommand::ListTares(reply) => {
                let _ = reply.send(driver.list_tares().await);
            }
            ScaleCommand::ListTaxRates(reply) => {
                let _ = reply.send(driver.list_tax_rates().await);
            }
            ScaleCommand::ListStoredTexts(reply) => {
                let _ = reply.send(driver.list_stored_texts().await);
            }
            ScaleCommand::ListBarcodeFormats(reply) => {
                let _ = reply.send(driver.list_barcode_formats().await);
            }
            ScaleCommand::ListLabelFormats(reply) => {
                let _ = reply.send(driver.list_label_formats().await);
            }
            ScaleCommand::ListMediaAssets(reply) => {
                let _ = reply.send(driver.list_media_assets().await);
            }
            ScaleCommand::ReadOperator(operator_id, reply) => {
                let _ = reply.send(driver.read_operator(operator_id).await);
            }
            ScaleCommand::UpsertOperator(operator, reply) => {
                let _ = reply.send(driver.upsert_operator(&operator).await);
            }
            ScaleCommand::ListOperators(reply) => {
                let _ = reply.send(driver.list_operators().await);
            }
            ScaleCommand::CaptureSalesReport(period, reply) => {
                let res = async {
                    let grand_totals = match driver.read_grand_totals(period).await {
                        Ok(v) => v,
                        Err(DriverError::NotConnected) => {
                            driver.connect().await?;
                            driver.read_grand_totals(period).await?
                        }
                        Err(e) => return Err(e),
                    };
                    let mach_totals = driver.read_mach_totals(period).await.ok().flatten();
                    let dept_totals = driver.list_dept_totals(period).await.unwrap_or_default();
                    let plu_totals = driver.list_plu_totals(period).await.unwrap_or_default();
                    Ok(ScaleSalesReport {
                        scale_id,
                        period,
                        captured_at: Utc::now(),
                        grand_totals,
                        mach_totals,
                        dept_totals,
                        plu_totals,
                    })
                }
                .await;
                let _ = reply.send(res);
            }
            ScaleCommand::ReadMachineConfigJson(machine_id, reply) => {
                let res = match driver.read_machine_config_json(machine_id.as_deref()).await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.read_machine_config_json(machine_id.as_deref()).await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::WriteMachineConfigJson(machine_id, payload, reply) => {
                let res = match driver
                    .write_machine_config_json(machine_id.as_deref(), payload.clone())
                    .await
                {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => {
                            driver
                                .write_machine_config_json(machine_id.as_deref(), payload)
                                .await
                        }
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::ReadNetworkConfigJson(reply) => {
                let res = match driver.read_network_config_json().await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.read_network_config_json().await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::WriteNetworkConfigJson(payload, reply) => {
                let res = match driver.write_network_config_json(payload.clone()).await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.write_network_config_json(payload).await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::ListLocalPrintersJson(reply) => {
                let res = match driver.list_local_printers_json().await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.list_local_printers_json().await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::WriteLocalPrinterJson(printer_id, payload, reply) => {
                let res = match driver
                    .write_local_printer_json(printer_id, payload.clone())
                    .await
                {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.write_local_printer_json(printer_id, payload).await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::ListPrintersJson(reply) => {
                let res = match driver.list_printers_json().await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.list_printers_json().await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::ReadAssetInfoJson(reply) => {
                let res = match driver.read_asset_info_json().await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.read_asset_info_json().await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::ReadDiagnosticsJson(reply) => {
                let res = match driver.read_diagnostics_json().await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.read_diagnostics_json().await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::RebootScale(mode, reply) => {
                let res = match driver.reboot_scale(&mode).await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.reboot_scale(&mode).await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::ListOperatorRolesJson(reply) => {
                let res = match driver.list_operator_roles_json().await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.list_operator_roles_json().await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::ListLabelFormatRecordsJson(reply) => {
                let res = match driver.list_label_format_records_json().await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.list_label_format_records_json().await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::ReadLabelFormatRecordJson(pfid, reply) => {
                let res = match driver.read_label_format_record_json(pfid).await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.read_label_format_record_json(pfid).await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
            ScaleCommand::WriteLabelFormatRecordJson(payload, reply) => {
                let res = match driver.write_label_format_record_json(payload.clone()).await {
                    Err(DriverError::NotConnected) => match driver.connect().await {
                        Ok(_) => driver.write_label_format_record_json(payload).await,
                        Err(e) => Err(e),
                    },
                    other => other,
                };
                let _ = reply.send(res);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use tokio::sync::Notify;

    use super::*;

    /// Driver whose `ping` blocks until released, recording the order of device operations.
    struct GatedDriver {
        name: &'static str,
        started: Arc<Notify>,
        release: Arc<Notify>,
        log: Arc<Mutex<Vec<String>>>,
    }

    impl GatedDriver {
        fn record(&self, op: &str) {
            self.log.lock().unwrap().push(format!("{}:{op}", self.name));
        }
    }

    #[async_trait]
    impl ScaleDriver for GatedDriver {
        fn capabilities(&self) -> DriverCapabilities {
            DriverCapabilities::xs_default()
        }
        async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
            self.record("connect");
            Err(DriverError::Timeout)
        }
        async fn disconnect(&mut self) -> Result<(), DriverError> {
            self.record("disconnect");
            Ok(())
        }
        async fn ping(&mut self) -> Result<(), DriverError> {
            self.started.notify_one();
            self.release.notified().await;
            Ok(())
        }
        async fn get_info(&mut self) -> Result<ScaleInfo, DriverError> {
            Err(DriverError::NotConnected)
        }
        async fn get_datetime(&mut self) -> Result<ScaleDateTime, DriverError> {
            Err(DriverError::NotConnected)
        }
        async fn set_datetime(&mut self, _dt: ScaleDateTime) -> Result<(), DriverError> {
            Err(DriverError::NotConnected)
        }
        async fn read_plu(&mut self, _key: PluKey) -> Result<Option<Plu>, DriverError> {
            Err(DriverError::NotConnected)
        }
        async fn list_plus(
            &mut self,
            _from: Option<PluKey>,
            _to: Option<PluKey>,
        ) -> Result<Vec<Plu>, DriverError> {
            Err(DriverError::NotConnected)
        }
        async fn count_plus(&mut self) -> Result<u64, DriverError> {
            Err(DriverError::NotConnected)
        }
        async fn upsert_plu(&mut self, _plu: &Plu) -> Result<(), DriverError> {
            Err(DriverError::NotConnected)
        }
        async fn change_price(
            &mut self,
            _key: PluKey,
            _price_1: MoneyCents,
            _price_2: Option<MoneyCents>,
            _price_3: Option<MoneyCents>,
        ) -> Result<(), DriverError> {
            Err(DriverError::NotConnected)
        }
        async fn delete_plu(&mut self, _key: PluKey) -> Result<(), DriverError> {
            Err(DriverError::NotConnected)
        }
    }

    const PROMPT: Duration = Duration::from_secs(2);

    struct BusyScale {
        manager: ScaleManager,
        busy_id: Uuid,
        other_id: Uuid,
        release: Arc<Notify>,
        log: Arc<Mutex<Vec<String>>>,
    }

    /// Registers two scales and leaves the first one stuck in the middle of a device operation.
    async fn busy_scale() -> BusyScale {
        let manager = ScaleManager::new();
        let (busy_id, other_id) = (Uuid::now_v7(), Uuid::now_v7());
        let started = Arc::new(Notify::new());
        let release = Arc::new(Notify::new());
        let log = Arc::new(Mutex::new(Vec::new()));
        let driver = |name| {
            Box::new(GatedDriver {
                name,
                started: started.clone(),
                release: release.clone(),
                log: log.clone(),
            })
        };
        let busy = manager.register_driver(busy_id, driver("old")).await;
        manager.register_driver(other_id, driver("other")).await;
        tokio::spawn(async move { busy.ping().await });
        started.notified().await;
        BusyScale {
            manager,
            busy_id,
            other_id,
            release,
            log,
        }
    }

    #[tokio::test]
    async fn unregistering_a_busy_scale_does_not_block_other_scales() {
        let s = busy_scale().await;
        let manager = s.manager.clone();
        let mut unregister = tokio::spawn(async move { manager.unregister(s.busy_id).await });
        // Still waiting for the busy scale to disconnect...
        assert!(
            tokio::time::timeout(Duration::from_millis(50), &mut unregister)
                .await
                .is_err()
        );
        // ...yet the other scale stays reachable.
        tokio::time::timeout(PROMPT, s.manager.get(s.other_id))
            .await
            .expect("other scale must not be blocked")
            .unwrap();
        s.release.notify_one();
        unregister.await.unwrap();
    }

    #[tokio::test]
    async fn replacing_a_busy_scale_does_not_block_and_disconnects_before_reconnecting() {
        let s = busy_scale().await;
        let replacement = Box::new(GatedDriver {
            name: "new",
            started: Arc::new(Notify::new()),
            release: Arc::new(Notify::new()),
            log: s.log.clone(),
        });
        let handle =
            tokio::time::timeout(PROMPT, s.manager.register_driver(s.busy_id, replacement))
                .await
                .expect("replacement must not wait for the busy scale");
        tokio::time::timeout(PROMPT, s.manager.get(s.other_id))
            .await
            .expect("other scale must not be blocked")
            .unwrap();

        let connect = tokio::spawn(async move { handle.connect().await });
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(s.log.lock().unwrap().is_empty());
        s.release.notify_one();
        let _ = connect.await.unwrap();
        assert_eq!(*s.log.lock().unwrap(), ["old:disconnect", "new:connect"]);
    }

    #[tokio::test]
    async fn event_forwarding_survives_a_lagging_consumer() {
        let manager = ScaleManager::new();
        let events = manager.subscribe();
        for sent in 0..300 {
            manager.emit_sync_retried(Uuid::nil(), sent, 0);
        }
        drop(manager);

        let mut received = Vec::new();
        forward_scale_events(events, |event| {
            if let ScaleEvent::SyncRetried { sent, .. } = event {
                received.push(sent);
            }
        })
        .await;
        assert_eq!(received.len(), 256);
        assert_eq!(received.last(), Some(&299));
    }
}
