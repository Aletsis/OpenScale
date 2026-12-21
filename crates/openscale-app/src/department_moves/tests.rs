use openscale_domain::{
    Branch, BranchCatalogMode, BranchPluPrice, KeyboardDesign, ProductType, Scale, ScaleStatus,
    SyncMetadata,
};
use openscale_storage::repos::{BranchRepository, KeyboardDesignRepository};

use super::*;

fn key(did: u32, plu: u64) -> PluKey {
    PluKey::new(did, plu).unwrap()
}

/// A move with no decisions taken yet.
fn mv(from_did: u32, to_did: u32) -> DepartmentMove {
    DepartmentMove {
        from_did,
        to_did,
        if_occupied: None,
        collisions: vec![],
    }
}

fn merge(from_did: u32, to_did: u32, collisions: &[(u64, PluCollisionAction)]) -> DepartmentMove {
    DepartmentMove {
        if_occupied: Some(OccupiedAction::Merge),
        collisions: collisions
            .iter()
            .map(|&(plu, action)| PluCollisionDecision { plu, action })
            .collect(),
        ..mv(from_did, to_did)
    }
}

struct Shop {
    app: OpenScaleApp,
    branch: Uuid,
}

impl Shop {
    async fn new() -> Self {
        Self::with_db(Database::connect_in_memory().await.unwrap()).await
    }

    async fn with_db(db: Database) -> Self {
        let app = OpenScaleApp::new(db);
        let branch = new_id();
        BranchRepository::new(app.db.pool().clone())
            .upsert(&Branch {
                id: branch,
                code: "B1".to_string(),
                name: "Centro".to_string(),
                address: None,
                notes: None,
                catalog_mode: BranchCatalogMode::Selected,
                meta: SyncMetadata::new(app.store_id),
            })
            .await
            .unwrap();
        Self { app, branch }
    }

    async fn department(&self, did: u32, name: &str) {
        self.app
            .upsert_department(Department {
                id: new_id(),
                did,
                name: name.to_string(),
                media_id: None,
                meta: SyncMetadata::new(self.app.store_id),
            })
            .await
            .unwrap();
    }

