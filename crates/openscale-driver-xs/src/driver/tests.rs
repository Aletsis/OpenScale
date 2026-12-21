use std::collections::BTreeMap;

use openscale_domain::types::new_id;
use openscale_domain::{
    KeyboardDeployPayload, LabelFormat, MoneyCents, Plu, PluKey, ProductType, ScaleFamily,
    ScaleOperatorRecord, SyncMetadata,
};
use openscale_driver::{DriverError, ScaleDateTime, ScaleDriver};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::config::{domain_label_format_to_record, is_populated_label_format};
use super::{XsDriver, XsDriverConfig};
use crate::codec::{decode_xs_plu_key, encode_datetime, encode_plu_write, encode_xs_plu_key};
use crate::label_formats::{LABEL_FORMAT_LEN, LabelField, LabelFormatRecord};
use crate::master_tables::XS_OPERATOR_RECORD_LEN;
use crate::network_params::NetworkParameters;
use crate::protocol::{
    ACTION_CLEAR, ACTION_DOWNLOAD, ACTION_REQUEST, ACTION_UPDATE, AbCmdHeader, CMD_ADVERT_ASSIGN,
    CMD_ASSETINFO, CMD_AUDIT_CONFIG, CMD_BARCODE_FORMATS, CMD_CHANGE_PRICE, CMD_DATE_AND_TIME,
    CMD_DEPT_ASSIGN, CMD_DEPT_NAMES, CMD_DEPT_TOTALS, CMD_GRAND_TOTALS, CMD_GROUP_TOTALS,
    CMD_KEY_PROGRAM, CMD_LABEL_FORMATS, CMD_MACH_TOTALS, CMD_MACHINE_PARAMETERS, CMD_MACHNETCONFIG,
    CMD_MEDIA, CMD_NETWORK_PARAMETERS, CMD_OPERATOR_TOTALS, CMD_OPERATORS, CMD_PLU_RECORD,
    CMD_PLU_TOTALS, CMD_SCALE_REPORT_HEADER, CMD_STORED_TARE, CMD_STORED_TEXT, CMD_TAX_RATES,
    CMD_VERSION_DETAILS, HEADER_LEN, KIND_RESPONSE, STATUS_NO_TOTALS_FOUND, STATUS_PLU_LAST_PLU,
    STATUS_PLU_NOT_FOUND, STATUS_SUCCESS, build_atomic_blocks,
};

