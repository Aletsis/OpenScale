use async_trait::async_trait;
use openscale_domain::{
    BarcodeFormat, Department, DeptTotals, GrandTotals, GroupTotals, KeyboardDeployPayload,
    LabelFormat, MachTotals, MediaAsset, MoneyCents, OperatorTotals, Plu, PluKey, PluTotals,
    ScaleKeyboardSnapshot, ScaleOperatorRecord, StoredText, Tare, TaxRate,
};

use crate::capabilities::DriverCapabilities;
use crate::error::DriverError;
use crate::events::{ScaleDateTime, ScaleInfo};

/// Unified asynchronous interface implemented by all scale protocol drivers.
#[async_trait]
pub trait ScaleDriver: Send + Sync {
    /// Returns the static capability matrix for this driver.
    fn capabilities(&self) -> DriverCapabilities;

    /// Opens the persistent TCP session and performs the initial protocol handshake.
    async fn connect(&mut self) -> Result<ScaleInfo, DriverError>;

    /// Gracefully closes the active session.
    async fn disconnect(&mut self) -> Result<(), DriverError>;

    /// Lightweight health check against the scale.
    async fn ping(&mut self) -> Result<(), DriverError>;

    /// Reads scale identity, hardware, and firmware metadata.
    async fn get_info(&mut self) -> Result<ScaleInfo, DriverError>;

    /// Reads the scale's internal real-time clock.
    async fn get_datetime(&mut self) -> Result<ScaleDateTime, DriverError>;

    /// Updates the scale's internal real-time clock.
    async fn set_datetime(&mut self, dt: ScaleDateTime) -> Result<(), DriverError>;

    /// Reads a single PLU by composite key (`DID`, `PLU`).
    async fn read_plu(&mut self, key: PluKey) -> Result<Option<Plu>, DriverError>;

    /// Lists PLUs in an optional inclusive department/PLU range.
    ///
    /// Omit either bound to leave that side of the listing unrestricted.
    async fn list_plus(
        &mut self,
        from: Option<PluKey>,
        to: Option<PluKey>,
    ) -> Result<Vec<Plu>, DriverError>;

    /// Fast PLU count (uses `O(log N)` binary search on XS or query on XTi).
    async fn count_plus(&mut self) -> Result<u64, DriverError>;

    /// Creates or updates a PLU record on the scale.
    async fn upsert_plu(&mut self, plu: &Plu) -> Result<(), DriverError>;

    /// Updates PLU prices (uses `CHANGE_PRICE` on XS, `READONE + WRITE` on XTi).
    async fn change_price(
        &mut self,
        key: PluKey,
        price_1: MoneyCents,
        price_2: Option<MoneyCents>,
        price_3: Option<MoneyCents>,
    ) -> Result<(), DriverError>;

    /// Deletes a single PLU from the scale.
    async fn delete_plu(&mut self, key: PluKey) -> Result<(), DriverError>;

    // --- Master Tables (v0.2) ---

    /// Reads a department by its department identifier (`DID`).
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_department(&mut self, _did: u32) -> Result<Option<Department>, DriverError> {
        Err(DriverError::Unsupported("read_department"))
    }

