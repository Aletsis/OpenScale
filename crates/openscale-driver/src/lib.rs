//! Shared interfaces and data types for communicating with weighing scales.
//!
//! Protocol-specific crates implement [`ScaleDriver`] and use these common
//! capabilities, events, and errors to integrate with the application.

/// Describes the protocol features and data limits supported by a driver.
pub mod capabilities;
/// Shared multi-interface UDP discovery helpers (broadcast, directed broadcast, unicast, retries).
pub mod discovery;
/// Defines errors that can occur while communicating with a scale.
pub mod error;
/// Defines scale discovery results, state, metadata, measurements, and events.
pub mod events;
/// Defines the factory abstraction for creating drivers and discovering scales.
pub mod factory;
/// Defines the diagnostic/service-port session abstraction and shared DTOs.
pub mod service_port;
/// Defines the common asynchronous operations implemented by scale drivers.
pub mod trait_def;

pub use capabilities::{DidRange, DriverCapabilities};
pub use error::DriverError;
pub use events::{
    ConnectionState, DiscoveredScale, LcdFrame, LiveWeight, ScaleDateTime, ScaleEvent, ScaleInfo,
};
pub use factory::ScaleDriverFactory;
pub use service_port::{ScaleServiceSession, ScaleSettings748, ServiceWeightReading};
pub use trait_def::ScaleDriver;
