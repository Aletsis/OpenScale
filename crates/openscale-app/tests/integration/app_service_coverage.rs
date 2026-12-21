use std::collections::{BTreeMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use openscale_app::{
    BackupTrigger, DatabaseBackupSelection, OpenScaleApp, PriceChangeItem, ScaleBackupSelection,
    ScaleImportApplyRequest, SyncMode,
};
use openscale_domain::types::new_id;
use openscale_domain::{
    BarcodeFormat, Branch, BranchCatalogMode, BranchOperator, Department, DeptTotals, GrandTotals,
    LabelFormat, MachTotals, MoneyCents, Plu, PluKey, PluTotals, ProductType, Scale, ScaleFamily,
    ScaleOperatorRecord, ScaleStatus, StoredText, SyncMetadata, Tare, TaxRate,
};
use openscale_driver::{DriverCapabilities, DriverError, ScaleDateTime, ScaleDriver, ScaleInfo};
use openscale_storage::repos::ScaleConfigProfile;
use openscale_storage::{DEFAULT_LOCAL_STORE_ID, Database, StorageConfig};

#[derive(Default)]
struct FlexDriverState {
    plus: BTreeMap<PluKey, Plu>,
    departments: Vec<Department>,
    tares: Vec<Tare>,
    tax_rates: Vec<TaxRate>,
    stored_texts: Vec<StoredText>,
    barcode_formats: Vec<BarcodeFormat>,
    label_formats: Vec<LabelFormat>,
    operators: Vec<ScaleOperatorRecord>,
    default_bid: Option<u16>,
    ping_outcomes: VecDeque<Result<(), DriverError>>,
    connect_outcomes: VecDeque<Result<(), DriverError>>,
    upsert_plu_outcomes: VecDeque<Result<(), DriverError>>,
    upsert_barcode_outcomes: VecDeque<Result<(), DriverError>>,
    set_default_bid_outcomes: VecDeque<Result<(), DriverError>>,
    upsert_operator_outcomes: VecDeque<Result<(), DriverError>>,
    change_price_outcomes: VecDeque<Result<(), DriverError>>,
}

struct FlexMockDriver {
    state: Arc<Mutex<FlexDriverState>>,
}

impl FlexMockDriver {
    fn new(state: Arc<Mutex<FlexDriverState>>) -> Self {
        Self { state }
    }
}

#[async_trait]
impl ScaleDriver for FlexMockDriver {
    fn capabilities(&self) -> DriverCapabilities {
        DriverCapabilities::xs_default()
    }

    async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
        if let Some(res) = self.state.lock().unwrap().connect_outcomes.pop_front() {
            res?;
        }
        Ok(ScaleInfo {
            family: ScaleFamily::AveryBerkelXs,
            model: "XS200".to_string(),
            serial_number: Some("FLEX-01".to_string()),
            firmware_version: "4.1.7.0".to_string(),
            protocol_version: Some("8000".to_string()),
            mac_address: Some("00:11:22:33:44:55".to_string()),
            requires_auth: false,
        })
    }

    async fn disconnect(&mut self) -> Result<(), DriverError> {
        Ok(())
    }

    async fn ping(&mut self) -> Result<(), DriverError> {
        if let Some(res) = self.state.lock().unwrap().ping_outcomes.pop_front() {
            return res;
        }
        Ok(())
    }

    async fn get_info(&mut self) -> Result<ScaleInfo, DriverError> {
        self.connect().await
    }

    async fn get_datetime(&mut self) -> Result<ScaleDateTime, DriverError> {
        Ok(ScaleDateTime {
            year: 2026,
            month: 12,
            day: 5,
            hour: 12,
            minute: 0,
            second: 0,
        })
    }

    async fn set_datetime(&mut self, _dt: ScaleDateTime) -> Result<(), DriverError> {
        Ok(())
    }

    async fn read_plu(&mut self, key: PluKey) -> Result<Option<Plu>, DriverError> {
        Ok(self.state.lock().unwrap().plus.get(&key).cloned())
    }

    async fn list_plus(
        &mut self,
        _from: Option<PluKey>,
        _to: Option<PluKey>,
    ) -> Result<Vec<Plu>, DriverError> {
        Ok(self.state.lock().unwrap().plus.values().cloned().collect())
    }

    async fn count_plus(&mut self) -> Result<u64, DriverError> {
        Ok(self.state.lock().unwrap().plus.len() as u64)
    }

    async fn upsert_plu(&mut self, plu: &Plu) -> Result<(), DriverError> {
        if let Some(outcome) = self.state.lock().unwrap().upsert_plu_outcomes.pop_front() {
            outcome?;
        }
        self.state.lock().unwrap().plus.insert(plu.key, plu.clone());
        Ok(())
    }

    async fn change_price(
        &mut self,
        key: PluKey,
        price_1: MoneyCents,
        price_2: Option<MoneyCents>,
        price_3: Option<MoneyCents>,
    ) -> Result<(), DriverError> {
        let mut st = self.state.lock().unwrap();
        if let Some(res) = st.change_price_outcomes.pop_front() {
            res?;
        }
        if let Some(plu) = st.plus.get_mut(&key) {
            plu.price_1 = price_1;
            if let Some(p2) = price_2 {
                plu.price_2 = p2;
            }
            if let Some(p3) = price_3 {
                plu.price_3 = p3;
            }
        }
        Ok(())
    }

    async fn delete_plu(&mut self, key: PluKey) -> Result<(), DriverError> {
        self.state.lock().unwrap().plus.remove(&key);
        Ok(())
    }

    async fn upsert_department(&mut self, dept: &Department) -> Result<(), DriverError> {
        self.state.lock().unwrap().departments.push(dept.clone());
        Ok(())
    }

    async fn upsert_tare(&mut self, tare: &Tare) -> Result<(), DriverError> {
        self.state.lock().unwrap().tares.push(tare.clone());
        Ok(())
    }

    async fn upsert_tax_rate(&mut self, tax: &TaxRate) -> Result<(), DriverError> {
        self.state.lock().unwrap().tax_rates.push(tax.clone());
        Ok(())
    }

    async fn upsert_stored_text(
        &mut self,
        text: &StoredText,
        _table: u8,
    ) -> Result<(), DriverError> {
        self.state.lock().unwrap().stored_texts.push(text.clone());
        Ok(())
    }

    async fn upsert_barcode_format(&mut self, fmt: &BarcodeFormat) -> Result<(), DriverError> {
        let mut st = self.state.lock().unwrap();
        if let Some(res) = st.upsert_barcode_outcomes.pop_front() {
            res?;
        }
        st.barcode_formats.push(fmt.clone());
        Ok(())
    }

    async fn set_default_barcode_format(&mut self, bid: u16) -> Result<(), DriverError> {
        let mut st = self.state.lock().unwrap();
        if let Some(res) = st.set_default_bid_outcomes.pop_front() {
            res?;
        }
        st.default_bid = Some(bid);
        Ok(())
    }

    async fn upsert_label_format(&mut self, fmt: &LabelFormat) -> Result<(), DriverError> {
        self.state.lock().unwrap().label_formats.push(fmt.clone());
        Ok(())
    }

    async fn list_departments(&mut self) -> Result<Vec<Department>, DriverError> {
        Ok(self.state.lock().unwrap().departments.clone())
    }

    async fn list_tares(&mut self) -> Result<Vec<Tare>, DriverError> {
        Ok(self.state.lock().unwrap().tares.clone())
    }

    async fn list_tax_rates(&mut self) -> Result<Vec<TaxRate>, DriverError> {
        Ok(self.state.lock().unwrap().tax_rates.clone())
    }

    async fn list_stored_texts(&mut self) -> Result<Vec<StoredText>, DriverError> {
        Ok(self.state.lock().unwrap().stored_texts.clone())
    }

    async fn list_barcode_formats(&mut self) -> Result<Vec<BarcodeFormat>, DriverError> {
        Ok(self.state.lock().unwrap().barcode_formats.clone())
    }

    async fn list_label_formats(&mut self) -> Result<Vec<LabelFormat>, DriverError> {
        Ok(self.state.lock().unwrap().label_formats.clone())
    }

    async fn list_operators(&mut self) -> Result<Vec<ScaleOperatorRecord>, DriverError> {
        Ok(self.state.lock().unwrap().operators.clone())
    }

    async fn upsert_operator(&mut self, operator: &ScaleOperatorRecord) -> Result<(), DriverError> {
        let mut st = self.state.lock().unwrap();
        if let Some(res) = st.upsert_operator_outcomes.pop_front() {
            res?;
        }
        if let Some(existing) = st
            .operators
            .iter_mut()
            .find(|o| o.operator_id == operator.operator_id)
        {
            *existing = operator.clone();
        } else {
            st.operators.push(operator.clone());
        }
        Ok(())
    }

    async fn read_grand_totals(&mut self, period: u8) -> Result<Option<GrandTotals>, DriverError> {
        Ok(Some(GrandTotals {
            period,
            counter_sales: MoneyCents(40_000),
            prepack_sales: MoneyCents(10_000),
            transactions: 10,
            gross_total: MoneyCents(50_000),
            last_cleared_at: None,
        }))
    }

    async fn list_dept_totals(&mut self, period: u8) -> Result<Vec<DeptTotals>, DriverError> {
        Ok(vec![DeptTotals {
            period,
            did: 1,
            counter_sales: MoneyCents(40_000),
            prepack_sales: MoneyCents(10_000),
            transactions: 10,
            last_cleared_at: None,
        }])
    }

    async fn read_mach_totals(&mut self, period: u8) -> Result<Option<MachTotals>, DriverError> {
        Ok(Some(MachTotals {
            period,
            counter_sales: MoneyCents(40_000),
            prepack_sales: MoneyCents(10_000),
            transactions: 10,
            gross_total: MoneyCents(50_000),
        }))
    }

    async fn list_plu_totals(&mut self, period: u8) -> Result<Vec<PluTotals>, DriverError> {
        Ok(vec![PluTotals {
            period,
            key: PluKey { did: 1, plu: 100 },
            transactions: 5,
            counter_sales: MoneyCents(10_000),
            counter_quantity: 5,
            counter_transactions: 5,
            prepack_sales: MoneyCents(0),
            prepack_quantity: 0,
            last_cleared_at: None,
        }])
    }
}

