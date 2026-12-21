//! Opt-in non-destructive integration tests against a physical Avery Berkel XS scale.
//! Run with: `OPENSCALE_TEST_XS_IP=192.168.9.113 cargo test -p openscale-driver-xs --test hardware_xs -- --nocapture`

use openscale_domain::types::new_id;
use openscale_driver::ScaleDriver;
use openscale_driver_xs::{XsDriver, XsDriverConfig};

#[tokio::test]
async fn live_xs_read_only_smoke_test() {
    let Ok(ip) = std::env::var("OPENSCALE_TEST_XS_IP") else {
        return; // Skipped when no physical scale IP is configured
    };

    let mut driver = XsDriver::new(XsDriverConfig::new(ip, new_id()));
    let info = driver
        .connect()
        .await
        .expect("connect to physical XS scale");
    println!("Connected XS: {info:?}");

    driver.ping().await.expect("ping XS");
    let dt = driver.get_datetime().await.expect("read XS datetime");
    println!("XS DateTime: {dt:?}");

    let count = driver.count_plus().await.expect("O(log N) count_plus");
    println!("XS PLU count: {count}");

    driver.disconnect().await.expect("disconnect XS");
}

#[tokio::test]
async fn live_xs_service_port_weight_and_lcd_test() {
    let Ok(ip) = std::env::var("OPENSCALE_TEST_XS_IP") else {
        return;
    };

    let mut client =
        openscale_driver_xs::XsServiceClient::connect(&ip, None, std::time::Duration::from_secs(5))
            .await
            .expect("connect XsServicePort 28822");

    let weight = client.read_weight().await.expect("read_weight CMD 14");
    println!("XS Live Weight: {weight:?}");

    let lcd = client
        .read_display_bitmap()
        .await
        .expect("read_display_bitmap CMD 56");
    println!(
        "XS LCD Frame: {}x{}, {} bytes (first 16: {:02X?})",
        lcd.width,
        lcd.height,
        lcd.bitmap.len(),
        &lcd.bitmap[..lcd.bitmap.len().min(16)]
    );
}

#[tokio::test]
#[ignore = "requires physical XS scale reachable on LAN"]
async fn live_xs_lan_discovery_test() {
    let found = openscale_driver_xs::discover_xs_scales(std::time::Duration::from_secs(2), &[])
        .await
        .expect("discover XS scales on LAN");
    println!("XS LAN discovery found ({}): {found:?}", found.len());
    if let Ok(expected_ip) = std::env::var("OPENSCALE_TEST_XS_IP") {
        assert!(
            found.iter().any(|s| s.ip_address == expected_ip),
            "expected XS scale at {expected_ip} in {found:?}"
        );
    }
}

/// Opt-in live CRUD test for creating, reading, editing, and deleting (clearing) a
/// department slot (`0..=99`) on a physical Avery Berkel XS scale.
///
/// Requires `OPENSCALE_TEST_XS_IP` and `OPENSCALE_TEST_XS_ALLOW_CRUD_DEPT=<did>`.
/// Saves the original department name (if any) and restores it before disconnecting.
#[tokio::test]
#[ignore = "requires physical XS scale and explicit OPENSCALE_TEST_XS_ALLOW_CRUD_DEPT=<did>"]
async fn live_xs_department_crud_test() {
    let ip = std::env::var("OPENSCALE_TEST_XS_IP")
        .expect("set OPENSCALE_TEST_XS_IP to run live XS DEPT CRUD test");
    let did: u32 = std::env::var("OPENSCALE_TEST_XS_ALLOW_CRUD_DEPT")
        .expect("set OPENSCALE_TEST_XS_ALLOW_CRUD_DEPT=<did>")
        .parse()
        .expect("valid XS DID (0..=99)");

    let store_id = new_id();
    let mut driver = XsDriver::new(XsDriverConfig::new(ip, store_id));
    let info = driver.connect().await.expect("connect XS");
    println!("Connected XS for DEPT CRUD test: {info:?}");

    let original = driver
        .read_department(did)
        .await
        .expect("read original XS DEPT before test");
    println!("Original XS DEPT DID={did}: {original:?}");

    // 1. Create / write
    let mut dept = openscale_domain::Department {
        id: new_id(),
        did,
        name: "TEST XS CREATE".to_string(),
        media_id: None,
        meta: openscale_domain::SyncMetadata::new(store_id),
    };
    driver
        .upsert_department(&dept)
        .await
        .expect("create DEPT on XS");
    let created = driver
        .read_department(did)
        .await
        .expect("read created XS DEPT")
        .expect("created XS DEPT should exist");
    assert_eq!(created.name, "TEST XS CREATE");
    println!("1. Create OK: DID={did} name={:?}", created.name);

    // 2. Update
    dept.name = "TEST XS EDIT".to_string();
    driver
        .upsert_department(&dept)
        .await
        .expect("edit DEPT on XS");
    let edited = driver
        .read_department(did)
        .await
        .expect("read edited XS DEPT")
        .expect("edited XS DEPT should exist");
    assert_eq!(edited.name, "TEST XS EDIT");
    println!("2. Update OK: DID={did} name={:?}", edited.name);

    // 3. Delete (CMD 39 ACTION='U' [DID, 0x00] per mos.dll MosDeptNameMcash1::Format)
    driver
        .delete_department(did)
        .await
        .expect("delete DEPT on XS");
    let after_delete = driver
        .read_department(did)
        .await
        .expect("read deleted XS DEPT");
    println!("3. After delete_department: {after_delete:?}");
    let cleared = after_delete
        .as_ref()
        .is_none_or(|d| d.name.trim().is_empty());

    // 4. Restore original name if it was non-empty (always run even before asserting cleared)
    if let Some(orig) = original
        && !orig.name.trim().is_empty()
    {
        driver
            .upsert_department(&orig)
            .await
            .expect("restore original XS DEPT");
        let restored = driver
            .read_department(did)
            .await
            .expect("verify restored XS DEPT")
            .expect("restored XS DEPT should exist");
        assert_eq!(restored.name, orig.name);
        println!(
            "4. Restored original XS DEPT DID={did}: {:?}",
            restored.name
        );
    }

    assert!(
        cleared,
        "expected empty slot after XS delete_department, got {after_delete:?}"
    );

    driver.disconnect().await.expect("disconnect XS");
}
