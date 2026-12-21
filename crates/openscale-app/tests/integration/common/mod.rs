//! A simulated scale, and the catalog the department tests start from.
#![allow(dead_code)]

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, MutexGuard};

use async_trait::async_trait;
use openscale_app::OpenScaleApp;
use openscale_domain::types::new_id;
use openscale_domain::{
    Department, MoneyCents, Plu, PluKey, ProductType, Scale, ScaleFamily, ScaleStatus, SyncMetadata,
};
use openscale_driver::{DriverCapabilities, DriverError, ScaleDateTime, ScaleDriver, ScaleInfo};
use openscale_storage::{DEFAULT_LOCAL_STORE_ID, Database};
use serde_json::{Value, json};
use uuid::Uuid;

use ScaleFamily::{AveryBerkelXs as Xs, AveryBerkelXti as Xti};

pub struct State {
    pub online: bool,
    /// Writes accepted before the scale disconnects.
    pub writes_left: Option<usize>,
    /// The write that disconnects it is carried out, but its reply is lost.
    pub lose_reply: bool,
    /// PLU number the scale refuses to store.
    pub refuses: Option<u64>,
    pub plus: BTreeMap<PluKey, Plu>,
    pub departments: BTreeMap<u32, String>,
    pub default_department: u32,
    pub log: Vec<String>,
}

#[derive(Clone)]
pub struct SimScale {
    pub family: ScaleFamily,
    pub state: Arc<Mutex<State>>,
}

impl SimScale {
    pub fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap()
    }

    pub fn online(&self) -> Result<MutexGuard<'_, State>, DriverError> {
        let state = self.lock();
        if state.online {
            Ok(state)
        } else {
            Err(DriverError::NotConnected)
        }
    }

    pub fn write(&self, entry: String, change: impl FnOnce(&mut State)) -> Result<(), DriverError> {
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

    pub fn keys(&self) -> Vec<(u32, u64)> {
        self.lock().plus.keys().map(|k| (k.did, k.plu)).collect()
    }

    pub fn names(&self) -> Vec<(u32, u64, String)> {
        self.lock()
            .plus
            .values()
            .map(|p| (p.key.did, p.key.plu, p.description.clone()))
            .collect()
    }

    pub fn reconnect(&self) {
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

    async fn delete_department(&mut self, did: u32) -> Result<(), DriverError> {
        self.write(format!("-dept {did}"), |s| {
            s.departments.remove(&did);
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

pub fn key(did: u32, plu: u64) -> PluKey {
    PluKey::new(did, plu).unwrap()
}

pub fn department(did: u32, name: &str) -> Department {
    Department {
        id: new_id(),
        did,
        name: name.to_string(),
        media_id: None,
        meta: SyncMetadata::new(DEFAULT_LOCAL_STORE_ID),
    }
}

pub fn product(did: u32, number: u64, description: &str) -> Plu {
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

pub async fn app_with(departments: &[(u32, &str)], plus: &[(u32, u64, &str)]) -> OpenScaleApp {
    let app = OpenScaleApp::new(Database::connect_in_memory().await.unwrap());
    for &(did, name) in departments {
        app.upsert_department(department(did, name)).await.unwrap();
    }
    for &(did, number, name) in plus {
        app.upsert_plu(product(did, number, name)).await.unwrap();
    }
    app
}

pub async fn add_scale(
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

/// Adds a scale the way the user does, with this already on it.
pub async fn add_new_scale(
    app: &OpenScaleApp,
    family: ScaleFamily,
    departments: &[(u32, &str)],
    plus: &[(u32, u64, &str)],
) -> (Uuid, SimScale) {
    let (id, sim) = add_scale(app, family, None).await;
    {
        let mut state = sim.lock();
        for &(did, name) in departments {
            state.departments.insert(did, name.to_string());
        }
        for &(did, number, name) in plus {
            state
                .plus
                .insert(key(did, number), product(did, number, name));
        }
    }
    let mut scale = app
        .scale_repo()
        .get_by_id(DEFAULT_LOCAL_STORE_ID, id)
        .await
        .unwrap()
        .unwrap();
    scale.ip_address = "10.2.0.1".to_string();
    app.upsert_scale(scale).await.unwrap();
    app.scales.register_driver(id, Box::new(sim.clone())).await;
    (id, sim)
}
