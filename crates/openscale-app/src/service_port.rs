use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use openscale_driver::{
    DriverError, LcdFrame, ScaleDriverFactory, ScaleServiceSession, ScaleSettings748,
    ServiceWeightReading,
};
use tokio::sync::{Mutex, RwLock};

use crate::error::AppError;

const DEFAULT_SERVICE_PORT: u16 = 28822;
const SERVICE_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);

type SessionSlot = Arc<Mutex<Option<Box<dyn ScaleServiceSession>>>>;

/// Per-endpoint cached pool for scale service-port sessions (e.g. XS `28822`).
///
/// Uses a two-level lock (`RwLock<HashMap<String, Arc<Mutex<...>>>>`) so slow I/O
/// against one scale never blocks service-port calls to other scales.
#[derive(Clone)]
pub struct ServicePortPool {
    factory: Arc<dyn ScaleDriverFactory>,
    sessions: Arc<RwLock<HashMap<String, SessionSlot>>>,
}

impl ServicePortPool {
    pub fn new(factory: Arc<dyn ScaleDriverFactory>) -> Self {
        Self {
            factory,
            sessions: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    async fn slot_for(&self, key: &str) -> SessionSlot {
        if let Some(slot) = self.sessions.read().await.get(key).cloned() {
            return slot;
        }
        let mut map = self.sessions.write().await;
        map.entry(key.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(None)))
            .clone()
    }

    async fn execute<T, F>(
        &self,
        op_name: &str,
        host: &str,
        port: Option<u16>,
        op: F,
    ) -> Result<T, AppError>
    where
        F: for<'a> Fn(
            &'a mut dyn ScaleServiceSession,
        ) -> Pin<Box<dyn Future<Output = Result<T, DriverError>> + Send + 'a>>,
    {
        let host_trimmed = host.trim();
        let key = format!("{host_trimmed}:{}", port.unwrap_or(DEFAULT_SERVICE_PORT));
        let slot = self.slot_for(&key).await;
        let mut guard = slot.lock().await;

        for attempt in 0..2 {
            let was_cached = guard.is_some();
            if !was_cached {
                let session = self
                    .factory
                    .connect_service_port(host_trimmed, port, SERVICE_CONNECT_TIMEOUT)
                    .await?;
                *guard = Some(session);
            }

            let Some(session) = guard.as_deref_mut() else {
                return Err(AppError::Driver(DriverError::NotConnected));
            };

            match op(session).await {
                Ok(val) => return Ok(val),
                Err(err) => {
                    let is_protocol_err = matches!(err, DriverError::Protocol { .. });
                    let should_retry = was_cached
                        && attempt == 0
                        && matches!(err, DriverError::Io(_) | DriverError::ConnectionFailed(_));

                    if !is_protocol_err {
                        *guard = None;
                    }
                    if should_retry {
                        tracing::warn!(
                            target: "openscale_app::service_port",
                            command = op_name,
                            target = %key,
                            error = %err,
                            "Cached service-port session failed; retrying with fresh connection"
                        );
                    } else {
                        return Err(AppError::Driver(err));
                    }
                }
            }
        }

        Err(AppError::Driver(DriverError::ConnectionFailed(format!(
            "service-port operation {op_name} failed for {key}"
        ))))
    }

    pub async fn read_weight(
        &self,
        host: &str,
        port: Option<u16>,
    ) -> Result<ServiceWeightReading, AppError> {
        self.execute("read_weight", host, port, |c| Box::pin(c.read_weight()))
            .await
    }

    pub async fn balance(&self, host: &str, port: Option<u16>) -> Result<String, AppError> {
        self.execute("balance", host, port, |c| Box::pin(c.balance_scale()))
            .await
    }

    pub async fn read_settings(
        &self,
        host: &str,
        port: Option<u16>,
    ) -> Result<ScaleSettings748, AppError> {
        self.execute("read_settings", host, port, |c| {
            Box::pin(c.read_scale_settings())
        })
        .await
    }

