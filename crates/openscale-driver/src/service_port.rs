use async_trait::async_trait;
use serde::{Deserialize, Serialize};

use crate::error::DriverError;
use crate::events::LcdFrame;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ServiceWeightReading {
    pub raw: String,
    pub weight_display: String,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleSettings748 {
    pub version: String,
    pub bank1: String,
    pub bank2: String,
    pub bank3: String,
    pub bank4: String,
}

impl ScaleSettings748 {
    pub fn parse(raw: &str) -> Result<Self, DriverError> {
        let parts: Vec<&str> = raw.trim().split(',').collect();
        if parts.len() < 5 {
            return Err(DriverError::Protocol {
                code: None,
                message: format!("invalid #748 configuration string: {raw:?}"),
            });
        }
        Ok(Self {
            version: parts[0].to_string(),
            bank1: parts[1].to_string(),
            bank2: parts[2].to_string(),
            bank3: parts[3].to_string(),
            bank4: parts[4].to_string(),
        })
    }

    pub fn format(&self) -> String {
        format!(
            "{},{},{},{},{}",
            self.version, self.bank1, self.bank2, self.bank3, self.bank4
        )
    }
}

/// Asynchronous session abstraction for scale diagnostic / service ports (e.g. XS `28822`).
#[async_trait]
pub trait ScaleServiceSession: Send + Sync {
    async fn read_weight(&mut self) -> Result<ServiceWeightReading, DriverError>;
    async fn balance_scale(&mut self) -> Result<String, DriverError>;
    async fn read_scale_settings(&mut self) -> Result<ScaleSettings748, DriverError>;
    async fn write_scale_settings(
        &mut self,
        settings: &ScaleSettings748,
    ) -> Result<String, DriverError>;
    async fn read_display_bitmap(&mut self) -> Result<LcdFrame, DriverError>;
    async fn write_keystroke(
        &mut self,
        scan_code: u8,
        key_state: u8,
    ) -> Result<String, DriverError>;
    async fn tap_keystroke(&mut self, scan_code: u8) -> Result<String, DriverError>;
    async fn read_diagnostic_log(
        &mut self,
        log_type: &str,
        clear: bool,
    ) -> Result<Vec<String>, DriverError>;
    async fn print_test_report(&mut self) -> Result<String, DriverError>;
    async fn activate_cash_drawer(&mut self) -> Result<String, DriverError>;
    async fn reboot(&mut self) -> Result<String, DriverError>;
    async fn read_memory_details(&mut self, section: &str) -> Result<String, DriverError>;
}