async fn spawn_mock_xs_server() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();

    tokio::spawn(async move {
        let (mut socket, _) = listener.accept().await.unwrap();
        let store_id = new_id();
        let mut plus: BTreeMap<PluKey, Vec<u8>> = BTreeMap::new();
        let mut label_formats: BTreeMap<u8, Vec<u8>> = BTreeMap::new();
        let mut keyboard_keys: BTreeMap<u16, Vec<u8>> = BTreeMap::new();

        // Pre-populate PFID 1 (active) and PFID 2 (inactive empty) for label format tests
        let pfid1 = LabelFormatRecord {
            pfid: 1,
            orientation: 0,
            active: true,
            width_hundredths_mm: 5900,
            name: "STD 59x40".to_string(),
            fields: vec![LabelField {
                slot: 0,
                field_type: 1,
                orientation: 0,
                style: 49,
                x1: 20,
                y1: 20,
                x2: 500,
                y2: 90,
                font: 'C',
                dsr: 0,
                extra: [0; 4],
            }],
            raw: vec![0u8; LABEL_FORMAT_LEN],
        };
        label_formats.insert(1, pfid1.encode().to_vec());
        label_formats.insert(2, vec![0u8; LABEL_FORMAT_LEN]);

        // Pre-populate 5 PLUs (PLU 5 has >500 B payload to exercise lockstep multi-block READ)
        for n in 1..=5u64 {
            let key = PluKey::new(1, n).unwrap();
            let text_areas = if n == 5 {
                vec!["INGREDIENTES: ".to_string() + &"CARNE DE RES, SAL, ESPECIAS. ".repeat(20)]
            } else {
                vec![]
            };
            let plu = Plu {
                id: new_id(),
                key,
                description: format!("ITEM {n}"),
                button_text: None,
                price_1: MoneyCents((n as i64) * 1000),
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
                date_offset_1: 0,
                date_print_control_1: 0,
                date_offset_2: 0,
                date_print_control_2: 0,
                tax_rate_id_1: 0,
                tax_rate_id_2: 0,
                text_areas,
                extended: Default::default(),
                delta_hash: String::new(),
                meta: SyncMetadata::new(store_id),
            };
            plus.insert(key, encode_plu_write(&plu, Some([0xAA, 0xBB])).unwrap());
        }
        let mut operators: BTreeMap<u8, Vec<u8>> = BTreeMap::new();
        for opid in 1u8..=99 {
            let mut raw = vec![0u8; XS_OPERATOR_RECORD_LEN];
            raw[0] = opid;
            let default_name = format!("Operator {opid}");
            raw[1..1 + default_name.len()].copy_from_slice(default_name.as_bytes());
            raw[28] = 0x01;
            raw[29] = 0x09;
            operators.insert(opid, raw);
        }
        let mut machine_params_raw = vec![0u8; 80];
        machine_params_raw[0x0C] = 1; // default_barcode_id = 1
        machine_params_raw[0x30] = 80; // label_print_speed = 80
        let mut dept_names: BTreeMap<u8, Vec<u8>> = BTreeMap::from([(1, b"CARNICERIA\0".to_vec())]);
        let mut dept_assign_raw = vec![0u8; 32];
        dept_assign_raw[0] = 1; // default department ID = 1 for standalone net_id=0
        dept_assign_raw[3] = 9; // another scale's slot to verify Read-Modify-Write preservation
        let mut advert_assign_raw = vec![0u8; 36];
        advert_assign_raw[0] = 2; // default advert ID = 2 for standalone net_id=0
        advert_assign_raw[32] = b'0'; // trailing 0x30 byte observed on XS hardware
        let mut network_params_raw = NetworkParameters::default().encode_network_payload();
        let mut audit_config_raw = NetworkParameters::default().encode_audit_payload();
        let mut report_header_raw = NetworkParameters::default().encode_report_header_payload();

        let mut hdr_buf = [0u8; HEADER_LEN];
        while socket.read_exact(&mut hdr_buf).await.is_ok() {
            let req = AbCmdHeader::decode(&hdr_buf).unwrap();
            let mut payload = vec![0u8; req.payload_len()];
            if !payload.is_empty() {
                socket.read_exact(&mut payload).await.unwrap();
            }

            // Lockstep multi-block request reception (e.g. PLU:WRITE > 500 B)
            let mut current_req = req;
            while current_req.block_num < current_req.num_blocks {
                let mut ack_hdr = current_req;
                ack_hdr.command_or_response = KIND_RESPONSE;
                ack_hdr.status = STATUS_SUCCESS;
                let ack = ack_hdr.encode(0).unwrap();
                socket.write_all(&ack).await.unwrap();

                socket.read_exact(&mut hdr_buf).await.unwrap();
                current_req = AbCmdHeader::decode(&hdr_buf).unwrap();
                let mut chunk = vec![0u8; current_req.payload_len()];
                if !chunk.is_empty() {
                    socket.read_exact(&mut chunk).await.unwrap();
                    payload.extend_from_slice(&chunk);
                }
            }

            let (status, resp_payload): (i16, Vec<u8>) = match (req.command_type, req.action) {
                (CMD_VERSION_DETAILS, ACTION_REQUEST) => (
                    STATUS_SUCCESS,
                    b"M Series Scale\0APP. v4.1.7.0\0Jan 12 2016\0PROTOCOL 8000\0".to_vec(),
                ),
                (CMD_ASSETINFO, ACTION_REQUEST) => {
                    let mut data = vec![0u8; 316];
                    data[0x33..0x3B].copy_from_slice(b"22320310");
                    data[0x69..0x6C].copy_from_slice(b"200");
                    data[0x87] = dept_assign_raw[0];
                    data[0x88..0x8F].copy_from_slice(b"GENERAL");
                    data[0xBC..0xC9].copy_from_slice(b"APP. v4.1.7.0");
                    data[0x125..0x132].copy_from_slice(b"PROTOCOL 8000");
                    (STATUS_SUCCESS, data)
                }
                (CMD_MACHNETCONFIG, ACTION_REQUEST) => {
                    let mut data = vec![0u8; 48];
                    data[0..4].copy_from_slice(&[127, 0, 0, 1]);
                    data[0x20..0x26].copy_from_slice(&[0x00, 0xE0, 0x8A, 0x0D, 0x72, 0xAF]);
                    (STATUS_SUCCESS, data)
                }
                (CMD_DATE_AND_TIME, ACTION_REQUEST) => {
                    let dt = ScaleDateTime {
                        year: 2026,
                        month: 11,
                        day: 22,
                        hour: 18,
                        minute: 30,
                        second: 0,
                    };
                    (STATUS_SUCCESS, encode_datetime(dt).to_vec())
                }
                (CMD_DATE_AND_TIME, ACTION_UPDATE) => (STATUS_SUCCESS, vec![]),
                (CMD_PLU_RECORD, ACTION_REQUEST) => {
                    let mut from_raw = [0u8; 8];
                    let mut to_raw = [0u8; 8];
                    from_raw.copy_from_slice(&payload[0..8]);
                    to_raw.copy_from_slice(&payload[8..16]);
                    let from_key = decode_xs_plu_key(from_raw).unwrap();
                    let to_key = decode_xs_plu_key(to_raw).unwrap();
                    let idx =
                        u32::from_be_bytes([payload[32], payload[33], payload[34], payload[35]])
                            as usize;

                    let matching: Vec<&Vec<u8>> =
                        plus.range(from_key..=to_key).map(|(_, v)| v).collect();
                    if let Some(found) = matching.get(idx) {
                        (STATUS_SUCCESS, (*found).clone())
                    } else {
                        (STATUS_PLU_LAST_PLU, vec![])
                    }
                }
                (CMD_PLU_RECORD, ACTION_UPDATE) => {
                    let mut key_raw = [0u8; 8];
                    key_raw.copy_from_slice(&payload[0..8]);
                    let key = decode_xs_plu_key(key_raw).unwrap();
                    plus.insert(key, payload);
                    (STATUS_SUCCESS, vec![])
                }
                (CMD_PLU_RECORD, ACTION_CLEAR) => {
                    let mut key_raw = [0u8; 8];
                    key_raw.copy_from_slice(&payload[0..8]);
                    let key = decode_xs_plu_key(key_raw).unwrap();
                    plus.remove(&key);
                    (STATUS_SUCCESS, vec![])
                }
                (CMD_CHANGE_PRICE, ACTION_UPDATE) => {
                    let mut key_raw = [0u8; 8];
                    key_raw.copy_from_slice(&payload[0..8]);
                    let key = decode_xs_plu_key(key_raw).unwrap();
                    if let Some(existing) = plus.get_mut(&key) {
                        existing[41 + 0x0D..41 + 0x11].copy_from_slice(&payload[16..20]);
                        (STATUS_SUCCESS, vec![])
                    } else {
                        (STATUS_PLU_NOT_FOUND, vec![])
                    }
                }
                (CMD_DEPT_NAMES, ACTION_REQUEST) => {
                    let did = payload[0];
                    let mut out = vec![did];
                    if let Some(name) = dept_names.get(&did) {
                        out.extend_from_slice(name);
                    } else {
                        out.push(0);
                    }
                    (STATUS_SUCCESS, out)
                }
                (CMD_DEPT_NAMES, ACTION_UPDATE) => {
                    if let Some((&did, rest)) = payload.split_first() {
                        dept_names.insert(did, rest.to_vec());
                        (STATUS_SUCCESS, vec![])
                    } else {
                        (-1108, vec![])
                    }
                }
                (CMD_DEPT_ASSIGN, ACTION_REQUEST) => (STATUS_SUCCESS, dept_assign_raw.clone()),
                (CMD_DEPT_ASSIGN, ACTION_UPDATE) => {
                    if payload.len() >= 32 {
                        dept_assign_raw = payload[..32].to_vec();
                        (STATUS_SUCCESS, vec![])
                    } else {
                        (-1108, vec![])
                    }
                }
                (CMD_ADVERT_ASSIGN, ACTION_REQUEST) => (STATUS_SUCCESS, advert_assign_raw.clone()),
                (CMD_ADVERT_ASSIGN, ACTION_UPDATE) => {
                    if payload.len() >= 33 {
                        advert_assign_raw[..33].copy_from_slice(&payload[..33]);
                        (STATUS_SUCCESS, vec![])
                    } else {
                        (-1108, vec![])
                    }
                }
                (CMD_STORED_TARE, ACTION_REQUEST) => {
                    let mut out = [0u8; 5];
                    out[0..4].copy_from_slice(&25u32.to_be_bytes());
                    out[4] = payload[4];
                    (STATUS_SUCCESS, out.to_vec())
                }
                (CMD_STORED_TARE, ACTION_UPDATE) => (STATUS_SUCCESS, vec![]),
                (CMD_TAX_RATES, ACTION_REQUEST) => {
                    let mut out = [0u8; 5];
                    out[0..4].copy_from_slice(&1600u32.to_be_bytes());
                    out[4] = payload[4];
                    (STATUS_SUCCESS, out.to_vec())
                }
                (CMD_TAX_RATES, ACTION_UPDATE) => (STATUS_SUCCESS, vec![]),
                (CMD_STORED_TEXT, ACTION_REQUEST) => {
                    let mut out = vec![payload[0]];
                    out.extend_from_slice(b"PROMO\0");
                    (STATUS_SUCCESS, out)
                }
                (CMD_STORED_TEXT, ACTION_UPDATE) => (STATUS_SUCCESS, vec![]),
                (CMD_BARCODE_FORMATS, ACTION_REQUEST) => {
                    let mut out = vec![payload[0], 0, 3, 1, 3];
                    out.extend_from_slice(b"2NNAAAAWWWWWC\0");
                    (STATUS_SUCCESS, out)
                }
                (CMD_BARCODE_FORMATS, ACTION_UPDATE) => (STATUS_SUCCESS, vec![]),
                (CMD_MACHINE_PARAMETERS, ACTION_REQUEST) => {
                    (STATUS_SUCCESS, machine_params_raw.clone())
                }
                (CMD_MACHINE_PARAMETERS, ACTION_UPDATE) => {
                    if payload.len() >= 80 {
                        machine_params_raw = payload[..80].to_vec();
                        (STATUS_SUCCESS, vec![])
                    } else {
                        (-1108, vec![])
                    }
                }
                (CMD_NETWORK_PARAMETERS, ACTION_REQUEST) => {
                    (STATUS_SUCCESS, network_params_raw.clone())
                }
                (CMD_NETWORK_PARAMETERS, ACTION_UPDATE) => {
                    if payload.len() >= 21 {
                        network_params_raw = payload[..21].to_vec();
                        (STATUS_SUCCESS, vec![])
                    } else {
                        (-1108, vec![])
                    }
                }
                (CMD_AUDIT_CONFIG, ACTION_REQUEST) => (STATUS_SUCCESS, audit_config_raw.clone()),
                (CMD_AUDIT_CONFIG, ACTION_UPDATE) => {
                    if payload.len() >= 4 {
                        audit_config_raw = payload[..4].to_vec();
                        (STATUS_SUCCESS, vec![])
                    } else {
                        (-1108, vec![])
                    }
                }
                (CMD_SCALE_REPORT_HEADER, ACTION_REQUEST) => {
                    (STATUS_SUCCESS, report_header_raw.clone())
                }
                (CMD_SCALE_REPORT_HEADER, ACTION_UPDATE) => {
                    if payload.len() >= 2 {
                        report_header_raw = payload;
                        (STATUS_SUCCESS, vec![])
                    } else {
                        (-1108, vec![])
                    }
                }
                (CMD_MEDIA, ACTION_REQUEST) => {
                    let mut out = vec![0u8; 40];
                    out[2..6].copy_from_slice(b"logo");
                    out[33..35].copy_from_slice(b"BM");
                    (STATUS_SUCCESS, out)
                }
                (CMD_LABEL_FORMATS, ACTION_REQUEST) => {
                    let pfid = payload[0];
                    if let Some(bytes) = label_formats.get(&pfid) {
                        (STATUS_SUCCESS, bytes.clone())
                    } else {
                        (-1117, vec![])
                    }
                }
                (CMD_LABEL_FORMATS, ACTION_UPDATE) => {
                    let pfid = payload[0];
                    label_formats.insert(pfid, payload);
                    (STATUS_SUCCESS, vec![])
                }
                (CMD_GRAND_TOTALS, ACTION_REQUEST) => {
                    let mut grand = vec![0u8; 169];
                    grand[0x09..0x11].copy_from_slice(&50_000i64.to_be_bytes());
                    grand[0x19..0x1D].copy_from_slice(&10u32.to_be_bytes());
                    grand[0x4D..0x55].copy_from_slice(&50_000i64.to_be_bytes());
                    (STATUS_SUCCESS, grand)
                }
                (CMD_DEPT_TOTALS, ACTION_REQUEST) => {
                    if payload[1] <= 1 {
                        let mut dept = vec![0u8; 87];
                        dept[0x01] = 1;
                        dept[0x0B..0x13].copy_from_slice(&50_000i64.to_be_bytes());
                        dept[0x1B..0x1F].copy_from_slice(&10u32.to_be_bytes());
                        (STATUS_SUCCESS, dept)
                    } else {
                        (STATUS_NO_TOTALS_FOUND, vec![])
                    }
                }
                (CMD_GROUP_TOTALS, ACTION_REQUEST) => {
                    let mut grp = vec![0u8; 83];
                    grp[0x0B..0x13].copy_from_slice(&20_000i64.to_be_bytes());
                    grp[0x1B..0x1F].copy_from_slice(&5u32.to_be_bytes());
                    (STATUS_SUCCESS, grp)
                }
                (CMD_OPERATOR_TOTALS, ACTION_REQUEST) => {
                    let mut op = vec![0u8; 311];
                    op[0x0B..0x13].copy_from_slice(&15_000i64.to_be_bytes());
                    op[0x1F..0x23].copy_from_slice(&3u32.to_be_bytes());
                    (STATUS_SUCCESS, op)
                }
                (CMD_MACH_TOTALS, ACTION_REQUEST) => {
                    let mut mach = vec![0u8; 303];
                    mach[0x09..0x11].copy_from_slice(&50_000i64.to_be_bytes());
                    mach[0x19..0x1D].copy_from_slice(&10u32.to_be_bytes());
                    mach[0x4D..0x55].copy_from_slice(&50_000i64.to_be_bytes());
                    (STATUS_SUCCESS, mach)
                }
                (CMD_OPERATORS, ACTION_REQUEST) => {
                    let opid = payload.first().copied().unwrap_or(0);
                    if let Some(raw) = operators.get(&opid) {
                        (STATUS_SUCCESS, raw.clone())
                    } else {
                        (-1109, vec![])
                    }
                }
                (CMD_OPERATORS, ACTION_UPDATE) => {
                    if payload.len() >= XS_OPERATOR_RECORD_LEN {
                        let opid = payload[0];
                        if (1..=99).contains(&opid) {
                            operators.insert(opid, payload[..XS_OPERATOR_RECORD_LEN].to_vec());
                            (STATUS_SUCCESS, vec![])
                        } else {
                            (-1109, vec![])
                        }
                    } else {
                        (-1108, vec![])
                    }
                }
                (CMD_PLU_TOTALS, ACTION_REQUEST) => {
                    let idx =
                        u32::from_be_bytes([payload[33], payload[34], payload[35], payload[36]]);
                    if idx == 0 {
                        let mut pt = vec![0u8; 166];
                        let key = PluKey::new(1, 1).unwrap();
                        pt[42..50].copy_from_slice(&encode_xs_plu_key(key).unwrap());
                        pt[50..54].copy_from_slice(&10u32.to_be_bytes());
                        pt[54..62].copy_from_slice(&50_000i64.to_be_bytes());
                        (STATUS_SUCCESS, pt)
                    } else {
                        (STATUS_NO_TOTALS_FOUND, vec![])
                    }
                }
                (CMD_KEY_PROGRAM, ACTION_DOWNLOAD) => {
                    if payload.len() == 56 && u16::from_be_bytes([payload[5], payload[6]]) == 99 {
                        (-1117, vec![])
                    } else if payload.len() == 56 {
                        let wire_kp = u16::from_be_bytes([payload[5], payload[6]]);
                        keyboard_keys.insert(wire_kp, payload.clone());
                        (STATUS_SUCCESS, vec![])
                    } else {
                        (-1117, vec![])
                    }
                }
                (CMD_KEY_PROGRAM, ACTION_REQUEST) => {
                    if payload.len() == 56 {
                        let wire_kp = u16::from_be_bytes([payload[5], payload[6]]);
                        if let Some(stored) = keyboard_keys.get(&wire_kp) {
                            (STATUS_SUCCESS, stored.clone())
                        } else {
                            (-1203, vec![])
                        }
                    } else {
                        (-1117, vec![])
                    }
                }
                _ => (-1117, vec![]),
            };

            let mut resp_hdr = current_req;
            resp_hdr.command_or_response = KIND_RESPONSE;
            resp_hdr.status = status;
            let frames = build_atomic_blocks(resp_hdr, &resp_payload).unwrap();
            for (i, frame) in frames.iter().enumerate() {
                if i > 0 {
                    // Lockstep: wait for client continuation request before sending next block
                    socket.read_exact(&mut hdr_buf).await.unwrap();
                    let cont_req = AbCmdHeader::decode(&hdr_buf).unwrap();
                    assert_eq!(cont_req.block_num, (i + 1) as u8);
                    if cont_req.payload_len() > 0 {
                        let mut discard = vec![0u8; cont_req.payload_len()];
                        socket.read_exact(&mut discard).await.unwrap();
                    }
                }
                socket.write_all(frame).await.unwrap();
            }
        }
    });

    port
}

