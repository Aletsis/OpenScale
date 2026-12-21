use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use openscale_app::{
    CatalogMigrationApplyRequest, ImportCategory, ImportSelection, OpenScaleApp, PluKeyRemap,
    PriceChangeItem, ScaleImportApplyRequest, SyncMode,
};
use openscale_domain::types::new_id;
use openscale_domain::{
    BarcodeFormat, Department, DeptTotals, GrandTotals, LabelFormat, MachTotals, MoneyCents, Plu,
    PluKey, PluTotals, ProductType, Scale, ScaleFamily, ScaleStatus, StoredText, SyncMetadata,
    Tare, TaxRate,
};
use openscale_driver::{
    ConnectionState, DriverCapabilities, DriverError, ScaleDateTime, ScaleDriver, ScaleEvent,
    ScaleInfo,
};
use openscale_storage::{DEFAULT_LOCAL_STORE_ID, Database};
use uuid::Uuid;

#[derive(Default)]
struct InMemoryDriverState {
    plus: BTreeMap<PluKey, Plu>,
    departments: Vec<Department>,
    tares: Vec<Tare>,
    tax_rates: Vec<TaxRate>,
    stored_texts: Vec<StoredText>,
    barcode_formats: Vec<BarcodeFormat>,
    label_formats: Vec<LabelFormat>,
    upserts: usize,
}

struct MockScaleDriver {
    state: Arc<Mutex<InMemoryDriverState>>,
}

#[async_trait]
impl ScaleDriver for MockScaleDriver {
    fn capabilities(&self) -> DriverCapabilities {
        DriverCapabilities::xs_default()
    }

