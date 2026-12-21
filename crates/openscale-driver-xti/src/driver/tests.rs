use std::collections::BTreeMap;

use openscale_domain::types::new_id;
use openscale_domain::{
    BarcodeFormat, Department, KeyboardDeployPayload, LabelFormat, MoneyCents, Plu, PluKey,
    ProductType, ScaleFamily, ScaleOperatorRecord, StoredText, SyncMetadata, Tare, TaxRate,
};
use openscale_driver::{ScaleDateTime, ScaleDriver};
use tokio::io::AsyncWriteExt;
use tokio::net::{TcpListener, TcpStream};

use super::{XtiDriver, XtiDriverConfig};
use crate::protocol::{encode_bytes, encode_map, read_bytes, read_map};
use crate::{XtiDateTimeOptions, XtiRebootType};

type FieldPairs = Vec<(String, Vec<u8>)>;

async fn send_response(socket: &mut TcpStream, status: &str, records: &[FieldPairs]) {
    let mut out = Vec::new();
    let meta = vec![("STATUS".to_string(), status.as_bytes().to_vec())];
    encode_map(&mut out, &meta);
    out.extend_from_slice(&(records.len() as u64).to_le_bytes());
    for rec in records {
        encode_map(&mut out, rec);
    }
    socket.write_all(&out).await.unwrap();
}

