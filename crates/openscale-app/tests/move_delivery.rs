//! Department moves carried out on a simulated XS and a simulated XTi.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use async_trait::async_trait;
use openscale_app::health_monitor::check_scale_health;
use openscale_app::{
    AppError, CatalogMigrationApplyRequest, DepartmentMove, DepartmentMoveApplyRequest,
    ImportSelection, OccupiedAction, OpenScaleApp, PluKeyRemap, PriceChangeItem, SyncMode,
};
use openscale_domain::types::new_id;
use openscale_domain::{
    Branch, BranchCatalogMode, Department, MoneyCents, Plu, PluKey, ProductType, Scale,
    ScaleFamily, ScaleStatus, SyncMetadata,
};
use openscale_driver::{DriverCapabilities, DriverError, ScaleDateTime, ScaleDriver, ScaleInfo};
use openscale_storage::repos::BranchRepository;
use openscale_storage::{DEFAULT_LOCAL_STORE_ID, Database};
use serde_json::{Value, json};
use uuid::Uuid;

use ScaleFamily::{AveryBerkelXs as Xs, AveryBerkelXti as Xti};

struct State {
    online: bool,
    /// Writes accepted before the scale disconnects.
    writes_left: Option<usize>,
    /// The write that disconnects it is carried out, but its reply is lost.
    lose_reply: bool,
    /// PLU number the scale refuses to store.
    refuses: Option<u64>,
    plus: BTreeMap<PluKey, Plu>,
    departments: BTreeMap<u32, String>,
    default_department: u32,
    log: Vec<String>,
}

#[derive(Clone)]
struct SimScale {
    family: ScaleFamily,
    state: Arc<Mutex<State>>,
}

impl SimScale {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap()
    }

    fn online(&self) -> Result<MutexGuard<'_, State>, DriverError> {
        let state = self.lock();
        if state.online {
            Ok(state)
        } else {
            Err(DriverError::NotConnected)
        }
    }

    fn write(&self, entry: String, change: impl FnOnce(&mut State)) -> Result<(), DriverError> {
        let mut state = self.online()?;
        let cut = state.writes_left == Some(0);
        if cut && !state.lose_reply {
            state.online = false;
            return Err(DriverError::NotConnected);
        }
        state.writes_left = state.writes_left.map(|left| left.saturating_sub(1));
        state.log.push(entry);
        change(&mut state);
        if cut {
            state.online = false;
            return Err(DriverError::Timeout);
        }
        Ok(())
    }

    fn keys(&self) -> Vec<(u32, u64)> {
        self.lock().plus.keys().map(|k| (k.did, k.plu)).collect()
    }

    fn names(&self) -> Vec<(u32, u64, String)> {
        self.lock()
            .plus
            .values()
            .map(|p| (p.key.did, p.key.plu, p.description.clone()))
            .collect()
    }

    fn reconnect(&self) {
        let mut state = self.lock();
        state.online = true;
        state.writes_left = None;
    }
}

#[async_trait]
impl ScaleDriver for SimScale {
    fn capabilities(&self) -> DriverCapabilities {
        match self.family {
            Xs => DriverCapabilities::xs_default(),
            Xti => DriverCapabilities::xti_default(),
        }
    }