#[tokio::test]
async fn xs_driver_full_lifecycle_against_mock_tcp() {
    let port = spawn_mock_xs_server().await;
    let store_id = new_id();
    let mut cfg = XsDriverConfig::new("127.0.0.1", store_id);
    cfg.port = port;

    let mut driver = XsDriver::new(cfg);
    let info = driver.connect().await.unwrap();
    assert_eq!(info.model, "XS200");
    assert_eq!(info.serial_number.as_deref(), Some("22320310"));
    assert_eq!(info.mac_address.as_deref(), Some("00:E0:8A:0D:72:AF"));

    driver.ping().await.unwrap();
    assert_eq!(driver.get_datetime().await.unwrap().year, 2026);
    driver
        .set_datetime(ScaleDateTime {
            year: 2026,
            month: 11,
            day: 22,
            hour: 19,
            minute: 0,
            second: 0,
        })
        .await
        .unwrap();

    assert_eq!(driver.count_plus().await.unwrap(), 5);
    let listed = driver.list_plus(None, None).await.unwrap();
    assert_eq!(listed.len(), 5);
    assert!(listed[4].text_areas[0].len() > 500);

    // Exercise lockstep multi-block WRITE (>500 B) and read-back
    let mut long_plu = listed[4].clone();
    long_plu.key = PluKey::new(1, 6).unwrap();
    long_plu.description = "MULTI BLOCK WRITE".to_string();
    driver.upsert_plu(&long_plu).await.unwrap();
    let read_back = driver.read_plu(long_plu.key).await.unwrap().unwrap();
    assert_eq!(read_back.description, "MULTI BLOCK WRITE");
    assert_eq!(read_back.text_areas, long_plu.text_areas);
    driver.delete_plu(long_plu.key).await.unwrap();

    let key = PluKey::new(1, 3).unwrap();
    driver
        .change_price(key, MoneyCents(9999), None, None)
        .await
        .unwrap();
    let updated = driver.read_plu(key).await.unwrap().unwrap();
    assert_eq!(updated.price_1, MoneyCents(9999));

    driver.delete_plu(key).await.unwrap();
    assert_eq!(driver.count_plus().await.unwrap(), 4);

    // Master tables read/write/delete lifecycle
    let dept = driver.read_department(1).await.unwrap().unwrap();
    assert_eq!(dept.did, 1);
    assert_eq!(dept.name, "CARNICERIA");
    driver.upsert_department(&dept).await.unwrap();

    // Delete department clears the slot (`[DID, 0x00]`) so list_departments omits it.
    let temp_dept = openscale_domain::Department {
        id: new_id(),
        did: 42,
        name: "TEMPORAL".to_string(),
        media_id: None,
        meta: SyncMetadata::new(store_id),
    };
    driver.upsert_department(&temp_dept).await.unwrap();
    assert_eq!(
        driver.read_department(42).await.unwrap().unwrap().name,
        "TEMPORAL"
    );
    driver.delete_department(42).await.unwrap();
    assert_eq!(driver.read_department(42).await.unwrap().unwrap().name, "");
    assert!(
        !driver
            .list_departments()
            .await
            .unwrap()
            .iter()
            .any(|d| d.did == 42)
    );
    assert!(driver.delete_department(100).await.is_err());

    let tare = driver.read_tare(5).await.unwrap().unwrap();
    assert_eq!(tare.weight_grams, 25);
    driver.upsert_tare(&tare).await.unwrap();

    let tax = driver.read_tax_rate(1).await.unwrap().unwrap();
    assert_eq!(tax.rate_basis_points, 1600);
    driver.upsert_tax_rate(&tax).await.unwrap();

    let text = driver.read_stored_text(1, 0).await.unwrap().unwrap();
    assert_eq!(text.content, "PROMO");
    driver.upsert_stored_text(&text, 0).await.unwrap();

    let bf = driver.read_barcode_format(1).await.unwrap().unwrap();
    assert_eq!(bf.bid, 1);
    driver.upsert_barcode_format(&bf).await.unwrap();

    driver.set_default_barcode_format(7).await.unwrap();
    let mut mp = driver.read_machine_parameters().await.unwrap();
    assert_eq!(mp.default_barcode_id, 7);
    assert_eq!(mp.label_print_speed, 80);
    assert_eq!(mp.department_id, 1);
    assert_eq!(mp.advert_id, 2);

    // Update default department ID (CMD=40) and advert ID (CMD=44) and verify roundtrip
    mp.department_id = 5;
    mp.advert_id = 7;
    driver.write_machine_parameters(&mp).await.unwrap();
    let mp2 = driver.read_machine_parameters().await.unwrap();
    assert_eq!(mp2.department_id, 5);
    assert_eq!(mp2.advert_id, 7);
    // Reject out-of-range department ID / advert ID (> 99)
    let mut bad_mp = mp2.clone();
    bad_mp.department_id = 100;
    assert!(driver.write_machine_parameters(&bad_mp).await.is_err());
    let mut bad_aid = mp2.clone();
    bad_aid.advert_id = 100;
    assert!(driver.write_machine_parameters(&bad_aid).await.is_err());

    let mut np = driver.read_network_parameters().await.unwrap();
    assert_eq!(np.operator_role_id, 9);
    assert!(np.report_config_item_totals);
    np.max_manual_tare = 5000;
    np.scale_report_header = "SUCURSAL NORTE".to_string();
    np.transaction_buffer_config = 2;
    np.transaction_filter = 9;
    driver.write_network_parameters(&np).await.unwrap();
    let np2 = driver.read_network_parameters().await.unwrap();
    assert_eq!(np2.max_manual_tare, 5000);
    assert_eq!(np2.scale_report_header, "SUCURSAL NORTE");
    assert_eq!(np2.transaction_buffer_config, 2);
    assert_eq!(np2.transaction_filter, 9);

    let media = driver.read_media_asset(0).await.unwrap().unwrap();
    assert_eq!(media.name, "logo");

    // Label formats list + edit roundtrip
    let records = driver.list_label_format_records().await.unwrap();
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].pfid, 1);
    assert_eq!(records[0].name, "STD 59x40");

    let domain_formats = driver.list_label_formats().await.unwrap();
    assert_eq!(domain_formats.len(), 1);
    let mut edited_fmt = domain_formats[0].clone();
    edited_fmt.name = "EDITADO 59x40".to_string();
    driver.upsert_label_format(&edited_fmt).await.unwrap();

    let updated_records = driver.list_label_format_records().await.unwrap();
    assert_eq!(updated_records.len(), 1);
    assert_eq!(updated_records[0].name, "EDITADO 59x40");

    // Sales totals read lifecycle
    let gt = driver.read_grand_totals(0).await.unwrap().unwrap();
    assert_eq!(gt.counter_sales, MoneyCents(50_000));
    assert_eq!(driver.list_dept_totals(0).await.unwrap().len(), 1);
    assert_eq!(
        driver
            .read_group_totals(0, 1)
            .await
            .unwrap()
            .unwrap()
            .transactions,
        5
    );
    assert_eq!(
        driver
            .read_operator_totals(0, 1)
            .await
            .unwrap()
            .unwrap()
            .transactions,
        3
    );
    assert_eq!(
        driver
            .read_mach_totals(0)
            .await
            .unwrap()
            .unwrap()
            .gross_total,
        MoneyCents(50_000)
    );
    assert_eq!(driver.list_plu_totals(0).await.unwrap().len(), 1);

    // Operators (CMD=60, CVN=11)
    let op1 = driver.read_operator(1).await.unwrap().unwrap();
    assert_eq!(op1.operator_id, 1);
    assert_eq!(op1.scale_name, "Operator 1");
    driver
        .upsert_operator(&ScaleOperatorRecord {
            operator_id: 1,
            scale_name: "10452".to_string(),
            pin: "4296".to_string(),
            security_level: 9,
            training_mode: false,
            logged_on: true,
        })
        .await
        .unwrap();
    let op1_after = driver.read_operator(1).await.unwrap().unwrap();
    assert_eq!(op1_after.scale_name, "10452");
    assert_eq!(op1_after.pin, "4296");
    assert_eq!(op1_after.security_level, 9);
    assert!(!op1_after.training_mode);
    assert!(op1_after.logged_on);
    let all_ops = driver.list_operators().await.unwrap();
    assert_eq!(all_ops.len(), 99);
    assert_eq!(all_ops[0].scale_name, "10452");
    assert_eq!(all_ops[98].operator_id, 99);

    // Keyboard design upload (CMD=119, ACTION='D', CVN=8000) and readback (ACTION='Q')
    let kb_payload = KeyboardDeployPayload {
        design_id: "d1".to_string(),
        design_name: "Test".to_string(),
        menu_id: 1,
        keyboard_type: 54,
        xml: String::new(),
        keys: vec![
            openscale_domain::KeyboardKeyProgram {
                keyboard_id: 1,
                keyboard_type: 54,
                key_position: 1,
                operation_id: 300,
                xs_scale_code: None,
                reference1: 1,
                reference2: 100,
                active: true,
            },
            openscale_domain::KeyboardKeyProgram {
                keyboard_id: 1,
                keyboard_type: 54,
                key_position: 2,
                operation_id: 301,
                xs_scale_code: None,
                reference1: 2,
                reference2: 0,
                active: true,
            },
        ],
    };
    assert_eq!(driver.upload_keyboard_design(&kb_payload).await.unwrap(), 2);

    let read_back = driver.list_keyboard_designs().await.unwrap();
    assert_eq!(read_back.len(), 1);
    assert_eq!(read_back[0].menu_id, 1);
    assert_eq!(read_back[0].keyboard_type, 54);
    assert_eq!(read_back[0].keys, kb_payload.keys);

    let err_kb_payload = KeyboardDeployPayload {
        design_id: "d2".to_string(),
        design_name: "Err".to_string(),
        menu_id: 1,
        keyboard_type: 55,
        xml: String::new(),
        keys: vec![openscale_domain::KeyboardKeyProgram {
            keyboard_id: 1,
            keyboard_type: 55,
            key_position: 99,
            operation_id: 300,
            xs_scale_code: None,
            reference1: 1,
            reference2: 100,
            active: true,
        }],
    };
    assert!(matches!(
        driver.upload_keyboard_design(&err_kb_payload).await,
        Err(DriverError::Protocol {
            code: Some(-1117),
            ..
        })
    ));

    driver.disconnect().await.unwrap();
}