    pub async fn write_settings(
        &self,
        host: &str,
        port: Option<u16>,
        settings: &ScaleSettings748,
    ) -> Result<String, AppError> {
        let settings_owned = settings.clone();
        self.execute("write_settings", host, port, move |c| {
            let s = settings_owned.clone();
            Box::pin(async move { c.write_scale_settings(&s).await })
        })
        .await
    }

    pub async fn read_lcd(&self, host: &str, port: Option<u16>) -> Result<LcdFrame, AppError> {
        self.execute("read_lcd", host, port, |c| {
            Box::pin(c.read_display_bitmap())
        })
        .await
    }

    pub async fn send_key(
        &self,
        host: &str,
        port: Option<u16>,
        scan_code: u8,
        key_state: Option<u8>,
    ) -> Result<String, AppError> {
        self.execute("send_key", host, port, move |c| {
            Box::pin(async move {
                match key_state {
                    Some(ks) => c.write_keystroke(scan_code, ks).await,
                    None => c.tap_keystroke(scan_code).await,
                }
            })
        })
        .await
    }

    pub async fn read_diag_log(
        &self,
        host: &str,
        port: Option<u16>,
        log_type: &str,
    ) -> Result<Vec<String>, AppError> {
        let log_type_owned = log_type.to_string();
        self.execute("read_diag_log", host, port, move |c| {
            let lt = log_type_owned.clone();
            Box::pin(async move { c.read_diagnostic_log(&lt, false).await })
        })
        .await
    }

