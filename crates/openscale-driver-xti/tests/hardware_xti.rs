//! Opt-in non-destructive integration tests against a physical Avery Berkel XTi scale.
//! Run with: `OPENSCALE_TEST_XTI_IP=192.168.9.120 cargo test -p openscale-driver-xti --test hardware_xti -- --nocapture`

use openscale_domain::types::new_id;
use openscale_driver::ScaleDriver;
use openscale_driver_xti::{XtiDriver, XtiDriverConfig};

#[tokio::test]
async fn live_xti_read_only_smoke_test() {
    let Ok(ip) = std::env::var("OPENSCALE_TEST_XTI_IP") else {
        return; // Skipped when no physical scale IP is configured
    };

    let mut driver = XtiDriver::new(XtiDriverConfig::new(ip, new_id()));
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

    let mut driver = XtiDriver::new(XtiDriverConfig::new(ip, new_id()));
    let info = driver
        .connect()
        .await
        .expect("connect to physical XTi scale");
    println!("Connected XTi: {info:?}");

    let dt = driver.get_datetime().await.expect("DT:READONE");
    println!("Scale DateTime: {dt:?}");

    let asset = driver.read_asset_info().await.expect("ASSET:READONE");
    println!("Asset fields ({}): {:?}", asset.fields.len(), asset.fields);

    let mach = driver.read_machine_params(None).await.expect("MACH:READ");
    println!(
        "MACH MID={:?} DESC={:?} ({} fields)",
        mach.machine_id(),
        mach.description(),
        mach.fields.len()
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

    let mut driver = XtiDriver::new(XtiDriverConfig::new(ip, new_id()));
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
        "BCODE:{}",
        driver
            .list_barcode_formats()
            .await
            .expect("BCODE:READ")
            .len()
    );
    println!(
        "LFMT: {}",
        driver.list_label_formats().await.expect("LFMT:READ").len()
    );
    println!(
        "OPR:  {}",
        driver.list_operators().await.expect("OPR:READ").len()
    );
    println!(
        "ORL:  {}",
        driver.list_operator_roles().await.expect("ORL:READ").len()
    );
    println!(
        "GTOT: {:?}",
        driver.read_grand_totals(0).await.expect("GTOT:READ")
    );
    println!(
        "PLUTOT: {}",
        driver.list_plu_totals(0).await.expect("PLUTOT:READ").len()
    );

    driver.disconnect().await.expect("disconnect XTi");
}
