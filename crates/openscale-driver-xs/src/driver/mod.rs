mod config;
mod scale_driver;
#[cfg(test)]
mod tests;

use std::time::Duration;

use openscale_driver::DriverError;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use uuid::Uuid;

use crate::protocol::{AbCmdHeader, HEADER_LEN, MAX_DATA_BLOCK_SIZE, STATUS_SUCCESS, XS_DATA_PORT};

#[derive(Debug, Clone)]
pub struct XsDriverConfig {
    pub host: String,
    pub port: u16,
    pub io_timeout: Duration,
    pub store_id: Uuid,
}

impl XsDriverConfig {
    pub fn new(host: impl Into<String>, store_id: Uuid) -> Self {
        Self {
            host: host.into(),
            port: XS_DATA_PORT,
            io_timeout: Duration::from_secs(5),
            store_id,
        }
    }
}

/// Persistent TCP driver for Avery Berkel XS / M-Series scales (`MSeriesProtocol`).
pub struct XsDriver {
    config: XsDriverConfig,
    stream: Option<TcpStream>,
    sequence: u32,
}

impl XsDriver {
    pub fn new(config: XsDriverConfig) -> Self {
        Self {
            config,
            stream: None,
            sequence: 0,
        }
    }

    fn next_seq(&mut self) -> u32 {
        self.sequence = self.sequence.wrapping_add(1);
        self.sequence
    }

    /// Sends a command using MSeriesProtocol's lockstep stop-and-wait multi-block framing:
    /// each block (atomic 51 B header + up to 500 B chunk) is sent in a single `write_all()`
    /// and followed immediately by reading the scale's corresponding response block.
    pub(super) async fn send_command(
        &mut self,
        command_type: u16,
        action: u8,
        cvn: u16,
        payload: &[u8],
    ) -> Result<(i16, Vec<u8>), DriverError> {
        let seq = self.next_seq();
        let req_header = AbCmdHeader::new_request(command_type, action, cvn, seq);
        let timeout = self.config.io_timeout;

        let result = {
            let stream = self.stream.as_mut().ok_or(DriverError::NotConnected)?;
            Self::exchange_blocks(stream, req_header, payload, timeout).await
        };

        if matches!(result, Err(DriverError::Io(_) | DriverError::Timeout)) {
            tracing::warn!(
                host = %self.config.host,
                port = self.config.port,
                command = command_type,
                action,
                seq,
                "XS command transport error; dropping TCP session"
            );
            self.stream = None;
        } else if let Err(ref err) = result {
            tracing::warn!(
                host = %self.config.host,
                port = self.config.port,
                command = command_type,
                action,
                seq,
                error = %err,
                "XS command failed"
            );
        } else if let Ok((status, ref resp)) = result {
            tracing::debug!(
                host = %self.config.host,
                command = command_type,
                action,
                seq,
                status,
                response_bytes = resp.len(),
                "XS command completed"
            );
        }

        result
    }

    pub(super) async fn exchange_blocks(
        stream: &mut TcpStream,
        mut req_header: AbCmdHeader,
        payload: &[u8],
        timeout: Duration,
    ) -> Result<(i16, Vec<u8>), DriverError> {
        let send_total = if payload.is_empty() {
            1usize
        } else {
            payload.len().div_ceil(MAX_DATA_BLOCK_SIZE)
        };
        if send_total > usize::from(u8::MAX) {
            return Err(DriverError::Protocol {
                code: None,
                message: format!("payload requires {send_total} blocks (> 255)"),
            });
        }

        let mut block: u8 = 1;
        let mut total: u8 = send_total as u8;
        let mut assembled = Vec::new();
        let mut last_status: i16 = STATUS_SUCCESS;

        while block <= total {
            let chunk_offset = usize::from(block - 1) * MAX_DATA_BLOCK_SIZE;
            let chunk: &[u8] = if chunk_offset < payload.len() {
                let end = (chunk_offset + MAX_DATA_BLOCK_SIZE).min(payload.len());
                &payload[chunk_offset..end]
            } else {
                &[]
            };

            req_header.block_num = block;
            req_header.num_blocks = total;
            let hdr_bytes = req_header.encode(chunk.len())?;

            // Critical XS rule: header (51 B) + chunk must be sent in a single write_all()
            let mut frame = Vec::with_capacity(HEADER_LEN + chunk.len());
            frame.extend_from_slice(&hdr_bytes);
            frame.extend_from_slice(chunk);

            tokio::time::timeout(timeout, stream.write_all(&frame))
                .await
                .map_err(|_| DriverError::Timeout)??;
            tokio::time::timeout(timeout, stream.flush())
                .await
                .map_err(|_| DriverError::Timeout)??;

            let mut hdr_buf = [0u8; HEADER_LEN];
            tokio::time::timeout(timeout, stream.read_exact(&mut hdr_buf))
                .await
                .map_err(|_| DriverError::Timeout)??;

            let resp_hdr = AbCmdHeader::decode(&hdr_buf)?;
            last_status = resp_hdr.status;

            let chunk_len = resp_hdr.payload_len();
            if chunk_len > 0 {
                let start = assembled.len();
                assembled.resize(start + chunk_len, 0);
                tokio::time::timeout(timeout, stream.read_exact(&mut assembled[start..]))
                    .await
                    .map_err(|_| DriverError::Timeout)??;
            }

            if last_status != STATUS_SUCCESS {
                break;
            }
            if resp_hdr.num_blocks > total {
                total = resp_hdr.num_blocks;
            }
            if block == u8::MAX {
                break;
            }
            block += 1;
        }

        Ok((last_status, assembled))
    }
}
