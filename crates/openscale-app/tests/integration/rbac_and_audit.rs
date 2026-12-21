use openscale_app::{AppError, ExecutionContext, OpenScaleApp, PriceChangeItem};
use openscale_domain::types::new_id;
use openscale_domain::{
    Department, DomainError, MoneyCents, Plu, PluKey, ProductType, Role, Scale, ScaleFamily,
    ScaleStatus, SyncMetadata,
};
use openscale_storage::{DEFAULT_LOCAL_STORE_ID, Database};

fn sample_plu(did: u32, plu_num: u64, price_cents: i64) -> Plu {
    let mut plu = Plu {
        id: new_id(),
        key: PluKey { did, plu: plu_num },
        description: format!("Producto {plu_num}"),
        button_text: None,
        price_1: MoneyCents(price_cents),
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
    plu.delta_hash = plu.compute_delta_hash();
    plu
}

fn sample_scale(name: &str, ip: &str) -> Scale {
    Scale {
        id: new_id(),
        branch_id: None,
        department_id: None,
        group_id: None,
        name: name.to_string(),
        family: ScaleFamily::AveryBerkelXs,
        model: Some("XS200".to_string()),
        ip_address: ip.to_string(),
        data_port: 3001,
        service_port: Some(28822),
        serial_number: None,
        protocol_version: None,
        mac_address: None,
        firmware_version: None,
        status: ScaleStatus::Offline,
        last_seen_at: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    }
}

#[tokio::test]
async fn rbac_enforces_role_permissions_and_records_actor_audit_trail() {
    let db = Database::connect_in_memory().await.expect("in-memory db");
    let local_app = OpenScaleApp::new(db);

    // 1. Default SingleUserLocal desktop mode allows mutations and attributes them to "local-desktop".
    let initial_plu = sample_plu(1, 100, 500);
    local_app
        .upsert_plu(initial_plu.clone())
        .await
        .expect("local desktop can upsert PLU");

    let logs = local_app
        .list_audit_logs(10)
        .await
        .expect("local desktop can read audit logs");
    assert_eq!(logs.len(), 1);
    assert_eq!(logs[0].action, "upsert_plu");
    assert_eq!(logs[0].actor_name, "local-desktop");
    assert_eq!(logs[0].actor_id, None);
    assert_eq!(logs[0].target_id.as_deref(), Some("1:100"));

    // 2. Viewer in Authenticated mode can read, but cannot mutate catalog, scales, or hardware.
    let viewer_id = new_id();
    let viewer_app = local_app.with_context(ExecutionContext::authenticated(
        Role::Viewer,
        Some(viewer_id),
        "ana.viewer",
    ));
    assert_eq!(
        viewer_app
            .list_plus()
            .await
            .expect("viewer list_plus")
            .len(),
        1
    );
    assert!(viewer_app.list_scales().await.is_ok());
    assert!(viewer_app.list_audit_logs(10).await.is_ok());

    assert!(matches!(
        viewer_app.upsert_plu(sample_plu(1, 101, 600)).await,
        Err(AppError::Domain(DomainError::PermissionDenied { .. }))
    ));
    assert!(matches!(
        viewer_app
            .upsert_scale(sample_scale("S1", "10.0.0.1"))
            .await,
        Err(AppError::Domain(DomainError::PermissionDenied { .. }))
    ));
    assert!(matches!(
        viewer_app.set_app_setting("theme", "\"dark\"").await,
        Err(AppError::Domain(DomainError::PermissionDenied { .. }))
    ));
    assert!(matches!(
        viewer_app
            .reboot_scale(ScaleFamily::AveryBerkelXs, "10.0.0.1", None, "warm".into())
            .await,
        Err(AppError::Domain(DomainError::PermissionDenied { .. }))
    ));

    // 3. Operator can edit PLUs and change prices (with audit attribution), but cannot manage scales or reboot.
    let operator_id = new_id();
    let operator_app = local_app.with_context(ExecutionContext::authenticated(
        Role::Operator,
        Some(operator_id),
        "luis.operator",
    ));
    operator_app
        .apply_price_changes(
            vec![PriceChangeItem {
                key: PluKey { did: 1, plu: 100 },
                price_1: MoneyCents(750),
                price_2: None,
                price_3: None,
            }],
            vec![],
            false,
            None,
        )
        .await
        .expect("operator can change prices");

    assert!(matches!(
        operator_app
            .upsert_scale(sample_scale("S1", "10.0.0.1"))
            .await,
        Err(AppError::Domain(DomainError::PermissionDenied { .. }))
    ));
    assert!(matches!(
        operator_app
            .reboot_scale(ScaleFamily::AveryBerkelXs, "10.0.0.1", None, "warm".into())
            .await,
        Err(AppError::Domain(DomainError::PermissionDenied { .. }))
    ));

    // 4. Admin can manage scales and master tables, but cannot access Technician hardware tools.
    let admin_id = new_id();
    let admin_app = local_app.with_context(ExecutionContext::authenticated(
        Role::Admin,
        Some(admin_id),
        "maria.admin",
    ));
    admin_app
        .upsert_scale(sample_scale("Carnicería 1", "192.168.1.50"))
        .await
        .expect("admin can upsert scale");
    admin_app
        .upsert_department(Department {
            id: new_id(),
            did: 1,
            name: "Carnicería".to_string(),
            media_id: None,
            meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
        })
        .await
        .expect("admin can upsert department");

    assert!(matches!(
        admin_app.service_read_weight("192.168.1.50", None).await,
        Err(AppError::Domain(DomainError::PermissionDenied { .. }))
    ));
    assert!(matches!(
        admin_app
            .reboot_scale(
                ScaleFamily::AveryBerkelXs,
                "192.168.1.50",
                None,
                "warm".into()
            )
            .await,
        Err(AppError::Domain(DomainError::PermissionDenied { .. }))
    ));

    // 5. Technician can change settings, but cannot edit PLUs or manage scales.
    let tech_id = new_id();
    let tech_app = local_app.with_context(ExecutionContext::authenticated(
        Role::Technician,
        Some(tech_id),
        "carlos.tech",
    ));
    tech_app
        .set_app_setting("service.port", "28822")
        .await
        .expect("technician can update settings");

    assert!(matches!(
        tech_app.upsert_plu(sample_plu(1, 102, 900)).await,
        Err(AppError::Domain(DomainError::PermissionDenied { .. }))
    ));
    assert!(matches!(
        tech_app.upsert_scale(sample_scale("S2", "10.0.0.2")).await,
        Err(AppError::Domain(DomainError::PermissionDenied { .. }))
    ));

    // Verify full audit log contains all 5 mutations with exact actor attribution.
    let all_logs = local_app
        .list_audit_logs(20)
        .await
        .expect("list all audit logs");
    assert_eq!(all_logs.len(), 5);

    let find_action = |action: &str| all_logs.iter().find(|entry| entry.action == action);

    let price_entry = find_action("price_change").expect("price_change audited");
    assert_eq!(price_entry.actor_id, Some(operator_id));
    assert_eq!(price_entry.actor_name, "luis.operator");

    let scale_entry = find_action("upsert_scale").expect("upsert_scale audited");
    assert_eq!(scale_entry.actor_id, Some(admin_id));
    assert_eq!(scale_entry.actor_name, "maria.admin");

    let dept_entry = find_action("upsert_department").expect("upsert_department audited");
    assert_eq!(dept_entry.actor_id, Some(admin_id));
    assert_eq!(dept_entry.actor_name, "maria.admin");

    let setting_entry = find_action("set_app_setting").expect("set_app_setting audited");
    assert_eq!(setting_entry.actor_id, Some(tech_id));
    assert_eq!(setting_entry.actor_name, "carlos.tech");
}
