use std::time::Duration;

use openscale_domain::{Permission, ScaleFamily};
use openscale_driver::{LcdFrame, ScaleSettings748, ServiceWeightReading};
use serde_json::json;

use crate::error::AppError;
use crate::service::OpenScaleApp;

const EPHEMERAL_IO_TIMEOUT: Duration = Duration::from_secs(5);

impl OpenScaleApp {
    // --- Service Port (e.g. XS TCP 28822) ---

    pub async fn service_read_weight(
        &self,
        host: &str,
        port: Option<u16>,
    ) -> Result<ServiceWeightReading, AppError> {
        self.authorize(Permission::ServiceConsole)?;
        self.service_port.read_weight(host, port).await
    }

    pub async fn service_balance(&self, host: &str, port: Option<u16>) -> Result<String, AppError> {
        self.authorize(Permission::ServiceConsole)?;
        self.service_port.balance(host, port).await
    }

    pub async fn service_read_settings(
        &self,
        host: &str,
        port: Option<u16>,
    ) -> Result<ScaleSettings748, AppError> {
        self.authorize(Permission::ScaleSettings)?;
        self.service_port.read_settings(host, port).await
    }

    pub async fn service_write_settings(
        &self,
        host: &str,
        port: Option<u16>,
        settings: &ScaleSettings748,
    ) -> Result<String, AppError> {
        self.authorize(Permission::ScaleSettings)?;
        let res = self
            .service_port
            .write_settings(host, port, settings)
            .await?;
        self.record_audit(
            "service_write_settings",
            "hardware_endpoint",
            Some(host.to_string()),
            Some(json!({ "port": port })),
        )
        .await;
        Ok(res)
    }

    pub async fn service_read_lcd(
        &self,
        host: &str,
        port: Option<u16>,
    ) -> Result<LcdFrame, AppError> {
        self.authorize(Permission::RemoteControl)?;
        self.service_port.read_lcd(host, port).await
    }

    pub async fn service_send_key(
        &self,
        host: &str,
        port: Option<u16>,
        scan_code: u8,
        key_state: Option<u8>,
    ) -> Result<String, AppError> {
        self.authorize(Permission::RemoteControl)?;
        self.service_port
            .send_key(host, port, scan_code, key_state)
            .await
    }

    pub async fn service_read_diag_log(
        &self,
        host: &str,
        port: Option<u16>,
        log_type: &str,
    ) -> Result<Vec<String>, AppError> {
        self.authorize(Permission::ServiceConsole)?;
        self.service_port.read_diag_log(host, port, log_type).await
    }

    pub async fn service_action(
        &self,
        host: &str,
        port: Option<u16>,
        action: &str,
    ) -> Result<String, AppError> {
        self.authorize(Permission::ServiceConsole)?;
        let res = self.service_port.run_action(host, port, action).await?;
        self.record_audit(
            "service_action",
            "hardware_endpoint",
            Some(host.to_string()),
            Some(json!({ "port": port, "action": action })),
        )
        .await;
        Ok(res)
    }

    // --- Hardware Configuration, Diagnostics & Raw Label Records ---
    // Routes through the scale's persistent actor in `ScaleManager` whenever the endpoint is
    // registered (preventing competing TCP connections on XS 3001 / XTi 3002), and falls back
    // to an ephemeral driver from `ScaleDriverFactory` for unregistered endpoints.