#[test]
fn label_format_populated_predicate_checks_all_fields() {
    let blank = LabelFormatRecord {
        pfid: 1,
        orientation: 0,
        active: false,
        width_hundredths_mm: 0,
        name: "   ".to_string(),
        fields: vec![],
        raw: vec![0u8; LABEL_FORMAT_LEN],
    };
    assert!(!is_populated_label_format(&blank));

    let mut active_only = blank.clone();
    active_only.active = true;
    assert!(is_populated_label_format(&active_only));

    let mut named_only = blank.clone();
    named_only.name = "Formato 1".to_string();
    assert!(is_populated_label_format(&named_only));

    let mut fields_only = blank;
    fields_only.fields.push(LabelField {
        slot: 0,
        field_type: 1,
        orientation: 0,
        style: 49,
        x1: 10,
        y1: 10,
        x2: 200,
        y2: 80,
        font: 'C',
        dsr: 0,
        extra: [0; 4],
    });
    assert!(is_populated_label_format(&fields_only));
}

#[test]
fn domain_label_format_to_record_applies_json_and_fallbacks() {
    let store_id = new_id();
    let mut raw = vec![0u8; LABEL_FORMAT_LEN];
    raw[0x03] = 0xAB; // Unknown header byte that must be preserved

    let field = LabelField {
        slot: 2,
        field_type: 9,
        orientation: 1,
        style: 50,
        x1: 100,
        y1: 120,
        x2: 340,
        y2: 200,
        font: 'E',
        dsr: 3,
        extra: [0; 4],
    };
    let fmt = LabelFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXs,
        pfid: 7,
        name: "CARNICERIA".to_string(),
        width_tenths_mm: 590,
        height_tenths_mm: 400,
        definition_json: serde_json::json!({
            "orientation": 2,
            "active": false,
            "width_hundredths_mm": 6150,
            "fields": [field],
        })
        .to_string(),
        raw_binary: Some(raw),
        raw_xml: None,
        meta: SyncMetadata::new(store_id),
    };

    let rec = domain_label_format_to_record(&fmt).unwrap();
    assert_eq!(rec.pfid, 7);
    assert_eq!(rec.name, "CARNICERIA");
    assert_eq!(rec.orientation, 2);
    assert!(!rec.active);
    assert_eq!(rec.width_hundredths_mm, 6150);
    assert_eq!(rec.fields.len(), 1);
    assert_eq!(rec.fields[0].slot, 2);
    assert_eq!(rec.raw[0x03], 0xAB);

    // Fallback when raw_binary is None and width_hundredths_mm omitted in JSON
    let fmt_no_width = LabelFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXs,
        pfid: 8,
        name: "FALLBACK".to_string(),
        width_tenths_mm: 590,
        height_tenths_mm: 0,
        definition_json: r#"{"orientation": 1}"#.to_string(),
        raw_binary: None,
        raw_xml: None,
        meta: SyncMetadata::new(store_id),
    };
    let rec_no_width = domain_label_format_to_record(&fmt_no_width).unwrap();
    assert_eq!(rec_no_width.pfid, 8);
    assert_eq!(rec_no_width.orientation, 1);
    assert!(rec_no_width.active);
    assert_eq!(rec_no_width.width_hundredths_mm, 5900);
    assert_eq!(rec_no_width.raw.len(), LABEL_FORMAT_LEN);

    // Fallback when definition_json is invalid JSON
    let fmt_bad_json = LabelFormat {
        id: new_id(),
        family: ScaleFamily::AveryBerkelXs,
        pfid: 9,
        name: "BADJSON".to_string(),
        width_tenths_mm: 450,
        height_tenths_mm: 0,
        definition_json: "not-json".to_string(),
        raw_binary: Some(vec![0u8; 10]), // Too short -> blank 898-byte fallback
        raw_xml: None,
        meta: SyncMetadata::new(store_id),
    };
    let rec_bad_json = domain_label_format_to_record(&fmt_bad_json).unwrap();
    assert_eq!(rec_bad_json.width_hundredths_mm, 4500);
    assert_eq!(rec_bad_json.raw.len(), LABEL_FORMAT_LEN);

    // Out-of-range PFID returns Protocol error
    let mut fmt_oob = fmt_bad_json;
    fmt_oob.pfid = 300;
    assert!(domain_label_format_to_record(&fmt_oob).is_err());
}