    async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
        if !self.lock().online {
            return Err(DriverError::ConnectionFailed("off".to_string()));
        }
        Ok(ScaleInfo {
            family: self.family,
            model: "SIM".to_string(),
            serial_number: Some("SIM-1".to_string()),
            firmware_version: "1".to_string(),
            protocol_version: None,
            mac_address: None,
            requires_auth: false,
        })
    }

    async fn disconnect(&mut self) -> Result<(), DriverError> {
        Ok(())
    }

    async fn ping(&mut self) -> Result<(), DriverError> {
        self.online().map(|_| ())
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

    async fn read_plu(&mut self, key: PluKey) -> Result<Option<Plu>, DriverError> {
        Ok(self.online()?.plus.get(&key).cloned())
    }

    async fn list_plus(
        &mut self,
        _from: Option<PluKey>,
        _to: Option<PluKey>,
    ) -> Result<Vec<Plu>, DriverError> {
        Ok(self.online()?.plus.values().cloned().collect())
    }

    async fn count_plus(&mut self) -> Result<u64, DriverError> {
        Ok(self.online()?.plus.len() as u64)
    }

    async fn upsert_plu(&mut self, plu: &Plu) -> Result<(), DriverError> {
        if !self.capabilities().did_range.contains(plu.key.did)
            || self.lock().refuses == Some(plu.key.plu)
        {
            return Err(DriverError::Protocol {
                code: Some(15),
                message: "refused".to_string(),
            });
        }
        let plu = plu.clone();
        self.write(format!("+{}:{}", plu.key.did, plu.key.plu), |s| {
            s.plus.insert(plu.key, plu);
        })
    }

    async fn change_price(
        &mut self,
        key: PluKey,
        price_1: MoneyCents,
        _price_2: Option<MoneyCents>,
        _price_3: Option<MoneyCents>,
    ) -> Result<(), DriverError> {
        self.write(format!("${}:{}", key.did, key.plu), |s| {
            if let Some(plu) = s.plus.get_mut(&key) {
                plu.price_1 = price_1;
            }
        })
    }

    async fn delete_plu(&mut self, key: PluKey) -> Result<(), DriverError> {
        if !self.online()?.plus.contains_key(&key) {
            return Err(DriverError::Protocol {
                code: Some(3),
                message: "no such PLU".to_string(),
            });
        }
        self.write(format!("-{}:{}", key.did, key.plu), |s| {
            s.plus.remove(&key);
        })
    }

    async fn list_departments(&mut self) -> Result<Vec<Department>, DriverError> {
        Ok(self
            .online()?
            .departments
            .iter()
            .map(|(did, name)| department(*did, name))
            .collect())
    }

    async fn upsert_department(&mut self, dept: &Department) -> Result<(), DriverError> {
        let (did, name) = (dept.did, dept.name.clone());
        self.write(format!("dept {did}"), |s| {
            s.departments.insert(did, name);
        })
    }

    async fn read_machine_config_json(
        &mut self,
        _machine_id: Option<&str>,
    ) -> Result<Value, DriverError> {
        let did = self.online()?.default_department;
        Ok(match self.family {
            Xs => json!({ "department_id": did, "advert_id": 3 }),
            Xti => json!({ "fields": { "DID": did.to_string() } }),
        })
    }

    async fn write_machine_config_json(
        &mut self,
        _machine_id: Option<&str>,
        payload: Value,
    ) -> Result<Value, DriverError> {
        let did = match self.family {
            Xs => {
                assert_eq!(payload["advert_id"], 3, "the rest must be preserved");
                payload["department_id"].as_u64().unwrap() as u32
            }
            Xti => payload["fields"]["DID"].as_str().unwrap().parse().unwrap(),
        };
        self.write(format!("default {did}"), |s| s.default_department = did)?;
        Ok(Value::Null)
    }
}

fn key(did: u32, plu: u64) -> PluKey {
    PluKey::new(did, plu).unwrap()
}

fn department(did: u32, name: &str) -> Department {
    Department {
        id: new_id(),
        did,
        name: name.to_string(),
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    }
}