async fn spawn_mock_xti_server() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();

    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();

        // Send Banner XML immediately upon accept
        let banner = r#"<Banner>
            <Field name="ScaleType">XT</Field>
            <Field name="ModelNumber">XTi400</Field>
            <Field name="SerialNumber">12345678</Field>
            <Field name="ScaleVersion">5.3.0.0</Field>
            <Field name="Schema Number">5300</Field>
            <Field name="MACAddress">00:11:22:33:44:55</Field>
            <Field name="Authenticate">No</Field>
        </Banner>"#;
        let mut banner_buf = Vec::new();
        encode_bytes(&mut banner_buf, banner.as_bytes());
        socket.write_all(&banner_buf).await.unwrap();

        let mut store: BTreeMap<(u32, u64), FieldPairs> = BTreeMap::new();
        let mut dkyb_store: BTreeMap<u32, (String, String)> = BTreeMap::new();
        let mut current_dt = "2026-12-06T23:30:00.000-0600".to_string();
        let mut mach_store: BTreeMap<String, String> = BTreeMap::from([
            ("MID".to_string(), "12345678".to_string()),
            ("DESC".to_string(), "XTi Carniceria".to_string()),
            ("IPAD".to_string(), "127.0.0.1".to_string()),
            ("CAP".to_string(), "8".to_string()),
            ("DESCC".to_string(), "XTI-HOST".to_string()),
            ("BIDLD".to_string(), "1".to_string()),
            ("PTM".to_string(), "0".to_string()),
        ]);
        let mut sys_store: BTreeMap<String, String> = BTreeMap::from([
            ("DB.SCHEMA.VERSION".to_string(), "5.1.0.0".to_string()),
            ("XM.REGIONAL.COUNTRY".to_string(), "Mexico".to_string()),
            ("XM.GENERAL.BLEEP_BEHIND_ZERO".to_string(), "0".to_string()),
            ("XM.GENERAL.SPEAKER_VOLUME".to_string(), "5".to_string()),
        ]);
        let mut lpc_store: BTreeMap<u32, BTreeMap<String, String>> = BTreeMap::from([(
            1,
            BTreeMap::from([
                ("PID".to_string(), "1".to_string()),
                ("LDT".to_string(), "1".to_string()),
                ("LTYCSM".to_string(), "0".to_string()),
            ]),
        )]);
        let mut dept_store: BTreeMap<u32, FieldPairs> = BTreeMap::new();
        let mut cont_store: BTreeMap<u16, FieldPairs> = BTreeMap::new();
        let mut tax_store: BTreeMap<u8, FieldPairs> = BTreeMap::new();
        let mut msg_store: BTreeMap<(u16, u32), FieldPairs> = BTreeMap::new();
        let mut bcode_store: BTreeMap<u16, FieldPairs> = BTreeMap::new();
        let mut lfmt_store: BTreeMap<u16, FieldPairs> = BTreeMap::new();
        let mut opr_store: BTreeMap<u8, FieldPairs> = BTreeMap::new();

        while let Ok(meta) = read_map(&mut socket).await {
            let inner_bytes = read_bytes(&mut socket).await.unwrap();
            let mut cursor = std::io::Cursor::new(inner_bytes);
            let payload = read_map(&mut cursor).await.unwrap();

            let table = String::from_utf8_lossy(meta.get("TABLE_ID").unwrap()).into_owned();
            let action = String::from_utf8_lossy(meta.get("ACTION_ID").unwrap()).into_owned();

            match (table.as_str(), action.as_str()) {
                ("PING", "READ") => send_response(&mut socket, "0", &[]).await,
                ("PLU", "WRITE") => {
                    let did: u32 = String::from_utf8_lossy(payload.get("DID").unwrap())
                        .parse()
                        .unwrap();
                    let plu: u64 = String::from_utf8_lossy(payload.get("PLU").unwrap())
                        .parse()
                        .unwrap();
                    store.insert((did, plu), payload.into_iter().collect());
                    send_response(&mut socket, "0", &[]).await;
                }
                ("PLU", "READONE") => {
                    let plu: u64 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    let did: u32 = String::from_utf8_lossy(payload.get("F2").unwrap())
                        .parse()
                        .unwrap();
                    if let Some(rec) = store.get(&(did, plu)) {
                        send_response(&mut socket, "0", std::slice::from_ref(rec)).await;
                    } else {
                        send_response(&mut socket, "0", &[]).await;
                    }
                }
                ("PLU", "READ") => {
                    let all: Vec<FieldPairs> = store.values().cloned().collect();
                    send_response(&mut socket, "0", &all).await;
                }
                ("PLU", "DELETEONE") => {
                    let plu: u64 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    let did: u32 = String::from_utf8_lossy(payload.get("F2").unwrap())
                        .parse()
                        .unwrap();
                    store.remove(&(did, plu));
                    send_response(&mut socket, "0", &[]).await;
                }
                ("DKYB", "WRITE") => {
                    let kid: u32 = String::from_utf8_lossy(payload.get("KID").unwrap())
                        .parse()
                        .unwrap();
                    let xml = String::from_utf8_lossy(payload.get("CLOB").unwrap()).into_owned();
                    let file =
                        String::from_utf8_lossy(payload.get("CLOBFILE").unwrap()).into_owned();
                    dkyb_store.insert(kid, (xml, file));
                    send_response(&mut socket, "0", &[]).await;
                }
                ("DKYB", "READ") => {
                    let recs: Vec<FieldPairs> = dkyb_store
                        .iter()
                        .map(|(kid, (xml, file))| {
                            vec![
                                ("KID".to_string(), kid.to_string().into_bytes()),
                                ("CLOB".to_string(), xml.as_bytes().to_vec()),
                                ("CLOBFILE".to_string(), file.as_bytes().to_vec()),
                            ]
                        })
                        .collect();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("DKYB", "READONE") => {
                    let kid: u32 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    if let Some((xml, file)) = dkyb_store.get(&kid) {
                        let rec = vec![
                            ("KID".to_string(), kid.to_string().into_bytes()),
                            ("CLOB".to_string(), xml.as_bytes().to_vec()),
                            ("CLOBFILE".to_string(), file.as_bytes().to_vec()),
                        ];
                        send_response(&mut socket, "0", &[rec]).await;
                    } else {
                        send_response(&mut socket, "0", &[]).await;
                    }
                }
                ("DT", "READONE") => {
                    let rec = vec![("DT".to_string(), current_dt.clone().into_bytes())];
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("DT", "WRITE") => {
                    assert!(payload.contains_key("TSRC"));
                    assert!(payload.contains_key("TZOFF"));
                    current_dt = String::from_utf8_lossy(payload.get("DT").unwrap()).into_owned();
                    send_response(&mut socket, "0", &[]).await;
                }
                ("REB", "WRITE") => {
                    assert!(payload.contains_key("RT"));
                    send_response(&mut socket, "0", &[]).await;
                }
                ("ASSET", "READONE") => {
                    let xml = r#"<Asset><Field name="Board">XTi-Rev2</Field><Field name="Printer">Thermal-2in</Field></Asset>"#;
                    let rec = vec![("CLOB".to_string(), xml.as_bytes().to_vec())];
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("DIAG", "READONE") => {
                    let rec = vec![("STATUS_OK".to_string(), b"1".to_vec())];
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("MACH", "READ") => {
                    let rec: FieldPairs = mach_store
                        .iter()
                        .map(|(k, v)| (k.clone(), v.as_bytes().to_vec()))
                        .collect();
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("MACH", "READONE") => {
                    let f1 = String::from_utf8_lossy(payload.get("F1").unwrap());
                    if mach_store.get("MID").map(String::as_str) == Some(f1.as_ref()) {
                        let rec: FieldPairs = mach_store
                            .iter()
                            .map(|(k, v)| (k.clone(), v.as_bytes().to_vec()))
                            .collect();
                        send_response(&mut socket, "0", &[rec]).await;
                    } else {
                        send_response(&mut socket, "0", &[]).await;
                    }
                }
                ("MACH", "WRITE") => {
                    // Wire-RO metrological fields MUST NOT be sent in MACH:WRITE
                    assert!(!payload.contains_key("CAP"));
                    assert!(!payload.contains_key("DESCC"));
                    assert!(payload.contains_key("MID"));
                    for (k, v) in payload {
                        mach_store.insert(k, String::from_utf8_lossy(&v).into_owned());
                    }
                    send_response(&mut socket, "0", &[]).await;
                }
                ("SYS", "READ") => {
                    let rec: FieldPairs = sys_store
                        .iter()
                        .map(|(k, v)| (k.clone(), v.as_bytes().to_vec()))
                        .collect();
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("SYS", "WRITE") => {
                    // Wire-RO DB.SCHEMA.VERSION MUST NOT be sent in SYS:WRITE
                    assert!(!payload.contains_key("DB.SCHEMA.VERSION"));
                    for (k, v) in payload {
                        sys_store.insert(k, String::from_utf8_lossy(&v).into_owned());
                    }
                    send_response(&mut socket, "0", &[]).await;
                }
                ("LPC", "READ") => {
                    let recs: Vec<FieldPairs> = lpc_store
                        .values()
                        .map(|m| {
                            m.iter()
                                .map(|(k, v)| (k.clone(), v.as_bytes().to_vec()))
                                .collect()
                        })
                        .collect();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("LPC", "READONE") => {
                    let pid: u32 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    if let Some(m) = lpc_store.get(&pid) {
                        let rec: FieldPairs = m
                            .iter()
                            .map(|(k, v)| (k.clone(), v.as_bytes().to_vec()))
                            .collect();
                        send_response(&mut socket, "0", &[rec]).await;
                    } else {
                        send_response(&mut socket, "0", &[]).await;
                    }
                }
                ("LPC", "WRITE") => {
                    let pid: u32 = String::from_utf8_lossy(payload.get("PID").unwrap())
                        .parse()
                        .unwrap();
                    let map: BTreeMap<String, String> = payload
                        .into_iter()
                        .map(|(k, v)| (k, String::from_utf8_lossy(&v).into_owned()))
                        .collect();
                    lpc_store.insert(pid, map);
                    send_response(&mut socket, "0", &[]).await;
                }
                ("PTR", "READ") => {
                    let rec = vec![
                        ("PID".to_string(), b"1".to_vec()),
                        ("PD".to_string(), b"Local Thermal Printer".to_vec()),
                    ];
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("DEPT", "WRITE") => {
                    let did: u32 = String::from_utf8_lossy(payload.get("DID").unwrap())
                        .parse()
                        .unwrap();
                    dept_store.insert(did, payload.into_iter().collect());
                    send_response(&mut socket, "0", &[]).await;
                }
                ("DEPT", "READONE") => {
                    let did: u32 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    if let Some(rec) = dept_store.get(&did).cloned() {
                        send_response(&mut socket, "0", &[rec]).await;
                    } else {
                        send_response(&mut socket, "6", &[]).await;
                    }
                }
                ("DEPT", "DELETEONE") => {
                    let did: u32 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    dept_store.remove(&did);
                    send_response(&mut socket, "0", &[]).await;
                }
                ("DEPT", "READ") => {
                    let recs: Vec<FieldPairs> = dept_store.values().cloned().collect();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("CONT", "WRITE") => {
                    let cid: u16 = String::from_utf8_lossy(payload.get("CID").unwrap())
                        .parse()
                        .unwrap();
                    cont_store.insert(cid, payload.into_iter().collect());
                    send_response(&mut socket, "0", &[]).await;
                }
                ("CONT", "READONE") => {
                    let cid: u16 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    let recs = cont_store
                        .get(&cid)
                        .cloned()
                        .into_iter()
                        .collect::<Vec<_>>();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("CONT", "READ") => {
                    let recs: Vec<FieldPairs> = cont_store.values().cloned().collect();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("TAX", "WRITE") => {
                    let txid: u8 = String::from_utf8_lossy(payload.get("TXID").unwrap())
                        .parse()
                        .unwrap();
                    tax_store.insert(txid, payload.into_iter().collect());
                    send_response(&mut socket, "0", &[]).await;
                }
                ("TAX", "READONE") => {
                    let txid: u8 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    let recs = tax_store
                        .get(&txid)
                        .cloned()
                        .into_iter()
                        .collect::<Vec<_>>();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("TAX", "READ") => {
                    let recs: Vec<FieldPairs> = tax_store.values().cloned().collect();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("MSG", "WRITE") => {
                    let sttid: u16 = String::from_utf8_lossy(payload.get("STTID").unwrap())
                        .parse()
                        .unwrap();
                    let strid: u32 = String::from_utf8_lossy(payload.get("STRID").unwrap())
                        .parse()
                        .unwrap();
                    msg_store.insert((sttid, strid), payload.into_iter().collect());
                    send_response(&mut socket, "0", &[]).await;
                }
                ("MSG", "READONE") => {
                    let sttid: u16 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    let strid: u32 = String::from_utf8_lossy(payload.get("F2").unwrap())
                        .parse()
                        .unwrap();
                    let recs = msg_store
                        .get(&(sttid, strid))
                        .cloned()
                        .into_iter()
                        .collect::<Vec<_>>();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("MSG", "READ") => {
                    let recs: Vec<FieldPairs> = msg_store.values().cloned().collect();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("BCODE", "WRITE") => {
                    let bid: u16 = String::from_utf8_lossy(payload.get("BID").unwrap())
                        .parse()
                        .unwrap();
                    bcode_store.insert(bid, payload.into_iter().collect());
                    send_response(&mut socket, "0", &[]).await;
                }
                ("BCODE", "READONE") => {
                    let bid: u16 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    let recs = bcode_store
                        .get(&bid)
                        .cloned()
                        .into_iter()
                        .collect::<Vec<_>>();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("BCODE", "READ") => {
                    let recs: Vec<FieldPairs> = bcode_store.values().cloned().collect();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("LFMT", "WRITE") => {
                    let pfid: u16 = String::from_utf8_lossy(payload.get("PFID").unwrap())
                        .parse()
                        .unwrap();
                    lfmt_store.insert(pfid, payload.into_iter().collect());
                    send_response(&mut socket, "0", &[]).await;
                }
                ("LFMT", "READONE") => {
                    let pfid: u16 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    let recs = lfmt_store
                        .get(&pfid)
                        .cloned()
                        .into_iter()
                        .collect::<Vec<_>>();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("LFMT", "READ") => {
                    let recs: Vec<FieldPairs> = lfmt_store.values().cloned().collect();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("MEDIA", "READONE") | ("MEDIA", "READ") => {
                    let rec = vec![
                        ("MEID".to_string(), b"7".to_vec()),
                        ("DESC".to_string(), b"Logo Tienda".to_vec()),
                        ("MFE".to_string(), b"png".to_vec()),
                        ("BLOB".to_string(), vec![0x89, b'P', b'N', b'G']),
                    ];
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("OPR", "WRITE") => {
                    let opid: u8 = String::from_utf8_lossy(payload.get("OPID").unwrap())
                        .parse()
                        .unwrap();
                    opr_store.insert(opid, payload.into_iter().collect());
                    send_response(&mut socket, "0", &[]).await;
                }
                ("OPR", "READONE") => {
                    let opid: u8 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    let recs = opr_store
                        .get(&opid)
                        .cloned()
                        .into_iter()
                        .collect::<Vec<_>>();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("OPR", "READ") => {
                    let recs: Vec<FieldPairs> = opr_store.values().cloned().collect();
                    send_response(&mut socket, "0", &recs).await;
                }
                ("ORL", "READ") => {
                    let recs = vec![
                        vec![
                            ("ORID".to_string(), b"1".to_vec()),
                            ("DESC".to_string(), b"std operator".to_vec()),
                        ],
                        vec![
                            ("ORID".to_string(), b"2".to_vec()),
                            ("DESC".to_string(), b"Manager".to_vec()),
                        ],
                    ];
                    send_response(&mut socket, "0", &recs).await;
                }
                ("GTOT", "READ") => {
                    let rec = vec![
                        ("CAG".to_string(), b"15000".to_vec()),
                        ("PPAG".to_string(), b"5000".to_vec()),
                        ("TCG".to_string(), b"10".to_vec()),
                        ("SAG".to_string(), b"20000".to_vec()),
                    ];
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("DTOT", "READ") => {
                    let rec = vec![
                        ("DID".to_string(), b"1".to_vec()),
                        ("CAG".to_string(), b"15000".to_vec()),
                        ("PPAG".to_string(), b"5000".to_vec()),
                        ("TCG".to_string(), b"10".to_vec()),
                    ];
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("LGTOT", "READ") => {
                    let rec = vec![
                        ("LGID".to_string(), b"2".to_vec()),
                        ("CAG".to_string(), b"4000".to_vec()),
                        ("PPAG".to_string(), b"1000".to_vec()),
                        ("TCG".to_string(), b"3".to_vec()),
                    ];
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("OTOT", "READ") => {
                    let rec = vec![
                        ("OPID".to_string(), b"1".to_vec()),
                        ("CAG".to_string(), b"9000".to_vec()),
                        ("PPAG".to_string(), b"0".to_vec()),
                        ("TCG".to_string(), b"6".to_vec()),
                    ];
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("MCTOT", "READ") => {
                    let rec = vec![
                        ("CAG".to_string(), b"15000".to_vec()),
                        ("PPAG".to_string(), b"5000".to_vec()),
                        ("TCG".to_string(), b"10".to_vec()),
                        ("SAG".to_string(), b"20000".to_vec()),
                    ];
                    send_response(&mut socket, "0", &[rec]).await;
                }
                ("PLUTOT", "READ") => {
                    let rec = vec![
                        ("DID".to_string(), b"1".to_vec()),
                        ("PLU".to_string(), b"100".to_vec()),
                        ("CAGX".to_string(), b"4500".to_vec()),
                        ("CWIGX".to_string(), b"1000".to_vec()),
                        ("PPAGX".to_string(), b"0".to_vec()),
                        ("PPWIGX".to_string(), b"0".to_vec()),
                        ("TCGX".to_string(), b"2".to_vec()),
                    ];
                    send_response(&mut socket, "0", &[rec]).await;
                }
                _ => send_response(&mut socket, "1", &[]).await,
            }
        }
    });

    port
}

#[tokio::test]
async fn xti_driver_full_lifecycle_against_mock_tcp() {
    let port = spawn_mock_xti_server().await;
    let store_id = new_id();
    let mut cfg = XtiDriverConfig::new("127.0.0.1", store_id);
    cfg.port = port;

    let mut driver = XtiDriver::new(cfg);
    let info = driver.connect().await.unwrap();
    assert_eq!(info.model, "XTi400");
    assert_eq!(info.serial_number.as_deref(), Some("12345678"));
    assert!(!info.requires_auth);

    driver.ping().await.unwrap();

    let key = PluKey::new(1, 100).unwrap();
    let plu = Plu {
        id: new_id(),
        key,
        description: "POLLO FRESCO".to_string(),
        button_text: Some("Pollo".to_string()),
        price_1: MoneyCents(4500),
        price_2: MoneyCents(4200),
        price_3: MoneyCents(0),
        product_type: ProductType::ByWeight,
        ean: Some("2000100000000".to_string()),
        sku: Some("SKU-100".to_string()),
        group_id: 1,
        barcode_format_id: 1,
        label_format_id: 1,
        tare_id: None,
        tare_grams: Some(20),
        date_offset_1: 5,
        date_print_control_1: 1,
        date_offset_2: 0,
        date_print_control_2: 0,
        tax_rate_id_1: 0,
        tax_rate_id_2: 0,
        text_areas: vec!["Fresco".to_string()],
        extended: Default::default(),
        delta_hash: String::new(),
        meta: SyncMetadata::new(store_id),
    };

    driver.upsert_plu(&plu).await.unwrap();
    assert_eq!(driver.count_plus().await.unwrap(), 1);

    // Safe change_price uses READONE + WRITE, preserving button_text & tare_grams
    driver
        .change_price(key, MoneyCents(4900), Some(MoneyCents(4600)), None)
        .await
        .unwrap();
    let updated = driver.read_plu(key).await.unwrap().unwrap();
    assert_eq!(updated.price_1, MoneyCents(4900));
    assert_eq!(updated.price_2, MoneyCents(4600));
    assert_eq!(updated.button_text.as_deref(), Some("Pollo"));
    assert_eq!(updated.tare_grams, Some(20));

    let kb_payload = KeyboardDeployPayload {
        design_id: "d1".to_string(),
        design_name: "Test".to_string(),
        menu_id: 2,
        keyboard_type: 60,
        xml: r#"<menu id="2" capability="XM Series_XX_5200_Main Screen.xml" type="60" name="Carniceria XTi" pages="1"><keyboard reference="2" name="Carniceria XTi" unassigned="false"/></menu>"#.to_string(),
        keys: vec![
            openscale_domain::KeyboardKeyProgram {
                keyboard_id: 2,
                keyboard_type: 60,
                key_position: 1,
                operation_id: 300,
                xs_scale_code: None,
                reference1: 1,
                reference2: 100,
                active: true,
            },
            openscale_domain::KeyboardKeyProgram {
                keyboard_id: 2,
                keyboard_type: 60,
                key_position: 2,
                operation_id: 300,
                xs_scale_code: None,
                reference1: 1,
                reference2: 101,
                active: true,
            },
        ],
    };
    assert_eq!(driver.upload_keyboard_design(&kb_payload).await.unwrap(), 2);

    let listed_kbs = driver.list_keyboard_designs().await.unwrap();
    assert_eq!(listed_kbs.len(), 1);
    assert_eq!(listed_kbs[0].menu_id, 2);
    assert_eq!(listed_kbs[0].name, "Carniceria XTi");
    assert_eq!(listed_kbs[0].keyboard_type, 60);
    assert_eq!(
        listed_kbs[0].raw_xml.as_deref(),
        Some(kb_payload.xml.as_str())
    );

    let single_kb = driver.read_keyboard_design(2).await.unwrap().unwrap();
    assert_eq!(single_kb.name, "Carniceria XTi");
    assert!(driver.read_keyboard_design(99).await.unwrap().is_none());

    driver.delete_plu(key).await.unwrap();
    assert!(driver.read_plu(key).await.unwrap().is_none());
    driver.disconnect().await.unwrap();
}

#[tokio::test]
async fn xti_driver_fase1_control_and_configs_against_mock_tcp() {
    let port = spawn_mock_xti_server().await;
    let store_id = new_id();
    let mut cfg = XtiDriverConfig::new("127.0.0.1", store_id);
    cfg.port = port;

    let mut driver = XtiDriver::new(cfg);
    driver.connect().await.unwrap();

    // 1. DateTime (DT:READONE / DT:WRITE)
    let dt = driver.get_datetime().await.unwrap();
    assert_eq!(dt.year, 2026);
    assert_eq!(dt.month, 12);
    assert_eq!(dt.hour, 23);

    let new_dt = ScaleDateTime {
        year: 2026,
        month: 12,
        day: 7,
        hour: 8,
        minute: 15,
        second: 30,
    };
    driver
        .set_datetime_with_options(
            new_dt,
            XtiDateTimeOptions {
                time_source_control: 0,
                tz_offset_hours: -6,
            },
        )
        .await
        .unwrap();
    assert_eq!(driver.get_datetime().await.unwrap(), new_dt);

    // 2. Asset, Diagnostics & Reboot
    let asset = driver.read_asset_info().await.unwrap();
    assert_eq!(
        asset.fields.get("Board").map(String::as_str),
        Some("XTi-Rev2")
    );
    let diag = driver.read_diagnostics().await.unwrap();
    assert_eq!(diag.fields.get("STATUS_OK").map(String::as_str), Some("1"));
    driver.reboot(XtiRebootType::Warm).await.unwrap();

    // 3. MACH Read-Modify-Write (RO fields skipped, wire-RO stripped)
    let mach = driver.read_machine_params(None).await.unwrap();
    assert_eq!(mach.machine_id(), Some("12345678"));
    assert_eq!(mach.get("CAP"), Some("8"));

    let mut mach_patch = BTreeMap::new();
    mach_patch.insert("DESC".to_string(), "XTi Salchichoneria".to_string());
    mach_patch.insert("BIDLD".to_string(), "5".to_string());
    mach_patch.insert("CAP".to_string(), "99".to_string()); // RO -> ignored
    mach_patch.insert("MID".to_string(), "BAD".to_string()); // PK -> ignored

    let updated_mach = driver
        .write_machine_params(None, &mach_patch)
        .await
        .unwrap();
    assert_eq!(updated_mach.description(), Some("XTi Salchichoneria"));
    assert_eq!(updated_mach.default_barcode_format_id(), Some(5));
    assert_eq!(updated_mach.machine_id(), Some("12345678"));
    assert_eq!(updated_mach.get("CAP"), Some("8"));

    // Verify persisted on server via MACH:READONE
    let re_read_mach = driver.read_machine_params(Some("12345678")).await.unwrap();
    assert_eq!(re_read_mach.description(), Some("XTi Salchichoneria"));
    assert_eq!(re_read_mach.default_barcode_format_id(), Some(5));

    // 4. SYS Read-Modify-Write (DB.SCHEMA.VERSION skipped & stripped on wire)
    let sys = driver.read_network_params().await.unwrap();
    assert_eq!(sys.schema_version(), Some("5.1.0.0"));
    assert_eq!(sys.bleep_behind_zero(), Some(false));

    let mut sys_patch = BTreeMap::new();
    sys_patch.insert("DB.SCHEMA.VERSION".to_string(), "0.0.0.0".to_string()); // RO
    sys_patch.insert("XM.GENERAL.BLEEP_BEHIND_ZERO".to_string(), "1".to_string());
    sys_patch.insert("XM.GENERAL.SPEAKER_VOLUME".to_string(), "8".to_string());

    let updated_sys = driver.write_network_params(&sys_patch).await.unwrap();
    assert_eq!(updated_sys.schema_version(), Some("5.1.0.0"));
    assert_eq!(updated_sys.bleep_behind_zero(), Some(true));
    assert_eq!(updated_sys.speaker_volume(), Some(8));

    // 5. LPC & PTR
    let printers = driver.list_printers().await.unwrap();
    assert_eq!(printers.len(), 1);
    assert_eq!(printers[0].description(), Some("Local Thermal Printer"));

    let lpc_list = driver.list_local_printers().await.unwrap();
    assert_eq!(lpc_list.len(), 1);
    assert_eq!(lpc_list[0].label_type_continuous(), Some(false));

    let mut lpc_patch = BTreeMap::new();
    lpc_patch.insert("LTYCSM".to_string(), "1".to_string());
    let updated_lpc = driver.write_local_printer(1, &lpc_patch).await.unwrap();
    assert_eq!(updated_lpc.label_type_continuous(), Some(true));
    assert_eq!(updated_lpc.label_detect(), Some(true));

    driver.disconnect().await.unwrap();
}

#[tokio::test]
async fn configuration_read_as_json_can_be_written_back() {
    let port = spawn_mock_xti_server().await;
    let mut cfg = XtiDriverConfig::new("127.0.0.1", new_id());
    cfg.port = port;
    let mut driver = XtiDriver::new(cfg);
    driver.connect().await.unwrap();

    let machine = driver.read_machine_config_json(None).await.unwrap();
    let network = driver.read_network_config_json().await.unwrap();
    let printers = driver.list_local_printers_json().await.unwrap();

    // Flat patches, as sent by the settings screens, change every record.
    let patch = serde_json::json!({ "BIDLD": "7" });
    driver.write_machine_config_json(None, patch).await.unwrap();
    let patch = serde_json::json!({ "XM.GENERAL.SPEAKER_VOLUME": "3" });
    driver.write_network_config_json(patch).await.unwrap();
    let patch = serde_json::json!({ "LTYCSM": "1" });
    driver.write_local_printer_json(1, patch).await.unwrap();
    assert_ne!(
        driver.read_machine_config_json(None).await.unwrap(),
        machine
    );
    let mut changed = driver.read_network_config_json().await.unwrap();
    assert_ne!(changed, network);
    assert_ne!(driver.list_local_printers_json().await.unwrap(), printers);

    driver
        .write_machine_config_json(None, machine.clone())
        .await
        .unwrap();
    driver
        .write_network_config_json(network.clone())
        .await
        .unwrap();
    driver
        .write_local_printer_json(1, printers[0].clone())
        .await
        .unwrap();

    assert_eq!(
        driver.read_machine_config_json(None).await.unwrap(),
        machine
    );
    changed = driver.read_network_config_json().await.unwrap();
    for (field, value) in network["fields"].as_object().unwrap() {
        assert_eq!(&changed["fields"][field], value, "{field}");
    }
    assert_eq!(driver.list_local_printers_json().await.unwrap(), printers);

    let invalid = serde_json::json!({ "fields": { "BIDLD": 7 } });
    let err = driver
        .write_machine_config_json(None, invalid)
        .await
        .unwrap_err();
    assert!(err.to_string().contains("machine params"), "{err}");
}

#[tokio::test]
async fn xti_driver_fase2_master_tables_operators_and_sales_against_mock_tcp() {
    use crate::master_tables::{XtiBarcodeDefinition, XtiLabelDefinition};

    let port = spawn_mock_xti_server().await;
    let store_id = new_id();
    let mut cfg = XtiDriverConfig::new("127.0.0.1", store_id);
    cfg.port = port;

    let mut driver = XtiDriver::new(cfg);
    driver.connect().await.unwrap();

    // 1. DEPT (create, read, update with/without MEID, delete)
    let mut dept = Department {
        id: new_id(),
        did: 1,
        name: "Carniceria".to_string(),
        media_id: Some("42".to_string()),
        meta: SyncMetadata::new(store_id),
    };
    driver.upsert_department(&dept).await.unwrap();
    let read_dept = driver.read_department(1).await.unwrap().unwrap();
    assert_eq!(read_dept.name, "Carniceria");
    assert_eq!(read_dept.media_id.as_deref(), Some("42"));
    assert_eq!(driver.list_departments().await.unwrap().len(), 1);

    // Update DESC while preserving MEID, then explicitly clear MEID to None.
    dept.name = "Carniceria Premium".to_string();
    driver.upsert_department(&dept).await.unwrap();
    let raw_dept = driver.read_department_raw(1).await.unwrap().unwrap();
    assert_eq!(raw_dept.get("DESC").unwrap(), b"Carniceria Premium");
    assert_eq!(raw_dept.get("MEID").unwrap(), b"42");

    dept.media_id = None;
    driver.upsert_department(&dept).await.unwrap();
    assert_eq!(
        driver.read_department(1).await.unwrap().unwrap().media_id,
        None
    );

    // Delete disposable department and verify READONE returns None (STATUS=6).
    let temp_dept = Department {
        id: new_id(),
        did: 55,
        name: "Temporal".to_string(),
        media_id: None,
        meta: SyncMetadata::new(store_id),
    };
    driver.upsert_department(&temp_dept).await.unwrap();
    assert!(driver.read_department(55).await.unwrap().is_some());
    driver.delete_department(55).await.unwrap();
    assert!(driver.read_department(55).await.unwrap().is_none());
    assert!(driver.delete_department(0).await.is_err());

    // Records without a usable DID are skipped; they must not hide the valid ones.
    for did in ["0", "1000000"] {
        let fields = vec![
            ("DID".to_string(), did.as_bytes().to_vec()),
            ("DESC".to_string(), b"Invalido".to_vec()),
        ];
        driver
            .send_instruction("DEPT", "WRITE", &fields)
            .await
            .unwrap();
    }
    let listed = driver.list_departments().await.unwrap();
    assert_eq!(listed.iter().map(|d| d.did).collect::<Vec<_>>(), [1]);

    // 2. CONT (Tares)
    let tare = Tare {
        id: new_id(),
        cid: 2,
        name: "Charola Mediana".to_string(),
        weight_grams: 15,
        meta: SyncMetadata::new(store_id),
    };
    driver.upsert_tare(&tare).await.unwrap();
    let read_tare = driver.read_tare(2).await.unwrap().unwrap();
    assert_eq!(read_tare.weight_grams, 15);
    assert_eq!(driver.list_tares().await.unwrap().len(), 1);

    // 3. TAX
    let tax = TaxRate {
        id: new_id(),
        tax_id: 1,
        name: "IVA 16%".to_string(),
        rate_basis_points: 1600,
        meta: SyncMetadata::new(store_id),
    };
    driver.upsert_tax_rate(&tax).await.unwrap();
    assert_eq!(
        driver
            .read_tax_rate(1)
            .await
            .unwrap()
            .unwrap()
            .rate_basis_points,
        1600
    );
    assert_eq!(driver.list_tax_rates().await.unwrap().len(), 1);

    // 4. MSG (table=0 maps to STTID=1)
    let msg = StoredText {
        id: new_id(),
        category_id: 1,
        text_id: 10,
        title: "Aviso".to_string(),
        content: "Conservar en refrigeracion".to_string(),
        meta: SyncMetadata::new(store_id),
    };
    driver.upsert_stored_text(&msg, 0).await.unwrap();
    let read_msg = driver.read_stored_text(10, 0).await.unwrap().unwrap();
    assert_eq!(read_msg.content, "Conservar en refrigeracion");
    assert_eq!(driver.list_stored_texts().await.unwrap().len(), 1);

    // 5. BCODE + set_default_barcode_format (updates MACH.BIDLD)
    let bcode_def = XtiBarcodeDefinition::new(
        2,
        1,
        "02%%+.PLU_EAN!X2,4!T4!AR,4,0%%%%+.TRNLN_TP!T5!AR,5,0!FB!PV%%",
    );
    let bcode = BarcodeFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXti,
        bid: 3,
        name: "EAN13 Precio".to_string(),
        definition_json: serde_json::to_string(&bcode_def).unwrap(),
        meta: SyncMetadata::new(store_id),
    };
    driver.upsert_barcode_format(&bcode).await.unwrap();
    assert_eq!(
        driver.read_barcode_format(3).await.unwrap().unwrap().name,
        "EAN13 Precio"
    );
    assert_eq!(driver.list_barcode_formats().await.unwrap().len(), 1);
    driver.set_default_barcode_format(3).await.unwrap();
    assert_eq!(
        driver
            .read_machine_params(None)
            .await
            .unwrap()
            .default_barcode_format_id(),
        Some(3)
    );

    // 6. LFMT (XML CLOB)
    let lfmt_def = XtiLabelDefinition::new(
        40,
        0,
        0,
        r#"<SCALE_LABEL name="Etiqueta XTi"><STATIONERY><ROLL_WIDTH>4800</ROLL_WIDTH><LABEL_HEIGHT>4000</LABEL_HEIGHT></STATIONERY></SCALE_LABEL>"#,
    );
    let lfmt = LabelFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXti,
        pfid: 40,
        name: "Etiqueta XTi".to_string(),
        width_tenths_mm: 480,
        height_tenths_mm: 400,
        definition_json: serde_json::to_string(&lfmt_def).unwrap(),
        raw_binary: None,
        raw_xml: Some(lfmt_def.xml.clone()),
        meta: SyncMetadata::new(store_id),
    };
    driver.upsert_label_format(&lfmt).await.unwrap();
    let read_lfmt = driver.read_label_format(40).await.unwrap().unwrap();
    assert_eq!(read_lfmt.name, "Etiqueta XTi");
    assert_eq!(driver.list_label_formats().await.unwrap().len(), 1);

    // 7. MEDIA
    let media = driver.read_media_asset(7).await.unwrap().unwrap();
    assert_eq!(media.mime_type, "image/png");
    assert_eq!(media.data, vec![0x89, b'P', b'N', b'G']);
    let all_media = driver.list_media_assets().await.unwrap();
    assert_eq!(all_media.len(), 1);
    assert_eq!(all_media[0].media_id, 7);
    assert_eq!(all_media[0].name, "Logo Tienda");

    // 8. OPR + ORL
    let op = ScaleOperatorRecord {
        operator_id: 1,
        scale_name: "Carlos".to_string(),
        pin: "1234".to_string(),
        security_level: 1,
        training_mode: false,
        logged_on: true,
    };
    driver.upsert_operator(&op).await.unwrap();
    assert_eq!(driver.read_operator(1).await.unwrap().unwrap(), op);
    assert_eq!(driver.list_operators().await.unwrap().len(), 1);
    let roles = driver.list_operator_roles().await.unwrap();
    assert_eq!(roles.len(), 2);
    assert_eq!(roles[1].description, "Manager");

    // 9. Sales & Totals
    let gtot = driver.read_grand_totals(0).await.unwrap().unwrap();
    assert_eq!(gtot.gross_total, MoneyCents(20000));
    assert_eq!(driver.list_dept_totals(0).await.unwrap().len(), 1);
    let lgtot = driver.read_group_totals(0, 2).await.unwrap().unwrap();
    assert_eq!(lgtot.counter_sales, MoneyCents(4000));
    let otot = driver.read_operator_totals(0, 1).await.unwrap().unwrap();
    assert_eq!(otot.transactions, 6);
    let mctot = driver.read_mach_totals(0).await.unwrap().unwrap();
    assert_eq!(mctot.gross_total, MoneyCents(20000));
    let plutots = driver.list_plu_totals(0).await.unwrap();
    assert_eq!(plutots.len(), 1);
    assert_eq!(plutots[0].key, PluKey::new(1, 100).unwrap());

    driver.disconnect().await.unwrap();
}

#[test]
fn xti_read_timeout_widens_for_bulk_tables() {
    let driver = XtiDriver::new(XtiDriverConfig::new("127.0.0.1", new_id()));
    assert_eq!(
        driver.read_timeout_for("DT", "READONE"),
        std::time::Duration::from_secs(5)
    );
    assert_eq!(
        driver.read_timeout_for("DEPT", "READ"),
        std::time::Duration::from_secs(30)
    );
    assert_eq!(
        driver.read_timeout_for("PLU", "READ"),
        std::time::Duration::from_secs(90)
    );
    assert_eq!(
        driver.read_timeout_for("MEDIA", "READ"),
        std::time::Duration::from_secs(90)
    );
}

#[tokio::test]
async fn xti_driver_falls_back_to_read_when_lfmt_and_dkyb_readone_return_status_5() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();

    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let banner = r#"<Response>
            <Field name="Model">XTi</Field>
            <Field name="ModelNumber">200</Field>
            <Field name="SerialNumber">23290161</Field>
            <Field name="ScaleVersion">5.1.4.270</Field>
            <Field name="Schema Number">5.1.0.0</Field>
            <Field name="Authenticate">0</Field>
        </Response>"#;
        let mut banner_buf = Vec::new();
        encode_bytes(&mut banner_buf, banner.as_bytes());
        socket.write_all(&banner_buf).await.unwrap();

        while let Ok(meta) = read_map(&mut socket).await {
            let inner_bytes = read_bytes(&mut socket).await.unwrap();
            let mut cursor = std::io::Cursor::new(inner_bytes);
            let _payload = read_map(&mut cursor).await.unwrap();
            let table = String::from_utf8_lossy(meta.get("TABLE_ID").unwrap()).into_owned();
            let action = String::from_utf8_lossy(meta.get("ACTION_ID").unwrap()).into_owned();

            match (table.as_str(), action.as_str()) {
                ("LFMT", "READONE") | ("DKYB", "READONE") => {
                    send_response(&mut socket, "5", &[]).await;
                }
                ("LFMT", "READ") => {
                    let xml = r#"<SCALE_LABEL name="Basic Nutri Label" label_id="40"><STATIONERY><ROLL_WIDTH>4800</ROLL_WIDTH><LABEL_HEIGHT>4000</LABEL_HEIGHT></STATIONERY></SCALE_LABEL>"#;
                    send_response(
                        &mut socket,
                        "0",
                        &[vec![("CLOB".to_string(), xml.as_bytes().to_vec())]],
                    )
                    .await;
                }
                ("DKYB", "READ") => {
                    let xml = r#"<menu name="Product" id="1" type="60" pages="0"></menu>"#;
                    send_response(
                        &mut socket,
                        "0",
                        &[vec![("CLOB".to_string(), xml.as_bytes().to_vec())]],
                    )
                    .await;
                }
                _ => send_response(&mut socket, "1", &[]).await,
            }
        }
    });

    let mut cfg = XtiDriverConfig::new("127.0.0.1", new_id());
    cfg.port = port;
    let mut driver = XtiDriver::new(cfg);
    driver.connect().await.unwrap();

    let label = driver.read_label_format(40).await.unwrap().unwrap();
    assert_eq!(label.pfid, 40);
    assert_eq!(label.name, "Basic Nutri Label");
    assert!(driver.read_label_format(99).await.unwrap().is_none());

    let kb = driver.read_keyboard_design(1).await.unwrap().unwrap();
    assert_eq!(kb.menu_id, 1);
    assert_eq!(kb.name, "Product");
    assert_eq!(kb.keyboard_type, 60);
    assert!(driver.read_keyboard_design(99).await.unwrap().is_none());

    driver.disconnect().await.unwrap();
}

#[tokio::test]
async fn xti_driver_matches_mach_row_by_banner_mac_and_handles_empty_diag() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();

    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let banner = r#"<Response>
            <Field name="Model">XTi</Field>
            <Field name="ModelNumber">200</Field>
            <Field name="SerialNumber">23290161</Field>
            <Field name="MACAddress">00:10:F3:6C:82:72</Field>
            <Field name="WirelessIPAddress">192.168.10.115</Field>
            <Field name="Authenticate">0</Field>
        </Response>"#;
        let mut banner_buf = Vec::new();
        encode_bytes(&mut banner_buf, banner.as_bytes());
        socket.write_all(&banner_buf).await.unwrap();

        while let Ok(meta) = read_map(&mut socket).await {
            let inner_bytes = read_bytes(&mut socket).await.unwrap();
            let mut cursor = std::io::Cursor::new(inner_bytes);
            let _payload = read_map(&mut cursor).await.unwrap();
            let table = String::from_utf8_lossy(meta.get("TABLE_ID").unwrap()).into_owned();
            let action = String::from_utf8_lossy(meta.get("ACTION_ID").unwrap()).into_owned();

            match (table.as_str(), action.as_str()) {
                ("MACH", "READ") => {
                    let empty_row = vec![
                        ("MID".to_string(), Vec::new()),
                        ("IPAD".to_string(), Vec::new()),
                    ];
                    let real_row = vec![
                        ("MID".to_string(), b"00:10:F3:6C:82:72".to_vec()),
                        ("IPAD".to_string(), b"192.168.0.1".to_vec()),
                        ("BIDLD".to_string(), b"1".to_vec()),
                    ];
                    send_response(&mut socket, "0", &[empty_row, real_row]).await;
                }
                ("DIAG", "READONE") => send_response(&mut socket, "0", &[]).await,
                _ => send_response(&mut socket, "1", &[]).await,
            }
        }
    });

    let mut cfg = XtiDriverConfig::new("127.0.0.1", new_id());
    cfg.port = port;
    let mut driver = XtiDriver::new(cfg);
    driver.connect().await.unwrap();

    let mach = driver.read_machine_params(None).await.unwrap();
    assert_eq!(mach.machine_id(), Some("00:10:F3:6C:82:72"));
    assert_eq!(mach.ip_address(), Some("192.168.0.1"));

    let diag = driver.read_diagnostics().await.unwrap();
    assert!(diag.fields.is_empty());

    driver.disconnect().await.unwrap();
}

#[tokio::test]
async fn xti_driver_treats_status_6_on_readone_as_not_found_without_hiding_write_errors() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();

    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let banner = r#"<Response>
            <Field name="Model">XTi</Field>
            <Field name="ModelNumber">200</Field>
            <Field name="SerialNumber">23280318</Field>
            <Field name="ScaleVersion">5.1.4.270</Field>
            <Field name="Schema Number">5.1.0.0</Field>
            <Field name="Authenticate">0</Field>
        </Response>"#;
        let mut banner_buf = Vec::new();
        encode_bytes(&mut banner_buf, banner.as_bytes());
        socket.write_all(&banner_buf).await.unwrap();

        let not_found_msg = b"Message='', ErrNo=0, Result=1001 *location*/driverbase.cpp[3518]:CheckAndThrowException";
        while let Ok(meta) = read_map(&mut socket).await {
            let inner_bytes = read_bytes(&mut socket).await.unwrap();
            let mut cursor = std::io::Cursor::new(inner_bytes);
            let _payload = read_map(&mut cursor).await.unwrap();
            let table = String::from_utf8_lossy(meta.get("TABLE_ID").unwrap()).into_owned();
            let action = String::from_utf8_lossy(meta.get("ACTION_ID").unwrap()).into_owned();

            let mut buf = Vec::new();
            let resp_meta = match (table.as_str(), action.as_str()) {
                (_, "READONE") | ("PLU", "WRITE") => vec![
                    ("STATUS".to_string(), b"6".to_vec()),
                    ("MESSAGE".to_string(), not_found_msg.to_vec()),
                ],
                _ => vec![("STATUS".to_string(), b"1".to_vec())],
            };
            encode_map(&mut buf, &resp_meta);
            buf.extend_from_slice(&0u64.to_le_bytes());
            socket.write_all(&buf).await.unwrap();
            socket.flush().await.unwrap();
        }
    });

    let store_id = new_id();
    let mut cfg = XtiDriverConfig::new("127.0.0.1", store_id);
    cfg.port = port;
    let mut driver = XtiDriver::new(cfg);
    driver.connect().await.unwrap();

    let key = PluKey::new(2, 4649).unwrap();
    assert!(driver.read_plu(key).await.unwrap().is_none());
    assert!(driver.read_plu_raw(key).await.unwrap().is_none());
    assert!(matches!(
        driver.change_price(key, MoneyCents(1000), None, None).await,
        Err(openscale_driver::DriverError::NotFound)
    ));
    assert!(driver.read_department(2).await.unwrap().is_none());
    assert!(driver.read_tare(1).await.unwrap().is_none());
    assert!(driver.read_tax_rate(1).await.unwrap().is_none());
    assert!(driver.read_stored_text(1, 1).await.unwrap().is_none());
    assert!(driver.read_barcode_format(1).await.unwrap().is_none());
    assert!(driver.read_media_asset(1).await.unwrap().is_none());
    assert!(driver.read_operator(1).await.unwrap().is_none());
    assert!(driver.read_local_printer(1).await.unwrap().is_none());

    // STATUS=6 on WRITE must still surface as a protocol error.
    let plu = Plu {
        id: new_id(),
        key,
        description: "TEST".to_string(),
        button_text: None,
        price_1: MoneyCents(100),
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
        meta: SyncMetadata::new(store_id),
    };
    assert!(matches!(
        driver.upsert_plu(&plu).await,
        Err(openscale_driver::DriverError::Protocol { code: Some(6), .. })
    ));

    driver.disconnect().await.unwrap();
}

#[tokio::test]
async fn xti_driver_create_edit_clear_and_clamps_ft_for_schema_51() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();

    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let banner = r#"<Response>
            <Field name="Model">XTi</Field>
            <Field name="ModelNumber">200</Field>
            <Field name="SerialNumber">23280318</Field>
            <Field name="ScaleVersion">5.1.4.270</Field>
            <Field name="Schema Number">5.1.0.0</Field>
            <Field name="Authenticate">0</Field>
        </Response>"#;
        let mut banner_buf = Vec::new();
        encode_bytes(&mut banner_buf, banner.as_bytes());
        socket.write_all(&banner_buf).await.unwrap();

        let mut store: BTreeMap<(u32, u64), FieldPairs> = BTreeMap::new();
        while let Ok(meta) = read_map(&mut socket).await {
            let inner_bytes = read_bytes(&mut socket).await.unwrap();
            let mut cursor = std::io::Cursor::new(inner_bytes);
            let payload = read_map(&mut cursor).await.unwrap();
            let table = String::from_utf8_lossy(meta.get("TABLE_ID").unwrap()).into_owned();
            let action = String::from_utf8_lossy(meta.get("ACTION_ID").unwrap()).into_owned();
            match (table.as_str(), action.as_str()) {
                ("PLU", "WRITE") => {
                    // XMP5.1.0.0.DRI allows FT in 0..=2 only.
                    let ft: u8 = String::from_utf8_lossy(payload.get("FT").unwrap())
                        .parse()
                        .unwrap();
                    assert!(ft <= 2, "XTi 5.1 received out-of-range FT={ft}");
                    let did: u32 = String::from_utf8_lossy(payload.get("DID").unwrap())
                        .parse()
                        .unwrap();
                    let plu: u64 = String::from_utf8_lossy(payload.get("PLU").unwrap())
                        .parse()
                        .unwrap();
                    store.insert((did, plu), payload.into_iter().collect());
                    send_response(&mut socket, "0", &[]).await;
                }
                ("PLU", "READONE") => {
                    let plu: u64 = String::from_utf8_lossy(payload.get("F1").unwrap())
                        .parse()
                        .unwrap();
                    let did: u32 = String::from_utf8_lossy(payload.get("F2").unwrap())
                        .parse()
                        .unwrap();
                    if let Some(rec) = store.get(&(did, plu)) {
                        send_response(&mut socket, "0", std::slice::from_ref(rec)).await;
                    } else {
                        send_response(&mut socket, "6", &[]).await;
                    }
                }
                _ => send_response(&mut socket, "0", &[]).await,
            }
        }
    });

    let store_id = new_id();
    let mut cfg = XtiDriverConfig::new("127.0.0.1", store_id);
    cfg.port = port;
    let mut driver = XtiDriver::new(cfg);
    driver.connect().await.unwrap();

    let key = PluKey::new(1, 500).unwrap();
    let mut plu = Plu {
        id: new_id(),
        key,
        description: "QUESO MANCHEGO".to_string(),
        button_text: Some("Manchego".to_string()),
        price_1: MoneyCents(12500),
        price_2: MoneyCents(11900),
        price_3: MoneyCents(0),
        product_type: ProductType::ByWeight,
        ean: Some("2000500000000".to_string()),
        sku: Some("QSO-500".to_string()),
        group_id: 2,
        barcode_format_id: 1,
        label_format_id: 2,
        tare_id: None,
        tare_grams: Some(25),
        date_offset_1: 10,
        date_print_control_1: 1,
        date_offset_2: 0,
        date_print_control_2: 0,
        tax_rate_id_1: 1,
        tax_rate_id_2: 0,
        text_areas: vec![
            "Leche pasteurizada".to_string(),
            "Mantener frio".to_string(),
        ],
        extended: openscale_domain::PluExtended {
            forced_tare: 4, // Valid on 5.3, must clamp to 2 on 5.1
            ..Default::default()
        },
        delta_hash: String::new(),
        meta: SyncMetadata::new(store_id),
    };

    // Create
    driver.upsert_plu(&plu).await.unwrap();
    let created = driver.read_plu(key).await.unwrap().unwrap();
    assert_eq!(created.description, "QUESO MANCHEGO");
    assert_eq!(created.extended.forced_tare, 2);
    assert_eq!(created.text_areas.len(), 2);

    // Edit & clear optional fields
    plu.description = "QUESO MANCHEGO CURADO".to_string();
    plu.button_text = None;
    plu.ean = None;
    plu.sku = None;
    plu.tare_grams = None;
    plu.price_1 = MoneyCents(14900);
    plu.text_areas = vec!["Solo linea 1".to_string()];
    driver.upsert_plu(&plu).await.unwrap();

    let edited = driver.read_plu(key).await.unwrap().unwrap();
    assert_eq!(edited.description, "QUESO MANCHEGO CURADO");
    assert_eq!(edited.button_text, None);
    assert_eq!(edited.ean, None);
    assert_eq!(edited.sku, None);
    assert_eq!(edited.tare_grams, None);
    assert_eq!(edited.price_1, MoneyCents(14900));
    assert_eq!(edited.text_areas, vec!["Solo linea 1".to_string()]);

    driver.disconnect().await.unwrap();
}
