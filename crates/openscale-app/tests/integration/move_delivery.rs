//! Department moves carried out on a simulated XS and a simulated XTi.

use std::time::Duration;

use crate::common::{add_scale, app_with, key, product};
use openscale_app::health_monitor::check_scale_health;
use openscale_app::{
    AppError, CatalogMigrationApplyRequest, DepartmentMove, DepartmentMoveApplyRequest,
    ImportSelection, OccupiedAction, OpenScaleApp, PluKeyRemap, PriceChangeItem, SyncMode,
};
use openscale_domain::types::new_id;
use openscale_domain::{Branch, BranchCatalogMode, MoneyCents, PluKey, ScaleFamily, SyncMetadata};
use openscale_storage::DEFAULT_LOCAL_STORE_ID;
use openscale_storage::repos::BranchRepository;
use uuid::Uuid;

use ScaleFamily::{AveryBerkelXs as Xs, AveryBerkelXti as Xti};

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
            "-7:200",
            "-dept 7"
        ]
    );

    // The XS stops after the department and the first product.
    xs_sim.lock().writes_left = Some(2);
    let cut = app.deliver_department_moves(xs).await.unwrap();
    assert!(cut.offline_reason.is_some());
    assert_eq!((cut.written_plus, cut.remaining), (1, 5));
    assert_eq!(xs_sim.keys(), [(5, 100), (7, 100), (7, 200)]);
    let status = app.list_scale_move_status().await.unwrap();
    assert_eq!(status.len(), 1);
    assert_eq!(
        (status[0].scale_id, status[0].pending, status[0].rejected),
        (xs, 5, 0)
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

#[tokio::test]
async fn post_move_cleans_vacated_source_department_unless_reused_as_target() {
    let app = app_with(
        &[(2, "CARNES"), (5, "POLLO")],
        &[(2, 10, "RES"), (5, 20, "PECHUGA")],
    )
    .await;
    let (xti, xti_sim) = add_scale(&app, Xti, None).await;
    sync(&app, xti).await;
    {
        let mut s = xti_sim.lock();
        s.departments.insert(2, "CARNES".to_string());
        s.departments.insert(5, "POLLO".to_string());
    }

    // Chain: 2 -> 5 and 5 -> 8. DID 2 is vacated and must be deleted; DID 5 is reused and kept.
    move_departments(&app, &[(2, 5), (5, 8)]).await.unwrap();
    let done = app.deliver_department_moves(xti).await.unwrap();
    assert_eq!(done.remaining, 0);

    let s = xti_sim.lock();
    assert!(
        !s.departments.contains_key(&2),
        "vacated DID 2 should be deleted"
    );
    assert_eq!(s.departments.get(&5).map(String::as_str), Some("CARNES"));
    assert_eq!(s.departments.get(&8).map(String::as_str), Some("POLLO"));
}

#[tokio::test]
async fn delta_sync_and_dedicated_department_sync_cover_mixed_fleet_and_deletions() {
    let app = app_with(
        &[
            (0, "MOSTRADOR"),
            (5, "LACTEOS"),
            (20, "VIEJO"),
            (150, "GOURMET"),
        ],
        &[(5, 100, "QUESO")],
    )
    .await;
    let (xs, xs_sim) = add_scale(&app, Xs, None).await;
    let (xti, xti_sim) = add_scale(&app, Xti, None).await;
    let (offline_xti, offline_sim) = add_scale(&app, Xti, None).await;

    // Seed DID 20 on both online scales, then soft-delete DID 20 locally.
    xs_sim.lock().departments.insert(20, "VIEJO".to_string());
    xti_sim.lock().departments.insert(20, "VIEJO".to_string());
    app.delete_department(20, false).await.unwrap();

    // 1. Delta Sync with include_deletes=true pushes departments BEFORE PLUs and deletes DID 20.
    xti_sim.lock().log.clear();
    let delta = app
        .sync_scale_with_options(xti, SyncMode::Delta, true)
        .await
        .unwrap();
    assert_eq!(delta.sent_departments, 2); // DID 5 and DID 150 (DID 0 skipped on XTi)
    assert_eq!(delta.deleted_departments, 1); // DID 20
    assert_eq!(delta.sent_plus, 1);
    let log = xti_sim.lock().log.clone();
    let dept_pos = log.iter().position(|e| e == "dept 5").unwrap();
    let plu_pos = log.iter().position(|e| e == "+5:100").unwrap();
    assert!(
        dept_pos < plu_pos,
        "department must be written before PLU: {log:?}"
    );
    assert!(!xti_sim.lock().departments.contains_key(&20));

    // 2. Dedicated sync_departments_to_scales across XS + XTi + offline scale
    offline_sim.lock().online = false;
    let report = app
        .sync_departments_to_scales(vec![xs, xti, offline_xti], true)
        .await
        .unwrap();
    assert_eq!(report.total_departments, 3); // DID 0, 5, 150
    assert_eq!(report.scale_results.len(), 3);

    let xs_res = &report.scale_results[0];
    assert_eq!(xs_res.sent, 2); // DID 0, 5
    assert_eq!(xs_res.deleted, 1); // DID 20
    assert_eq!(xs_res.skipped_out_of_range, vec![150]);
    assert!(xs_res.error.is_none());
    assert!(!xs_sim.lock().departments.contains_key(&20));

    let xti_res = &report.scale_results[1];
    assert_eq!(xti_res.sent, 2); // DID 5, 150
    assert_eq!(xti_res.deleted, 1); // DID 20
    assert_eq!(xti_res.skipped_out_of_range, vec![0]);
    assert!(xti_res.error.is_none());

    let off_res = &report.scale_results[2];
    assert!(off_res.error.is_some());
    assert_eq!(off_res.sent, 0);
}

#[tokio::test]
async fn department_sync_recovers_transient_errors_reports_failures_and_guards_active_plus() {
    use async_trait::async_trait;
    use openscale_domain::{Department, Plu, PluKey, Scale, ScaleStatus};
    use openscale_driver::{DriverCapabilities, DriverError, ScaleDriver, ScaleInfo};
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    #[derive(Clone, Copy)]
    enum DeptFailMode {
        TransientOnce,
        ProtocolAlways,
    }

    struct DeptErrorDriver {
        mode: DeptFailMode,
        upsert_calls: Arc<AtomicUsize>,
        delete_calls: Arc<AtomicUsize>,
    }

    #[async_trait]
    impl ScaleDriver for DeptErrorDriver {
        fn capabilities(&self) -> DriverCapabilities {
            DriverCapabilities::xti_default()
        }
        async fn connect(&mut self) -> Result<ScaleInfo, DriverError> {
            Ok(ScaleInfo {
                family: Xti,
                model: "XTi200".to_string(),
                serial_number: Some("SN-ERR".to_string()),
                firmware_version: "5.1.4.270".to_string(),
                protocol_version: Some("5.1.0.0".to_string()),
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
        async fn get_datetime(&mut self) -> Result<openscale_driver::ScaleDateTime, DriverError> {
            Err(DriverError::Unsupported("get_datetime"))
        }
        async fn set_datetime(
            &mut self,
            _dt: openscale_driver::ScaleDateTime,
        ) -> Result<(), DriverError> {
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
            Ok(())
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
            Ok(())
        }
        async fn upsert_department(&mut self, _dept: &Department) -> Result<(), DriverError> {
            let n = self.upsert_calls.fetch_add(1, Ordering::SeqCst);
            match self.mode {
                DeptFailMode::TransientOnce if n == 0 => Err(DriverError::Timeout),
                DeptFailMode::TransientOnce => Ok(()),
                DeptFailMode::ProtocolAlways => Err(DriverError::Protocol {
                    code: Some(15),
                    message: "dept rejected".to_string(),
                }),
            }
        }
        async fn delete_department(&mut self, _did: u32) -> Result<(), DriverError> {
            let n = self.delete_calls.fetch_add(1, Ordering::SeqCst);
            match self.mode {
                DeptFailMode::TransientOnce if n == 0 => Err(DriverError::Timeout),
                DeptFailMode::TransientOnce => Ok(()),
                DeptFailMode::ProtocolAlways => Err(DriverError::Protocol {
                    code: Some(15),
                    message: "delete rejected".to_string(),
                }),
            }
        }
    }

    let app = app_with(
        &[(5, "LACTEOS"), (20, "BORRADO"), (30, "CON_PLU")],
        &[(5, 100, "QUESO")],
    )
    .await;
    // Soft-delete DID 20 (no PLUs) and DID 30 (then add an active PLU under DID 30 to guard it).
    app.delete_department(20, false).await.unwrap();
    app.delete_department(30, false).await.unwrap();
    app.upsert_plu(product(30, 1, "ACTIVO")).await.unwrap();

    let register_scale = |ip: &str, mode: DeptFailMode| {
        let upsert_calls = Arc::new(AtomicUsize::new(0));
        let delete_calls = Arc::new(AtomicUsize::new(0));
        let scale = Scale {
            id: new_id(),
            branch_id: None,
            department_id: None,
            group_id: None,
            name: format!("Scale {ip}"),
            family: Xti,
            ip_address: ip.to_string(),
            data_port: 3002,
            service_port: None,
            serial_number: None,
            mac_address: None,
            firmware_version: None,
            protocol_version: None,
            model: None,
            status: ScaleStatus::Online,
            last_seen_at: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        };
        let drv = DeptErrorDriver {
            mode,
            upsert_calls: Arc::clone(&upsert_calls),
            delete_calls: Arc::clone(&delete_calls),
        };
        (scale, drv, upsert_calls, delete_calls)
    };

    // 1. Transient timeout on first upsert & delete recovers on reconnect; DID 30 is guarded by active PLU.
    let (s_rec, drv_rec, up_rec, del_rec) =
        register_scale("10.0.0.10", DeptFailMode::TransientOnce);
    app.scale_repo().upsert(&s_rec).await.unwrap();
    app.scales
        .register_driver(s_rec.id, Box::new(drv_rec))
        .await;
    let delta_ok = app
        .sync_scale_with_options(s_rec.id, SyncMode::Delta, true)
        .await
        .unwrap();
    assert_eq!(delta_ok.sent_departments, 1);
    assert_eq!(delta_ok.deleted_departments, 1); // DID 20 deleted; DID 30 skipped because active PLU 30:1 exists
    assert_eq!(up_rec.load(Ordering::SeqCst), 2);
    assert_eq!(del_rec.load(Ordering::SeqCst), 2);
    assert!(delta_ok.warnings.is_empty());

    // 2. Protocol errors on upsert & delete record warnings (no early abort) and increment `failed` in dedicated sync.
    let (s_err, drv_err, _, _) = register_scale("10.0.0.11", DeptFailMode::ProtocolAlways);
    app.scale_repo().upsert(&s_err).await.unwrap();
    app.scales
        .register_driver(s_err.id, Box::new(drv_err))
        .await;
    let delta_err = app
        .sync_scale_with_options(s_err.id, SyncMode::Delta, true)
        .await
        .unwrap();
    assert_eq!(delta_err.sent_departments, 0);
    assert_eq!(delta_err.deleted_departments, 0);
    assert_eq!(delta_err.warnings.len(), 2);

    let ded = app
        .sync_departments_to_scales(vec![s_err.id], true)
        .await
        .unwrap();
    assert_eq!(ded.scale_results.len(), 1);
    let r = &ded.scale_results[0];
    assert_eq!(r.sent, 0);
    assert_eq!(r.deleted, 0);
    assert_eq!(r.failed, 3); // 1 active upsert (DID 5) + 2 deleted (DID 20, DID 30)
    assert_eq!(r.warnings.len(), 3);
}