fn product(did: u32, number: u64, description: &str) -> Plu {
    let mut plu = Plu {
        id: new_id(),
        key: key(did, number),
        description: description.to_string(),
        button_text: None,
        price_1: MoneyCents(1000),
        price_2: MoneyCents(0),
        price_3: MoneyCents(0),
        product_type: ProductType::ByWeight,
        ean: None,
        sku: None,
        group_id: 0,
        barcode_format_id: 0,
        label_format_id: 0,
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
    plu.delta_hash = plu.compute_delta_hash();
    plu
}

async fn app_with(departments: &[(u32, &str)], plus: &[(u32, u64, &str)]) -> OpenScaleApp {
    let app = OpenScaleApp::new(Database::connect_in_memory().await.unwrap());
    for &(did, name) in departments {
        app.upsert_department(department(did, name)).await.unwrap();
    }
    for &(did, number, name) in plus {
        app.upsert_plu(product(did, number, name)).await.unwrap();
    }
    app
}

async fn add_scale(
    app: &OpenScaleApp,
    family: ScaleFamily,
    branch: Option<Uuid>,
) -> (Uuid, SimScale) {
    let id = new_id();
    app.scale_repo()
        .upsert(&Scale {
            id,
            branch_id: branch,
            department_id: None,
            group_id: None,
            name: format!("{family:?}"),
            family,
            ip_address: format!("10.1.0.{}", id.as_bytes()[15]),
            data_port: 3001,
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
    let sim = SimScale {
        family,
        state: Arc::new(Mutex::new(State {
            online: true,
            writes_left: None,
            lose_reply: false,
            refuses: None,
            plus: BTreeMap::new(),
            departments: BTreeMap::new(),
            default_department: 0,
            log: Vec::new(),
        })),
    };
    app.scales.register_driver(id, Box::new(sim.clone())).await;
    (id, sim)
}

async fn sync(app: &OpenScaleApp, scale: Uuid) -> openscale_app::SyncReport {
    app.sync_scale(scale, SyncMode::Delta).await.unwrap()
}

/// Plans and applies, merging wherever the destination is occupied.
async fn move_departments(app: &OpenScaleApp, moves: &[(u32, u32)]) -> Result<(), AppError> {
    let moves: Vec<DepartmentMove> = moves
        .iter()
        .map(|&(from_did, to_did)| DepartmentMove {
            from_did,
            to_did,
            if_occupied: Some(OccupiedAction::Merge),
            collisions: vec![],
        })
        .collect();
    let plan = app.plan_department_moves(&moves).await?;
    app.apply_department_moves(
        DepartmentMoveApplyRequest {
            moves,
            fingerprint: plan.fingerprint,
        },
        None,
        "test",
    )
    .await
    .map(|_| ())
}

async fn change_price(
    app: &OpenScaleApp,
    scale: Uuid,
    key: PluKey,
    cents: i64,
) -> openscale_app::PriceChangeScaleResult {
    app.apply_price_changes(
        vec![PriceChangeItem {
            key,
            price_1: MoneyCents(cents),
            price_2: None,
            price_3: None,
        }],
        vec![scale],
        true,
        None,
    )
    .await
    .unwrap()
    .scale_results
    .remove(0)
}

/// The case the feature exists for: both families end with the new number, even if one of them
/// disconnects halfway and a price changes meanwhile.
#[tokio::test]
async fn both_families_end_with_the_new_number_after_a_disconnection() {
    let app = app_with(&[(7, "LACTEOS")], &[(7, 100, "QUESO"), (7, 200, "CREMA")]).await;
    let (xs, xs_sim) = add_scale(&app, Xs, None).await;
    let (xti, xti_sim) = add_scale(&app, Xti, None).await;
    for (id, sim) in [(xs, &xs_sim), (xti, &xti_sim)] {
        sync(&app, id).await;
        sim.lock().default_department = 7;
        sim.lock().log.clear();
    }

    move_departments(&app, &[(7, 5)]).await.unwrap();

    let done = app.deliver_department_moves(xti).await.unwrap();
    assert_eq!(
        (done.written_plus, done.deleted_plus, done.remaining),
        (2, 2, 0)
    );
    assert_eq!(
        xti_sim.lock().log,
        [
            "dept 5",
            "+5:100",
            "+5:200",
            "default 5",
            "-7:100",
            "-7:200"
        ]
    );

    // The XS stops after the department and the first product.
    xs_sim.lock().writes_left = Some(2);
    let cut = app.deliver_department_moves(xs).await.unwrap();
    assert!(cut.offline_reason.is_some());
    assert_eq!((cut.written_plus, cut.remaining), (1, 4));
    assert_eq!(xs_sim.keys(), [(5, 100), (7, 100), (7, 200)]);
    let status = app.list_scale_move_status().await.unwrap();
    assert_eq!(status.len(), 1);
    assert_eq!(
        (status[0].scale_id, status[0].pending, status[0].rejected),
        (xs, 4, 0)
    );

    // Prices of products on the move wait, and that is not a failure.
    let price = change_price(&app, xs, key(5, 200), 1500).await;
    assert_eq!(
        (price.updated, price.failed, price.warnings.len()),
        (0, 0, 1)
    );

    // Neither the departments nor the scale can be reused meanwhile.
    assert!(
        app.plan_department_moves(&[DepartmentMove {
            from_did: 5,
            to_did: 9,
            if_occupied: None,
            collisions: vec![],
        }])
        .await
        .is_err()
    );
    assert!(app.sync.import_from_scale(xs).await.is_err());
    assert!(
        app.preview_import_from_scale(xs, ImportSelection::default())
            .await
            .is_err()
    );
    assert!(
        app.apply_catalog_migration(
            CatalogMigrationApplyRequest {
                key_remaps: vec![PluKeyRemap {
                    from: key(5, 200),
                    to: key(6, 200)
                }],
                ..Default::default()
            },
            None,
            "test",
        )
        .await
        .is_err()
    );

    // With the scale back, the audit sees no false differences and the move completes.
    xs_sim.reconnect();
    let audit = app.audit_scale_plus(xs).await.unwrap();
    assert_eq!(audit.moving_plus, 3);
    assert!(audit.missing_on_scale_plus.is_empty() && audit.extra_on_scale_plus.is_empty());
    let retry = app.retry_scale_pending_sync(xs, false).await.unwrap();
    assert_eq!(
        (retry.sent_plus, retry.deleted_plus, retry.failed_plus),
        (1, 2, 0)
    );

    for (id, sim) in [(xs, &xs_sim), (xti, &xti_sim)] {
        assert_eq!(sim.keys(), [(5, 100), (5, 200)]);
        assert_eq!(sim.lock().default_department, 5);
        assert_eq!(sim.lock().departments[&5], "LACTEOS");
        sync(&app, id).await;
        let audit = app.audit_scale_plus(id).await.unwrap();
        assert_eq!((audit.matching_count, audit.moving_plus), (2, 0));
        assert!(audit.modified_plus.is_empty() && audit.extra_on_scale_plus.is_empty());
        assert_eq!(sim.lock().plus[&key(5, 200)].price_1, MoneyCents(1500));
    }
    assert!(app.list_scale_move_status().await.unwrap().is_empty());
    app.plan_department_moves(&[DepartmentMove {
        from_did: 5,
        to_did: 9,
        if_occupied: None,
        collisions: vec![],
    }])
    .await
    .unwrap();
}

/// Wherever the connection drops, no product is ever missing from the scale.
#[tokio::test]
async fn an_interrupted_chain_never_loses_a_product() {
    for lost_reply in [false, true] {
        for cut_after in 0..8 {
            let app = app_with(
                &[(0, "QUESOS"), (5, "CARNES")],
                &[(0, 100, "QUESO"), (5, 100, "CARNE"), (5, 200, "POLLO")],
            )
            .await;
            let (xs, sim) = add_scale(&app, Xs, None).await;
            sync(&app, xs).await;
            move_departments(&app, &[(0, 5), (5, 8)]).await.unwrap();

            sim.lock().lose_reply = lost_reply;
            sim.lock().writes_left = Some(cut_after);
            app.deliver_department_moves(xs).await.unwrap();
            let on_scale: Vec<String> = sim.names().into_iter().map(|(_, _, name)| name).collect();
            for name in ["QUESO", "CARNE", "POLLO"] {
                assert!(
                    on_scale.iter().any(|n| n == name),
                    "{name} missing after {cut_after} (lost reply: {lost_reply}): {on_scale:?}"
                );
            }

            sim.reconnect();
            app.deliver_department_moves(xs).await.unwrap();
            assert_eq!(
                sim.names(),
                [
                    (5, 100, "QUESO".to_string()),
                    (8, 100, "CARNE".to_string()),
                    (8, 200, "POLLO".to_string())
                ]
            );
            // The default was 0, which is now 5; the chain must not carry it on to 8.
            assert_eq!(sim.lock().default_department, 5);
            assert!(app.list_scale_move_status().await.unwrap().is_empty());
        }
    }
}

#[tokio::test]
async fn swapped_departments_end_exchanged() {
    let app = app_with(
        &[(1, "QUESOS"), (2, "CARNES")],
        &[(1, 100, "QUESO"), (2, 100, "CARNE")],
    )
    .await;
    let (xti, sim) = add_scale(&app, Xti, None).await;
    sync(&app, xti).await;
    move_departments(&app, &[(1, 2), (2, 1)]).await.unwrap();
    let report = app.deliver_department_moves(xti).await.unwrap();
    assert_eq!((report.deleted_plus, report.remaining), (0, 0));
    assert_eq!(
        sim.names(),
        [(1, 100, "CARNE".to_string()), (2, 100, "QUESO".to_string())]
    );
}

/// A refused product keeps its old copy, and does not stop the others.
#[tokio::test]
async fn a_refused_product_keeps_its_old_copy_until_the_user_retries() {
    let app = app_with(&[(7, "LACTEOS")], &[(7, 100, "QUESO"), (7, 200, "CREMA")]).await;
    let (xs, sim) = add_scale(&app, Xs, None).await;
    sync(&app, xs).await;
    move_departments(&app, &[(7, 5)]).await.unwrap();
    sim.lock().refuses = Some(100);

    let report = app
        .sync_scale_with_options(xs, SyncMode::Delta, true)
        .await
        .unwrap();
    assert_eq!(
        (report.failed_plus, report.failures[0].retryable),
        (1, false)
    );
    assert_eq!(sim.keys(), [(5, 200), (7, 100)]);
    let status = app.list_scale_move_status().await.unwrap();
    assert_eq!((status[0].pending, status[0].rejected), (1, 1));

    // An automatic retry does not insist; a sync the user starts does.
    sim.lock().refuses = None;
    app.retry_scale_pending_sync(xs, false).await.unwrap();
    assert_eq!(sim.keys(), [(5, 200), (7, 100)]);
    sync(&app, xs).await;
    assert_eq!(sim.keys(), [(5, 100), (5, 200)]);
}

/// A product OpenScale never sent is not overwritten behind the user's back.
#[tokio::test]
async fn an_unknown_product_in_the_destination_is_not_overwritten() {
    let app = app_with(&[(7, "LACTEOS")], &[(7, 100, "QUESO")]).await;
    let (xti, sim) = add_scale(&app, Xti, None).await;
    sync(&app, xti).await;
    sim.lock()
        .plus
        .insert(key(5, 100), product(5, 100, "LOCAL"));
    sim.lock().departments.insert(5, "CARNES".to_string());
    move_departments(&app, &[(7, 5)]).await.unwrap();

    let report = app.deliver_department_moves(xti).await.unwrap();
    assert!(report.failures[0].error.contains("LOCAL"));
    assert!(report.warnings[0].contains("CARNES"));
    assert_eq!(sim.keys(), [(5, 100), (7, 100)]);

    sim.lock().plus.remove(&key(5, 100));
    app.deliver_department_moves(xti).await.unwrap();
    assert_eq!(sim.names(), [(5, 100, "QUESO".to_string())]);
}

/// Moving out of a family's range leaves its scales as they are.
#[tokio::test]
async fn a_family_that_cannot_hold_the_new_number_keeps_its_last_copy() {
    let app = app_with(&[(7, "LACTEOS")], &[(7, 100, "QUESO")]).await;
    let (xs, xs_sim) = add_scale(&app, Xs, None).await;
    let (xti, xti_sim) = add_scale(&app, Xti, None).await;
    sync(&app, xs).await;
    sync(&app, xti).await;
    move_departments(&app, &[(7, 110)]).await.unwrap();
    app.deliver_department_moves(xs).await.unwrap();
    app.deliver_department_moves(xti).await.unwrap();
    assert_eq!(xs_sim.keys(), [(7, 100)]);
    assert_eq!(xti_sim.keys(), [(110, 100)]);
    let report = sync(&app, xs).await;
    assert_eq!((report.excluded_plus, report.failed_plus), (1, 0));
}

/// Work queued under the old number while the scale was off must not come back later.
#[tokio::test]
async fn queued_work_for_the_old_number_becomes_part_of_the_move() {
    let app = app_with(&[(7, "LACTEOS")], &[(7, 100, "QUESO")]).await;
    let (xs, sim) = add_scale(&app, Xs, None).await;
    sim.lock().online = false;
    sync(&app, xs).await;
    assert_eq!(
        app.list_pending_sync_items(Some(xs)).await.unwrap().len(),
        1
    );
    move_departments(&app, &[(7, 5)]).await.unwrap();
    assert!(
        app.list_pending_sync_items(Some(xs))
            .await
            .unwrap()
            .is_empty()
    );
    sim.reconnect();
    app.retry_scale_pending_sync(xs, false).await.unwrap();
    assert_eq!(sim.keys(), [(5, 100)]);
}

/// The app may have been closed halfway: a scale that never looked offline still finishes.
#[tokio::test]
async fn the_health_monitor_finishes_moves_of_scales_that_stayed_online() {
    let app = app_with(&[(7, "LACTEOS")], &[(7, 100, "QUESO")]).await;
    let (xti, sim) = add_scale(&app, Xti, None).await;
    sync(&app, xti).await;
    move_departments(&app, &[(7, 5)]).await.unwrap();
    check_scale_health(&app, xti).await.unwrap();
    for _ in 0..100 {
        if sim.keys() == [(5, 100)] {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(sim.keys(), [(5, 100)]);
}

/// A delete queued because a branch stopped selling a product must still run on reconnection.
#[tokio::test]
async fn queued_deletes_follow_the_branch_assortment() {
    let app = app_with(&[(7, "LACTEOS")], &[(7, 100, "QUESO"), (7, 200, "CREMA")]).await;
    let branches = BranchRepository::new(app.db.pool().clone());
    let branch = new_id();
    branches
        .upsert(&Branch {
            id: branch,
            code: "B1".to_string(),
            name: "Centro".to_string(),
            address: None,
            notes: None,
            catalog_mode: BranchCatalogMode::Selected,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .unwrap();
    app.set_branch_plu_keys(branch, vec![key(7, 100), key(7, 200)])
        .await
        .unwrap();
    let (xs, sim) = add_scale(&app, Xs, Some(branch)).await;
    sync(&app, xs).await;
    app.set_branch_plu_keys(branch, vec![key(7, 100)])
        .await
        .unwrap();

    sim.lock().online = false;
    app.sync_scale_with_options(xs, SyncMode::Delta, true)
        .await
        .unwrap();
    sim.reconnect();
    app.retry_scale_pending_sync(xs, false).await.unwrap();
    assert_eq!(sim.keys(), [(7, 100)]);
}
