use chrono::{DateTime, Utc};
use openscale_domain::ScaleFamily;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
/// Current connection lifecycle state reported for a scale.
pub enum ConnectionState {
    /// No active connection exists.
    Disconnected,
    /// The driver is establishing a connection.
    Connecting,
    /// The driver has an active connection.
    Connected,
    /// The driver is attempting to restore a lost connection.
    Reconnecting,
    /// A connection-related error prevents normal communication.
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// A scale found during network discovery.
pub struct DiscoveredScale {
    /// Protocol family used to communicate with the discovered scale.
    pub family: ScaleFamily,
    /// Network address of the scale.
    pub ip_address: String,
    /// Port used for the scale's primary data protocol.
    pub data_port: u16,
    /// Optional port used by a separate service protocol.
    pub service_port: Option<u16>,
    /// Model name reported during discovery, if available.
    pub model: Option<String>,
    /// Serial number reported during discovery, if available.
    pub serial_number: Option<String>,
    /// Hardware MAC address, if the protocol exposes it.
    pub mac_address: Option<String>,
    /// Firmware version reported during discovery, if available.
    pub firmware_version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Identity and firmware metadata reported by a connected scale.
pub struct ScaleInfo {
    /// Protocol family used to communicate with the scale.
    pub family: ScaleFamily,
    /// Human-readable model identifier.
    pub model: String,
    /// Manufacturer serial number, when provided by the scale.
    pub serial_number: Option<String>,
    /// Firmware version currently installed on the scale.
    pub firmware_version: String,
    /// Protocol version negotiated or reported by the scale, if available.
    pub protocol_version: Option<String>,
    /// Hardware MAC address, if available.
    pub mac_address: Option<String>,
    /// Whether this scale requires authentication for communication.
    pub requires_auth: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
/// Date and time fields used to read or set the scale's internal clock.
pub struct ScaleDateTime {
    /// Calendar year.
    pub year: u16,
    /// Month number, from 1 through 12.
    pub month: u8,
    /// Day of the month.
    pub day: u8,
    /// Hour in 24-hour format.
    pub hour: u8,
    /// Minute within the hour.
    pub minute: u8,
    /// Second within the minute.
    pub second: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
/// A point-in-time weight measurement received from the scale.
pub struct LiveWeight {
    /// Gross measured weight in grams, before subtracting tare.
    pub gross_grams: i64,
    /// Tare weight in grams.
    pub tare_grams: i64,
    /// Net weight in grams, after subtracting tare.
    pub net_grams: i64,
    /// Whether the scale considers the measurement stable.
    pub is_stable: bool,
    /// Whether the scale considers the platform to be at zero.
    pub is_zero: bool,
    /// UTC timestamp at which the measurement was captured.
    pub captured_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
/// Captured monochrome image of the scale's LCD.
pub struct LcdFrame {
    /// Frame width in pixels.
    pub width: u16,
    /// Frame height in pixels.
    pub height: u16,
    /// Raw 1-bpp packed bitmap bytes (e.g. 320x128 -> 5120 bytes).
    pub bitmap: Vec<u8>,
    /// UTC timestamp at which the frame was captured.
    pub captured_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
/// An event emitted by a driver to report asynchronous scale activity.
pub enum ScaleEvent {
    /// The connection lifecycle state of a scale changed.
    ConnectionChanged {
        /// Identifier of the registered scale.
        scale_id: Uuid,
        /// Its new connection state.
        state: ConnectionState,
        /// Optional human-readable context about the state change.
        message: Option<String>,
    },
    /// A new live-weight measurement was received.
    LiveWeightUpdated {
        /// Identifier of the registered scale.
        scale_id: Uuid,
        /// Most recently captured measurement.
        weight: LiveWeight,
    },
    /// A new LCD image was captured.
    LcdFrameUpdated {
        /// Identifier of the registered scale.
        scale_id: Uuid,
        /// Most recently captured display frame.
        frame: LcdFrame,
    },
    /// The connected device's serial number differs from the registered identity.
    IdentityConflict {
        /// Identifier of the registered scale.
        scale_id: Uuid,
        /// Address from which the conflicting device responded.
        ip_address: String,
        /// Serial number expected for the registered scale.
        expected_serial: String,
        /// Serial number actually reported by the responding device.
        actual_serial: String,
    },
    /// A synchronization batch was retried, with its outcome counts.
    SyncRetried {
        /// Identifier of the registered scale.
        scale_id: Uuid,
        /// Number of records sent successfully.
        sent: usize,
        /// Number of records that failed to send.
        failed: usize,
    },
}
