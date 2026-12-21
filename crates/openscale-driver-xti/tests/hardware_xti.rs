//! Opt-in non-destructive (strictly read-only) integration tests against a physical Avery Berkel XTi scale.
//! Run with: `OPENSCALE_TEST_XTI_IP=192.168.10.115 cargo test -p openscale-driver-xti --test hardware_xti -- --include-ignored --nocapture --test-threads=1`

use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use openscale_domain::types::new_id;
use openscale_driver::{DriverError, ScaleDriver};
use openscale_driver_xti::{XtiDriver, XtiDriverConfig, discover_xti_scales};

fn is_missing_sqlite_table(err: &DriverError) -> bool {
    matches!(err, DriverError::Protocol { code: Some(8), message } if message.contains("no such table"))
}

#[tokio::test]
async fn live_xti_read_only_smoke_test() {
    let Ok(ip) = std::env::var("OPENSCALE_TEST_XTI_IP") else {
        return; // Skipped when no physical scale IP is configured
    };

    let mut driver = XtiDriver::new(XtiDriverConfig::new(&ip, new_id()));
    let info = driver
        .connect()
        .await
        .expect("connect to physical XTi scale");
    println!("Raw Banner XML:\n{}", driver.banner().unwrap().raw_xml);
    println!("Connected XTi: {info:?}");

    driver.ping().await.expect("ping XTi");
    let plus = driver.list_plus(None, None).await.expect("list XTi PLUs");
    println!("XTi PLU count: {}", plus.len());
    if let Some(first) = plus.first() {
        println!(
            "First PLU: DID={} PLU={} desc={:?} P1={} ean={:?}",
            first.key.did, first.key.plu, first.description, first.price_1.0, first.ean
        );
    }

    driver.disconnect().await.expect("disconnect XTi");
}
#[tokio::test]
#[ignore = "requires physical XTi scale reachable via OPENSCALE_TEST_XTI_IP"]
async fn live_xti_read_only_fase1_configs_test() {
    let ip = std::env::var("OPENSCALE_TEST_XTI_IP")
        .expect("set OPENSCALE_TEST_XTI_IP to run live XTi Fase 1 test");

    if let Ok(parsed_ip) = ip.parse::<IpAddr>() {
        let targets = [SocketAddr::new(parsed_ip, 23453)];
        let discovered = discover_xti_scales(Duration::from_secs(2), &targets)
            .await
            .expect("UDP 23453 unicast discovery");
        println!("UDP discovered ({}): {discovered:?}", discovered.len());
        if let Some(found) = discovered.iter().find(|s| s.ip_address == ip) {
            assert_eq!(found.ip_address, ip);
        }
    }

    let mut driver = XtiDriver::new(XtiDriverConfig::new(&ip, new_id()));
    let info = driver
        .connect()
        .await
        .expect("connect to physical XTi scale");
    println!("Connected XTi: {info:?}");

    let dt = driver.get_datetime().await.expect("DT:READONE");
    println!("Scale DateTime: {dt:?}");

    let asset = driver.read_asset_info().await.expect("ASSET:READONE");
    println!("Asset fields ({}): {:?}", asset.fields.len(), asset.fields);
    assert!(
        !asset.fields.is_empty(),
        "expected non-empty parsed ASSET fields"
    );

    let diag = driver.read_diagnostics().await.expect("DIAG:READONE");
    println!("DIAG fields ({}): {:?}", diag.fields.len(), diag.fields);

    let mach = driver.read_machine_params(None).await.expect("MACH:READ");
    println!(
        "MACH MID={:?} IPAD={:?} DESC={:?} ({} fields)",
        mach.machine_id(),
        mach.ip_address(),
        mach.description(),
        mach.fields.len()
    );
    assert!(
        mach.machine_id().is_some_and(|m| !m.is_empty()),
        "expected non-empty MACH MID"
    );

    let sys = driver.read_network_params().await.expect("SYS:READ");
    println!(
        "SYS schema={:?} country={:?} lang={:?} ({} fields)",
        sys.schema_version(),
        sys.country(),
        sys.language(),
        sys.fields.len()
    );

    let lpc = driver.list_local_printers().await.expect("LPC:READ");
    println!("LPC records: {}", lpc.len());

    let ptr = driver.list_printers().await.expect("PTR:READ");
    println!("PTR records: {}", ptr.len());

    driver.disconnect().await.expect("disconnect XTi");
}
#[tokio::test]
#[ignore = "requires physical XTi scale reachable via OPENSCALE_TEST_XTI_IP"]
async fn live_xti_read_only_fase2_catalogs_and_totals_test() {
    let ip = std::env::var("OPENSCALE_TEST_XTI_IP")
        .expect("set OPENSCALE_TEST_XTI_IP to run live XTi Fase 2 test");

    let mut driver = XtiDriver::new(XtiDriverConfig::new(&ip, new_id()));
    driver.connect().await.expect("connect XTi");

    println!(
        "DEPT: {}",
        driver.list_departments().await.expect("DEPT:READ").len()
    );
    println!(
        "CONT: {}",
        driver.list_tares().await.expect("CONT:READ").len()
    );
    println!(
        "TAX:  {}",
        driver.list_tax_rates().await.expect("TAX:READ").len()
    );
    println!(
        "MSG:  {}",
        driver.list_stored_texts().await.expect("MSG:READ").len()
    );
    println!(
        "BCODE:{}",
        driver
            .list_barcode_formats()
            .await
            .expect("BCODE:READ")
            .len()
    );

    let labels = driver.list_label_formats().await.expect("LFMT:READ");
    println!("LFMT: {}", labels.len());
    if let Some(first_label) = labels.first() {
        let single = driver
            .read_label_format(first_label.pfid)
            .await
            .expect("read_label_format fallback")
            .expect("label should exist");
        assert_eq!(single.pfid, first_label.pfid);
        println!("LFMT[0]: pfid={} name={:?}", single.pfid, single.name);
    }

    let keyboards = driver.list_keyboard_designs().await.expect("DKYB:READ");
    println!("DKYB: {}", keyboards.len());
    if let Some(first_kb) = keyboards.first() {
        let single = driver
            .read_keyboard_design(first_kb.menu_id)
            .await
            .expect("read_keyboard_design fallback")
            .expect("keyboard should exist");
        assert_eq!(single.menu_id, first_kb.menu_id);
        println!(
            "DKYB[0]: menu_id={} type={} name={:?}",
            single.menu_id, single.keyboard_type, single.name
        );
    }

    if let Some(media) = driver.read_media_asset(1).await.expect("MEDIA:READONE") {
        println!(
            "MEDIA[1]: name={:?} mime={} bytes={}",
            media.name,
            media.mime_type,
            media.data.len()
        );
    }

    println!(
        "OPR:  {}",
        driver.list_operators().await.expect("OPR:READ").len()
    );
    println!(
        "ORL:  {}",
        driver.list_operator_roles().await.expect("ORL:READ").len()
    );

    match driver.read_grand_totals(0).await {
        Ok(gtot) => println!("GTOT: {gtot:?}"),
        Err(err) if is_missing_sqlite_table(&err) => {
            println!("GTOT: not present on this firmware ({err})");
        }
        Err(err) => panic!("GTOT:READ failed unexpectedly: {err}"),
    }
    match driver.list_plu_totals(0).await {
        Ok(plutot) => println!("PLUTOT: {}", plutot.len()),
        Err(err) if is_missing_sqlite_table(&err) => {
            println!("PLUTOT: not present on this firmware ({err})");
        }
        Err(err) => panic!("PLUTOT:READ failed unexpectedly: {err}"),
    }
    driver.disconnect().await.expect("disconnect XTi");
}