    async fn plu(&self, did: u32, number: u64, description: &str) {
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
            meta: SyncMetadata::new(self.app.store_id),
        };
        plu.delta_hash = plu.compute_delta_hash();
        self.app.upsert_plu(plu).await.unwrap();
    }

    async fn scale(&self, family: ScaleFamily, department_did: u32, holds: &[PluKey]) -> Uuid {
        let department_id = self
            .app
            .list_departments()
            .await
            .unwrap()
            .into_iter()
            .find(|d| d.did == department_did)
            .map(|d| d.id);
        let id = new_id();
        self.app
            .scale_repo()
            .upsert(&Scale {
                id,
                branch_id: Some(self.branch),
                department_id,
                group_id: None,
                name: "Mostrador".to_string(),
                family,
                ip_address: "10.0.0.1".to_string(),
                data_port: 3001,
                service_port: None,
                serial_number: None,
                model: None,
                firmware_version: None,
                protocol_version: None,
                mac_address: None,
                status: ScaleStatus::Unknown,
                last_seen_at: None,
                meta: SyncMetadata::new(self.app.store_id),
            })
            .await
            .unwrap();
        for k in holds {
            sqlx::query(
                "INSERT INTO scale_plu_checksums (scale_id, did, plu_number, delta_hash, synced_at) VALUES (?, ?, ?, 'x', 'now')",
            )
            .bind(id.to_string())
            .bind(i64::from(k.did))
            .bind(k.plu as i64)
            .execute(self.app.db.pool())
            .await
            .unwrap();
        }
        id
    }

    async fn sells(&self, keys: &[PluKey]) {
        BranchRepository::new(self.app.db.pool().clone())
            .set_plu_keys(self.branch, keys)
            .await
            .unwrap();
    }

    async fn branch_price(&self, at: PluKey, cents: i64) {
        BranchRepository::new(self.app.db.pool().clone())
            .upsert_plu_price(&BranchPluPrice {
                branch_id: self.branch,
                key: at,
                price_1: MoneyCents(cents),
                price_2: MoneyCents(0),
                price_3: MoneyCents(0),
                updated_at: Utc::now(),
            })
            .await
            .unwrap();
    }

    async fn plan(&self, moves: &[DepartmentMove]) -> DepartmentMovePlan {
        self.app.plan_department_moves(moves).await.unwrap()
    }

    /// Reviews and applies, as the assistant does.
    async fn apply(&self, moves: Vec<DepartmentMove>) -> Result<DepartmentMoveResult, AppError> {
        let fingerprint = self.plan(&moves).await.fingerprint;
        let req = DepartmentMoveApplyRequest { moves, fingerprint };
        self.app.apply_department_moves(req, None, "test").await
    }

    async fn catalog(&self) -> Vec<(u32, u64, String)> {
        let mut plus: Vec<_> = self
            .app
            .list_plus()
            .await
            .unwrap()
            .into_iter()
            .inspect(|p| assert_eq!(p.delta_hash, p.compute_delta_hash()))
            .map(|p| (p.key.did, p.key.plu, p.description))
            .collect();
        plus.sort();
        plus
    }

    async fn departments(&self) -> Vec<(u32, String)> {
        self.app
            .list_departments()
            .await
            .unwrap()
            .into_iter()
            .map(|d| (d.did, d.name))
            .collect()
    }

    /// Every row a move may touch, to prove that nothing changed.
    async fn snapshot(&self) -> Vec<String> {
        let mut rows = Vec::new();
        for table in [
            "SELECT id || '|' || did || '|' || plu_number || '|' || sync_version || '|' || delta_hash || '|' || IFNULL(deleted_at, '') FROM plus",
            "SELECT id || '|' || did || '|' || name || '|' || sync_version || '|' || IFNULL(deleted_at, '') FROM departments",
            "SELECT branch_id || '|' || did || '|' || plu_number FROM branch_plus",
            "SELECT branch_id || '|' || did || '|' || plu_number || '|' || price_1_cents FROM branch_plu_prices",
            "SELECT scale_id || '|' || did || '|' || plu_number || '|' || delta_hash FROM scale_plu_checksums",
            "SELECT id || '|' || IFNULL(department_id, '') || '|' || sync_version FROM scales",
            "SELECT id || '|' || definition_json || '|' || IFNULL(raw_xml, '') FROM keyboard_designs",
            "SELECT id FROM department_moves",
            "SELECT move_id || from_plu_number FROM plu_moves",
        ] {
            let found: Vec<String> = sqlx::query_scalar(&format!("{table} ORDER BY 1"))
                .fetch_all(self.app.db.pool())
                .await
                .unwrap();
            rows.extend(found);
        }
        rows
    }
}

fn names(items: &[(u32, u64, &str)]) -> Vec<(u32, u64, String)> {
    items
        .iter()
        .map(|&(did, plu, name)| (did, plu, name.to_string()))
        .collect()
}