    /// Creates or updates a department on the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn upsert_department(&mut self, _dept: &Department) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("upsert_department"))
    }

    /// Deletes a department by its department identifier (`DID`).
    ///
    /// The default implementation reports `Unsupported`.
    async fn delete_department(&mut self, _did: u32) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("delete_department"))
    }

    /// Reads a tare record by its tare identifier (`CID`).
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_tare(&mut self, _cid: u16) -> Result<Option<Tare>, DriverError> {
        Err(DriverError::Unsupported("read_tare"))
    }

    /// Creates or updates a tare record on the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn upsert_tare(&mut self, _tare: &Tare) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("upsert_tare"))
    }

    /// Reads a tax rate by its scale-specific tax identifier.
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_tax_rate(&mut self, _tax_id: u8) -> Result<Option<TaxRate>, DriverError> {
        Err(DriverError::Unsupported("read_tax_rate"))
    }

    /// Creates or updates a tax rate on the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn upsert_tax_rate(&mut self, _tax: &TaxRate) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("upsert_tax_rate"))
    }

    /// Reads stored text by its identifier and table.
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_stored_text(
        &mut self,
        _text_id: u32,
        _table: u8,
    ) -> Result<Option<StoredText>, DriverError> {
        Err(DriverError::Unsupported("read_stored_text"))
    }

    /// Creates or updates stored text in the specified table.
    ///
    /// The default implementation reports `Unsupported`.
    async fn upsert_stored_text(
        &mut self,
        _text: &StoredText,
        _table: u8,
    ) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("upsert_stored_text"))
    }

    /// Reads a barcode format by its barcode identifier (`BID`).
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_barcode_format(
        &mut self,
        _bid: u16,
    ) -> Result<Option<BarcodeFormat>, DriverError> {
        Err(DriverError::Unsupported("read_barcode_format"))
    }

    /// Creates or updates a barcode format on the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn upsert_barcode_format(&mut self, _fmt: &BarcodeFormat) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("upsert_barcode_format"))
    }

    /// Selects the barcode format the scale should use by default.
    ///
    /// The default implementation reports `Unsupported`.
    async fn set_default_barcode_format(&mut self, _bid: u16) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("set_default_barcode_format"))
    }

    /// Reads a media asset by its scale-specific identifier.
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_media_asset(
        &mut self,
        _media_id: u32,
    ) -> Result<Option<MediaAsset>, DriverError> {
        Err(DriverError::Unsupported("read_media_asset"))
    }

    /// Lists all media assets stored on the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn list_media_assets(&mut self) -> Result<Vec<MediaAsset>, DriverError> {
        Err(DriverError::Unsupported("list_media_assets"))
    }

    /// Reads a label format by its format identifier (`PFID`).
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_label_format(&mut self, _pfid: u16) -> Result<Option<LabelFormat>, DriverError> {
        Err(DriverError::Unsupported("read_label_format"))
    }

    /// Creates or updates a label format on the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn upsert_label_format(&mut self, _fmt: &LabelFormat) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("upsert_label_format"))
    }

    /// Lists all departments known to the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn list_departments(&mut self) -> Result<Vec<Department>, DriverError> {
        Err(DriverError::Unsupported("list_departments"))
    }

    /// Lists all tare records known to the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn list_tares(&mut self) -> Result<Vec<Tare>, DriverError> {
        Err(DriverError::Unsupported("list_tares"))
    }

    /// Lists all tax rates known to the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn list_tax_rates(&mut self) -> Result<Vec<TaxRate>, DriverError> {
        Err(DriverError::Unsupported("list_tax_rates"))
    }

    /// Lists all stored text records known to the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn list_stored_texts(&mut self) -> Result<Vec<StoredText>, DriverError> {
        Err(DriverError::Unsupported("list_stored_texts"))
    }

    /// Lists all barcode formats known to the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn list_barcode_formats(&mut self) -> Result<Vec<BarcodeFormat>, DriverError> {
        Err(DriverError::Unsupported("list_barcode_formats"))
    }

    /// Lists all label formats known to the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn list_label_formats(&mut self) -> Result<Vec<LabelFormat>, DriverError> {
        Err(DriverError::Unsupported("list_label_formats"))
    }

    // --- Keyboard Layouts ---

    /// Uploads a keyboard design to the scale and returns the number of keys/pages written.
    ///
    /// The default implementation reports `Unsupported`.
    async fn upload_keyboard_design(
        &mut self,
        _payload: &KeyboardDeployPayload,
    ) -> Result<usize, DriverError> {
        Err(DriverError::Unsupported("upload_keyboard_design"))
    }

    /// Reads a single keyboard design from the scale by its menu / keyboard ID (`KID`).
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_keyboard_design(
        &mut self,
        _menu_id: u32,
    ) -> Result<Option<ScaleKeyboardSnapshot>, DriverError> {
        Err(DriverError::Unsupported("read_keyboard_design"))
    }

    /// Lists all keyboard designs currently stored on the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn list_keyboard_designs(&mut self) -> Result<Vec<ScaleKeyboardSnapshot>, DriverError> {
        Err(DriverError::Unsupported("list_keyboard_designs"))
    }

    // --- Operators (1..=99) ---

    /// Reads an operator record by its scale operator identifier.
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_operator(
        &mut self,
        _operator_id: u8,
    ) -> Result<Option<ScaleOperatorRecord>, DriverError> {
        Err(DriverError::Unsupported("read_operator"))
    }

    /// Creates or updates an operator record on the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn upsert_operator(
        &mut self,
        _operator: &ScaleOperatorRecord,
    ) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("upsert_operator"))
    }

    /// Lists all operator records known to the scale.
    ///
    /// The default implementation reports `Unsupported`.
    async fn list_operators(&mut self) -> Result<Vec<ScaleOperatorRecord>, DriverError> {
        Err(DriverError::Unsupported("list_operators"))
    }

    // --- Sales & Totals (v0.2) ---

    /// Reads the scale's grand totals for the requested period.
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_grand_totals(&mut self, _period: u8) -> Result<Option<GrandTotals>, DriverError> {
        Err(DriverError::Unsupported("read_grand_totals"))
    }

    /// Lists department totals for the requested period.
    ///
    /// The default implementation reports `Unsupported`.
    async fn list_dept_totals(&mut self, _period: u8) -> Result<Vec<DeptTotals>, DriverError> {
        Err(DriverError::Unsupported("list_dept_totals"))
    }

    /// Reads totals for a group in the requested period.
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_group_totals(
        &mut self,
        _period: u8,
        _group_id: u32,
    ) -> Result<Option<GroupTotals>, DriverError> {
        Err(DriverError::Unsupported("read_group_totals"))
    }

    /// Reads totals for an operator in the requested period.
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_operator_totals(
        &mut self,
        _period: u8,
        _operator_id: u32,
    ) -> Result<Option<OperatorTotals>, DriverError> {
        Err(DriverError::Unsupported("read_operator_totals"))
    }

    /// Reads machine-wide totals for the requested period.
    ///
    /// The default implementation reports `Unsupported`.
    async fn read_mach_totals(&mut self, _period: u8) -> Result<Option<MachTotals>, DriverError> {
        Err(DriverError::Unsupported("read_mach_totals"))
    }

    /// Lists PLU totals for the requested period.
    ///
    /// The default implementation reports `Unsupported`.
    async fn list_plu_totals(&mut self, _period: u8) -> Result<Vec<PluTotals>, DriverError> {
        Err(DriverError::Unsupported("list_plu_totals"))
    }

    // --- Hardware Configuration, Diagnostics & Raw Label Records ---

    async fn read_machine_config_json(
        &mut self,
        _machine_id: Option<&str>,
    ) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("read_machine_config_json"))
    }

    async fn write_machine_config_json(
        &mut self,
        _machine_id: Option<&str>,
        _payload: serde_json::Value,
    ) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("write_machine_config_json"))
    }

    async fn read_network_config_json(&mut self) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("read_network_config_json"))
    }

    async fn write_network_config_json(
        &mut self,
        _payload: serde_json::Value,
    ) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("write_network_config_json"))
    }

    async fn list_local_printers_json(&mut self) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("list_local_printers_json"))
    }

    async fn write_local_printer_json(
        &mut self,
        _printer_id: u32,
        _payload: serde_json::Value,
    ) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("write_local_printer_json"))
    }

    async fn list_printers_json(&mut self) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("list_printers_json"))
    }

    async fn read_asset_info_json(&mut self) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("read_asset_info_json"))
    }

    async fn read_diagnostics_json(&mut self) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("read_diagnostics_json"))
    }

    async fn reboot_scale(&mut self, _mode: &str) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("reboot_scale"))
    }

    async fn list_operator_roles_json(&mut self) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("list_operator_roles_json"))
    }

    async fn list_label_format_records_json(&mut self) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("list_label_format_records_json"))
    }

    async fn read_label_format_record_json(
        &mut self,
        _pfid: u8,
    ) -> Result<serde_json::Value, DriverError> {
        Err(DriverError::Unsupported("read_label_format_record_json"))
    }

    async fn write_label_format_record_json(
        &mut self,
        _payload: serde_json::Value,
    ) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("write_label_format_record_json"))
    }
}