/// Opt-in hardware probe to test whether a partial `PLU:WRITE` (sending only `DID`, `PLU`, `P1`,
/// `P2FS`) preserves untouched columns on a physical XTi scale or overwrites them with defaults.
///
/// Requires both `OPENSCALE_TEST_XTI_IP` and `OPENSCALE_TEST_XTI_ALLOW_WRITE_PLU=<did>:<plu>`.
/// Restores the full original raw record before disconnecting.
#[tokio::test]
#[ignore = "requires physical XTi scale and explicit OPENSCALE_TEST_XTI_ALLOW_WRITE_PLU=<did>:<plu>"]
async fn live_xti_partial_plu_write_check() {
    let ip = std::env::var("OPENSCALE_TEST_XTI_IP")
        .expect("set OPENSCALE_TEST_XTI_IP to run partial PLU:WRITE probe");
    let raw_key = std::env::var("OPENSCALE_TEST_XTI_ALLOW_WRITE_PLU")
        .expect("set OPENSCALE_TEST_XTI_ALLOW_WRITE_PLU=<did>:<plu>");
    let (did_s, plu_s) = raw_key
        .split_once(':')
        .expect("OPENSCALE_TEST_XTI_ALLOW_WRITE_PLU must be <did>:<plu>");
    let key = openscale_domain::PluKey::new(
        did_s.parse::<u32>().expect("valid DID"),
        plu_s.parse::<u64>().expect("valid PLU"),
    )
    .expect("valid PluKey");

    let mut driver = XtiDriver::new(XtiDriverConfig::new(&ip, new_id()));
    driver.connect().await.expect("connect XTi");

    let original = driver
        .read_plu_raw(key)
        .await
        .expect("PLU:READONE original")
        .expect("target PLU must exist on scale");

    let p1 = original.get("P1").cloned().unwrap_or_else(|| b"0".to_vec());
    let p2 = original
        .get("P2FS")
        .cloned()
        .unwrap_or_else(|| b"0".to_vec());
    let partial = vec![
        ("DID".to_string(), key.did.to_string().into_bytes()),
        ("PLU".to_string(), key.plu.to_string().into_bytes()),
        ("P1".to_string(), p1),
        ("P2FS".to_string(), p2),
    ];
    driver
        .write_plu_raw(&partial)
        .await
        .expect("partial PLU:WRITE");

    let after = driver
        .read_plu_raw(key)
        .await
        .expect("PLU:READONE after partial write")
        .expect("PLU still exists");

    let mut changed_fields = Vec::new();
    for (k, orig_v) in &original {
        let after_v = after.get(k);
        if after_v != Some(orig_v) {
            changed_fields.push((
                k.clone(),
                String::from_utf8_lossy(orig_v).into_owned(),
                after_v
                    .map(|v| String::from_utf8_lossy(v).into_owned())
                    .unwrap_or_else(|| "<missing>".to_string()),
            ));
        }
    }
    println!(
        "Partial PLU:WRITE changed {} fields: {:?}",
        changed_fields.len(),
        changed_fields
    );

    // Always restore original record cleanly.
    if !changed_fields.is_empty() {
        let restore: Vec<(String, Vec<u8>)> = original.into_iter().collect();
        driver
            .write_plu_raw(&restore)
            .await
            .expect("restore original PLU record");
    }

    driver.disconnect().await.expect("disconnect XTi");
}