    pub async fn run_action(
        &self,
        host: &str,
        port: Option<u16>,
        action: &str,
    ) -> Result<String, AppError> {
        match action {
            "print_test" => {
                self.execute("action:print_test", host, port, |c| {
                    Box::pin(c.print_test_report())
                })
                .await
            }
            "cash_drawer" => {
                self.execute("action:cash_drawer", host, port, |c| {
                    Box::pin(c.activate_cash_drawer())
                })
                .await
            }
            "reboot" => {
                self.execute("action:reboot", host, port, |c| Box::pin(c.reboot()))
                    .await
            }
            "memory_plu" => {
                self.execute("action:memory_plu", host, port, |c| {
                    Box::pin(c.read_memory_details("PLU"))
                })
                .await
            }
            other => Err(AppError::Validation(format!(
                "unknown service action: {other}"
            ))),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::net::SocketAddr;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use async_trait::async_trait;
    use chrono::Utc;
    use openscale_domain::{Scale, ScaleFamily};
    use openscale_driver::{DiscoveredScale, ScaleDriver};

    use super::*;

    struct FlakyServiceSession {
        fail_first_io: bool,
    }

    #[async_trait]
    impl ScaleServiceSession for FlakyServiceSession {
        async fn read_weight(&mut self) -> Result<ServiceWeightReading, DriverError> {
            if self.fail_first_io {
                return Err(DriverError::ConnectionFailed("stale socket".to_string()));
            }
            Ok(ServiceWeightReading {
                raw: "1.250,kg,0,OK".to_string(),
                weight_display: "1.250".to_string(),
                status: "OK".to_string(),
            })
        }

        async fn balance_scale(&mut self) -> Result<String, DriverError> {
            Ok("OK".to_string())
        }

        async fn read_scale_settings(&mut self) -> Result<ScaleSettings748, DriverError> {
            ScaleSettings748::parse("1,A,B,C,D")
        }

        async fn write_scale_settings(
            &mut self,
            _settings: &ScaleSettings748,
        ) -> Result<String, DriverError> {
            Ok("OK".to_string())
        }

        async fn read_display_bitmap(&mut self) -> Result<LcdFrame, DriverError> {
            Ok(LcdFrame {
                width: 320,
                height: 128,
                bitmap: vec![],
                captured_at: Utc::now(),
            })
        }

        async fn write_keystroke(
            &mut self,
            _scan_code: u8,
            _key_state: u8,
        ) -> Result<String, DriverError> {
            Ok("OK".to_string())
        }

        async fn tap_keystroke(&mut self, _scan_code: u8) -> Result<String, DriverError> {
            Ok("OK".to_string())
        }

        async fn read_diagnostic_log(
            &mut self,
            _log_type: &str,
            _clear: bool,
        ) -> Result<Vec<String>, DriverError> {
            Ok(vec!["entry-1".to_string()])
        }

        async fn print_test_report(&mut self) -> Result<String, DriverError> {
            Ok("PRINTED".to_string())
        }

        async fn activate_cash_drawer(&mut self) -> Result<String, DriverError> {
            Ok("OPEN".to_string())
        }

        async fn reboot(&mut self) -> Result<String, DriverError> {
            Ok("REBOOTING".to_string())
        }

        async fn read_memory_details(&mut self, _section: &str) -> Result<String, DriverError> {
            Ok("MEM".to_string())
        }
    }

    struct MockServiceFactory {
        connects: AtomicUsize,
        fail_on_connect_index: usize,
    }

    #[async_trait]
    impl ScaleDriverFactory for MockServiceFactory {
        fn create_driver(&self, _scale: &Scale, _io_timeout: Duration) -> Box<dyn ScaleDriver> {
            unreachable!("not used in service port unit test")
        }

        fn create_driver_for_endpoint(
            &self,
            _family: ScaleFamily,
            _host: &str,
            _port: Option<u16>,
            _io_timeout: Duration,
        ) -> Box<dyn ScaleDriver> {
            unreachable!("not used in service port unit test")
        }

        async fn connect_service_port(
            &self,
            _host: &str,
            _port: Option<u16>,
            _timeout: Duration,
        ) -> Result<Box<dyn ScaleServiceSession>, DriverError> {
            let idx = self.connects.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(FlakyServiceSession {
                fail_first_io: idx == self.fail_on_connect_index,
            }))
        }

        async fn discover_scales(
            &self,
            _timeout: Duration,
            _extra_xs_targets: &[SocketAddr],
            _extra_xti_targets: &[SocketAddr],
        ) -> Result<Vec<DiscoveredScale>, DriverError> {
            Ok(vec![])
        }
    }

    #[tokio::test]
    async fn service_pool_caches_sessions_retries_stale_and_validates_actions() {
        let factory = Arc::new(MockServiceFactory {
            connects: AtomicUsize::new(0),
            fail_on_connect_index: 99,
        });
        let pool = ServicePortPool::new(factory.clone());

        // First call opens a session; second call reuses it.
        let r1 = pool.read_weight("192.168.1.10", None).await.unwrap();
        assert_eq!(r1.weight_display, "1.250");
        let _ = pool.balance("192.168.1.10", None).await.unwrap();
        assert_eq!(factory.connects.load(Ordering::SeqCst), 1);

        // Unknown action fails with Validation error without touching the socket.
        assert!(matches!(
            pool.run_action("192.168.1.10", None, "invalid_action")
                .await,
            Err(AppError::Validation(_))
        ));

        // Stale cached session triggers one automatic reconnect and succeeds.
        let flaky_factory = Arc::new(MockServiceFactory {
            connects: AtomicUsize::new(0),
            fail_on_connect_index: 0,
        });
        let flaky_pool = ServicePortPool::new(flaky_factory.clone());
        // Seed the cached session via balance (which succeeds), then read_weight fails with ConnectionFailed and retries.
        let _ = flaky_pool.balance("192.168.1.11", None).await.unwrap();
        let r2 = flaky_pool.read_weight("192.168.1.11", None).await.unwrap();
        assert_eq!(r2.weight_display, "1.250");
        assert_eq!(flaky_factory.connects.load(Ordering::SeqCst), 2);
    }
}