#[cfg(test)]
mod tests {
    use std::future::Future;
    use std::pin::pin;
    use std::task::{Context, Poll, Waker};

    use openscale_domain::{
        BarcodeFormat, Department, LabelFormat, MoneyCents, Plu, PluKey, ScaleFamily,
        ScaleOperatorRecord, StoredText, SyncMetadata, Tare, TaxRate, types::new_id,
    };

    use super::*;

    // Polls a lightweight test future once; these trait defaults must not await I/O.
    fn block_on<F: Future>(fut: F) -> F::Output {
        let mut fut = pin!(fut);
        let waker = Waker::noop();
        let mut cx = Context::from_waker(waker);
        match fut.as_mut().poll(&mut cx) {
            Poll::Ready(out) => out,
            Poll::Pending => panic!("default trait methods must resolve immediately"),
        }
    }

    // Implements only required operations so the default methods can be tested.
    struct MinimalDriver;

    #[async_trait]
    impl ScaleDriver for MinimalDriver {
        fn capabilities(&self) -> DriverCapabilities {
            DriverCapabilities::xs_default()
        }

        async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
            Ok(ScaleInfo {
                family: ScaleFamily::AveryBerkelXs,
                model: "MIN".to_string(),
                serial_number: None,
                firmware_version: "1.0".to_string(),
                protocol_version: None,
                mac_address: None,
                requires_auth: false,
            })
        }