    pub async fn read_machine_config(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
        machine_id: Option<String>,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::ScaleSettings)?;
        if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            return handle.read_machine_config_json(machine_id).await;
        }
        let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
            family,
            host,
            port,
            EPHEMERAL_IO_TIMEOUT,
        );
        driver.connect().await?;
        let res = driver.read_machine_config_json(machine_id.as_deref()).await;
        let _ = driver.disconnect().await;
        Ok(res?)
    }

    pub async fn write_machine_config(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
        machine_id: Option<String>,
        payload: serde_json::Value,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::ScaleSettings)?;
        let result = if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            handle
                .write_machine_config_json(machine_id.clone(), payload)
                .await?
        } else {
            let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
                family,
                host,
                port,
                EPHEMERAL_IO_TIMEOUT,
            );
            driver.connect().await?;
            let res = driver
                .write_machine_config_json(machine_id.as_deref(), payload)
                .await;
            let _ = driver.disconnect().await;
            res?
        };
        self.record_audit(
            "write_machine_config",
            "hardware_endpoint",
            Some(host.to_string()),
            Some(
                json!({ "family": format!("{family:?}"), "port": port, "machine_id": machine_id }),
            ),
        )
        .await;
        Ok(result)
    }

    pub async fn read_network_config(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::NetworkConfig)?;
        if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            return handle.read_network_config_json().await;
        }
        let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
            family,
            host,
            port,
            EPHEMERAL_IO_TIMEOUT,
        );
        driver.connect().await?;
        let res = driver.read_network_config_json().await;
        let _ = driver.disconnect().await;
        Ok(res?)
    }

    pub async fn write_network_config(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
        payload: serde_json::Value,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::NetworkConfig)?;
        let result = if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            handle.write_network_config_json(payload).await?
        } else {
            let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
                family,
                host,
                port,
                EPHEMERAL_IO_TIMEOUT,
            );
            driver.connect().await?;
            let res = driver.write_network_config_json(payload).await;
            let _ = driver.disconnect().await;
            res?
        };
        self.record_audit(
            "write_network_config",
            "hardware_endpoint",
            Some(host.to_string()),
            Some(json!({ "family": format!("{family:?}"), "port": port })),
        )
        .await;
        Ok(result)
    }

    pub async fn list_local_printers(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::ServiceConsole)?;
        if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            return handle.list_local_printers_json().await;
        }
        let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
            family,
            host,
            port,
            EPHEMERAL_IO_TIMEOUT,
        );
        driver.connect().await?;
        let res = driver.list_local_printers_json().await;
        let _ = driver.disconnect().await;
        Ok(res?)
    }

    pub async fn write_local_printer(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
        printer_id: u32,
        payload: serde_json::Value,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::ScaleSettings)?;
        let result = if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            handle.write_local_printer_json(printer_id, payload).await?
        } else {
            let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
                family,
                host,
                port,
                EPHEMERAL_IO_TIMEOUT,
            );
            driver.connect().await?;
            let res = driver.write_local_printer_json(printer_id, payload).await;
            let _ = driver.disconnect().await;
            res?
        };
        self.record_audit(
            "write_local_printer",
            "hardware_endpoint",
            Some(host.to_string()),
            Some(
                json!({ "family": format!("{family:?}"), "port": port, "printer_id": printer_id }),
            ),
        )
        .await;
        Ok(result)
    }

    pub async fn list_printers(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::ServiceConsole)?;
        if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            return handle.list_printers_json().await;
        }
        let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
            family,
            host,
            port,
            EPHEMERAL_IO_TIMEOUT,
        );
        driver.connect().await?;
        let res = driver.list_printers_json().await;
        let _ = driver.disconnect().await;
        Ok(res?)
    }

    pub async fn read_asset_info(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::ServiceConsole)?;
        if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            return handle.read_asset_info_json().await;
        }
        let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
            family,
            host,
            port,
            EPHEMERAL_IO_TIMEOUT,
        );
        driver.connect().await?;
        let res = driver.read_asset_info_json().await;
        let _ = driver.disconnect().await;
        Ok(res?)
    }

    pub async fn read_diagnostics(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::ServiceConsole)?;
        if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            return handle.read_diagnostics_json().await;
        }
        let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
            family,
            host,
            port,
            EPHEMERAL_IO_TIMEOUT,
        );
        driver.connect().await?;
        let res = driver.read_diagnostics_json().await;
        let _ = driver.disconnect().await;
        Ok(res?)
    }

    pub async fn reboot_scale(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
        mode: String,
    ) -> Result<(), AppError> {
        self.authorize(Permission::RebootScale)?;
        if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            handle.reboot_scale(mode.clone()).await?;
        } else {
            let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
                family,
                host,
                port,
                EPHEMERAL_IO_TIMEOUT,
            );
            driver.connect().await?;
            let res = driver.reboot_scale(&mode).await;
            let _ = driver.disconnect().await;
            res?;
        }
        self.record_audit(
            "reboot_scale",
            "hardware_endpoint",
            Some(host.to_string()),
            Some(json!({ "family": format!("{family:?}"), "port": port, "mode": mode })),
        )
        .await;
        Ok(())
    }

    pub async fn list_operator_roles(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::ServiceConsole)?;
        if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            return handle.list_operator_roles_json().await;
        }
        let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
            family,
            host,
            port,
            EPHEMERAL_IO_TIMEOUT,
        );
        driver.connect().await?;
        let res = driver.list_operator_roles_json().await;
        let _ = driver.disconnect().await;
        Ok(res?)
    }

    pub async fn list_label_format_records(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::ServiceConsole)?;
        if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            return handle.list_label_format_records_json().await;
        }
        let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
            family,
            host,
            port,
            EPHEMERAL_IO_TIMEOUT,
        );
        driver.connect().await?;
        let res = driver.list_label_format_records_json().await;
        let _ = driver.disconnect().await;
        Ok(res?)
    }

    pub async fn read_label_format_record(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
        pfid: u8,
    ) -> Result<serde_json::Value, AppError> {
        self.authorize(Permission::ServiceConsole)?;
        if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            return handle.read_label_format_record_json(pfid).await;
        }
        let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
            family,
            host,
            port,
            EPHEMERAL_IO_TIMEOUT,
        );
        driver.connect().await?;
        let res = driver.read_label_format_record_json(pfid).await;
        let _ = driver.disconnect().await;
        Ok(res?)
    }

    pub async fn write_label_format_record(
        &self,
        family: ScaleFamily,
        host: &str,
        port: Option<u16>,
        payload: serde_json::Value,
    ) -> Result<(), AppError> {
        self.authorize(Permission::ScaleSettings)?;
        if let Some(handle) = self.scales.get_by_endpoint(family, host, port).await {
            handle.write_label_format_record_json(payload).await?;
        } else {
            let mut driver = self.scales.driver_factory().create_driver_for_endpoint(
                family,
                host,
                port,
                EPHEMERAL_IO_TIMEOUT,
            );
            driver.connect().await?;
            let res = driver.write_label_format_record_json(payload).await;
            let _ = driver.disconnect().await;
            res?;
        }
        self.record_audit(
            "write_label_format_record",
            "hardware_endpoint",
            Some(host.to_string()),
            Some(json!({ "family": format!("{family:?}"), "port": port })),
        )
        .await;
        Ok(())
    }
}