#[tokio::test]
#[ignore = "requires physical XTi scale reachable on LAN"]
async fn live_xti_lan_discovery_test() {
    let found = discover_xti_scales(Duration::from_secs(2), &[])
        .await
        .expect("discover XTi scales on LAN");
    println!("XTi LAN discovery found ({}): {found:?}", found.len());
    if let Ok(expected_ip) = std::env::var("OPENSCALE_TEST_XTI_IP") {
        assert!(
            found.iter().any(|s| s.ip_address == expected_ip),
            "expected XTi scale at {expected_ip} in {found:?}"
        );
    }
}

/// Opt-in live CRUD test for creating, reading, editing, changing price, and deleting a disposable
/// PLU on a physical XTi scale.
///
/// Requires `OPENSCALE_TEST_XTI_IP` and `OPENSCALE_TEST_XTI_ALLOW_CRUD_PLU=<did>:<plu>`.
/// Refuses to run if `<did>:<plu>` already exists on the scale, and deletes it before finishing.
#[tokio::test]
#[ignore = "requires physical XTi scale and explicit OPENSCALE_TEST_XTI_ALLOW_CRUD_PLU=<did>:<plu>"]
async fn live_xti_plu_create_edit_price_delete_test() {
    let ip = std::env::var("OPENSCALE_TEST_XTI_IP")
        .expect("set OPENSCALE_TEST_XTI_IP to run live XTi PLU CRUD test");
    let raw_key = std::env::var("OPENSCALE_TEST_XTI_ALLOW_CRUD_PLU")
        .expect("set OPENSCALE_TEST_XTI_ALLOW_CRUD_PLU=<did>:<plu>");
    let (did_s, plu_s) = raw_key
        .split_once(':')
        .expect("OPENSCALE_TEST_XTI_ALLOW_CRUD_PLU must be <did>:<plu>");
    let key = openscale_domain::PluKey::new(
        did_s.parse::<u32>().expect("valid DID"),
        plu_s.parse::<u64>().expect("valid PLU"),
    )
    .expect("valid PluKey");

    let store_id = new_id();
    let mut driver = XtiDriver::new(XtiDriverConfig::new(ip, store_id));
    let info = driver.connect().await.expect("connect XTi");
    println!("Connected XTi for PLU CRUD test: {info:?}");

    assert!(
        driver
            .read_plu(key)
            .await
            .expect("check target PLU absent before test")
            .is_none(),
        "refusing to overwrite existing PLU {}:{} on physical XTi scale",
        key.did,
        key.plu
    );

    let mut plu = openscale_domain::Plu {
        id: new_id(),
        key,
        description: "TEST OPENSCALE XTI CREATE".to_string(),
        button_text: Some("Test XTi".to_string()),
        price_1: openscale_domain::MoneyCents(1250),
        price_2: openscale_domain::MoneyCents(1100),
        price_3: openscale_domain::MoneyCents(0),
        product_type: openscale_domain::ProductType::ByWeight,
        ean: Some("2000999000000".to_string()),
        sku: Some("TST-XTI-1".to_string()),
        group_id: 1,
        barcode_format_id: 1,
        label_format_id: 1,
        tare_id: None,
        tare_grams: Some(15),
        date_offset_1: 7,
        date_print_control_1: 1,
        date_offset_2: 0,
        date_print_control_2: 0,
        tax_rate_id_1: 0,
        tax_rate_id_2: 0,
        text_areas: vec!["Linea 1 prueba".to_string()],
        extended: Default::default(),
        delta_hash: String::new(),
        meta: openscale_domain::SyncMetadata::new(store_id),
    };

    // 1. Create
    driver.upsert_plu(&plu).await.expect("create PLU on XTi");
    let created = driver
        .read_plu(key)
        .await
        .expect("read created PLU")
        .expect("created PLU should exist");
    assert_eq!(created.description, "TEST OPENSCALE XTI CREATE");
    assert_eq!(created.price_1, openscale_domain::MoneyCents(1250));
    assert_eq!(created.price_2, openscale_domain::MoneyCents(1100));
    assert_eq!(created.tare_grams, Some(15));
    assert_eq!(created.text_areas, vec!["Linea 1 prueba".to_string()]);

    // 2. Edit
    plu.description = "TEST OPENSCALE XTI EDIT".to_string();
    plu.button_text = Some("Edit XTi".to_string());
    plu.price_1 = openscale_domain::MoneyCents(1990);
    plu.tare_grams = Some(30);
    plu.text_areas = vec!["Linea 1 editada".to_string(), "Linea 2".to_string()];
    driver.upsert_plu(&plu).await.expect("edit PLU on XTi");
    let edited = driver
        .read_plu(key)
        .await
        .expect("read edited PLU")
        .expect("edited PLU should exist");
    assert_eq!(edited.description, "TEST OPENSCALE XTI EDIT");
    assert_eq!(edited.button_text.as_deref(), Some("Edit XTi"));
    assert_eq!(edited.price_1, openscale_domain::MoneyCents(1990));
    assert_eq!(edited.tare_grams, Some(30));
    assert_eq!(
        edited.text_areas,
        vec!["Linea 1 editada".to_string(), "Linea 2".to_string()]
    );

    // 3. Price change (READONE + WRITE preserving untouched fields)
    driver
        .change_price(
            key,
            openscale_domain::MoneyCents(2450),
            Some(openscale_domain::MoneyCents(2200)),
            None,
        )
        .await
        .expect("change_price on XTi");
    let repriced = driver
        .read_plu(key)
        .await
        .expect("read repriced PLU")
        .expect("repriced PLU should exist");
    assert_eq!(repriced.price_1, openscale_domain::MoneyCents(2450));
    assert_eq!(repriced.price_2, openscale_domain::MoneyCents(2200));
    assert_eq!(repriced.description, "TEST OPENSCALE XTI EDIT");
    assert_eq!(repriced.tare_grams, Some(30));

    // 4. Cleanup
    driver.delete_plu(key).await.expect("delete test PLU");
    assert!(
        driver
            .read_plu(key)
            .await
            .expect("verify deleted PLU absent")
            .is_none()
    );
    driver.disconnect().await.expect("disconnect XTi");
}