        async fn disconnect(&mut self) -> Result<(), DriverError> {
            Ok(())
        }

        async fn ping(&mut self) -> Result<(), DriverError> {
            Ok(())
        }

        async fn get_info(&mut self) -> Result<ScaleInfo, DriverError> {
            self.connect().await
        }

        async fn get_datetime(&mut self) -> Result<ScaleDateTime, DriverError> {
            Ok(ScaleDateTime {
                year: 2026,
                month: 1,
                day: 1,
                hour: 0,
                minute: 0,
                second: 0,
            })
        }

        async fn set_datetime(&mut self, _dt: ScaleDateTime) -> Result<(), DriverError> {
            Ok(())
        }

        async fn read_plu(&mut self, _key: PluKey) -> Result<Option<Plu>, DriverError> {
            Ok(None)
        }

        async fn list_plus(
            &mut self,
            _from: Option<PluKey>,
            _to: Option<PluKey>,
        ) -> Result<Vec<Plu>, DriverError> {
            Ok(Vec::new())
        }

        async fn count_plus(&mut self) -> Result<u64, DriverError> {
            Ok(0)
        }

        async fn upsert_plu(&mut self, _plu: &Plu) -> Result<(), DriverError> {
            Ok(())
        }

        async fn change_price(
            &mut self,
            _key: PluKey,
            _price_1: MoneyCents,
            _price_2: Option<MoneyCents>,
            _price_3: Option<MoneyCents>,
        ) -> Result<(), DriverError> {
            Ok(())
        }