#[tokio::test]
async fn moving_to_a_free_number_carries_everything_along() {
    let shop = Shop::new().await;
    shop.department(0, "Productos").await;
    shop.plu(0, 100, "QUESO").await;
    shop.plu(0, 101, "JAMON").await;
    shop.plu(1, 100, "AJENO").await;
    shop.sells(&[key(0, 100), key(1, 100)]).await;
    shop.branch_price(key(0, 100), 777).await;
    let scale = shop
        .scale(ScaleFamily::AveryBerkelXs, 0, &[key(0, 100), key(1, 100)])
        .await;
    KeyboardDesignRepository::new(shop.app.db.pool().clone())
        .upsert(&KeyboardDesign {
            id: new_id(),
            family: ScaleFamily::AveryBerkelXs,
            branch_id: None,
            menu_id: 1,
            name: "T".to_string(),
            capability_id: "xs_9100_58key".to_string(),
            keyboard_type: 54,
            definition_json: r#"[{"operationId":300,"reference1":0,"reference2":100},{"operationId":316,"reference1":0}]"#.to_string(),
            raw_xml: None,
            source_scale_id: None,
            meta: SyncMetadata::new(shop.app.store_id),
        })
        .await
        .unwrap();

    let before = shop.snapshot().await;
    let plan = shop.plan(&[mv(0, 5)]).await;
    assert_eq!(shop.snapshot().await, before, "planning must not write");
    assert!(plan.ready);
    let preview = &plan.moves[0];
    assert_eq!(preview.from_name.as_deref(), Some("Productos"));
    assert!(!preview.occupied && preview.unreachable_families.is_empty());
    assert_eq!((preview.moved_plus, preview.removed_plus.len()), (2, 0));
    assert_eq!((plan.scales.len(), plan.scales[0].copies), (1, 1));
    assert_eq!(plan.affected_keyboards, 1);

    let res = shop.apply(vec![mv(0, 5)]).await.unwrap();
    assert_eq!(
        (
            res.moved_plus,
            res.updated_keyboards,
            res.stale_scale_copies
        ),
        (2, 1, 1)
    );
    assert_eq!(
        shop.catalog().await,
        names(&[(1, 100, "AJENO"), (5, 100, "QUESO"), (5, 101, "JAMON")])
    );
    assert_eq!(shop.departments().await, [(5, "Productos".to_string())]);

    let branches = BranchRepository::new(shop.app.db.pool().clone());
    let mut sold = branches.list_plu_keys(shop.branch).await.unwrap();
    sold.sort();
    assert_eq!(sold, [key(1, 100), key(5, 100)]);
    let prices = branches.list_plu_prices(shop.branch).await.unwrap();
    assert_eq!(
        (prices[0].key, prices[0].price_1),
        (key(5, 100), MoneyCents(777))
    );

    // The scale stays assigned to the same department, now number 5.
    let saved = shop
        .app
        .scale_repo()
        .get_by_id(shop.app.store_id, scale)
        .await;
    let dept = shop.app.list_departments().await.unwrap().remove(0);
    assert_eq!(saved.unwrap().unwrap().department_id, Some(dept.id));

    let keyboard: String = sqlx::query_scalar("SELECT definition_json FROM keyboard_designs")
        .fetch_one(shop.app.db.pool())
        .await
        .unwrap();
    assert_eq!(keyboard.matches(r#""reference1":5"#).count(), 2);

    let history: Vec<(i64, i64, i64, i64, String)> = sqlx::query_as(
        "SELECT p.from_did, from_plu_number, p.to_did, to_plu_number, mode FROM plu_moves p JOIN department_moves ON id = move_id ORDER BY from_plu_number",
    )
    .fetch_all(shop.app.db.pool())
    .await
    .unwrap();
    assert_eq!(
        history,
        [
            (0, 100, 5, 100, "move".to_string()),
            (0, 101, 5, 101, "move".to_string())
        ]
    );
}

#[tokio::test]
async fn an_occupied_destination_needs_every_decision() {
    let shop = Shop::new().await;
    shop.department(0, "Productos").await;
    shop.department(5, "Lacteos").await;
    for n in [1, 2, 3, 4] {
        shop.plu(0, n, &format!("A{n}")).await;
    }
    for n in [1, 2, 3, 9] {
        shop.plu(5, n, &format!("B{n}")).await;
    }

    let plan = shop.plan(&[mv(0, 5)]).await;
    assert!(!plan.ready && plan.moves[0].occupied);
    assert_eq!(plan.moves[0].to_name.as_deref(), Some("Lacteos"));
    assert_eq!(plan.moves[0].existing_plus, 4);
    assert_eq!(plan.moves[0].collisions.len(), 3);

    use PluCollisionAction::*;
    let partial = merge(0, 5, &[(1, KeepExisting), (2, ReplaceExisting)]);
    let before = shop.snapshot().await;
    assert!(!shop.plan(std::slice::from_ref(&partial)).await.ready);
    assert!(shop.apply(vec![partial]).await.is_err());
    assert_eq!(shop.snapshot().await, before);

    for taken in [4, 9] {
        let clash = merge(0, 5, &[(3, Renumber { plu: taken })]);
        assert!(shop.app.plan_department_moves(&[clash]).await.is_err());
    }
}

#[tokio::test]
async fn merging_follows_each_decision() {
    let shop = Shop::new().await;
    shop.department(0, "Productos").await;
    shop.department(5, "Lacteos").await;
    for n in [1, 2, 3, 4] {
        shop.plu(0, n, &format!("A{n}")).await;
        shop.branch_price(key(0, n), 10).await;
    }
    for n in [1, 2, 3, 9] {
        shop.plu(5, n, &format!("B{n}")).await;
        shop.branch_price(key(5, n), 50).await;
    }
    shop.sells(&[key(0, 1), key(0, 3)]).await;
    let scale = shop.scale(ScaleFamily::AveryBerkelXs, 0, &[]).await;

    use PluCollisionAction::*;
    let decided = merge(
        0,
        5,
        &[
            (1, KeepExisting),
            (2, ReplaceExisting),
            (3, Renumber { plu: 30 }),
        ],
    );
    let res = shop.apply(vec![decided]).await.unwrap();
    assert_eq!((res.moved_plus, res.removed_plus), (3, 2));
    assert_eq!(
        shop.catalog().await,
        names(&[
            (5, 1, "B1"),
            (5, 2, "A2"),
            (5, 3, "B3"),
            (5, 4, "A4"),
            (5, 9, "B9"),
            (5, 30, "A3"),
        ])
    );
    assert_eq!(shop.departments().await, [(5, "Lacteos".to_string())]);

    let branches = BranchRepository::new(shop.app.db.pool().clone());
    let mut prices: Vec<_> = branches
        .list_plu_prices(shop.branch)
        .await
        .unwrap()
        .into_iter()
        .map(|p| (p.key.plu, p.price_1.0))
        .collect();
    prices.sort();
    assert_eq!(
        prices,
        [(1, 50), (2, 10), (3, 50), (4, 10), (9, 50), (30, 10)]
    );
    // The branch sold 0:1, so it keeps selling the PLU that took its place.
    let mut sold = branches.list_plu_keys(shop.branch).await.unwrap();
    sold.sort();
    assert_eq!(sold, [key(5, 1), key(5, 30)]);

    let saved = shop
        .app
        .scale_repo()
        .get_by_id(shop.app.store_id, scale)
        .await;
    let dept = shop.app.list_departments().await.unwrap().remove(0);
    assert_eq!(saved.unwrap().unwrap().department_id, Some(dept.id));
}

#[tokio::test]
async fn replacing_deletes_the_previous_plus() {
    let shop = Shop::new().await;
    shop.department(0, "Productos").await;
    shop.department(5, "Lacteos").await;
    shop.plu(0, 1, "A1").await;
    shop.plu(5, 1, "B1").await;
    shop.plu(5, 2, "B2").await;

    let replace = DepartmentMove {
        if_occupied: Some(OccupiedAction::Replace),
        ..mv(0, 5)
    };
    let plan = shop.plan(std::slice::from_ref(&replace)).await;
    assert!(plan.ready && plan.moves[0].collisions.is_empty());
    assert_eq!(plan.moves[0].removed_plus.len(), 2);

    shop.apply(vec![replace]).await.unwrap();
    assert_eq!(shop.catalog().await, names(&[(5, 1, "A1")]));
    assert_eq!(shop.departments().await, [(5, "Productos".to_string())]);
}

#[tokio::test]
async fn chained_and_swapped_departments_do_not_collide() {
    let shop = Shop::new().await;
    for (did, name) in [(0, "Cero"), (5, "Cinco"), (8, "Ocho")] {
        shop.department(did, name).await;
        shop.plu(did, 1, name).await;
    }
    // 0 -> 5 and 5 -> 8, where 8 is occupied by a department that stays.
    let chain = vec![
        mv(0, 5),
        merge(5, 8, &[(1, PluCollisionAction::KeepExisting)]),
    ];
    shop.apply(chain).await.unwrap();
    assert_eq!(
        shop.catalog().await,
        names(&[(5, 1, "Cero"), (8, 1, "Ocho")])
    );
    assert_eq!(
        shop.departments().await,
        [(5, "Cero".to_string()), (8, "Ocho".to_string())]
    );

    shop.apply(vec![mv(5, 8), mv(8, 5)]).await.unwrap();
    assert_eq!(
        shop.catalog().await,
        names(&[(5, 1, "Ocho"), (8, 1, "Cero")])
    );
    assert_eq!(
        shop.departments().await,
        [(5, "Ocho".to_string()), (8, "Cero".to_string())]
    );
}

#[tokio::test]
async fn limits_and_invalid_moves() {
    let shop = Shop::new().await;
    shop.plu(0, 1, "SIN DEPARTAMENTO").await; // PLUs may exist without a department row
    shop.scale(ScaleFamily::AveryBerkelXs, 0, &[]).await;
    shop.scale(ScaleFamily::AveryBerkelXti, 0, &[]).await;

    use ScaleFamily::{AveryBerkelXs as Xs, AveryBerkelXti as Xti};
    for (to, unreachable) in [
        (1, vec![]),
        (99, vec![]),
        (100, vec![Xs]),
        (999_999, vec![Xs]),
    ] {
        assert_eq!(
            shop.plan(&[mv(0, to)]).await.moves[0].unreachable_families,
            unreachable
        );
    }
    for moves in [
        vec![],
        vec![mv(0, 0)],
        vec![mv(0, 1_000_000)],
        vec![mv(7, 8)],
        vec![mv(0, 5), mv(0, 6)],
    ] {
        assert!(shop.app.plan_department_moves(&moves).await.is_err());
    }

    shop.apply(vec![mv(0, 99)]).await.unwrap();
    assert_eq!(shop.catalog().await, names(&[(99, 1, "SIN DEPARTAMENTO")]));
    assert_eq!(
        shop.plan(&[mv(99, 0)]).await.moves[0].unreachable_families,
        [Xti]
    );
}

#[tokio::test]
async fn a_stale_review_is_rejected() {
    let shop = Shop::new().await;
    shop.plu(0, 1, "QUESO").await;
    shop.plu(1, 1, "AJENO").await;
    let moves = vec![mv(0, 5)];
    let fingerprint = shop.plan(&moves).await.fingerprint;

    // Other departments may change freely.
    shop.plu(1, 2, "OTRO AJENO").await;
    assert_eq!(shop.plan(&moves).await.fingerprint, fingerprint);

    shop.plu(0, 2, "NUEVO").await;
    let before = shop.snapshot().await;
    let req = DepartmentMoveApplyRequest { moves, fingerprint };
    assert!(matches!(
        shop.app.apply_department_moves(req, None, "test").await,
        Err(AppError::Validation(_))
    ));
    assert_eq!(shop.snapshot().await, before);
}

#[tokio::test]
async fn a_failure_at_any_step_changes_nothing() {
    for (table, event) in [
        ("branch_plu_prices", "DELETE"),
        ("plus", "UPDATE OF delta_hash"),
        ("departments", "UPDATE OF did"),
        ("plu_moves", "INSERT"),
    ] {
        let shop = Shop::new().await;
        shop.department(0, "Productos").await;
        shop.department(5, "Lacteos").await;
        shop.department(7, "Pan").await;
        shop.plu(0, 1, "A1").await;
        shop.plu(5, 1, "B1").await;
        shop.plu(7, 1, "C1").await;
        shop.sells(&[key(0, 1), key(5, 1)]).await;
        shop.branch_price(key(5, 1), 50).await;
        sqlx::query(&format!(
            "CREATE TRIGGER boom BEFORE {event} ON {table} BEGIN SELECT RAISE(ABORT, 'boom'); END"
        ))
        .execute(shop.app.db.pool())
        .await
        .unwrap();

        let before = shop.snapshot().await;
        let moves = vec![
            merge(0, 5, &[(1, PluCollisionAction::ReplaceExisting)]),
            mv(7, 6),
        ];
        assert!(shop.apply(moves).await.is_err(), "{table}");
        assert_eq!(shop.snapshot().await, before, "{table}");
    }
}

/// On a file database, as in production, with the backup that allows going back.
#[tokio::test]
async fn the_backup_restores_catalog_and_keyboards() {
    let dir = std::env::temp_dir().join(format!("openscale_moves_{}", new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("live.db");
    let db = Database::connect(&openscale_storage::StorageConfig::new(&db_path))
        .await
        .unwrap();
    let shop = Shop::with_db(db).await;
    shop.department(0, "Productos").await;
    shop.plu(0, 1, "QUESO").await;
    let keyboard = |n: u32| KeyboardDesign {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXs,
        branch_id: None,
        menu_id: 1,
        name: format!("T{n}"),
        capability_id: "xs_9100_58key".to_string(),
        keyboard_type: 54,
        definition_json: r#"[{"operationId":316,"reference1":0}]"#.to_string(),
        raw_xml: None,
        source_scale_id: None,
        meta: SyncMetadata::new(shop.app.store_id),
    };
    let keyboards = KeyboardDesignRepository::new(shop.app.db.pool().clone());
    let backups = dir.join("backups");
    let without_keyboards = shop
        .app
        .create_database_backup(
            &backups,
            DatabaseBackupSelection::default(),
            BackupTrigger::Manual,
            None,
            "test",
        )
        .await
        .unwrap();
    keyboards.upsert(&keyboard(1)).await.unwrap();

    let moves = vec![mv(0, 5)];
    let fingerprint = shop.plan(&moves).await.fingerprint;
    let res = shop
        .app
        .apply_department_moves(
            DepartmentMoveApplyRequest { moves, fingerprint },
            Some(&backups),
            "test",
        )
        .await
        .unwrap();
    assert_eq!(shop.catalog().await, names(&[(5, 1, "QUESO")]));

    let catalog_only = DatabaseBackupSelection {
        catalog: true,
        scales_and_branches: false,
        operators: false,
        settings_and_profiles: false,
        history_and_reports: false,
    };
    let restore = |id: String| {
        let (app, selection) = (shop.app.clone(), catalog_only.clone());
        let (backups, db_path) = (backups.clone(), db_path.clone());
        async move {
            app.restore_database_backup(&backups, &db_path, &id, selection, false, "test")
                .await
                .unwrap()
        }
    };
    restore(res.backup_id.unwrap()).await;
    assert_eq!(shop.catalog().await, names(&[(0, 1, "QUESO")]));
    let moved: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM department_moves")
        .fetch_one(shop.app.db.pool())
        .await
        .unwrap();
    assert_eq!(moved, 0);
    let saved = keyboards.list(shop.app.store_id, None, None).await.unwrap();
    assert!(saved[0].definition_json.contains(r#""reference1":0"#));

    // A backup that has no keyboards does not wipe the current ones.
    restore(without_keyboards.manifest.id).await;
    let saved = keyboards.list(shop.app.store_id, None, None).await.unwrap();
    assert_eq!(saved.len(), 1);
    let _ = std::fs::remove_dir_all(&dir);
}