/// Strictly read-only inspection of `DEPT:READ` and `DEPT:READONE` on a physical XTi scale.
#[tokio::test]
#[ignore = "requires physical XTi scale reachable via OPENSCALE_TEST_XTI_IP"]
async fn live_xti_read_only_departments_inspect_test() {
    let ip = std::env::var("OPENSCALE_TEST_XTI_IP")
        .expect("set OPENSCALE_TEST_XTI_IP to run live XTi DEPT inspection");

    let mut driver = XtiDriver::new(XtiDriverConfig::new(ip, new_id()));
    let info = driver.connect().await.expect("connect XTi");
    println!("Connected XTi for DEPT inspect: {info:?}");

    let raw_depts = driver.list_departments_raw().await.expect("DEPT:READ raw");
    println!("DEPT:READ raw count: {}", raw_depts.len());
    for (i, rec) in raw_depts.iter().enumerate() {
        let printable: Vec<(String, String)> = rec
            .iter()
            .map(|(k, v)| (k.clone(), String::from_utf8_lossy(v).into_owned()))
            .collect();
        println!("  DEPT[{i}]: {printable:?}");
    }

    let depts = driver.list_departments().await.expect("DEPT:READ parsed");
    println!("DEPT:READ parsed count: {}", depts.len());

    if let Some(first) = depts.first() {
        let single = driver
            .read_department(first.did)
            .await
            .expect("DEPT:READONE existing")
            .expect("existing DID should be returned by DEPT:READONE");
        assert_eq!(single.did, first.did);
        assert_eq!(single.name, first.name);
        println!(
            "DEPT:READONE existing DID={} ok: {:?}",
            single.did, single.name
        );
    }

    let missing_did = 999_998;
    if !depts.iter().any(|d| d.did == missing_did) {
        let missing = driver
            .read_department(missing_did)
            .await
            .expect("DEPT:READONE missing should return Ok(None)");
        assert!(
            missing.is_none(),
            "expected None for missing DID={missing_did}"
        );
        println!("DEPT:READONE missing DID={missing_did} returned Ok(None)");
    }

    driver.disconnect().await.expect("disconnect XTi");
}