        async fn delete_plu(&mut self, _key: PluKey) -> Result<(), DriverError> {
            Ok(())
        }
    }

    #[test]
    // Ensures every optional operation fails explicitly when not implemented.
    fn default_trait_methods_return_unsupported() {
        let mut drv = MinimalDriver;
        let store_id = new_id();
        let meta = SyncMetadata::new(store_id);
        let dept = Department {
            id: new_id(),
            did: 1,
            name: "Dept".to_string(),
            media_id: None,
            meta: meta.clone(),
        };
        let tare = Tare {
            id: new_id(),
            cid: 1,
            name: "Tare".to_string(),
            weight_grams: 10,
            meta: meta.clone(),
        };
        let tax = TaxRate {
            id: new_id(),
            tax_id: 1,
            name: "IVA".to_string(),
            rate_basis_points: 1600,
            meta: meta.clone(),
        };
        let text = StoredText {
            id: new_id(),
            category_id: 1,
            text_id: 1,
            title: "T".to_string(),
            content: "B".to_string(),
            meta: meta.clone(),
        };
        let barcode = BarcodeFormat {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXs,
            bid: 1,
            name: "EAN13".to_string(),
            definition_json: "{}".to_string(),
            meta: meta.clone(),
        };
        let label = LabelFormat {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXs,
            pfid: 1,
            name: "L1".to_string(),
            width_tenths_mm: 580,
            height_tenths_mm: 400,
            definition_json: "{}".to_string(),
            raw_binary: None,
            raw_xml: None,
            meta,
        };
        let op = ScaleOperatorRecord {
            operator_id: 1,
            scale_name: "Op".to_string(),
            pin: String::new(),
            security_level: 0,
            training_mode: false,
            logged_on: true,
        };

        assert!(matches!(
            block_on(drv.read_department(1)),
            Err(DriverError::Unsupported("read_department"))
        ));
        assert!(matches!(
            block_on(drv.upsert_department(&dept)),
            Err(DriverError::Unsupported("upsert_department"))
        ));
        assert!(matches!(
            block_on(drv.delete_department(1)),
            Err(DriverError::Unsupported("delete_department"))
        ));
        assert!(matches!(
            block_on(drv.read_tare(1)),
            Err(DriverError::Unsupported("read_tare"))
        ));
        assert!(matches!(
            block_on(drv.upsert_tare(&tare)),
            Err(DriverError::Unsupported("upsert_tare"))
        ));
        assert!(matches!(
            block_on(drv.read_tax_rate(1)),
            Err(DriverError::Unsupported("read_tax_rate"))
        ));
        assert!(matches!(
            block_on(drv.upsert_tax_rate(&tax)),
            Err(DriverError::Unsupported("upsert_tax_rate"))
        ));
        assert!(matches!(
            block_on(drv.read_stored_text(1, 0)),
            Err(DriverError::Unsupported("read_stored_text"))
        ));
        assert!(matches!(
            block_on(drv.upsert_stored_text(&text, 0)),
            Err(DriverError::Unsupported("upsert_stored_text"))
        ));
        assert!(matches!(
            block_on(drv.read_barcode_format(1)),
            Err(DriverError::Unsupported("read_barcode_format"))
        ));
        assert!(matches!(
            block_on(drv.upsert_barcode_format(&barcode)),
            Err(DriverError::Unsupported("upsert_barcode_format"))
        ));
        assert!(matches!(
            block_on(drv.set_default_barcode_format(1)),
            Err(DriverError::Unsupported("set_default_barcode_format"))
        ));
        assert!(matches!(
            block_on(drv.read_media_asset(1)),
            Err(DriverError::Unsupported("read_media_asset"))
        ));
        assert!(matches!(
            block_on(drv.list_media_assets()),
            Err(DriverError::Unsupported("list_media_assets"))
        ));
        assert!(matches!(
            block_on(drv.read_label_format(1)),
            Err(DriverError::Unsupported("read_label_format"))
        ));
        assert!(matches!(
            block_on(drv.upsert_label_format(&label)),
            Err(DriverError::Unsupported("upsert_label_format"))
        ));
        assert!(matches!(
            block_on(drv.list_departments()),
            Err(DriverError::Unsupported("list_departments"))
        ));
        assert!(matches!(
            block_on(drv.list_tares()),
            Err(DriverError::Unsupported("list_tares"))
        ));
        assert!(matches!(
            block_on(drv.list_tax_rates()),
            Err(DriverError::Unsupported("list_tax_rates"))
        ));
        assert!(matches!(
            block_on(drv.list_stored_texts()),
            Err(DriverError::Unsupported("list_stored_texts"))
        ));
        assert!(matches!(
            block_on(drv.list_barcode_formats()),
            Err(DriverError::Unsupported("list_barcode_formats"))
        ));
        assert!(matches!(
            block_on(drv.list_label_formats()),
            Err(DriverError::Unsupported("list_label_formats"))
        ));
        let kb_payload = KeyboardDeployPayload {
            design_id: "d1".to_string(),
            design_name: "Test".to_string(),
            menu_id: 1,
            keyboard_type: 54,
            xml: String::new(),
            keys: vec![],
        };
        assert!(matches!(
            block_on(drv.upload_keyboard_design(&kb_payload)),
            Err(DriverError::Unsupported("upload_keyboard_design"))
        ));
        assert!(matches!(
            block_on(drv.read_keyboard_design(1)),
            Err(DriverError::Unsupported("read_keyboard_design"))
        ));
        assert!(matches!(
            block_on(drv.list_keyboard_designs()),
            Err(DriverError::Unsupported("list_keyboard_designs"))
        ));
        assert!(matches!(
            block_on(drv.read_operator(1)),
            Err(DriverError::Unsupported("read_operator"))
        ));
        assert!(matches!(
            block_on(drv.upsert_operator(&op)),
            Err(DriverError::Unsupported("upsert_operator"))
        ));
        assert!(matches!(
            block_on(drv.list_operators()),
            Err(DriverError::Unsupported("list_operators"))
        ));
        assert!(matches!(
            block_on(drv.read_grand_totals(0)),
            Err(DriverError::Unsupported("read_grand_totals"))
        ));
        assert!(matches!(
            block_on(drv.list_dept_totals(0)),
            Err(DriverError::Unsupported("list_dept_totals"))
        ));
        assert!(matches!(
            block_on(drv.read_group_totals(0, 1)),
            Err(DriverError::Unsupported("read_group_totals"))
        ));
        assert!(matches!(
            block_on(drv.read_operator_totals(0, 1)),
            Err(DriverError::Unsupported("read_operator_totals"))
        ));
        assert!(matches!(
            block_on(drv.read_mach_totals(0)),
            Err(DriverError::Unsupported("read_mach_totals"))
        ));
        assert!(matches!(
            block_on(drv.list_plu_totals(0)),
            Err(DriverError::Unsupported("list_plu_totals"))
        ));
    }
}