fn make_scale(name: &str, ip: &str, family: ScaleFamily, branch_id: Option<uuid::Uuid>) -> Scale {
    Scale {
        id: new_id(),
        branch_id,
        department_id: None,
        group_id: None,
        name: name.to_string(),
        family,
        model: Some("XS200".to_string()),
        ip_address: ip.to_string(),
        data_port: if family == ScaleFamily::AveryBerkelXs {
            3001
        } else {
            6123
        },
        service_port: Some(1500),
        serial_number: None,
        protocol_version: None,
        mac_address: None,
        firmware_version: None,
        status: ScaleStatus::Offline,
        last_seen_at: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    }
}

fn make_plu(did: u32, plu: u64, desc: &str, price: i64) -> Plu {
    let mut item = Plu {
        id: new_id(),
        key: PluKey { did, plu },
        description: desc.to_string(),
        button_text: None,
        price_1: MoneyCents(price),
        price_2: MoneyCents(0),
        price_3: MoneyCents(0),
        product_type: ProductType::ByWeight,
        ean: None,
        sku: None,
        group_id: 0,
        barcode_format_id: 1,
        label_format_id: 1,
        tare_id: None,
        tare_grams: None,
        date_offset_1: 0,
        date_print_control_1: 0,
        date_offset_2: 0,
        date_print_control_2: 0,
        tax_rate_id_1: 0,
        tax_rate_id_2: 0,
        text_areas: vec![],
        extended: Default::default(),
        delta_hash: String::new(),
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    item.delta_hash = item.compute_delta_hash();
    item
}

#[tokio::test]
async fn service_settings_profiles_branches_scales_and_ip_ops() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    // App settings
    assert_eq!(app.get_app_setting("theme").await.unwrap(), None);
    app.set_app_setting("theme", r#"{"dark":true}"#)
        .await
        .unwrap();
    assert_eq!(
        app.get_app_setting("theme").await.unwrap().as_deref(),
        Some(r#"{"dark":true}"#)
    );

    // Scale config profile
    let profile = ScaleConfigProfile {
        id: new_id(),
        store_id: DEFAULT_LOCAL_STORE_ID,
        scope: "global".to_string(),
        target_id: "default".to_string(),
        family: "avery_berkel_xs".to_string(),
        machine_params_json: Some(r#"{"auto_sync":true}"#.to_string()),
        network_params_json: Some(r#"{"operator_role_id":9}"#.to_string()),
        printer_params_json: None,
        banks_748_json: None,
        overrides_json: "[]".to_string(),
        updated_at: Utc::now().to_rfc3339(),
    };
    app.save_scale_config_profile(profile.clone())
        .await
        .unwrap();
    let loaded = app
        .get_scale_config_profile("global", "default", "avery_berkel_xs")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(loaded.machine_params_json, profile.machine_params_json);

    // Branches + PLU keys + PLU prices
    let branch = Branch {
        id: new_id(),
        code: "NOR".to_string(),
        name: "Sucursal Norte".to_string(),
        address: Some("Av 1".to_string()),
        notes: None,
        catalog_mode: BranchCatalogMode::All,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    app.upsert_branch(branch.clone()).await.unwrap();
    assert!(
        app.list_branches()
            .await
            .unwrap()
            .iter()
            .any(|b| b.id == branch.id)
    );

    let key = PluKey { did: 1, plu: 101 };
    assert_eq!(
        app.set_branch_plu_keys(branch.id, vec![key]).await.unwrap(),
        1
    );
    assert_eq!(
        app.list_branch_plu_keys(branch.id).await.unwrap(),
        vec![key]
    );

    app.set_branch_plu_price(
        branch.id,
        key,
        MoneyCents(1990),
        MoneyCents(1890),
        MoneyCents(1790),
    )
    .await
    .unwrap();
    assert_eq!(
        app.list_branch_plu_prices(Some(branch.id))
            .await
            .unwrap()
            .len(),
        1
    );
    assert_eq!(app.list_branch_plu_prices(None).await.unwrap().len(), 1);
    assert!(app.delete_branch_plu_price(branch.id, key).await.unwrap());
    assert!(
        app.list_branch_plu_prices(Some(branch.id))
            .await
            .unwrap()
            .is_empty()
    );

    // Scales + IP reassign + swap + delete
    let s1 = make_scale(
        "S1",
        "10.0.0.10",
        ScaleFamily::AveryBerkelXs,
        Some(branch.id),
    );
    let s2 = make_scale(
        "S2",
        "10.0.0.11",
        ScaleFamily::AveryBerkelXs,
        Some(branch.id),
    );
    app.upsert_scale(s1.clone()).await.unwrap();
    app.upsert_scale(s2.clone()).await.unwrap();
    assert_eq!(app.list_scales().await.unwrap().len(), 2);

    let reassigned = app
        .reassign_scale_ip(s1.id, " 10.0.0.20 ".to_string())
        .await
        .unwrap();
    assert_eq!(reassigned.ip_address, "10.0.0.20");

    let (swapped_a, swapped_b) = app.swap_scale_ips(s1.id, s2.id).await.unwrap();
    assert_eq!(swapped_a.ip_address, "10.0.0.11");
    assert_eq!(swapped_b.ip_address, "10.0.0.20");

    assert!(
        app.reassign_scale_ip(new_id(), "1.2.3.4".to_string())
            .await
            .is_err()
    );
    assert!(app.swap_scale_ips(new_id(), s2.id).await.is_err());

    assert!(app.delete_scale(s2.id).await.unwrap());
    assert!(!app.delete_scale(new_id()).await.unwrap());

    // PLU CRUD
    let p = make_plu(1, 101, "Queso", 1500);
    app.upsert_plu(p.clone()).await.unwrap();
    assert!(app.get_plu(p.key).await.unwrap().is_some());
    assert_eq!(app.list_plus().await.unwrap().len(), 1);
    assert!(app.delete_plu(p.key).await.unwrap());

    // Branch delete
    assert!(app.delete_branch(branch.id).await.unwrap());

    // Health monitor handle start & abort
    let monitor = app.start_health_monitor(Duration::from_secs(60));
    monitor.abort();
}

#[tokio::test]
async fn service_master_tables_barcodes_labels_and_sales() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    let xs_ok = make_scale("XS-OK", "10.0.1.1", ScaleFamily::AveryBerkelXs, None);
    let xs_bid_err = make_scale("XS-BID-ERR", "10.0.1.2", ScaleFamily::AveryBerkelXs, None);
    let xs_write_err = make_scale("XS-WRITE-ERR", "10.0.1.3", ScaleFamily::AveryBerkelXs, None);
    let xs_conn_err = make_scale("XS-CONN-ERR", "10.0.1.4", ScaleFamily::AveryBerkelXs, None);
    let xs_unreg = make_scale("XS-UNREG", "10.0.1.5", ScaleFamily::AveryBerkelXs, None);
    let xti_scale = make_scale("XTI-1", "10.0.1.6", ScaleFamily::AveryBerkelXti, None);

    for s in [
        &xs_ok,
        &xs_bid_err,
        &xs_write_err,
        &xs_conn_err,
        &xs_unreg,
        &xti_scale,
    ] {
        app.scale_repo().upsert(s).await.unwrap();
    }

    let ok_state = Arc::new(Mutex::new(FlexDriverState::default()));
    ok_state
        .lock()
        .unwrap()
        .ping_outcomes
        .push_back(Err(DriverError::NotConnected));
    app.scales
        .register_driver(
            xs_ok.id,
            Box::new(FlexMockDriver::new(Arc::clone(&ok_state))),
        )
        .await;

    let bid_err_state = Arc::new(Mutex::new(FlexDriverState::default()));
    bid_err_state
        .lock()
        .unwrap()
        .set_default_bid_outcomes
        .push_back(Err(DriverError::Protocol {
            code: Some(9),
            message: "bidld denied".to_string(),
        }));
    app.scales
        .register_driver(
            xs_bid_err.id,
            Box::new(FlexMockDriver::new(Arc::clone(&bid_err_state))),
        )
        .await;

    let write_err_state = Arc::new(Mutex::new(FlexDriverState::default()));
    write_err_state
        .lock()
        .unwrap()
        .upsert_barcode_outcomes
        .push_back(Err(DriverError::Timeout));
    app.scales
        .register_driver(
            xs_write_err.id,
            Box::new(FlexMockDriver::new(Arc::clone(&write_err_state))),
        )
        .await;

    let conn_err_state = Arc::new(Mutex::new(FlexDriverState::default()));
    {
        let mut st = conn_err_state.lock().unwrap();
        st.ping_outcomes.push_back(Err(DriverError::NotConnected));
        st.connect_outcomes.push_back(Err(DriverError::Timeout));
    }
    app.scales
        .register_driver(
            xs_conn_err.id,
            Box::new(FlexMockDriver::new(Arc::clone(&conn_err_state))),
        )
        .await;

    // Master tables CRUD + sync_master_tables
    let meta = SyncMetadata::new(DEFAULT_LOCAL_STORE_ID);
    app.upsert_department(Department {
        id: new_id(),
        did: 1,
        name: "Carnes".to_string(),
        media_id: None,
        meta: meta.clone(),
    })
    .await
    .unwrap();
    app.upsert_tare(Tare {
        id: new_id(),
        cid: 1,
        name: "Charola".to_string(),
        weight_grams: 15,
        meta: meta.clone(),
    })
    .await
    .unwrap();
    app.upsert_tax_rate(TaxRate {
        id: new_id(),
        tax_id: 1,
        name: "IVA".to_string(),
        rate_basis_points: 1600,
        meta: meta.clone(),
    })
    .await
    .unwrap();
    app.upsert_stored_text(StoredText {
        id: new_id(),
        category_id: 1,
        text_id: 1,
        title: "Ing".to_string(),
        content: "Sal".to_string(),
        meta: meta.clone(),
    })
    .await
    .unwrap();
    let bc = BarcodeFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXs,
        bid: 3,
        name: "EAN13".to_string(),
        definition_json: "{}".to_string(),
        meta: meta.clone(),
    };
    app.upsert_barcode_format(bc.clone()).await.unwrap();
    let lbl = LabelFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXs,
        pfid: 2,
        name: "Lbl".to_string(),
        width_tenths_mm: 580,
        height_tenths_mm: 400,
        definition_json: "{}".to_string(),
        raw_binary: None,
        raw_xml: None,
        meta: meta.clone(),
    };
    let saved_lbl = app.upsert_label_format(lbl.clone()).await.unwrap();
    assert_eq!(saved_lbl.id, lbl.id);
    assert!(app.get_label_format(lbl.id).await.unwrap().is_some());

    // Updating same (family, pfid) with a new UUID returns the canonical existing UUID
    let mut updated_lbl = lbl.clone();
    updated_lbl.id = new_id();
    updated_lbl.name = "Lbl v2".to_string();
    let canonical_lbl = app.upsert_label_format(updated_lbl).await.unwrap();
    assert_eq!(canonical_lbl.id, lbl.id);
    assert_eq!(canonical_lbl.name, "Lbl v2");

    assert_eq!(app.list_departments().await.unwrap().len(), 1);
    assert_eq!(app.list_tares().await.unwrap().len(), 1);
    assert_eq!(app.list_tax_rates().await.unwrap().len(), 1);
    assert_eq!(app.list_stored_texts().await.unwrap().len(), 1);
    assert_eq!(app.list_barcode_formats().await.unwrap().len(), 1);
    assert_eq!(app.list_label_formats().await.unwrap().len(), 1);

    // Delete and verify soft-delete hides it, then restore for subsequent checks
    assert!(app.delete_label_format(lbl.id).await.unwrap());
    assert!(!app.delete_label_format(lbl.id).await.unwrap());
    assert!(app.get_label_format(lbl.id).await.unwrap().is_none());
    assert_eq!(app.list_label_formats().await.unwrap().len(), 0);
    let restored_lbl = app.upsert_label_format(lbl.clone()).await.unwrap();
    assert_eq!(restored_lbl.id, lbl.id);
    assert_eq!(app.list_label_formats().await.unwrap().len(), 1);

    let sent = app.sync_master_tables(xs_ok.id).await.unwrap();
    assert_eq!(sent, 5);

    // Scale barcode & label format read/write
    app.write_scale_barcode_format(xs_ok.id, bc.clone())
        .await
        .unwrap();
    assert!(
        !app.list_scale_barcode_formats(xs_ok.id)
            .await
            .unwrap()
            .is_empty()
    );

    app.write_scale_label_format(xs_ok.id, lbl.clone())
        .await
        .unwrap();
    assert!(
        !app.list_scale_label_formats(xs_ok.id)
            .await
            .unwrap()
            .is_empty()
    );

    // deploy_barcode_format across all outcome branches
    let report = app
        .deploy_barcode_format(
            bc,
            vec![
                xs_ok.id,
                xs_bid_err.id,
                xs_write_err.id,
                xs_conn_err.id,
                xs_unreg.id,
                xti_scale.id,
            ],
            true,
        )
        .await
        .unwrap();
    assert_eq!(report.total_scales, 6);
    assert_eq!(report.succeeded, 1);
    assert_eq!(report.failed, 5);
    let r_ok = report
        .results
        .iter()
        .find(|r| r.scale_id == xs_ok.id)
        .unwrap();
    let r_bid = report
        .results
        .iter()
        .find(|r| r.scale_id == xs_bid_err.id)
        .unwrap();
    let r_xti = report
        .results
        .iter()
        .find(|r| r.scale_id == xti_scale.id)
        .unwrap();
    assert!(r_ok.default_bid_updated);
    assert!(r_bid.format_written && !r_bid.default_bid_updated);
    assert!(r_xti.error.as_deref().unwrap().contains("XS"));

    // Sales snapshots
    let sales = app.capture_sales_snapshot(xs_ok.id, 0).await.unwrap();
    assert_eq!(sales.grand_totals.unwrap().transactions, 10);
    assert_eq!(
        app.list_sales_snapshots(Some(xs_ok.id), 10)
            .await
            .unwrap()
            .len(),
        1
    );
    assert_eq!(app.list_sales_snapshots(None, 10).await.unwrap().len(), 1);
}

#[tokio::test]
async fn service_operators_crud_import_and_sync_branches() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    let b1 = Branch {
        id: new_id(),
        code: "B1".to_string(),
        name: "B1".to_string(),
        address: None,
        notes: None,
        catalog_mode: BranchCatalogMode::All,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    let b2 = Branch {
        id: new_id(),
        code: "B2".to_string(),
        name: "B2".to_string(),
        address: None,
        notes: None,
        catalog_mode: BranchCatalogMode::All,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    app.upsert_branch(b1.clone()).await.unwrap();
    app.upsert_branch(b2.clone()).await.unwrap();

    // Validation errors for operator_id out of 1..=99, invalid PIN, or security_level > 9
    let bad_op = BranchOperator {
        id: new_id(),
        branch_id: b1.id,
        operator_id: 0,
        payroll_number: "100".to_string(),
        name: "Bad".to_string(),
        pin: String::new(),
        security_level: 0,
        training_mode: false,
        logged_on: true,
        key_keyboard_type: None,
        key_position: None,
        xti_role_id: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    assert!(app.upsert_branch_operator(bad_op.clone()).await.is_err());
    assert!(
        app.upsert_branch_operators_batch(b1.id, vec![bad_op.clone()])
            .await
            .is_err()
    );
    let mut bad_pin_op = bad_op.clone();
    bad_pin_op.operator_id = 10;
    bad_pin_op.pin = "12345678".to_string();
    assert!(app.upsert_branch_operator(bad_pin_op).await.is_err());
    let mut bad_sec_op = bad_op.clone();
    bad_sec_op.operator_id = 10;
    bad_sec_op.security_level = 10;
    assert!(app.upsert_branch_operator(bad_sec_op).await.is_err());
    let mut bad_kty_op = bad_op.clone();
    bad_kty_op.operator_id = 10;
    bad_kty_op.key_keyboard_type = Some(99);
    bad_kty_op.key_position = Some(1);
    assert!(app.upsert_branch_operator(bad_kty_op).await.is_err());
    let mut bad_kp_op = bad_op;
    bad_kp_op.operator_id = 10;
    bad_kp_op.key_keyboard_type = Some(54);
    bad_kp_op.key_position = Some(59);
    assert!(app.upsert_branch_operator(bad_kp_op).await.is_err());

    // Valid CRUD + batch + copy + delete
    let op1 = BranchOperator {
        id: new_id(),
        branch_id: b1.id,
        operator_id: 1,
        payroll_number: " 1001 ".to_string(),
        name: " Ana ".to_string(),
        pin: " 4296 ".to_string(),
        security_level: 9,
        training_mode: false,
        logged_on: true,
        key_keyboard_type: Some(54),
        key_position: Some(12),
        xti_role_id: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    let saved = app.upsert_branch_operator(op1).await.unwrap();
    assert_eq!(saved.payroll_number, "1001");
    assert_eq!(saved.name, "Ana");
    assert_eq!(saved.pin, "4296");
    assert_eq!(saved.security_level, 9);
    assert_eq!(saved.key_keyboard_type, Some(54));
    assert_eq!(saved.key_position, Some(12));

    let op2 = BranchOperator {
        id: new_id(),
        branch_id: b1.id,
        operator_id: 2,
        payroll_number: "1002".to_string(),
        name: "Luis".to_string(),
        pin: String::new(),
        security_level: 0,
        training_mode: false,
        logged_on: true,
        key_keyboard_type: None,
        key_position: None,
        xti_role_id: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    assert_eq!(
        app.upsert_branch_operators_batch(b1.id, vec![op2])
            .await
            .unwrap(),
        1
    );
    assert_eq!(app.copy_branch_operators(b1.id, b2.id).await.unwrap(), 2);
    assert!(app.delete_branch_operator(b2.id, 2).await.unwrap());

    // Register scales for operator import & sync
    let xs_ok = make_scale(
        "OP-XS-OK",
        "10.0.2.1",
        ScaleFamily::AveryBerkelXs,
        Some(b1.id),
    );
    let xs_flaky = make_scale(
        "OP-XS-FLAKY",
        "10.0.2.2",
        ScaleFamily::AveryBerkelXs,
        Some(b1.id),
    );
    let xs_conn_fail = make_scale(
        "OP-XS-FAIL",
        "10.0.2.3",
        ScaleFamily::AveryBerkelXs,
        Some(b1.id),
    );
    let xs_unreg = make_scale(
        "OP-XS-UNREG",
        "10.0.2.4",
        ScaleFamily::AveryBerkelXs,
        Some(b1.id),
    );
    let xti = make_scale(
        "OP-XTI",
        "10.0.2.5",
        ScaleFamily::AveryBerkelXti,
        Some(b1.id),
    );
    for s in [&xs_ok, &xs_flaky, &xs_conn_fail, &xs_unreg, &xti] {
        app.scale_repo().upsert(s).await.unwrap();
    }

    let ok_state = Arc::new(Mutex::new(FlexDriverState::default()));
    {
        let mut st = ok_state.lock().unwrap();
        st.ping_outcomes.push_back(Err(DriverError::NotConnected));
        st.operators = vec![
            ScaleOperatorRecord {
                operator_id: 1,
                scale_name: "9999".to_string(),
                pin: "4296".to_string(),
                security_level: 9,
                training_mode: false,
                logged_on: true,
            },
            ScaleOperatorRecord {
                operator_id: 2,
                scale_name: "Operator 2".to_string(),
                pin: String::new(),
                security_level: 0,
                training_mode: false,
                logged_on: true,
            },
            ScaleOperatorRecord {
                operator_id: 3,
                scale_name: "3003".to_string(),
                pin: "1234567".to_string(),
                security_level: 5,
                training_mode: true,
                logged_on: false,
            },
            ScaleOperatorRecord {
                operator_id: 4,
                scale_name: "Operador 4".to_string(),
                pin: String::new(),
                security_level: 0,
                training_mode: false,
                logged_on: true,
            },
        ];
    }
    app.scales
        .register_driver(
            xs_ok.id,
            Box::new(FlexMockDriver::new(Arc::clone(&ok_state))),
        )
        .await;

    // Import operators from scale (updates existing 1 preserving name, skips default 2 & 4, creates 3)
    let imported = app
        .import_operators_from_scale(xs_ok.id, b1.id)
        .await
        .unwrap();
    assert_eq!(imported.total_read, 4);
    assert_eq!(imported.imported, 2);
    assert_eq!(imported.skipped_default, 2);

    // Flaky scale: first op transient -> reconnect succeeds -> ok; second op transient -> reconnect fails -> circuit breaker trips -> third op skipped!
    let flaky_state = Arc::new(Mutex::new(FlexDriverState::default()));
    {
        let mut st = flaky_state.lock().unwrap();
        st.upsert_operator_outcomes
            .push_back(Err(DriverError::Timeout));
        st.connect_outcomes.push_back(Ok(()));
        st.upsert_operator_outcomes.push_back(Ok(()));
        st.upsert_operator_outcomes
            .push_back(Err(DriverError::Timeout));
        st.connect_outcomes.push_back(Err(DriverError::Timeout));
    }
    app.scales
        .register_driver(
            xs_flaky.id,
            Box::new(FlexMockDriver::new(Arc::clone(&flaky_state))),
        )
        .await;

    let conn_fail_state = Arc::new(Mutex::new(FlexDriverState::default()));
    {
        let mut st = conn_fail_state.lock().unwrap();
        st.ping_outcomes.push_back(Err(DriverError::NotConnected));
        st.connect_outcomes.push_back(Err(DriverError::Timeout));
    }
    app.scales
        .register_driver(
            xs_conn_fail.id,
            Box::new(FlexMockDriver::new(Arc::clone(&conn_fail_state))),
        )
        .await;

    // Sync explicit operator_ids across all 5 scales
    let rep = app
        .sync_branch_operators(
            b1.id,
            Some(vec![
                xs_ok.id,
                xs_flaky.id,
                xs_conn_fail.id,
                xs_unreg.id,
                xti.id,
            ]),
            Some(vec![1, 2, 3]),
            false,
            false,
        )
        .await
        .unwrap();
    assert_eq!(rep.scale_results.len(), 5);
    let r_ok = rep
        .scale_results
        .iter()
        .find(|r| r.scale_id == xs_ok.id)
        .unwrap();
    let r_flaky = rep
        .scale_results
        .iter()
        .find(|r| r.scale_id == xs_flaky.id)
        .unwrap();
    let r_conn = rep
        .scale_results
        .iter()
        .find(|r| r.scale_id == xs_conn_fail.id)
        .unwrap();
    let r_xti = rep
        .scale_results
        .iter()
        .find(|r| r.scale_id == xti.id)
        .unwrap();
    assert_eq!(r_ok.updated, 3);
    assert_eq!(r_flaky.updated, 1);
    assert_eq!(r_flaky.failed, 2);
    assert!(r_flaky.aborted_offline);
    assert!(r_conn.aborted_offline);
    assert!(r_xti.error.is_some());

    // Also test only_configured = true and None scale_ids
    let rep2 = app
        .sync_branch_operators(b1.id, Some(vec![xs_ok.id]), None, true, false)
        .await
        .unwrap();
    assert_eq!(rep2.scale_results[0].updated, 3);
}

#[tokio::test]
async fn service_batch_sync_outbox_and_price_change_errors() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    let s_ok = make_scale("BATCH-OK", "10.0.3.1", ScaleFamily::AveryBerkelXs, None);
    let s_unreg = make_scale("BATCH-UNREG", "10.0.3.2", ScaleFamily::AveryBerkelXs, None);
    let s_flaky = make_scale("BATCH-FLAKY", "10.0.3.3", ScaleFamily::AveryBerkelXs, None);
    for s in [&s_ok, &s_unreg, &s_flaky] {
        app.scale_repo().upsert(s).await.unwrap();
    }

    let ok_state = Arc::new(Mutex::new(FlexDriverState::default()));
    app.scales
        .register_driver(
            s_ok.id,
            Box::new(FlexMockDriver::new(Arc::clone(&ok_state))),
        )
        .await;

    let flaky_state = Arc::new(Mutex::new(FlexDriverState::default()));
    {
        let mut st = flaky_state.lock().unwrap();
        st.change_price_outcomes
            .push_back(Err(DriverError::Protocol {
                code: Some(42),
                message: "rejected".to_string(),
            }));
        st.change_price_outcomes
            .push_back(Err(DriverError::Timeout));
        st.connect_outcomes.push_back(Err(DriverError::Timeout));
    }
    app.scales
        .register_driver(
            s_flaky.id,
            Box::new(FlexMockDriver::new(Arc::clone(&flaky_state))),
        )
        .await;

    let p1 = make_plu(1, 10, "Manzana", 1000);
    let p2 = make_plu(1, 11, "Pera", 1200);
    let p3 = make_plu(1, 12, "Uva", 1500);
    app.upsert_plu(p1.clone()).await.unwrap();
    app.upsert_plu(p2.clone()).await.unwrap();
    app.upsert_plu(p3.clone()).await.unwrap();

    // sync_scales_batch with ok + unregistered scale
    let reports = app
        .sync_scales_batch(vec![s_ok.id, s_unreg.id], SyncMode::Full, false)
        .await
        .unwrap();
    assert_eq!(reports.len(), 2);
    assert_eq!(reports[0].sent_plus, 3);
    assert_eq!(reports[1].failed_plus, 1);

    assert!(!app.list_sync_jobs(10).await.unwrap().is_empty());
    assert!(!app.list_scale_plu_sync_states().await.unwrap().is_empty());

    // apply_price_changes hitting ok, unregistered, rejected, timeout+circuit-breaker
    let pc = app
        .apply_price_changes(
            vec![
                PriceChangeItem {
                    key: p1.key,
                    price_1: MoneyCents(1100),
                    price_2: None,
                    price_3: None,
                },
                PriceChangeItem {
                    key: p2.key,
                    price_1: MoneyCents(1300),
                    price_2: None,
                    price_3: None,
                },
                PriceChangeItem {
                    key: p3.key,
                    price_1: MoneyCents(1600),
                    price_2: None,
                    price_3: None,
                },
            ],
            vec![s_ok.id, s_unreg.id, s_flaky.id],
            true,
            None,
        )
        .await
        .unwrap();
    assert_eq!(pc.updated_catalog, 3);
    assert_eq!(pc.scale_results.len(), 3);
    assert_eq!(pc.scale_results[0].updated, 3);
    assert_eq!(pc.scale_results[1].failed, 3);
    assert_eq!(pc.scale_results[2].failed, 3);
    assert!(pc.scale_results[2].aborted_offline);

    // Pending sync items + dismiss
    let pending = app.list_pending_sync_items(Some(s_flaky.id)).await.unwrap();
    assert!(!pending.is_empty());
    assert!(app.dismiss_sync_item(pending[0].id).await.unwrap());

    // Retry pending sync on ok scale (empty pending -> 0 sent)
    let retry_rep = app.retry_scale_pending_sync(s_ok.id, true).await.unwrap();
    assert_eq!(retry_rep.sent_plus, 0);
}

#[tokio::test]
async fn probe_scale_validates_inputs_and_retrieves_metadata() {
    use std::net::SocketAddr;

    use openscale_app::AppError;
    use openscale_driver::{DiscoveredScale, ScaleDriverFactory};

    struct ProbeMockFactory {
        state: Arc<Mutex<FlexDriverState>>,
        tried_families: Arc<Mutex<Vec<ScaleFamily>>>,
    }

    #[async_trait]
    impl ScaleDriverFactory for ProbeMockFactory {
        fn create_driver(&self, _scale: &Scale, _io_timeout: Duration) -> Box<dyn ScaleDriver> {
            Box::new(FlexMockDriver::new(Arc::clone(&self.state)))
        }

        fn create_driver_for_endpoint(
            &self,
            family: ScaleFamily,
            _host: &str,
            _port: Option<u16>,
            _io_timeout: Duration,
        ) -> Box<dyn ScaleDriver> {
            self.tried_families.lock().unwrap().push(family);
            Box::new(FlexMockDriver::new(Arc::clone(&self.state)))
        }

        async fn discover_scales(
            &self,
            _timeout: Duration,
            _extra_xs_targets: &[SocketAddr],
            _extra_xti_targets: &[SocketAddr],
        ) -> Result<Vec<DiscoveredScale>, DriverError> {
            Ok(vec![])
        }
    }

    let state = Arc::new(Mutex::new(FlexDriverState::default()));
    let tried = Arc::new(Mutex::new(Vec::new()));
    let factory = Arc::new(ProbeMockFactory {
        state: Arc::clone(&state),
        tried_families: Arc::clone(&tried),
    });

    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::with_driver_factory(db, factory);

    // Invalid IP -> Validation error
    let err = app
        .probe_scale("not-an-ip", 3001, Duration::from_secs(1))
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::Validation(_)));

    // Port 0 -> Validation error
    let err = app
        .probe_scale("192.168.1.50", 0, Duration::from_secs(1))
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::Validation(_)));

    // Existing scale on 3001 -> returns full DiscoveredScale metadata
    let found = app
        .probe_scale(" 192.168.1.50 ", 3001, Duration::from_secs(1))
        .await
        .unwrap()
        .expect("should find scale");
    assert_eq!(found.family, ScaleFamily::AveryBerkelXs);
    assert_eq!(found.ip_address, "192.168.1.50");
    assert_eq!(found.data_port, 3001);
    assert_eq!(found.service_port, Some(28822));
    assert_eq!(found.model.as_deref(), Some("XS200"));
    assert_eq!(found.serial_number.as_deref(), Some("FLEX-01"));
    assert_eq!(found.mac_address.as_deref(), Some("00:11:22:33:44:55"));
    assert_eq!(found.firmware_version.as_deref(), Some("4.1.7.0"));

    // Connection refused -> short-circuits and returns Ok(None)
    tried.lock().unwrap().clear();
    state
        .lock()
        .unwrap()
        .connect_outcomes
        .push_back(Err(DriverError::ConnectionFailed("refused".to_string())));
    let missing = app
        .probe_scale("192.168.1.99", 3001, Duration::from_secs(1))
        .await
        .unwrap();
    assert!(missing.is_none());
    assert_eq!(tried.lock().unwrap().len(), 1);

    // Port 3002 probes XTi first, and falls back to XS on protocol error
    tried.lock().unwrap().clear();
    state
        .lock()
        .unwrap()
        .connect_outcomes
        .push_back(Err(DriverError::Timeout));
    let fallback = app
        .probe_scale("192.168.1.60", 3002, Duration::from_secs(1))
        .await
        .unwrap();
    assert!(fallback.is_some());
    assert_eq!(
        *tried.lock().unwrap(),
        vec![ScaleFamily::AveryBerkelXti, ScaleFamily::AveryBerkelXs]
    );
}

/// Makes SQLite reject an operation, to simulate a database failure in the middle of a flow.
async fn fail_when(app: &OpenScaleApp, operation: &str, condition: &str) {
    sqlx::raw_sql(&format!(
        "CREATE TRIGGER injected_failure BEFORE {operation} WHEN {condition}
         BEGIN SELECT RAISE(ABORT, 'injected failure'); END;"
    ))
    .execute(app.db.pool())
    .await
    .unwrap();
}

async fn stop_failing(app: &OpenScaleApp) {
    sqlx::raw_sql("DROP TRIGGER injected_failure;")
        .execute(app.db.pool())
        .await
        .unwrap();
}

fn price(key: PluKey, cents: i64) -> PriceChangeItem {
    PriceChangeItem {
        key,
        price_1: MoneyCents(cents),
        price_2: None,
        price_3: None,
    }
}

async fn app_with_scale(
    driver: FlexDriverState,
) -> (OpenScaleApp, Scale, Arc<Mutex<FlexDriverState>>) {
    let app = OpenScaleApp::new(Database::connect_in_memory().await.unwrap());
    let scale = make_scale("ATOMIC", "10.0.9.1", ScaleFamily::AveryBerkelXs, None);
    app.scale_repo().upsert(&scale).await.unwrap();
    let state = Arc::new(Mutex::new(driver));
    app.scales
        .register_driver(scale.id, Box::new(FlexMockDriver::new(Arc::clone(&state))))
        .await;
    (app, scale, state)
}

#[tokio::test]
async fn failed_import_leaves_no_partial_catalog() {
    let (app, scale, _) = app_with_scale(FlexDriverState::default()).await;
    let request = ScaleImportApplyRequest {
        scale_id: scale.id,
        plus: vec![make_plu(1, 1, "A", 100), make_plu(1, 2, "B", 200)],
        departments: vec![Department {
            id: new_id(),
            did: 7,
            name: "FRUTAS".to_string(),
            media_id: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        }],
        tares: vec![],
        tax_rates: vec![],
        stored_texts: vec![],
        barcode_formats: vec![],
        label_formats: vec![],
        kept_local_conflicts: 0,
        skipped_unchanged: 0,
    };

    fail_when(&app, "INSERT ON departments", "NEW.did = 7").await;
    assert!(app.apply_scale_import(request.clone()).await.is_err());
    assert!(app.list_plus().await.unwrap().is_empty());
    assert!(app.list_scale_plu_sync_states().await.unwrap().is_empty());

    stop_failing(&app).await;
    app.apply_scale_import(request).await.unwrap();
    assert_eq!(app.list_plus().await.unwrap().len(), 2);
}

/// Leaves the scale with a backup holding `A` at 100, then syncs a newer catalog with `A` at 999.
async fn scale_with_outdated_backup(
    app: &OpenScaleApp,
    scale: &Scale,
    backups_dir: &std::path::Path,
) -> (String, ScaleBackupSelection) {
    let selection: ScaleBackupSelection = serde_json::from_value(serde_json::json!({
        "plus": true, "departments": false, "tares": false, "tax_rates": false,
        "stored_texts": false, "barcode_formats": false, "label_formats": false,
        "operators": false, "settings_748": false, "machine_params": false,
        "network_params": false, "local_printers": false
    }))
    .unwrap();
    app.upsert_plu(make_plu(1, 1, "A", 100)).await.unwrap();
    app.upsert_plu(make_plu(1, 2, "B", 200)).await.unwrap();
    app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    let backup = app
        .create_scale_backup(
            backups_dir,
            scale.id,
            selection.clone(),
            BackupTrigger::Manual,
            None,
            "test",
        )
        .await
        .unwrap();
    app.upsert_plu(make_plu(1, 1, "A", 999)).await.unwrap();
    app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    (backup.manifest.id, selection)
}

#[tokio::test]
async fn delta_sync_after_a_scale_restore_sends_the_current_catalog() {
    let dir = std::env::temp_dir().join(format!("openscale-restore-{}", new_id()));
    let (app, scale, state) = app_with_scale(FlexDriverState::default()).await;
    let key = PluKey { did: 1, plu: 1 };
    let (backup_id, selection) = scale_with_outdated_backup(&app, &scale, &dir).await;

    app.restore_scale_backup(&dir, &backup_id, scale.id, selection, false, "test")
        .await
        .unwrap();
    assert_eq!(state.lock().unwrap().plus[&key].price_1, MoneyCents(100));
    let states = app.list_scale_plu_sync_states().await.unwrap();
    let restored = states.iter().find(|s| s.key == key).unwrap();
    assert_eq!(restored.synced_price_1, Some(MoneyCents(100)));

    // Only the PLU that differs from the catalog is sent again.
    let report = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!((report.sent_plus, report.skipped_unchanged), (1, 1));
    assert_eq!(state.lock().unwrap().plus[&key].price_1, MoneyCents(999));
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn failed_scale_restore_leaves_the_plu_pending() {
    let dir = std::env::temp_dir().join(format!("openscale-restore-{}", new_id()));
    let (app, scale, state) = app_with_scale(FlexDriverState::default()).await;
    let (backup_id, selection) = scale_with_outdated_backup(&app, &scale, &dir).await;

    // The scale may have applied the write even though the reply never arrived.
    state
        .lock()
        .unwrap()
        .upsert_plu_outcomes
        .push_back(Err(DriverError::Timeout));
    let result = app
        .restore_scale_backup(&dir, &backup_id, scale.id, selection, false, "test")
        .await
        .unwrap();
    assert_eq!((result.total_succeeded, result.total_failed), (1, 1));

    let states = app.list_scale_plu_sync_states().await.unwrap();
    assert_eq!(states.len(), 2);
    assert_eq!(states[0].synced_price_1, None);
    let report = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!((report.sent_plus, report.skipped_unchanged), (1, 1));
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn delta_sync_after_a_database_restore_resends_the_restored_catalog() {
    let dir = std::env::temp_dir().join(format!("openscale-restore-{}", new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("openscale.db");
    let app = OpenScaleApp::new(
        Database::connect(&StorageConfig::new(&db_path))
            .await
            .unwrap(),
    );
    let scale = make_scale("RESTORE", "10.0.9.2", ScaleFamily::AveryBerkelXs, None);
    app.scale_repo().upsert(&scale).await.unwrap();
    let state = Arc::new(Mutex::new(FlexDriverState::default()));
    app.scales
        .register_driver(scale.id, Box::new(FlexMockDriver::new(Arc::clone(&state))))
        .await;

    let key = PluKey { did: 1, plu: 1 };
    app.upsert_plu(make_plu(1, 1, "A", 100)).await.unwrap();
    app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    let backups = dir.join("backups");
    let backup = app
        .create_database_backup(
            &backups,
            DatabaseBackupSelection::all(),
            BackupTrigger::Manual,
            None,
            "test",
        )
        .await
        .unwrap();
    app.upsert_plu(make_plu(1, 1, "A", 999)).await.unwrap();
    app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();

    let mut selection = DatabaseBackupSelection::all();
    selection.history_and_reports = false;
    app.restore_database_backup(
        &backups,
        &db_path,
        &backup.manifest.id,
        selection,
        false,
        "test",
    )
    .await
    .unwrap();
    // Restoring scales registers real drivers for them.
    app.scales
        .register_driver(scale.id, Box::new(FlexMockDriver::new(Arc::clone(&state))))
        .await;

    let report = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!(report.sent_plus, 1);
    assert_eq!(state.lock().unwrap().plus[&key].price_1, MoneyCents(100));
    app.db.pool().close().await;
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn failed_full_import_from_scale_leaves_no_partial_catalog() {
    let mut driver = FlexDriverState::default();
    for n in 1..=3 {
        let plu = make_plu(1, n, "REMOTO", 100);
        driver.plus.insert(plu.key, plu);
    }
    let (app, scale, _) = app_with_scale(driver).await;

    fail_when(&app, "INSERT ON plus", "NEW.plu_number = 3").await;
    assert!(app.sync.import_from_scale(scale.id).await.is_err());
    assert!(app.list_plus().await.unwrap().is_empty());

    stop_failing(&app).await;
    assert_eq!(app.sync.import_from_scale(scale.id).await.unwrap(), 3);
}

#[tokio::test]
async fn failed_price_batch_changes_nothing_and_sends_nothing() {
    let (app, scale, state) = app_with_scale(FlexDriverState::default()).await;
    let (a, b) = (make_plu(1, 1, "A", 100), make_plu(1, 2, "B", 200));
    app.upsert_plu(a.clone()).await.unwrap();
    app.upsert_plu(b.clone()).await.unwrap();
    app.sync_scale(scale.id, SyncMode::Full).await.unwrap();

    let items = vec![price(a.key, 150), price(b.key, 250)];
    let current = || async {
        let plus = app.list_plus().await.unwrap();
        plus.iter().map(|p| p.price_1.0).collect::<Vec<_>>()
    };

    // The second price fails.
    fail_when(&app, "UPDATE ON plus", "NEW.price_1_cents = 250").await;
    let res = app
        .apply_price_changes(items.clone(), vec![scale.id], true, None)
        .await;
    assert!(res.is_err());
    assert_eq!(current().await, [100, 200]);
    stop_failing(&app).await;

    // Creating the delivery job fails: without it, failed sends could not be queued.
    fail_when(&app, "INSERT ON sync_jobs", "NEW.mode = 'price_change'").await;
    let res = app
        .apply_price_changes(items.clone(), vec![scale.id], true, None)
        .await;
    assert!(res.is_err());
    assert_eq!(current().await, [100, 200]);
    assert_eq!(state.lock().unwrap().plus[&a.key].price_1, MoneyCents(100));
    stop_failing(&app).await;

    let report = app
        .apply_price_changes(items, vec![scale.id], true, None)
        .await
        .unwrap();
    assert_eq!(report.scale_results[0].updated, 2);
    assert!(report.scale_results[0].warnings.is_empty());
    assert_eq!(current().await, [150, 250]);
}

#[tokio::test]
async fn repeated_plu_in_a_price_batch_keeps_the_earlier_secondary_price() {
    let (app, _, _) = app_with_scale(FlexDriverState::default()).await;
    let plu = make_plu(1, 1, "A", 100);
    app.upsert_plu(plu.clone()).await.unwrap();

    let first = PriceChangeItem {
        price_2: Some(MoneyCents(90)),
        ..price(plu.key, 110)
    };
    app.apply_price_changes(vec![first, price(plu.key, 120)], vec![], false, None)
        .await
        .unwrap();
    let saved = app.get_plu(plu.key).await.unwrap().unwrap();
    assert_eq!((saved.price_1.0, saved.price_2.0), (120, 90));
}

/// Registers an XTi scale next to a catalog whose only PLU uses tare 3, of 20 g.
async fn xti_with_tared_plu() -> (OpenScaleApp, Scale, Arc<Mutex<FlexDriverState>>, PluKey) {
    let app = OpenScaleApp::new(Database::connect_in_memory().await.unwrap());
    let scale = make_scale("TARE", "10.0.9.3", ScaleFamily::AveryBerkelXti, None);
    app.scale_repo().upsert(&scale).await.unwrap();
    let state = Arc::new(Mutex::new(FlexDriverState::default()));
    app.scales
        .register_driver(scale.id, Box::new(FlexMockDriver::new(Arc::clone(&state))))
        .await;
    app.upsert_tare(make_tare(3, 20)).await.unwrap();
    let mut plu = make_plu(1, 1, "A", 100);
    plu.tare_id = Some(3);
    let key = plu.key;
    app.upsert_plu(plu).await.unwrap();
    (app, scale, state, key)
}

fn make_tare(cid: u16, weight_grams: u32) -> Tare {
    Tare {
        id: new_id(),
        cid,
        name: "ENVASE".to_string(),
        weight_grams,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    }
}

#[tokio::test]
async fn retries_send_the_tare_weight_to_xti_scales() {
    let (app, scale, state, key) = xti_with_tared_plu().await;

    // A full PLU that could not be sent.
    state
        .lock()
        .unwrap()
        .upsert_plu_outcomes
        .extend([Err(DriverError::Timeout), Err(DriverError::Timeout)]);
    let failed = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!(failed.failed_plus, 1);
    let retried = app.retry_scale_pending_sync(scale.id, false).await.unwrap();
    assert_eq!(retried.sent_plus, 1);
    assert_eq!(state.lock().unwrap().plus[&key].tare_grams, Some(20));

    // A price change that falls back to sending the whole PLU.
    state.lock().unwrap().plus.clear();
    state.lock().unwrap().change_price_outcomes.extend([
        Err(DriverError::Timeout),
        Err(DriverError::Timeout),
        Err(DriverError::NotFound),
    ]);
    app.apply_price_changes(vec![price(key, 150)], vec![scale.id], true, None)
        .await
        .unwrap();
    let retried = app.retry_scale_pending_sync(scale.id, false).await.unwrap();
    assert_eq!(retried.sent_plus, 1);
    let sent = state.lock().unwrap().plus[&key].clone();
    assert_eq!((sent.tare_grams, sent.price_1), (Some(20), MoneyCents(150)));
}

#[tokio::test]
async fn delta_sync_resends_plus_whose_tare_weight_changed() {
    let (app, scale, state, key) = xti_with_tared_plu().await;
    app.upsert_plu(make_plu(1, 2, "NO TARE", 100))
        .await
        .unwrap();
    let first = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!(first.sent_plus, 2);
    let repeated = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!((repeated.sent_plus, repeated.skipped_unchanged), (0, 2));

    app.upsert_tare(make_tare(3, 50)).await.unwrap();
    let preview = app
        .sync
        .preview_delta_sync(app.store_id, scale.id)
        .await
        .unwrap();
    let modified: Vec<PluKey> = preview.modified_plus.iter().map(|p| p.key).collect();
    assert_eq!(modified, [key]);

    let report = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!((report.sent_plus, report.skipped_unchanged), (1, 1));
    assert_eq!(state.lock().unwrap().plus[&key].tare_grams, Some(50));
}

#[tokio::test]
async fn retried_plu_with_tare_is_not_sent_again() {
    let (app, scale, state, _) = xti_with_tared_plu().await;
    state
        .lock()
        .unwrap()
        .upsert_plu_outcomes
        .extend([Err(DriverError::Timeout), Err(DriverError::Timeout)]);
    app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    app.retry_scale_pending_sync(scale.id, false).await.unwrap();

    let report = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!((report.sent_plus, report.skipped_unchanged), (0, 1));
}

#[tokio::test]
async fn only_xti_plus_carry_the_tare_weight() {
    let (app, xti, _, key) = xti_with_tared_plu().await;
    let xs = make_scale("XS", "10.0.9.4", ScaleFamily::AveryBerkelXs, None);
    app.scale_repo().upsert(&xs).await.unwrap();

    for (scale, grams) in [(&xti, Some(20)), (&xs, None)] {
        let plus = app
            .sync
            .effective_catalog_for_scale(app.store_id, scale.id)
            .await
            .unwrap();
        assert_eq!(plus[0].tare_grams, grams);
    }

    // A weight set on the PLU itself wins over the tare table.
    let mut plu = app.get_plu(key).await.unwrap().unwrap();
    plu.tare_grams = Some(7);
    app.upsert_plu(plu).await.unwrap();
    let plu = app
        .sync
        .effective_plu_for_scale(app.store_id, xti.id, key)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(plu.tare_grams, Some(7));
}

#[tokio::test]
async fn failed_ip_swap_keeps_both_addresses() {
    let (app, a, _) = app_with_scale(FlexDriverState::default()).await;
    let b = make_scale("OTRA", "10.0.9.2", ScaleFamily::AveryBerkelXs, None);
    app.scale_repo().upsert(&b).await.unwrap();

    fail_when(&app, "UPDATE ON scales", "NEW.name = 'OTRA'").await;
    assert!(app.swap_scale_ips(a.id, b.id).await.is_err());
    let mut ips: Vec<_> = app
        .list_scales()
        .await
        .unwrap()
        .into_iter()
        .map(|s| (s.name, s.ip_address))
        .collect();
    ips.sort();
    assert_eq!(ips[0], ("ATOMIC".to_string(), "10.0.9.1".to_string()));
    assert_eq!(ips[1], ("OTRA".to_string(), "10.0.9.2".to_string()));
}

#[tokio::test]
async fn price_failure_that_cannot_be_queued_is_reported() {
    let (app, scale, state) = app_with_scale(FlexDriverState::default()).await;
    let plu = make_plu(1, 1, "A", 100);
    app.upsert_plu(plu.clone()).await.unwrap();
    state
        .lock()
        .unwrap()
        .change_price_outcomes
        .push_back(Err(DriverError::Protocol {
            code: Some(1),
            message: "rejected".to_string(),
        }));

    fail_when(&app, "INSERT ON sync_job_items", "1").await;
    let report = app
        .apply_price_changes(vec![price(plu.key, 150)], vec![scale.id], true, None)
        .await
        .unwrap();
    let result = &report.scale_results[0];
    assert_eq!(result.failed, 1);
    assert_eq!(result.warnings.len(), 1);
    assert!(
        result.warnings[0].contains("no quedaron en la cola de reintentos")
            && result.warnings[0].contains("injected failure"),
        "{}",
        result.warnings[0]
    );
}

#[tokio::test]
async fn price_retry_keeps_other_changes_pending() {
    let (app, scale, state) = app_with_scale(FlexDriverState::default()).await;
    let edited = make_plu(1, 1, "OLD", 100);
    let untouched = make_plu(1, 2, "SAME", 100);
    for plu in [&edited, &untouched] {
        app.upsert_plu(plu.clone()).await.unwrap();
    }
    app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();

    // The new description has not been sent when the price change fails and is retried.
    app.upsert_plu(make_plu(1, 1, "NEW", 100)).await.unwrap();
    for _ in 0..2 {
        state
            .lock()
            .unwrap()
            .change_price_outcomes
            .push_back(Err(DriverError::Timeout));
    }
    app.apply_price_changes(
        vec![price(edited.key, 150), price(untouched.key, 150)],
        vec![scale.id],
        true,
        None,
    )
    .await
    .unwrap();
    let retried = app.retry_scale_pending_sync(scale.id, false).await.unwrap();
    assert_eq!(retried.sent_plus, 2);

    let report = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!((report.sent_plus, report.skipped_unchanged), (1, 1));
    let state = state.lock().unwrap();
    assert_eq!(state.plus[&edited.key].description, "NEW");
    assert_eq!(state.plus[&edited.key].price_1, MoneyCents(150));
    assert_eq!(state.plus[&untouched.key].price_1, MoneyCents(150));
}

#[tokio::test]
async fn direct_price_change_keeps_other_changes_pending() {
    let (app, scale, state) = app_with_scale(FlexDriverState::default()).await;
    let edited = make_plu(1, 1, "OLD", 100);
    let untouched = make_plu(1, 2, "SAME", 100);
    for plu in [&edited, &untouched] {
        app.upsert_plu(plu.clone()).await.unwrap();
    }
    app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    app.upsert_plu(make_plu(1, 1, "NEW", 100)).await.unwrap();

    let items = vec![price(edited.key, 150), price(untouched.key, 150)];
    app.apply_price_changes(items, vec![scale.id], true, None)
        .await
        .unwrap();

    let report = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!((report.sent_plus, report.skipped_unchanged), (1, 1));
    assert_eq!(state.lock().unwrap().plus[&edited.key].description, "NEW");
}

#[tokio::test]
async fn changing_all_three_prices_leaves_nothing_pending() {
    let (app, scale, _) = app_with_scale(FlexDriverState::default()).await;
    let plu = make_plu(1, 1, "A", 100);
    app.upsert_plu(plu.clone()).await.unwrap();
    app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();

    let item = PriceChangeItem {
        key: plu.key,
        price_1: MoneyCents(150),
        price_2: Some(MoneyCents(140)),
        price_3: Some(MoneyCents(130)),
    };
    app.apply_price_changes(vec![item], vec![scale.id], true, None)
        .await
        .unwrap();

    let report = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!((report.sent_plus, report.skipped_unchanged), (0, 1));
}

#[tokio::test]
async fn price_retry_that_sends_the_whole_plu_leaves_nothing_pending() {
    let (app, scale, state) = app_with_scale(FlexDriverState::default()).await;
    let plu = make_plu(1, 1, "A", 100);
    app.upsert_plu(plu.clone()).await.unwrap();
    for outcome in [
        DriverError::Timeout,
        DriverError::Timeout,
        DriverError::NotFound,
    ] {
        state
            .lock()
            .unwrap()
            .change_price_outcomes
            .push_back(Err(outcome));
    }
    app.apply_price_changes(vec![price(plu.key, 150)], vec![scale.id], true, None)
        .await
        .unwrap();
    app.retry_scale_pending_sync(scale.id, false).await.unwrap();

    let report = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!((report.sent_plus, report.skipped_unchanged), (0, 1));
    assert_eq!(
        state.lock().unwrap().plus[&plu.key].price_1,
        MoneyCents(150)
    );
}

#[tokio::test]
async fn sync_continues_and_warns_when_local_state_cannot_be_saved() {
    let (app, scale, state) = app_with_scale(FlexDriverState::default()).await;
    for n in 1..=3 {
        app.upsert_plu(make_plu(1, n, "A", 100)).await.unwrap();
    }

    fail_when(&app, "INSERT ON scale_plu_checksums", "NEW.plu_number = 1").await;
    let report = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!((report.sent_plus, report.failed_plus), (3, 0));
    assert_eq!(state.lock().unwrap().plus.len(), 3);
    assert!(report.warnings[0].contains("1 registro(s) de estado"));
    let job = &app.list_sync_jobs(1).await.unwrap()[0];
    assert_eq!(job.status, "completed");

    // Once the database recovers, only the unrecorded PLU is sent again.
    stop_failing(&app).await;
    let report = app.sync_scale(scale.id, SyncMode::Delta).await.unwrap();
    assert_eq!((report.sent_plus, report.skipped_unchanged), (1, 2));
    assert!(report.warnings.is_empty());

    // No job means nothing can be tracked, so nothing is sent.
    fail_when(&app, "INSERT ON sync_jobs", "1").await;
    assert!(app.sync_scale(scale.id, SyncMode::Full).await.is_err());
}

#[tokio::test]
async fn retry_warns_when_the_queue_cannot_be_updated() {
    let (app, scale, state) = app_with_scale(FlexDriverState::default()).await;
    let plu = make_plu(1, 1, "A", 100);
    app.upsert_plu(plu.clone()).await.unwrap();
    state
        .lock()
        .unwrap()
        .change_price_outcomes
        .push_back(Err(DriverError::Protocol {
            code: Some(1),
            message: "rejected".to_string(),
        }));
    app.apply_price_changes(vec![price(plu.key, 150)], vec![scale.id], true, None)
        .await
        .unwrap();

    fail_when(&app, "UPDATE ON sync_job_items", "1").await;
    let report = app.retry_scale_pending_sync(scale.id, true).await.unwrap();
    assert_eq!(report.sent_plus, 1);
    assert!(report.warnings[0].contains("podrían reenviarse"));
    stop_failing(&app).await;

    // The item was not lost: it is still pending.
    let pending = app.list_pending_sync_items(Some(scale.id)).await.unwrap();
    assert_eq!(pending.len(), 1);

    // A failed catalog read leaves the item queued and still closes the job.
    sqlx::raw_sql(
        "ALTER TABLE branch_plu_prices RENAME TO hidden; UPDATE plus SET product_type = 'x';",
    )
    .execute(app.db.pool())
    .await
    .unwrap();
    let report = app.retry_scale_pending_sync(scale.id, true).await.unwrap();
    assert_eq!((report.sent_plus, report.failed_plus), (0, 1));
    assert_eq!(app.list_sync_jobs(1).await.unwrap()[0].status, "failed");
    assert_eq!(
        app.list_pending_sync_items(Some(scale.id))
            .await
            .unwrap()
            .len(),
        1
    );
}

#[tokio::test]
async fn department_dependency_inspection_and_safe_delete_lifecycle() {
    let app = OpenScaleApp::new(Database::connect_in_memory().await.unwrap());
    let dept = app
        .upsert_department(Department {
            id: new_id(),
            did: 120,
            name: "Panadería".to_string(),
            media_id: Some("5".to_string()),
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();

    // 1. PLU blocks deletion
    let plu = make_plu(120, 100, "Bolillo", 500);
    app.upsert_plu(plu.clone()).await.unwrap();
    let deps = app.inspect_department_dependencies(120).await.unwrap();
    assert_eq!(deps.plu_count, 1);
    assert!(app.delete_department(120, true).await.is_err());

    // Remove PLU, add keyboard department key (op 301) -> still blocks
    app.delete_plu(plu.key).await.unwrap();
    let kb_id = new_id();
    let kb_json = serde_json::json!({
        "keys": [{ "operationId": 301, "reference1": 120, "reference2": 0 }]
    })
    .to_string();
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query(
        "INSERT INTO keyboard_designs (id, store_id, branch_id, family, menu_id, name, keyboard_type, capability_id, definition_json, raw_xml, sync_version, updated_at) VALUES (?, ?, NULL, 'avery_berkel_xti', 1, 'KB1', 60, 'xti_touch', ?, NULL, 1, ?)",
    )
    .bind(kb_id.to_string())
    .bind(DEFAULT_LOCAL_STORE_ID.to_string())
    .bind(&kb_json)
    .bind(&now)
    .execute(app.db.pool())
    .await
    .unwrap();

    let deps = app.inspect_department_dependencies(120).await.unwrap();
    assert_eq!(deps.plu_count, 0);
    assert_eq!(deps.keyboard_key_count, 1);
    assert!(app.delete_department(120, true).await.is_err());

    // Remove keyboard, assign scale + config profile + exclusion -> requires confirm_unassign=true
    sqlx::query("UPDATE keyboard_designs SET deleted_at = ? WHERE id = ?")
        .bind(&now)
        .bind(kb_id.to_string())
        .execute(app.db.pool())
        .await
        .unwrap();

    let scale_id = new_id();
    app.scale_repo()
        .upsert(&Scale {
            id: scale_id,
            branch_id: None,
            department_id: Some(dept.id),
            group_id: None,
            name: "Báscula Pan".to_string(),
            family: ScaleFamily::AveryBerkelXti,
            ip_address: "192.168.1.90".to_string(),
            data_port: 3002,
            service_port: None,
            serial_number: None,
            mac_address: None,
            firmware_version: None,
            protocol_version: None,
            model: None,
            status: ScaleStatus::Offline,
            last_seen_at: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO scale_config_profiles (id, store_id, scope, target_id, family, updated_at) VALUES (?, ?, 'department', ?, 'avery_berkel_xti', ?)",
    )
    .bind(new_id().to_string())
    .bind(DEFAULT_LOCAL_STORE_ID.to_string())
    .bind(dept.id.to_string())
    .bind(&now)
    .execute(app.db.pool())
    .await
    .unwrap();
    app.set_department_exclusion(ScaleFamily::AveryBerkelXs, 120, true)
        .await
        .unwrap();

    let deps = app.inspect_department_dependencies(120).await.unwrap();
    assert_eq!(deps.assigned_scales.len(), 1);
    assert_eq!(deps.assigned_scales[0].id, scale_id);
    assert_eq!(deps.config_profile_count, 1);
    assert!(deps.has_exclusions);

    // Without confirm_unassign -> rejected
    assert!(app.delete_department(120, false).await.is_err());

    // With confirm_unassign=true -> succeeds atomically
    let deleted = app.delete_department(120, true).await.unwrap();
    assert_eq!(deleted.did, 120);
    assert_eq!(deleted.unassigned_scales, 1);
    assert_eq!(deleted.deleted_profiles, 1);

    assert!(app.list_departments().await.unwrap().is_empty());
    assert_eq!(
        app.master_tables_repo()
            .list_deleted_departments(DEFAULT_LOCAL_STORE_ID)
            .await
            .unwrap()
            .len(),
        1
    );
    let scale_after = app
        .scale_repo()
        .get_by_id(DEFAULT_LOCAL_STORE_ID, scale_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(scale_after.department_id, None);
}