/// Opt-in live CRUD test for creating, reading, updating, probing `MEID` preservation, and
/// deleting a disposable department on a physical XTi scale.
///
/// Requires `OPENSCALE_TEST_XTI_IP` and `OPENSCALE_TEST_XTI_ALLOW_CRUD_DEPT=<did>`.
/// Refuses to run if `<did>` already exists on the scale, and deletes it before finishing.
#[tokio::test]
#[ignore = "requires physical XTi scale and explicit OPENSCALE_TEST_XTI_ALLOW_CRUD_DEPT=<did>"]
async fn live_xti_department_crud_test() {
    let ip = std::env::var("OPENSCALE_TEST_XTI_IP")
        .expect("set OPENSCALE_TEST_XTI_IP to run live XTi DEPT CRUD test");
    let did: u32 = std::env::var("OPENSCALE_TEST_XTI_ALLOW_CRUD_DEPT")
        .expect("set OPENSCALE_TEST_XTI_ALLOW_CRUD_DEPT=<did>")
        .parse()
        .expect("valid DID (1..=999999)");

    let store_id = new_id();
    let mut driver = XtiDriver::new(XtiDriverConfig::new(ip, store_id));
    let info = driver.connect().await.expect("connect XTi");
    println!("Connected XTi for DEPT CRUD test: {info:?}");

    assert!(
        driver
            .read_department(did)
            .await
            .expect("check target DEPT absent before test")
            .is_none(),
        "refusing to overwrite existing DEPT DID={did} on physical XTi scale"
    );

    // 1. Create
    let mut dept = openscale_domain::Department {
        id: new_id(),
        did,
        name: "TEST OPENSCALE DEPT CREATE".to_string(),
        meta: openscale_domain::SyncMetadata::new(store_id),
    };
    driver
        .upsert_department(&dept)
        .await
        .expect("create DEPT on XTi");

    let created = driver
        .read_department(did)
        .await
        .expect("read created DEPT")
        .expect("created DEPT should exist");
    assert_eq!(created.did, did);
    assert_eq!(created.name, "TEST OPENSCALE DEPT CREATE");
    println!("1. Create OK: DID={} DESC={:?}", created.did, created.name);

    let listed = driver
        .list_departments()
        .await
        .expect("list DEPT after create");
    assert!(
        listed
            .iter()
            .any(|d| d.did == did && d.name == "TEST OPENSCALE DEPT CREATE"),
        "created DEPT DID={did} not found in DEPT:READ"
    );

    // 2. Update
    dept.name = "TEST OPENSCALE DEPT EDIT".to_string();
    driver
        .upsert_department(&dept)
        .await
        .expect("update DEPT on XTi");
    let edited = driver
        .read_department(did)
        .await
        .expect("read edited DEPT")
        .expect("edited DEPT should exist");
    assert_eq!(edited.did, did);
    assert_eq!(edited.name, "TEST OPENSCALE DEPT EDIT");
    println!("2. Update OK: DID={} DESC={:?}", edited.did, edited.name);

    // 3. Probe whether DEPT:WRITE without MEID preserves or clears an existing MEID
    let with_meid = vec![
        ("DID".to_string(), did.to_string().into_bytes()),
        ("DESC".to_string(), b"TEST OPENSCALE DEPT MEID".to_vec()),
        ("MEID".to_string(), b"1".to_vec()),
    ];
    driver
        .write_department_raw(&with_meid)
        .await
        .expect("DEPT:WRITE with MEID=1");
    let raw_with_meid = driver
        .read_department_raw(did)
        .await
        .expect("DEPT:READONE raw after MEID write")
        .expect("DEPT should exist");
    let meid_before = raw_with_meid
        .get("MEID")
        .map(|v| String::from_utf8_lossy(v).into_owned());
    println!("3a. Raw after MEID=1 write: MEID={meid_before:?}");

    dept.name = "TEST OPENSCALE DEPT AFTER MEID".to_string();
    driver
        .upsert_department(&dept)
        .await
        .expect("upsert DEPT without MEID");
    let raw_after_upsert = driver
        .read_department_raw(did)
        .await
        .expect("DEPT:READONE raw after upsert without MEID")
        .expect("DEPT should exist");
    let meid_after = raw_after_upsert
        .get("MEID")
        .map(|v| String::from_utf8_lossy(v).into_owned());
    println!("3b. Raw after upsert without MEID: MEID={meid_after:?}");
    assert_eq!(
        meid_after.as_deref(),
        Some("1"),
        "upsert_department must preserve existing MEID icon on XTi"
    );

    // 4. Delete
    driver
        .delete_department(did)
        .await
        .expect("delete test DEPT on XTi");
    let after_delete = driver
        .read_department(did)
        .await
        .expect("verify deleted DEPT absent via READONE");
    assert!(
        after_delete.is_none(),
        "expected DEPT DID={did} to be absent after DELETEONE, got {after_delete:?}"
    );
    let listed_after = driver
        .list_departments()
        .await
        .expect("list DEPT after delete");
    assert!(
        !listed_after.iter().any(|d| d.did == did),
        "deleted DEPT DID={did} still present in DEPT:READ"
    );
    println!("4. Delete OK: DID={did} absent from READONE and READ");

    driver.disconnect().await.expect("disconnect XTi");
}
