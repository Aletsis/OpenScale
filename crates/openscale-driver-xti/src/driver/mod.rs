mod config;
mod scale_driver;
#[cfg(test)]
mod tests;

use std::collections::BTreeMap;
use std::time::Duration;

use openscale_driver::DriverError;
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;
use uuid::Uuid;

use crate::protocol::{
    ResponseBatch, XTI_DATA_PORT, XtiBanner, encode_instruction, read_response_batch,
};

#[derive(Debug, Clone)]
pub struct XtiDriverConfig {
    pub host: String,
    pub port: u16,
    pub io_timeout: Duration,
    pub store_id: Uuid,
}

impl XtiDriverConfig {
    pub fn new(host: impl Into<String>, store_id: Uuid) -> Self {
        Self {
            host: host.into(),
            port: XTI_DATA_PORT,
            io_timeout: Duration::from_secs(5),
            store_id,
        }
    }
}

/// Persistent TCP driver for Avery Berkel XTi / XTRA scales (`XtraDataPort`).
pub struct XtiDriver {
    config: XtiDriverConfig,
    stream: Option<TcpStream>,
    banner: Option<XtiBanner>,
}

impl XtiDriver {
    pub fn new(config: XtiDriverConfig) -> Self {
        Self {
            config,
            stream: None,
            banner: None,
        }
    }

    pub fn banner(&self) -> Option<&XtiBanner> {
        self.banner.as_ref()
    }

    pub(super) fn read_timeout_for(&self, table_id: &str, action_id: &str) -> Duration {
        // Large bulk reads (e.g. PLU:READ with 7,000+ records or MEDIA:READ with 200+ blobs
        // over Wi-Fi) transfer the entire table in one response batch and need a wider deadline.
        if action_id == "READ" {
            let min_secs = if matches!(table_id, "PLU" | "MEDIA") {
                90
            } else {
                30
            };
            self.config.io_timeout.max(Duration::from_secs(min_secs))
        } else {
            self.config.io_timeout
        }
    }

    /// Returns true when XTi firmware signals "record not found" on a `READONE` query
    /// (`STATUS=6`, e.g. `Result=1001 *location*/driverbase.cpp[3518]:CheckAndThrowException`).
    pub(super) fn is_readone_not_found(status: &str) -> bool {
        status == "6"
    }

    pub(super) async fn send_read_one(
        &mut self,
        table_id: &str,
        fields: &[(String, Vec<u8>)],
    ) -> Result<Option<BTreeMap<String, Vec<u8>>>, DriverError> {
        match self.send_instruction(table_id, "READONE", fields).await {
            Ok(batch) => Ok(batch.records.into_iter().next()),
            Err(DriverError::NotFound) => Ok(None),
            Err(err) => Err(err),
        }
    }

    pub(super) async fn send_instruction(
        &mut self,
        table_id: &str,
        action_id: &str,
        fields: &[(String, Vec<u8>)],
    ) -> Result<ResponseBatch, DriverError> {
        let read_timeout = self.read_timeout_for(table_id, action_id);
        self.send_instruction_with_timeout(table_id, action_id, fields, read_timeout)
            .await
    }

    pub(super) async fn send_instruction_with_timeout(
        &mut self,
        table_id: &str,
        action_id: &str,
        fields: &[(String, Vec<u8>)],
        read_timeout: Duration,
    ) -> Result<ResponseBatch, DriverError> {
        let payload = encode_instruction(table_id, action_id, fields);
        let write_timeout = self.config.io_timeout;

        let batch_res: Result<ResponseBatch, DriverError> = {
            let stream = self.stream.as_mut().ok_or(DriverError::NotConnected)?;
            async {
                tokio::time::timeout(write_timeout, stream.write_all(&payload))
                    .await
                    .map_err(|_| DriverError::Timeout)??;
                tokio::time::timeout(write_timeout, stream.flush())
                    .await
                    .map_err(|_| DriverError::Timeout)??;
                let batch = tokio::time::timeout(read_timeout, read_response_batch(stream))
                    .await
                    .map_err(|_| DriverError::Timeout)??;
                Ok(batch)
            }
            .await
        };

        let batch = match batch_res {
            Ok(batch) => batch,
            Err(err) => {
                tracing::warn!(
                    host = %self.config.host,
                    port = self.config.port,
                    table = table_id,
                    action = action_id,
                    error = %err,
                    "XTi instruction failed"
                );
                if matches!(err, DriverError::Io(_) | DriverError::Timeout) {
                    self.stream = None;
                    self.banner = None;
                }
                return Err(err);
            }
        };

        if !batch.is_ok() {
            if action_id == "READONE" && Self::is_readone_not_found(batch.status()) {
                tracing::debug!(
                    host = %self.config.host,
                    port = self.config.port,
                    table = table_id,
                    action = action_id,
                    status = %batch.status(),
                    message = ?batch.message(),
                    "XTi READONE record not found"
                );
                return Err(DriverError::NotFound);
            }
            tracing::warn!(
                host = %self.config.host,
                table = table_id,
                action = action_id,
                status = %batch.status(),
                message = ?batch.message(),
                "XTi instruction returned non-OK status"
            );
            return Err(DriverError::Protocol {
                code: batch.status().parse::<i32>().ok(),
                message: batch.message().map(ToOwned::to_owned).unwrap_or_else(|| {
                    format!(
                        "{table_id}:{action_id} failed with STATUS={}",
                        batch.status()
                    )
                }),
            });
        }

        tracing::debug!(
            host = %self.config.host,
            table = table_id,
            action = action_id,
            records = batch.records.len(),
            "XTi instruction completed"
        );
        Ok(batch)
    }
}