    async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
        Ok(ScaleInfo {
            family: ScaleFamily::AveryBerkelXs,
            model: "XS200".to_string(),
            serial_number: Some("MOCK-01".to_string()),
            firmware_version: "4.1.7.0".to_string(),
            protocol_version: Some("8000".to_string()),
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
            month: 11,
            day: 22,
            hour: 18,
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
        let mut st = self.state.lock().unwrap();
        st.upserts += 1;
        st.plus.insert(plu.key, plu.clone());
        Ok(())
    }

    async fn change_price(
        &mut self,
        key: PluKey,
        price_1: MoneyCents,
        _price_2: Option<MoneyCents>,
        _price_3: Option<MoneyCents>,
    ) -> Result<(), DriverError> {
        if let Some(plu) = self.state.lock().unwrap().plus.get_mut(&key) {
            plu.price_1 = price_1;
        }
        Ok(())
    }

    async fn delete_plu(&mut self, key: PluKey) -> Result<(), DriverError> {
        self.state.lock().unwrap().plus.remove(&key);
        Ok(())
    }

    async fn upsert_department(&mut self, _dept: &Department) -> Result<(), DriverError> {
        Ok(())
    }

    async fn upsert_tare(&mut self, _tare: &Tare) -> Result<(), DriverError> {
        Ok(())
    }

    async fn upsert_tax_rate(&mut self, _tax: &TaxRate) -> Result<(), DriverError> {
        Ok(())
    }

    async fn upsert_stored_text(
        &mut self,
        _text: &StoredText,
        _table: u8,
    ) -> Result<(), DriverError> {
        Ok(())
    }

    async fn upsert_barcode_format(&mut self, _fmt: &BarcodeFormat) -> Result<(), DriverError> {
        Ok(())
    }

    async fn upsert_label_format(&mut self, fmt: &LabelFormat) -> Result<(), DriverError> {
        let mut st = self.state.lock().unwrap();
        if let Some(existing) = st.label_formats.iter_mut().find(|f| f.pfid == fmt.pfid) {
            *existing = fmt.clone();
        } else {
            st.label_formats.push(fmt.clone());
        }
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

    async fn read_grand_totals(&mut self, period: u8) -> Result<Option<GrandTotals>, DriverError> {
        Ok(Some(GrandTotals {
            period,
            counter_sales: MoneyCents(50_000),
            prepack_sales: MoneyCents(10_000),
            transactions: 12,
            gross_total: MoneyCents(60_000),
            last_cleared_at: None,
        }))
    }

    async fn read_mach_totals(&mut self, period: u8) -> Result<Option<MachTotals>, DriverError> {
        Ok(Some(MachTotals {
            period,
            counter_sales: MoneyCents(50_000),
            prepack_sales: MoneyCents(10_000),
            transactions: 12,
            gross_total: MoneyCents(60_000),
        }))
    }

    async fn list_dept_totals(&mut self, period: u8) -> Result<Vec<DeptTotals>, DriverError> {
        Ok(vec![DeptTotals {
            period,
            did: 1,
            counter_sales: MoneyCents(50_000),
            prepack_sales: MoneyCents(0),
            transactions: 12,
            last_cleared_at: None,
        }])
    }

    async fn list_plu_totals(&mut self, period: u8) -> Result<Vec<PluTotals>, DriverError> {
        Ok(vec![PluTotals {
            period,
            key: PluKey::new(1, 1).unwrap(),
            transactions: 12,
            counter_sales: MoneyCents(50_000),
            counter_quantity: 5_000,
            counter_transactions: 12,
            prepack_sales: MoneyCents(0),
            prepack_quantity: 0,
            last_cleared_at: None,
        }])
    }
}

fn sample_plu(plu_num: u64, desc: &str, cents: i64) -> Plu {
    let mut plu = Plu {
        id: new_id(),
        key: PluKey::new(1, plu_num).unwrap(),
        description: desc.to_string(),
        button_text: None,
        price_1: MoneyCents(cents),
        price_2: MoneyCents(0),
        price_3: MoneyCents(0),
        product_type: ProductType::ByWeight,
        ean: None,
        sku: None,
        group_id: 0,
        barcode_format_id: 1,
        label_format_id: 1,
        tare_id: Some(0),
        tare_grams: None,
        date_offset_1: 5,
        date_print_control_1: 1,
        date_offset_2: 0,
        date_print_control_2: 0,
        tax_rate_id_1: 0,
        tax_rate_id_2: 0,
        text_areas: vec![],
        extended: Default::default(),
        delta_hash: String::new(),
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    plu.delta_hash = plu.compute_delta_hash();
    plu
}

#[tokio::test]
async fn scale_manager_and_delta_sync_lifecycle() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    let scale_id = new_id();
    let scale = Scale {
        id: scale_id,
        branch_id: None,
        department_id: None,
        group_id: None,
        name: "Carnicería XS".to_string(),
        family: ScaleFamily::AveryBerkelXs,
        ip_address: "192.168.9.113".to_string(),
        data_port: 3001,
        service_port: Some(28822),
        serial_number: Some("22320310".to_string()),
        model: Some("XS200".to_string()),
        firmware_version: Some("4.1.7.0".to_string()),
        protocol_version: None,
        mac_address: None,
        status: ScaleStatus::Unknown,
        last_seen_at: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    app.scale_repo().upsert(&scale).await.unwrap();

    // Seed mock remote scale with 2 PLUs
    let state = Arc::new(Mutex::new(InMemoryDriverState::default()));
    {
        let mut st = state.lock().unwrap();
        let p1 = sample_plu(1, "POLLO ENTERO", 6500);
        let p2 = sample_plu(2, "PECHUGA", 11000);
        st.plus.insert(p1.key, p1);
        st.plus.insert(p2.key, p2);
    }

    let mut events = app.scales.subscribe();
    let handle = app
        .scales
        .register_driver(
            scale_id,
            Box::new(MockScaleDriver {
                state: Arc::clone(&state),
            }),
        )
        .await;

    let info = handle.connect().await.unwrap();
    assert_eq!(info.model, "XS200");
    assert!(matches!(
        events.recv().await.unwrap(),
        ScaleEvent::ConnectionChanged {
            state: ConnectionState::Connecting,
            ..
        }
    ));
    assert!(matches!(
        events.recv().await.unwrap(),
        ScaleEvent::ConnectionChanged {
            state: ConnectionState::Connected,
            ..
        }
    ));

    // 1. Import from scale -> SQLite catalog now has 2 PLUs and matching checksums
    let imported = app.sync.import_from_scale(scale_id).await.unwrap();
    assert_eq!(imported, 2);
    assert_eq!(app.list_plus().await.unwrap().len(), 2);

    // 2. Delta sync immediately -> 0 sent, 2 skipped
    let report1 = app.sync_scale(scale_id, SyncMode::Delta).await.unwrap();
    assert_eq!(report1.sent_plus, 0);
    assert_eq!(report1.skipped_unchanged, 2);
    assert_eq!(state.lock().unwrap().upserts, 0);

    // 3. Edit 1 PLU price locally + add 1 new PLU -> Delta sync sends ONLY those 2
    let mut edited = app
        .get_plu(PluKey::new(1, 1).unwrap())
        .await
        .unwrap()
        .unwrap();
    edited.price_1 = MoneyCents(6800);
    app.upsert_plu(edited).await.unwrap();
    app.upsert_plu(sample_plu(3, "ALITA ADOBADA", 7000))
        .await
        .unwrap();

    let report2 = app.sync_scale(scale_id, SyncMode::Delta).await.unwrap();
    assert_eq!(report2.total_catalog_plus, 3);
    assert_eq!(report2.sent_plus, 2);
    assert_eq!(report2.skipped_unchanged, 1);
    assert_eq!(state.lock().unwrap().upserts, 2);

    // 4. Full sync forces sending all 3 PLUs
    let report3 = app.sync_scale(scale_id, SyncMode::Full).await.unwrap();
    assert_eq!(report3.sent_plus, 3);
    assert_eq!(report3.skipped_unchanged, 0);
    assert_eq!(state.lock().unwrap().upserts, 5);

    app.scales.unregister(scale_id).await;
}

#[tokio::test]
async fn master_tables_sync_and_sales_snapshots_e2e() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    let scale_id = new_id();
    let scale = Scale {
        id: scale_id,
        branch_id: None,
        department_id: None,
        group_id: None,
        name: "Báscula Ventas".to_string(),
        family: ScaleFamily::AveryBerkelXs,
        ip_address: "192.168.9.114".to_string(),
        data_port: 3001,
        service_port: None,
        serial_number: None,
        model: Some("XS200".to_string()),
        firmware_version: None,
        protocol_version: None,
        mac_address: None,
        status: ScaleStatus::Online,
        last_seen_at: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    app.upsert_scale(scale).await.unwrap();
    assert_eq!(app.list_scales().await.unwrap().len(), 1);

    let state = Arc::new(Mutex::new(InMemoryDriverState::default()));
    app.scales
        .register_driver(
            scale_id,
            Box::new(MockScaleDriver {
                state: Arc::clone(&state),
            }),
        )
        .await;

    // Master tables CRUD
    let saved_dept = app
        .upsert_department(Department {
            id: new_id(),
            did: 1,
            name: "CARNICERIA".to_string(),
            media_id: Some("9".to_string()),
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
    assert_eq!(saved_dept.media_id.as_deref(), Some("9"));
    assert_eq!(app.list_departments().await.unwrap().len(), 1);

    // Updating by DID preserves persisted UUID and rejects invalid inputs.
    let updated_dept = app
        .upsert_department(Department {
            id: new_id(),
            did: 1,
            name: "CARNICERIA".to_string(),
            media_id: Some("9".to_string()),
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
    assert_eq!(updated_dept.id, saved_dept.id);
    assert!(
        app.upsert_department(Department {
            id: new_id(),
            did: 1_000_000,
            name: "Fuera de rango".to_string(),
            media_id: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .is_err()
    );
    assert!(
        app.upsert_department(Department {
            id: new_id(),
            did: 2,
            name: "   ".to_string(),
            media_id: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .is_err()
    );
    assert!(
        app.upsert_department(Department {
            id: new_id(),
            did: 2,
            name: "Icono largo".to_string(),
            media_id: Some("x".repeat(257)),
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .is_err()
    );

    app.upsert_tare(Tare {
        id: new_id(),
        cid: 1,
        name: "Charola".to_string(),
        weight_grams: 20,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    })
    .await
    .unwrap();
    assert_eq!(app.list_tares().await.unwrap().len(), 1);

    app.upsert_tax_rate(TaxRate {
        id: new_id(),
        tax_id: 1,
        name: "IVA 16%".to_string(),
        rate_basis_points: 1600,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    })
    .await
    .unwrap();
    assert_eq!(app.list_tax_rates().await.unwrap().len(), 1);

    app.upsert_stored_text(StoredText {
        id: new_id(),
        category_id: 1,
        text_id: 1,
        title: "Aviso".to_string(),
        content: "MANTENGA REFRIGERADO".to_string(),
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    })
    .await
    .unwrap();
    assert_eq!(app.list_stored_texts().await.unwrap().len(), 1);

    app.upsert_barcode_format(BarcodeFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXs,
        bid: 1,
        name: "EAN-13".to_string(),
        definition_json: r#"{"bmc":0,"bt":3,"bpd":1,"subtype":3,"template":"2NNAAAAWWWWWC"}"#
            .to_string(),
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    })
    .await
    .unwrap();
    assert_eq!(app.list_barcode_formats().await.unwrap().len(), 1);

    // Sync master tables exercises ScaleHandle + actor commands
    let sent = app.sync_master_tables(scale_id).await.unwrap();
    assert_eq!(sent, 5);

    // Capture sales snapshot & list snapshots (filtered + unfiltered)
    let report = app.capture_sales_snapshot(scale_id, 0).await.unwrap();
    assert_eq!(report.scale_id, scale_id);
    assert_eq!(report.period, 0);

    let by_scale = app.list_sales_snapshots(Some(scale_id), 10).await.unwrap();
    assert_eq!(by_scale.len(), 1);
    let all = app.list_sales_snapshots(None, 10).await.unwrap();
    assert_eq!(all.len(), 1);

    app.scales.unregister(scale_id).await;
}

#[tokio::test]
async fn importing_xti_departments_names_blanks_and_reports_missing_ones() {
    let app = OpenScaleApp::new(Database::connect_in_memory().await.unwrap());
    let dept = |did: u32, name: &str| Department {
        id: new_id(),
        did,
        name: name.to_string(),
        media_id: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    let scale_id = new_id();
    app.scale_repo()
        .upsert(&Scale {
            id: scale_id,
            branch_id: None,
            department_id: None,
            group_id: None,
            name: "XTi Import Test".to_string(),
            family: ScaleFamily::AveryBerkelXti,
            ip_address: "192.168.9.201".to_string(),
            data_port: 3002,
            service_port: None,
            serial_number: None,
            model: None,
            firmware_version: None,
            protocol_version: None,
            mac_address: None,
            status: ScaleStatus::Online,
            last_seen_at: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
    for local in [dept(1, "GENERAL"), dept(2, "LACTEOS"), dept(3, "FRUTAS")] {
        app.upsert_department(local).await.unwrap();
    }

    let state = Arc::new(Mutex::new(InMemoryDriverState::default()));
    {
        let mut st = state.lock().unwrap();
        st.departments = vec![
            dept(1, "CARNES"),
            dept(2, "LACTEOS"),
            dept(3, " "),
            dept(1500, ""),
            dept(999_999, "PRODUCTOS"),
        ];
        // Departments 1 and 1500 are known; 77 is on no table and is used by two PLUs.
        for (did, plu) in [(1, 10), (1500, 11), (77, 12), (77, 13)] {
            let mut p = sample_plu(plu, "PRODUCTO", 1000);
            p.key = PluKey::new(did, plu).unwrap();
            st.plus.insert(p.key, p);
        }
    }
    app.scales
        .register_driver(
            scale_id,
            Box::new(MockScaleDriver {
                state: state.clone(),
            }),
        )
        .await;

    let dids = |list: &[Department]| list.iter().map(|d| d.did).collect::<Vec<_>>();
    let preview = app
        .preview_import_from_scale(scale_id, ImportSelection::default())
        .await
        .unwrap();

    assert_eq!(dids(&preview.conflict_departments), [1]);
    assert_eq!(preview.unchanged_counts.departments, 2); // same name, and blank on the scale
    assert_eq!(dids(&preview.new_departments), [1500, 999_999]);
    assert_eq!(preview.new_departments[0].name, "Departamento 1500");
    assert_eq!(dids(&preview.missing_departments), [77]);
    assert_eq!(preview.missing_departments[0].name, "Departamento 77");

    // Without reading the department table, its departments are missing as well.
    let only_plus = ImportSelection {
        departments: false,
        ..ImportSelection::default()
    };
    let preview = app
        .preview_import_from_scale(scale_id, only_plus)
        .await
        .unwrap();
    assert!(preview.new_departments.is_empty());
    assert_eq!(dids(&preview.missing_departments), [77, 1500]);

    // Nothing to create when no PLU is imported.
    let only_departments = ImportSelection {
        plus: false,
        ..ImportSelection::default()
    };
    let preview = app
        .preview_import_from_scale(scale_id, only_departments)
        .await
        .unwrap();
    assert!(preview.missing_departments.is_empty());
}

#[tokio::test]
async fn selective_import_with_conflict_resolution_e2e() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    let scale_id = new_id();
    let scale = Scale {
        id: scale_id,
        branch_id: None,
        department_id: None,
        group_id: None,
        name: "XS Import Test".to_string(),
        family: ScaleFamily::AveryBerkelXs,
        ip_address: "192.168.9.200".to_string(),
        data_port: 3001,
        service_port: Some(28822),
        serial_number: None,
        model: Some("XS200".to_string()),
        firmware_version: Some("4.1.7.0".to_string()),
        protocol_version: None,
        mac_address: None,
        status: ScaleStatus::Online,
        last_seen_at: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    app.scale_repo().upsert(&scale).await.unwrap();

    // Seed local DB with 1 matching PLU, 1 conflicting PLU, 1 conflicting Department, and 1 conflicting Tare
    app.upsert_plu(sample_plu(1, "POLLO ENTERO", 6500))
        .await
        .unwrap();
    app.upsert_plu(sample_plu(2, "PECHUGA LOCAL", 11000))
        .await
        .unwrap();
    app.upsert_department(Department {
        id: new_id(),
        did: 1,
        name: "CARNICERIA LOCAL".to_string(),
        media_id: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    })
    .await
    .unwrap();
    app.upsert_tare(Tare {
        id: new_id(),
        cid: 5,
        name: "Charola Chica".to_string(),
        weight_grams: 15,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    })
    .await
    .unwrap();

    // Seed remote scale with:
    // - PLU 1:1 (identical)
    // - PLU 1:2 (differs: price & description)
    // - PLU 1:3 (brand new)
    // - Dept 1 (differs) + Dept 2 (new)
    // - Tare 5 (differs: 25g vs 15g) + Tare 6 (new)
    // - Tax 1 (new), StoredText 1 (new), BarcodeFormat 1 (new), LabelFormat 1 (new)
    let state = Arc::new(Mutex::new(InMemoryDriverState::default()));
    {
        let mut st = state.lock().unwrap();
        let p1 = sample_plu(1, "POLLO ENTERO", 6500);
        let p2 = sample_plu(2, "PECHUGA BASCULA", 12500);
        let p3 = sample_plu(3, "PIERNA NUEVA", 5400);
        st.plus.insert(p1.key, p1);
        st.plus.insert(p2.key, p2);
        st.plus.insert(p3.key, p3);

        st.departments.push(Department {
            id: new_id(),
            did: 1,
            name: "CARNICERIA BASCULA".to_string(),
            media_id: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        });
        st.departments.push(Department {
            id: new_id(),
            did: 2,
            name: "CREMERIA".to_string(),
            media_id: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        });

        st.tares.push(Tare {
            id: new_id(),
            cid: 5,
            name: "Container 5".to_string(),
            weight_grams: 25,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        });
        st.tares.push(Tare {
            id: new_id(),
            cid: 6,
            name: "Container 6".to_string(),
            weight_grams: 40,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        });

        st.tax_rates.push(TaxRate {
            id: new_id(),
            tax_id: 1,
            name: "Tax 1".to_string(),
            rate_basis_points: 1600,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        });

        st.stored_texts.push(StoredText {
            id: new_id(),
            category_id: 1,
            text_id: 1,
            title: "Message 1".to_string(),
            content: "MANTENER FRIO".to_string(),
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        });

        st.barcode_formats.push(BarcodeFormat {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXs,
            bid: 1,
            name: "Barcode 1".to_string(),
            definition_json: r#"{"bmc":0,"bt":3,"bpd":1,"subtype":3,"template":"2NNAAAAWWWWWC"}"#
                .to_string(),
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        });

        st.label_formats.push(LabelFormat {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXs,
            pfid: 1,
            name: "STD 59x40".to_string(),
            width_tenths_mm: 590,
            height_tenths_mm: 0,
            definition_json: r#"{"active":true,"fields":[]}"#.to_string(),
            raw_binary: Some(vec![0u8; 898]),
            raw_xml: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        });
    }

    app.scales
        .register_driver(
            scale_id,
            Box::new(MockScaleDriver {
                state: state.clone(),
            }),
        )
        .await;

    let preview = app
        .preview_import_from_scale(scale_id, ImportSelection::default())
        .await
        .unwrap();

    // Verify new, unchanged, and conflict buckets
    assert_eq!(preview.unchanged_counts.plus, 1);
    assert_eq!(preview.new_plus.len(), 1);
    assert_eq!(preview.conflict_plus.len(), 1);
    assert_eq!(preview.new_departments.len(), 1);
    assert_eq!(preview.conflict_departments.len(), 1);
    assert_eq!(preview.new_tares.len(), 1);
    assert_eq!(preview.conflict_tares.len(), 1);
    // Remote auto-generated tare name should preserve local custom name on conflict
    assert_eq!(preview.conflict_tares[0].name, "Charola Chica");
    assert_eq!(preview.new_tax_rates.len(), 1);
    assert_eq!(preview.new_stored_texts.len(), 1);
    assert_eq!(preview.new_barcode_formats.len(), 1);
    assert_eq!(preview.new_label_formats.len(), 1);

    assert_eq!(preview.conflicts.len(), 3);
    assert!(
        preview
            .conflicts
            .iter()
            .any(|c| c.category == ImportCategory::Plu && c.key == "1:2" && c.diffs.len() == 2)
    );
    assert!(
        preview
            .conflicts
            .iter()
            .any(|c| c.category == ImportCategory::Department && c.key == "1")
    );
    assert!(
        preview
            .conflicts
            .iter()
            .any(|c| c.category == ImportCategory::Tare && c.key == "5")
    );

    // Resolve conflicts:
    // - PLU 1:2 -> KEEP LOCAL
    // - Dept 1 -> USE SCALE
    // - Tare 5 -> USE SCALE
    let req = ScaleImportApplyRequest {
        scale_id,
        plus: preview.new_plus.clone(), // omit conflict_plus[0] => keep local
        departments: [
            preview.new_departments.clone(),
            preview.conflict_departments.clone(),
        ]
        .concat(),
        tares: [preview.new_tares.clone(), preview.conflict_tares.clone()].concat(),
        tax_rates: preview.new_tax_rates.clone(),
        stored_texts: preview.new_stored_texts.clone(),
        barcode_formats: preview.new_barcode_formats.clone(),
        label_formats: preview.new_label_formats.clone(),
        kept_local_conflicts: 1,
        skipped_unchanged: preview.unchanged_counts.total(),
    };

    let result = app.apply_scale_import(req).await.unwrap();
    assert_eq!(result.imported_plus, 1);
    assert_eq!(result.imported_departments, 2);
    assert_eq!(result.imported_tares, 2);
    assert_eq!(result.imported_tax_rates, 1);
    assert_eq!(result.imported_stored_texts, 1);
    assert_eq!(result.imported_barcode_formats, 1);
    assert_eq!(result.imported_label_formats, 1);
    assert_eq!(result.kept_local_conflicts, 1);
    assert_eq!(result.skipped_unchanged, 1);

    // Verify local DB reflects exact user choices
    let plu2 = app
        .get_plu(PluKey::new(1, 2).unwrap())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(plu2.description, "PECHUGA LOCAL");
    assert_eq!(plu2.price_1, MoneyCents(11000));

    let plu3 = app
        .get_plu(PluKey::new(1, 3).unwrap())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(plu3.description, "PIERNA NUEVA");

    let depts = app.list_departments().await.unwrap();
    assert_eq!(depts.len(), 2);
    assert_eq!(
        depts.iter().find(|d| d.did == 1).unwrap().name,
        "CARNICERIA BASCULA"
    );

    let tares = app.list_tares().await.unwrap();
    assert_eq!(tares.len(), 2);
    let tare5 = tares.iter().find(|t| t.cid == 5).unwrap();
    assert_eq!(tare5.weight_grams, 25);
    assert_eq!(tare5.name, "Charola Chica");

    assert_eq!(app.list_tax_rates().await.unwrap().len(), 1);
    assert_eq!(app.list_stored_texts().await.unwrap().len(), 1);
    assert_eq!(app.list_barcode_formats().await.unwrap().len(), 1);
    assert_eq!(app.list_label_formats().await.unwrap().len(), 1);

    app.scales.unregister(scale_id).await;
}

#[tokio::test]
async fn delete_scale_soft_deletes_and_unregisters_actor() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    let scale_id = new_id();
    let scale = Scale {
        id: scale_id,
        branch_id: None,
        department_id: None,
        group_id: None,
        name: "Carnicería 02".to_string(),
        family: ScaleFamily::AveryBerkelXs,
        ip_address: "192.168.9.115".to_string(),
        data_port: 3001,
        service_port: Some(28822),
        serial_number: Some("22320311".to_string()),
        model: Some("XS200".to_string()),
        firmware_version: Some("4.1.7.0".to_string()),
        protocol_version: None,
        mac_address: None,
        status: ScaleStatus::Online,
        last_seen_at: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };

    app.upsert_scale(scale).await.unwrap();
    assert_eq!(app.list_scales().await.unwrap().len(), 1);
    assert!(app.scales.get(scale_id).await.is_ok());

    assert!(app.delete_scale(scale_id).await.unwrap());
    assert!(!app.delete_scale(scale_id).await.unwrap());
    assert!(app.list_scales().await.unwrap().is_empty());
    assert!(app.scales.get(scale_id).await.is_err());
}

struct FlakyScaleDriver {
    reachable: Arc<AtomicBool>,
    connected: bool,
}

#[async_trait]
impl ScaleDriver for FlakyScaleDriver {
    fn capabilities(&self) -> DriverCapabilities {
        DriverCapabilities::xs_default()
    }

    async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
        if self.reachable.load(Ordering::SeqCst) {
            self.connected = true;
            Ok(ScaleInfo {
                family: ScaleFamily::AveryBerkelXs,
                model: "XS200".to_string(),
                serial_number: None,
                firmware_version: "4.1.7.0".to_string(),
                protocol_version: None,
                mac_address: None,
                requires_auth: false,
            })
        } else {
            self.connected = false;
            Err(DriverError::ConnectionFailed(
                "192.168.9.150:3001: host unreachable".to_string(),
            ))
        }
    }

    async fn disconnect(&mut self) -> Result<(), DriverError> {
        self.connected = false;
        Ok(())
    }

    async fn ping(&mut self) -> Result<(), DriverError> {
        if !self.connected {
            return Err(DriverError::NotConnected);
        }
        if self.reachable.load(Ordering::SeqCst) {
            Ok(())
        } else {
            self.connected = false;
            Err(DriverError::Timeout)
        }
    }

    async fn get_info(&mut self) -> Result<ScaleInfo, DriverError> {
        self.connect().await
    }

    async fn get_datetime(&mut self) -> Result<ScaleDateTime, DriverError> {
        Err(DriverError::Unsupported("get_datetime"))
    }

    async fn set_datetime(&mut self, _dt: ScaleDateTime) -> Result<(), DriverError> {
        Err(DriverError::Unsupported("set_datetime"))
    }

    async fn read_plu(&mut self, _key: PluKey) -> Result<Option<Plu>, DriverError> {
        Ok(None)
    }

    async fn list_plus(
        &mut self,
        _from: Option<PluKey>,
        _to: Option<PluKey>,
    ) -> Result<Vec<Plu>, DriverError> {
        Ok(vec![])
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

#[tokio::test]
async fn health_monitor_detects_disconnect_and_recovery_transitions() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    let scale_id = new_id();
    let scale = Scale {
        id: scale_id,
        branch_id: None,
        department_id: None,
        group_id: None,
        name: "Báscula Monitor".to_string(),
        family: ScaleFamily::AveryBerkelXs,
        ip_address: "192.168.9.150".to_string(),
        data_port: 3001,
        service_port: Some(28822),
        serial_number: None,
        model: Some("XS200".to_string()),
        firmware_version: None,
        protocol_version: None,
        mac_address: None,
        status: ScaleStatus::Unknown,
        last_seen_at: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    app.scale_repo().upsert(&scale).await.unwrap();

    let reachable = Arc::new(AtomicBool::new(true));
    app.scales
        .register_driver(
            scale_id,
            Box::new(FlakyScaleDriver {
                reachable: Arc::clone(&reachable),
                connected: false,
            }),
        )
        .await;

    let mut events = app.scales.subscribe();

    // 1. Initial check: Unknown -> Online
    let res1 = app.check_scale_health(scale_id).await.unwrap();
    assert_eq!(res1.previous_status, ScaleStatus::Unknown);
    assert_eq!(res1.status, ScaleStatus::Online);
    assert!(res1.last_seen_at.is_some());
    assert!(res1.error.is_none());
    assert!(matches!(
        events.try_recv().unwrap(),
        ScaleEvent::ConnectionChanged {
            scale_id: id,
            state: ConnectionState::Connected,
            message: None,
        } if id == scale_id
    ));

    // 2. Repeated healthy check: stays Online, no duplicate event emitted
    let res2 = app.check_scale_health(scale_id).await.unwrap();
    assert_eq!(res2.previous_status, ScaleStatus::Online);
    assert_eq!(res2.status, ScaleStatus::Online);
    assert!(events.try_recv().is_err());

    let seen_before_drop = res2.last_seen_at;

    // 3. Scale loses network connection: Online -> Offline
    reachable.store(false, Ordering::SeqCst);
    let res3 = app.check_scale_health(scale_id).await.unwrap();
    assert_eq!(res3.previous_status, ScaleStatus::Online);
    assert_eq!(res3.status, ScaleStatus::Offline);
    assert_eq!(res3.last_seen_at, seen_before_drop);
    assert!(res3.error.is_some());
    assert!(matches!(
        events.try_recv().unwrap(),
        ScaleEvent::ConnectionChanged {
            scale_id: id,
            state: ConnectionState::Disconnected,
            message: Some(_),
        } if id == scale_id
    ));

    // Persisted in SQLite as Offline while preserving last_seen_at
    let persisted_offline = app
        .scale_repo()
        .get_by_id(DEFAULT_LOCAL_STORE_ID, scale_id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(persisted_offline.status, ScaleStatus::Offline);
    assert_eq!(persisted_offline.last_seen_at, seen_before_drop);

    // 4. Repeated offline check: stays Offline, no duplicate event emitted
    let res4 = app.check_scale_health(scale_id).await.unwrap();
    assert_eq!(res4.status, ScaleStatus::Offline);
    assert!(events.try_recv().is_err());

    // 5. Scale recovers network connection via check_all_scales_health: Offline -> Online
    reachable.store(true, Ordering::SeqCst);
    let all_results = app.check_all_scales_health().await.unwrap();
    assert_eq!(all_results.len(), 1);
    assert_eq!(all_results[0].previous_status, ScaleStatus::Offline);
    assert_eq!(all_results[0].status, ScaleStatus::Online);
    assert!(matches!(
        events.try_recv().unwrap(),
        ScaleEvent::ConnectionChanged {
            scale_id: id,
            state: ConnectionState::Connected,
            message: None,
        } if id == scale_id
    ));

    // 6. Background monitor detects a drop automatically on its periodic tick
    reachable.store(false, Ordering::SeqCst);
    let monitor = app.start_health_monitor(Duration::from_millis(10));
    let drop_event = tokio::time::timeout(Duration::from_secs(2), events.recv())
        .await
        .expect("monitor should emit disconnect event")
        .expect("broadcast channel should remain open");
    monitor.abort();
    assert!(matches!(
        drop_event,
        ScaleEvent::ConnectionChanged {
            scale_id: id,
            state: ConnectionState::Disconnected,
            message: Some(_),
        } if id == scale_id
    ));

    app.scales.unregister(scale_id).await;
}

#[tokio::test]
async fn list_and_write_scale_label_formats_e2e() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    let scale_id = new_id();
    let fmt1 = LabelFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXs,
        pfid: 1,
        name: "ETIQUETA 1".to_string(),
        width_tenths_mm: 590,
        height_tenths_mm: 400,
        definition_json:
            r#"{"orientation":0,"active":true,"width_hundredths_mm":5900,"fields":[]}"#.to_string(),
        raw_binary: Some(vec![0u8; 898]),
        raw_xml: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    let fmt2 = LabelFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXs,
        pfid: 2,
        name: "ETIQUETA 2".to_string(),
        width_tenths_mm: 590,
        height_tenths_mm: 400,
        definition_json:
            r#"{"orientation":0,"active":true,"width_hundredths_mm":5900,"fields":[]}"#.to_string(),
        raw_binary: Some(vec![0u8; 898]),
        raw_xml: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };

    let state = Arc::new(Mutex::new(InMemoryDriverState {
        label_formats: vec![fmt1.clone(), fmt2],
        ..Default::default()
    }));

    app.scales
        .register_driver(
            scale_id,
            Box::new(MockScaleDriver {
                state: Arc::clone(&state),
            }),
        )
        .await;

    // 1. Read existing formats directly from the scale actor
    let remote_formats = app.list_scale_label_formats(scale_id).await.unwrap();
    assert_eq!(remote_formats.len(), 2);
    assert_eq!(remote_formats[0].pfid, 1);
    assert_eq!(remote_formats[0].name, "ETIQUETA 1");
    assert_eq!(remote_formats[1].pfid, 2);

    // 2. Edit PFID 1 and write back to scale + local SQLite
    let mut edited = fmt1;
    edited.name = "ETIQUETA 1 EDITADA".to_string();
    let saved = app
        .write_scale_label_format(scale_id, edited.clone())
        .await
        .unwrap();
    assert_eq!(saved.pfid, 1);
    assert_eq!(saved.name, "ETIQUETA 1 EDITADA");

    // Verify scale received the edit
    let after_write = app.list_scale_label_formats(scale_id).await.unwrap();
    assert_eq!(after_write.len(), 2);
    assert_eq!(after_write[0].name, "ETIQUETA 1 EDITADA");

    // Verify local SQLite persisted the edit
    let local_formats = app.list_label_formats().await.unwrap();
    assert_eq!(local_formats.len(), 1);
    assert_eq!(local_formats[0].pfid, 1);
    assert_eq!(local_formats[0].name, "ETIQUETA 1 EDITADA");

    app.scales.unregister(scale_id).await;
}

#[derive(Default)]
struct FaultySyncState {
    connect_outcomes: std::collections::VecDeque<Result<(), &'static str>>,
    upsert_outcomes: std::collections::VecDeque<Result<(), DriverError>>,
    delete_outcomes: std::collections::VecDeque<Result<(), DriverError>>,
    serial_number: Option<String>,
}

struct FaultyScaleDriver {
    state: Arc<Mutex<FaultySyncState>>,
}

#[async_trait]
impl ScaleDriver for FaultyScaleDriver {
    fn capabilities(&self) -> DriverCapabilities {
        DriverCapabilities::xs_default()
    }

    async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
        let mut st = self.state.lock().unwrap();
        if let Some(Err(msg)) = st.connect_outcomes.pop_front() {
            return Err(DriverError::ConnectionFailed(msg.to_string()));
        }
        Ok(ScaleInfo {
            family: ScaleFamily::AveryBerkelXs,
            model: "XS200".to_string(),
            serial_number: st.serial_number.clone(),
            firmware_version: "4.1.7.0".to_string(),
            protocol_version: Some("8000".to_string()),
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
        Err(DriverError::Unsupported("get_datetime"))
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
        Ok(vec![])
    }

    async fn count_plus(&mut self) -> Result<u64, DriverError> {
        Ok(0)
    }

    async fn upsert_plu(&mut self, _plu: &Plu) -> Result<(), DriverError> {
        self.state
            .lock()
            .unwrap()
            .upsert_outcomes
            .pop_front()
            .unwrap_or(Ok(()))
    }

    async fn change_price(
        &mut self,
        _key: PluKey,
        _p1: MoneyCents,
        _p2: Option<MoneyCents>,
        _p3: Option<MoneyCents>,
    ) -> Result<(), DriverError> {
        Ok(())
    }

    async fn delete_plu(&mut self, _key: PluKey) -> Result<(), DriverError> {
        self.state
            .lock()
            .unwrap()
            .delete_outcomes
            .pop_front()
            .unwrap_or(Ok(()))
    }
}

#[tokio::test]
async fn sync_handles_transient_retries_and_failures_for_upserts_and_deletes() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);
    let scale_id = new_id();
    let scale = Scale {
        id: scale_id,
        name: "Báscula Faulty".to_string(),
        family: ScaleFamily::AveryBerkelXs,
        ip_address: "192.168.1.98".to_string(),
        data_port: 3001,
        service_port: Some(28822),
        branch_id: None,
        department_id: None,
        group_id: None,
        model: None,
        serial_number: Some("SN-OK".to_string()),
        protocol_version: None,
        mac_address: None,
        firmware_version: None,
        status: ScaleStatus::Online,
        last_seen_at: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    app.scale_repo().upsert(&scale).await.unwrap();

    let p1 = sample_plu(1, "PLU RETRY OK", 1000);
    let p2 = sample_plu(2, "PLU RECONNECT FAIL", 2000);
    let p3 = sample_plu(3, "PLU RETRY FAIL", 3000);
    let p4 = sample_plu(4, "PLU PROTOCOL FAIL", 4000);
    for p in [&p1, &p2, &p3, &p4] {
        app.upsert_plu(p.clone()).await.unwrap();
    }

    let state = Arc::new(Mutex::new(FaultySyncState {
        connect_outcomes: std::collections::VecDeque::from([
            Ok(()),                    // p1 reconnect succeeds
            Ok(()),                    // p2 reconnect succeeds
            Err("connection refused"), // p4 reconnect fails -> trips circuit breaker
        ]),
        upsert_outcomes: std::collections::VecDeque::from([
            Err(DriverError::Timeout), // p1 first attempt transient
            Ok(()),                    // p1 retry succeeds
            Err(DriverError::Timeout), // p2 first attempt transient
            Err(DriverError::Protocol {
                code: Some(99),
                message: "retry rejected".to_string(),
            }), // p2 retry rejected by protocol (does NOT trip circuit breaker)
            Err(DriverError::Protocol {
                code: Some(42),
                message: "invalid plu".to_string(),
            }), // p3 non-transient protocol failure (does NOT trip circuit breaker)
            Err(DriverError::NotConnected), // p4 transient, reconnect fails -> trips circuit breaker
        ]),
        delete_outcomes: std::collections::VecDeque::new(),
        serial_number: Some("SN-OK".to_string()),
    }));

    app.scales
        .register_driver(
            scale_id,
            Box::new(FaultyScaleDriver {
                state: Arc::clone(&state),
            }),
        )
        .await;

    let report = app
        .sync_scale_with_options(scale_id, SyncMode::Delta, false)
        .await
        .unwrap();
    assert_eq!(report.total_catalog_plus, 4);
    assert_eq!(report.sent_plus, 1);
    assert_eq!(report.failed_plus, 3);
    assert_eq!(report.deleted_plus, 0);
    assert!(report.aborted_offline);
    assert_eq!(report.failures.len(), 3);

    // Sync p2, p3, p4 cleanly so we have 4 synced PLUs to test delete error paths
    let ok_report = app
        .sync_scale_with_options(scale_id, SyncMode::Delta, false)
        .await
        .unwrap();
    assert_eq!(ok_report.sent_plus, 3);
    assert_eq!(ok_report.failed_plus, 0);

    // Remove p1, p2, p3, p4 locally and exercise delete retry success, protocol fail, and reconnect fail
    for p in [&p1, &p2, &p3, &p4] {
        app.delete_plu(p.key).await.unwrap();
    }
    {
        let mut st = state.lock().unwrap();
        st.connect_outcomes = std::collections::VecDeque::from([
            Ok(()),           // delete 1 reconnect succeeds
            Err("host down"), // delete 4 reconnect fails
        ]);
        st.delete_outcomes = std::collections::VecDeque::from([
            Err(DriverError::Timeout), // delete 1 transient
            Ok(()),                    // delete 1 retry succeeds
            Err(DriverError::Protocol {
                code: Some(50),
                message: "delete rejected".to_string(),
            }), // delete 2 non-transient failure (does NOT trip circuit breaker)
            Ok(()),                    // delete 3 succeeds directly
            Err(DriverError::NotConnected), // delete 4 transient, reconnect fails
        ]);
    }

    let del_report = app
        .sync_scale_with_options(scale_id, SyncMode::Delta, true)
        .await
        .unwrap();
    assert_eq!(del_report.deleted_plus, 2);
    assert_eq!(del_report.failed_plus, 2);
    assert!(del_report.aborted_offline);

    app.scales.unregister(scale_id).await;
}

#[tokio::test]
async fn health_monitor_detects_identity_conflict() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);
    let scale_id = new_id();

    let scale = Scale {
        id: scale_id,
        name: "Báscula Carnicería".to_string(),
        family: ScaleFamily::AveryBerkelXs,
        ip_address: "192.168.1.99".to_string(),
        data_port: 3001,
        service_port: Some(28822),
        branch_id: None,
        department_id: None,
        group_id: None,
        model: None,
        serial_number: Some("SN-EXPECTED".to_string()),
        protocol_version: None,
        mac_address: None,
        firmware_version: None,
        status: ScaleStatus::Offline,
        last_seen_at: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    app.scale_repo().upsert(&scale).await.unwrap();

    let state = Arc::new(Mutex::new(FaultySyncState {
        serial_number: Some("SN-OTHER".to_string()),
        ..Default::default()
    }));
    app.scales
        .register_driver(scale_id, Box::new(FaultyScaleDriver { state }))
        .await;

    let mut events = app.scales.subscribe();
    let res = app.check_scale_health(scale_id).await.unwrap();
    assert_eq!(res.status, ScaleStatus::Error);
    assert_eq!(res.detected_serial.as_deref(), Some("SN-OTHER"));
    assert!(res.identity_conflict.is_some());

    assert!(matches!(
        events.try_recv().unwrap(),
        ScaleEvent::IdentityConflict {
            scale_id: id,
            expected_serial,
            actual_serial,
            ..
        } if id == scale_id && expected_serial == "SN-EXPECTED" && actual_serial == "SN-OTHER"
    ));

    app.scales.unregister(scale_id).await;
}

#[derive(Default)]
struct OutboxTestState {
    reachable: bool,
    connect_attempts: usize,
    upsert_attempts: usize,
    reject_plu: Option<u64>,
    stored: BTreeMap<PluKey, Plu>,
}

struct OutboxTestDriver {
    state: Arc<Mutex<OutboxTestState>>,
}

#[async_trait]
impl ScaleDriver for OutboxTestDriver {
    fn capabilities(&self) -> DriverCapabilities {
        DriverCapabilities::xs_default()
    }

    async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
        let mut st = self.state.lock().unwrap();
        st.connect_attempts += 1;
        if st.reachable {
            Ok(ScaleInfo {
                family: ScaleFamily::AveryBerkelXs,
                model: "XS200".to_string(),
                serial_number: Some("SN-OUTBOX".to_string()),
                firmware_version: "4.1.7.0".to_string(),
                protocol_version: None,
                mac_address: None,
                requires_auth: false,
            })
        } else {
            Err(DriverError::ConnectionFailed("scale offline".to_string()))
        }
    }

    async fn disconnect(&mut self) -> Result<(), DriverError> {
        Ok(())
    }

    async fn ping(&mut self) -> Result<(), DriverError> {
        if self.state.lock().unwrap().reachable {
            Ok(())
        } else {
            Err(DriverError::Timeout)
        }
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
        Ok(self.state.lock().unwrap().stored.get(&key).cloned())
    }

    async fn list_plus(
        &mut self,
        _from: Option<PluKey>,
        _to: Option<PluKey>,
    ) -> Result<Vec<Plu>, DriverError> {
        Ok(self
            .state
            .lock()
            .unwrap()
            .stored
            .values()
            .cloned()
            .collect())
    }

    async fn count_plus(&mut self) -> Result<u64, DriverError> {
        Ok(self.state.lock().unwrap().stored.len() as u64)
    }

    async fn upsert_plu(&mut self, plu: &Plu) -> Result<(), DriverError> {
        let mut st = self.state.lock().unwrap();
        st.upsert_attempts += 1;
        if !st.reachable {
            return Err(DriverError::NotConnected);
        }
        if st.reject_plu == Some(plu.key.plu) {
            return Err(DriverError::Protocol {
                code: Some(15),
                message: "invalid description".to_string(),
            });
        }
        st.stored.insert(plu.key, plu.clone());
        Ok(())
    }

    async fn change_price(
        &mut self,
        key: PluKey,
        price_1: MoneyCents,
        _p2: Option<MoneyCents>,
        _p3: Option<MoneyCents>,
    ) -> Result<(), DriverError> {
        let mut st = self.state.lock().unwrap();
        if !st.reachable {
            return Err(DriverError::NotConnected);
        }
        if let Some(plu) = st.stored.get_mut(&key) {
            plu.price_1 = price_1;
        }
        Ok(())
    }

    async fn delete_plu(&mut self, key: PluKey) -> Result<(), DriverError> {
        let mut st = self.state.lock().unwrap();
        if !st.reachable {
            return Err(DriverError::NotConnected);
        }
        st.stored.remove(&key);
        Ok(())
    }
}

#[tokio::test]
async fn circuit_breaker_stops_hammering_offline_scale_and_queues_outbox() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);
    let scale_id = new_id();

    let scale = Scale {
        id: scale_id,
        name: "Báscula Offline".to_string(),
        family: ScaleFamily::AveryBerkelXs,
        ip_address: "192.168.1.201".to_string(),
        data_port: 3001,
        service_port: Some(28822),
        branch_id: None,
        department_id: None,
        group_id: None,
        model: None,
        serial_number: Some("SN-OUTBOX".to_string()),
        protocol_version: None,
        mac_address: None,
        firmware_version: None,
        status: ScaleStatus::Offline,
        last_seen_at: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    app.scale_repo().upsert(&scale).await.unwrap();

    for i in 1..=5 {
        app.upsert_plu(sample_plu(i, &format!("ITEM {i}"), 1000 * i as i64))
            .await
            .unwrap();
    }

    let state = Arc::new(Mutex::new(OutboxTestState {
        reachable: false,
        ..Default::default()
    }));
    app.scales
        .register_driver(
            scale_id,
            Box::new(OutboxTestDriver {
                state: Arc::clone(&state),
            }),
        )
        .await;

    let report = app.sync_scale(scale_id, SyncMode::Delta).await.unwrap();
    assert_eq!(report.sent_plus, 0);
    assert_eq!(report.failed_plus, 5);
    assert!(report.aborted_offline);
    assert_eq!(report.failures.len(), 5);
    assert!(report.failures.iter().all(|f| f.retryable));

    // Circuit breaker must have tried ONLY 1 upsert + 1 reconnect, NOT 5!
    {
        let st = state.lock().unwrap();
        assert_eq!(st.upsert_attempts, 1);
        assert_eq!(st.connect_attempts, 1);
    }

    let pending = app.list_pending_sync_items(Some(scale_id)).await.unwrap();
    assert_eq!(pending.len(), 5);
    assert!(
        pending
            .iter()
            .all(|i| i.status == "failed_retryable" && i.retryable)
    );

    let jobs = app.list_sync_jobs(10).await.unwrap();
    assert_eq!(jobs.len(), 1);
    assert_eq!(jobs[0].status, "failed");
    assert_eq!(jobs[0].failed_items, 5);

    app.scales.unregister(scale_id).await;
}

#[tokio::test]
async fn health_monitor_auto_retries_network_failures_but_skips_protocol_rejections() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);
    let scale_id = new_id();

    let scale = Scale {
        id: scale_id,
        name: "Báscula Reconexión".to_string(),
        family: ScaleFamily::AveryBerkelXs,
        ip_address: "192.168.1.202".to_string(),
        data_port: 3001,
        service_port: Some(28822),
        branch_id: None,
        department_id: None,
        group_id: None,
        model: None,
        serial_number: Some("SN-OUTBOX".to_string()),
        protocol_version: None,
        mac_address: None,
        firmware_version: None,
        status: ScaleStatus::Online,
        last_seen_at: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    app.scale_repo().upsert(&scale).await.unwrap();

    // 1. Online sync where PLU 1 is rejected by protocol and PLU 2 succeeds
    app.upsert_plu(sample_plu(1, "BAD PLU", 1000))
        .await
        .unwrap();
    app.upsert_plu(sample_plu(2, "GOOD PLU", 2000))
        .await
        .unwrap();

    let state = Arc::new(Mutex::new(OutboxTestState {
        reachable: true,
        reject_plu: Some(1),
        ..Default::default()
    }));
    app.scales
        .register_driver(
            scale_id,
            Box::new(OutboxTestDriver {
                state: Arc::clone(&state),
            }),
        )
        .await;

    let first_report = app.sync_scale(scale_id, SyncMode::Delta).await.unwrap();
    assert_eq!(first_report.sent_plus, 1);
    assert_eq!(first_report.failed_plus, 1);
    assert!(!first_report.aborted_offline);

    // 2. Scale goes offline; add PLU 3 and try to sync -> queued as failed_retryable
    state.lock().unwrap().reachable = false;
    let health_offline = app.check_scale_health(scale_id).await.unwrap();
    assert_eq!(health_offline.status, ScaleStatus::Offline);

    app.upsert_plu(sample_plu(3, "OFFLINE PLU", 3000))
        .await
        .unwrap();
    let offline_report = app.sync_scale(scale_id, SyncMode::Delta).await.unwrap();
    assert!(offline_report.aborted_offline);

    // 3. Bring scale back online (still rejecting PLU 1 on protocol!)
    state.lock().unwrap().reachable = true;
    let mut events = app.scales.subscribe();
    let health_online = app.check_scale_health(scale_id).await.unwrap();
    assert_eq!(health_online.status, ScaleStatus::Online);

    // Wait for background auto-retry SyncRetried event
    let mut saw_retried = false;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
    while tokio::time::Instant::now() < deadline {
        match tokio::time::timeout(Duration::from_millis(200), events.recv()).await {
            Ok(Ok(ScaleEvent::SyncRetried {
                scale_id: sid,
                sent,
                ..
            })) if sid == scale_id => {
                assert!(sent >= 1);
                saw_retried = true;
                break;
            }
            Ok(Ok(_)) => continue,
            _ => break,
        }
    }
    assert!(saw_retried, "expected ScaleEvent::SyncRetried on reconnect");

    // PLU 3 must now be on the scale, while PLU 1 remains rejected (retryable = false)!
    assert!(
        state
            .lock()
            .unwrap()
            .stored
            .contains_key(&PluKey::new(1, 3).unwrap())
    );
    let pending_after = app.list_pending_sync_items(Some(scale_id)).await.unwrap();
    assert_eq!(pending_after.len(), 1);
    assert_eq!(pending_after[0].entity_key, "1:1");
    assert_eq!(pending_after[0].status, "rejected");
    assert!(!pending_after[0].retryable);

    app.scales.unregister(scale_id).await;
}

#[tokio::test]
async fn sync_scales_batch_runs_in_parallel_and_isolates_offline_scales() {
    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    let online_id = new_id();
    let offline_id = new_id();

    for (id, name, ip) in [
        (online_id, "Báscula Online", "192.168.1.210"),
        (offline_id, "Báscula Offline", "192.168.1.211"),
    ] {
        app.scale_repo()
            .upsert(&Scale {
                id,
                name: name.to_string(),
                family: ScaleFamily::AveryBerkelXs,
                ip_address: ip.to_string(),
                data_port: 3001,
                service_port: Some(28822),
                branch_id: None,
                department_id: None,
                group_id: None,
                model: None,
                serial_number: None,
                protocol_version: None,
                mac_address: None,
                firmware_version: None,
                status: ScaleStatus::Online,
                last_seen_at: None,
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
    }

    app.upsert_plu(sample_plu(10, "JAMON", 12000))
        .await
        .unwrap();
    app.upsert_plu(sample_plu(11, "QUESO", 9500)).await.unwrap();

    let online_state = Arc::new(Mutex::new(OutboxTestState {
        reachable: true,
        ..Default::default()
    }));
    let offline_state = Arc::new(Mutex::new(OutboxTestState {
        reachable: false,
        ..Default::default()
    }));

    app.scales
        .register_driver(
            online_id,
            Box::new(OutboxTestDriver {
                state: Arc::clone(&online_state),
            }),
        )
        .await;
    app.scales
        .register_driver(
            offline_id,
            Box::new(OutboxTestDriver {
                state: Arc::clone(&offline_state),
            }),
        )
        .await;

    let reports = app
        .sync_scales_batch(vec![offline_id, online_id], SyncMode::Delta, false)
        .await
        .unwrap();
    assert_eq!(reports.len(), 2);
    // Input order is preserved
    assert_eq!(reports[0].scale_id, offline_id);
    assert_eq!(reports[0].sent_plus, 0);
    assert_eq!(reports[0].failed_plus, 2);
    assert!(reports[0].aborted_offline);

    assert_eq!(reports[1].scale_id, online_id);
    assert_eq!(reports[1].sent_plus, 2);
    assert_eq!(reports[1].failed_plus, 0);
    assert!(!reports[1].aborted_offline);

    // Offline scale items are in the pending outbox; online scale has none
    assert_eq!(
        app.list_pending_sync_items(Some(offline_id))
            .await
            .unwrap()
            .len(),
        2
    );
    assert!(
        app.list_pending_sync_items(Some(online_id))
            .await
            .unwrap()
            .is_empty()
    );

    app.scales.unregister(online_id).await;
    app.scales.unregister(offline_id).await;
}

#[tokio::test]
async fn per_branch_price_override_and_partial_send_visibility() {
    use openscale_app::PriceChangeItem;
    use openscale_domain::{Branch, BranchCatalogMode};

    let db = Database::connect_in_memory().await.unwrap();
    let app = OpenScaleApp::new(db);

    // Create two branches: Norte and Sur
    let branch_norte = Branch {
        id: new_id(),
        code: "NTE".to_string(),
        name: "Sucursal Norte".to_string(),
        address: None,
        notes: None,
        catalog_mode: BranchCatalogMode::All,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    let branch_sur = Branch {
        id: new_id(),
        code: "SUR".to_string(),
        name: "Sucursal Sur".to_string(),
        address: None,
        notes: None,
        catalog_mode: BranchCatalogMode::All,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    };
    app.upsert_branch(branch_norte.clone()).await.unwrap();
    app.upsert_branch(branch_sur.clone()).await.unwrap();

    let scale_n1 = new_id();
    let scale_n2 = new_id();
    let scale_s1 = new_id();

    for (id, name, ip, branch_id) in [
        (scale_n1, "Norte 1", "192.168.10.1", Some(branch_norte.id)),
        (scale_n2, "Norte 2", "192.168.10.2", Some(branch_norte.id)),
        (scale_s1, "Sur 1", "192.168.10.3", Some(branch_sur.id)),
    ] {
        app.scale_repo()
            .upsert(&Scale {
                id,
                name: name.to_string(),
                family: ScaleFamily::AveryBerkelXs,
                ip_address: ip.to_string(),
                data_port: 3001,
                service_port: Some(28822),
                branch_id,
                department_id: None,
                group_id: None,
                model: None,
                serial_number: Some(format!("SN-{name}")),
                protocol_version: None,
                mac_address: None,
                firmware_version: None,
                status: ScaleStatus::Online,
                last_seen_at: None,
                meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
            })
            .await
            .unwrap();
        let st = Arc::new(Mutex::new(OutboxTestState {
            reachable: true,
            ..Default::default()
        }));
        app.scales
            .register_driver(id, Box::new(OutboxTestDriver { state: st }))
            .await;
    }

    // Create global PLU at $10.00 (1000 cents) and sync all 3 scales initially
    let plu = sample_plu(101, "QUESO PANELA", 1000);
    app.upsert_plu(plu.clone()).await.unwrap();
    app.sync_scales_batch(vec![scale_n1, scale_n2, scale_s1], SyncMode::Full, false)
        .await
        .unwrap();

    // Verify all 3 scales recorded synced_price_1 == 1000
    let states_before = app.list_scale_plu_sync_states().await.unwrap();
    assert_eq!(states_before.len(), 3);
    assert!(
        states_before
            .iter()
            .all(|s| s.synced_price_1 == Some(MoneyCents(1000)))
    );

    // Apply a per-branch price override of $12.50 ONLY to Norte, and send partially ONLY to scale_n1
    let report = app
        .apply_price_changes(
            vec![PriceChangeItem {
                key: plu.key,
                price_1: MoneyCents(1250),
                price_2: None,
                price_3: None,
            }],
            vec![scale_n1],
            true,
            Some(branch_norte.id),
        )
        .await
        .unwrap();
    assert_eq!(report.updated_catalog, 1);
    assert_eq!(report.scale_results.len(), 1);
    assert_eq!(report.scale_results[0].updated, 1);

    // Global Master Catalog price MUST remain $10.00
    let global_plu = app.get_plu(plu.key).await.unwrap().unwrap();
    assert_eq!(global_plu.price_1, MoneyCents(1000));

    // Branch Norte has override $12.50; Branch Sur has none
    let norte_prices = app
        .list_branch_plu_prices(Some(branch_norte.id))
        .await
        .unwrap();
    assert_eq!(norte_prices.len(), 1);
    assert_eq!(norte_prices[0].price_1, MoneyCents(1250));
    assert!(
        app.list_branch_plu_prices(Some(branch_sur.id))
            .await
            .unwrap()
            .is_empty()
    );

    // Partial send visibility:
    // - scale_n1 has synced_price_1 == 1250
    // - scale_n2 STILL has synced_price_1 == 1000 (drifted vs Norte's 1250!)
    // - scale_s1 has synced_price_1 == 1000 (synced with Sur's global 1000)
    let states_after = app.list_scale_plu_sync_states().await.unwrap();
    let by_scale: std::collections::HashMap<_, _> =
        states_after.into_iter().map(|s| (s.scale_id, s)).collect();
    assert_eq!(by_scale[&scale_n1].synced_price_1, Some(MoneyCents(1250)));
    assert_eq!(by_scale[&scale_n2].synced_price_1, Some(MoneyCents(1000)));
    assert_eq!(by_scale[&scale_s1].synced_price_1, Some(MoneyCents(1000)));

    // Delta preview confirms:
    // - scale_n1: 0 modified
    // - scale_n2: 1 modified with effective price 1250
    // - scale_s1: 0 modified
    let prev_n1 = app.preview_delta_sync(scale_n1).await.unwrap();
    let prev_n2 = app.preview_delta_sync(scale_n2).await.unwrap();
    let prev_s1 = app.preview_delta_sync(scale_s1).await.unwrap();
    assert!(prev_n1.modified_plus.is_empty());
    assert_eq!(prev_n2.modified_plus.len(), 1);
    assert_eq!(prev_n2.modified_plus[0].price_1, MoneyCents(1250));
    assert!(prev_s1.modified_plus.is_empty());

    // Now sync scale_n2 and verify it catches up to 1250
    let sync_n2 = app.sync_scale(scale_n2, SyncMode::Delta).await.unwrap();
    assert_eq!(sync_n2.sent_plus, 1);
    let states_final = app.list_scale_plu_sync_states().await.unwrap();
    let n2_final = states_final
        .iter()
        .find(|s| s.scale_id == scale_n2)
        .unwrap();
    assert_eq!(n2_final.synced_price_1, Some(MoneyCents(1250)));

    app.scales.unregister(scale_n1).await;
    app.scales.unregister(scale_n2).await;
    app.scales.unregister(scale_s1).await;
}

#[tokio::test]
async fn departments_a_scale_cannot_hold_are_left_out_without_errors() {
    let app = OpenScaleApp::new(Database::connect_in_memory().await.unwrap());
    let scale_id = new_id();
    app.scale_repo()
        .upsert(&Scale {
            id: scale_id,
            branch_id: None,
            department_id: None,
            group_id: None,
            name: "XTi".to_string(),
            family: ScaleFamily::AveryBerkelXti,
            ip_address: "192.168.9.120".to_string(),
            data_port: 3002,
            service_port: None,
            serial_number: None,
            model: None,
            firmware_version: None,
            protocol_version: None,
            mac_address: None,
            status: ScaleStatus::Unknown,
            last_seen_at: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
    let state = Arc::new(Mutex::new(InMemoryDriverState::default()));
    app.scales
        .register_driver(
            scale_id,
            Box::new(MockScaleDriver {
                state: Arc::clone(&state),
            }),
        )
        .await;

    let mut zero_dept = sample_plu(100, "SIN DEPARTAMENTO", 1000);
    zero_dept.key = PluKey::new(0, 100).unwrap();
    app.upsert_plu(zero_dept).await.unwrap();
    app.upsert_plu(sample_plu(7, "TEMPORAL", 500))
        .await
        .unwrap();

    // Older versions sent department 0 to XTi scales under another number.
    let old_copy = PluKey::new(5, 100).unwrap();
    app.sync
        .record_full_plu_sync(scale_id, &plu_at(5, 100, "SIN DEPARTAMENTO"))
        .await
        .unwrap();
    state
        .lock()
        .unwrap()
        .plus
        .insert(old_copy, plu_at(5, 100, "SIN DEPARTAMENTO"));

    // Leaving a department out sends nothing, deletes nothing and warns until the user decides.
    let preview = app.preview_delta_sync(scale_id).await.unwrap();
    assert_eq!(preview.new_plus.len(), 1);
    assert!(preview.deleted_keys.is_empty());
    assert_eq!(preview.excluded_departments.len(), 1);
    assert!(!preview.excluded_departments[0].acknowledged);
    let first = app
        .sync_scale_with_options(scale_id, SyncMode::Delta, true)
        .await
        .unwrap();
    assert_eq!(
        (first.sent_plus, first.deleted_plus, first.failed_plus),
        (1, 0, 0)
    );
    assert_eq!((first.excluded_plus, first.warnings.len()), (1, 1));
    assert!(state.lock().unwrap().plus.contains_key(&old_copy));

    // Nor do its prices or its absence count as errors.
    let prices = |app: OpenScaleApp| async move {
        app.apply_price_changes(
            vec![PriceChangeItem {
                key: PluKey::new(0, 100).unwrap(),
                price_1: MoneyCents(1200),
                price_2: None,
                price_3: None,
            }],
            vec![scale_id],
            true,
            None,
        )
        .await
        .unwrap()
        .scale_results
        .remove(0)
    };
    let result = prices(app.clone()).await;
    assert_eq!(
        (result.updated, result.failed, result.warnings.len()),
        (0, 0, 1)
    );
    let audit = app.audit_scale_plus(scale_id).await.unwrap();
    assert!(audit.missing_on_scale_plus.is_empty());

    // Once the user answers "leave it out", it stops being announced.
    app.set_department_exclusion(ScaleFamily::AveryBerkelXti, 0, true)
        .await
        .unwrap();
    assert!(
        app.set_department_exclusion(ScaleFamily::AveryBerkelXs, 0, true)
            .await
            .is_err()
    );
    let second = app
        .sync_scale_with_options(scale_id, SyncMode::Delta, true)
        .await
        .unwrap();
    assert_eq!((second.excluded_plus, second.warnings.len()), (1, 0));
    assert!(prices(app.clone()).await.warnings.is_empty());

    // Genuine removals must still propagate.
    app.delete_plu(PluKey::new(1, 7).unwrap()).await.unwrap();
    app.delete_plu(PluKey::new(0, 100).unwrap()).await.unwrap();
    let third = app
        .sync_scale_with_options(scale_id, SyncMode::Delta, true)
        .await
        .unwrap();
    assert_eq!(third.deleted_plus, 2);
    assert!(state.lock().unwrap().plus.is_empty());
}

fn plu_at(did: u32, plu_num: u64, desc: &str) -> Plu {
    let mut plu = sample_plu(plu_num, desc, 1000);
    plu.key = PluKey::new(did, plu_num).unwrap();
    plu
}

async fn add_xs_scale(app: &OpenScaleApp, driver: Box<dyn ScaleDriver>) -> Uuid {
    let scale_id = new_id();
    app.scale_repo()
        .upsert(&Scale {
            id: scale_id,
            branch_id: None,
            department_id: None,
            group_id: None,
            name: "XS".to_string(),
            family: ScaleFamily::AveryBerkelXs,
            ip_address: "192.168.9.121".to_string(),
            data_port: 3001,
            service_port: None,
            serial_number: None,
            model: None,
            firmware_version: None,
            protocol_version: None,
            mac_address: None,
            status: ScaleStatus::Unknown,
            last_seen_at: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
    app.scales.register_driver(scale_id, driver).await;
    scale_id
}

type RawKey = (u32, u64);

async fn move_plus(app: &OpenScaleApp, moves: &[(RawKey, RawKey)]) -> usize {
    let key = |(did, plu)| PluKey::new(did, plu).unwrap();
    app.apply_catalog_migration(
        CatalogMigrationApplyRequest {
            key_remaps: moves
                .iter()
                .map(|&(from, to)| PluKeyRemap {
                    from: key(from),
                    to: key(to),
                })
                .collect(),
            ..Default::default()
        },
        None,
        "test",
    )
    .await
    .unwrap()
    .stale_scale_copies
}

/// Moving 0 -> 5 while 5 -> 8 must leave every scale with the new keys only.
#[tokio::test]
async fn renumbered_plus_replace_their_old_copies_on_scales() {
    let app = OpenScaleApp::new(Database::connect_in_memory().await.unwrap());
    let state = Arc::new(Mutex::new(InMemoryDriverState::default()));
    let scale_id = add_xs_scale(
        &app,
        Box::new(MockScaleDriver {
            state: Arc::clone(&state),
        }),
    )
    .await;
    app.upsert_plu(plu_at(0, 100, "QUESO")).await.unwrap();
    app.upsert_plu(plu_at(5, 100, "CARNE")).await.unwrap();
    app.sync_scale(scale_id, SyncMode::Delta).await.unwrap();

    let stale = move_plus(&app, &[((0, 100), (5, 100)), ((5, 100), (8, 100))]).await;
    assert_eq!(stale, 2);

    let report = app
        .sync_scale_with_options(scale_id, SyncMode::Delta, true)
        .await
        .unwrap();
    assert_eq!((report.sent_plus, report.deleted_plus), (2, 1));
    let on_scale: Vec<_> = state
        .lock()
        .unwrap()
        .plus
        .values()
        .map(|p| (p.key.did, p.key.plu, p.description.clone()))
        .collect();
    assert_eq!(
        on_scale,
        [(5, 100, "QUESO".to_string()), (8, 100, "CARNE".to_string())]
    );
    app.scales.unregister(scale_id).await;
}

/// A delete queued while the scale was offline must not remove the PLU that took over its key.
#[tokio::test]
async fn queued_delete_is_dropped_when_its_key_is_reused() {
    let app = OpenScaleApp::new(Database::connect_in_memory().await.unwrap());
    let state = Arc::new(Mutex::new(OutboxTestState {
        reachable: true,
        ..Default::default()
    }));
    let scale_id = add_xs_scale(
        &app,
        Box::new(OutboxTestDriver {
            state: Arc::clone(&state),
        }),
    )
    .await;
    let reused = PluKey::new(5, 100).unwrap();
    let unused = PluKey::new(5, 200).unwrap();
    app.upsert_plu(plu_at(0, 100, "QUESO")).await.unwrap();
    app.upsert_plu(plu_at(5, 100, "VIEJO")).await.unwrap();
    app.upsert_plu(plu_at(5, 200, "OTRO VIEJO")).await.unwrap();
    app.sync_scale(scale_id, SyncMode::Delta).await.unwrap();

    app.delete_plu(reused).await.unwrap();
    app.delete_plu(unused).await.unwrap();
    state.lock().unwrap().reachable = false;
    app.sync_scale_with_options(scale_id, SyncMode::Delta, true)
        .await
        .unwrap();
    assert_eq!(
        app.list_pending_sync_items(Some(scale_id))
            .await
            .unwrap()
            .len(),
        2
    );

    move_plus(&app, &[((0, 100), (5, 100))]).await;
    state.lock().unwrap().reachable = true;
    let retry = app
        .sync
        .retry_pending_for_scale(DEFAULT_LOCAL_STORE_ID, scale_id, false)
        .await
        .unwrap();
    assert_eq!((retry.deleted_plus, retry.failed_plus), (1, 0));
    assert!(state.lock().unwrap().stored.contains_key(&reused));
    assert!(!state.lock().unwrap().stored.contains_key(&unused));
    assert!(
        app.list_pending_sync_items(Some(scale_id))
            .await
            .unwrap()
            .is_empty()
    );
    app.scales.unregister(scale_id).await;
}
