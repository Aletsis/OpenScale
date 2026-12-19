//! Periodic reachability checks, identity verification, and reconnect-triggered sync retries.

use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use chrono::{DateTime, Utc};
use openscale_domain::ScaleStatus;
use openscale_driver::ConnectionState;
use serde::{Deserialize, Serialize};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::MissedTickBehavior;
use uuid::Uuid;

use crate::error::AppError;
use crate::service::OpenScaleApp;

fn in_flight_retries() -> &'static Mutex<HashSet<Uuid>> {
    static IN_FLIGHT: OnceLock<Mutex<HashSet<Uuid>>> = OnceLock::new();
    IN_FLIGHT.get_or_init(|| Mutex::new(HashSet::new()))
}

/// Default periodic interval between background scale connectivity checks.
pub const DEFAULT_HEALTH_CHECK_INTERVAL: Duration = Duration::from_secs(15);

/// Outcome and observed identity information from one scale health check.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScaleHealthCheckResult {
    pub scale_id: Uuid,
    pub previous_status: ScaleStatus,
    pub status: ScaleStatus,
    pub last_seen_at: Option<DateTime<Utc>>,
    pub checked_at: DateTime<Utc>,
    pub error: Option<String>,
    #[serde(default)]
    pub detected_serial: Option<String>,
    #[serde(default)]
    pub identity_conflict: Option<String>,
}

/// Checks a single scale's live network reachability, persists its status in SQLite,
/// and emits a `ScaleEvent::ConnectionChanged` event when its status transitions.
/// A reachable device with a conflicting serial number is marked as an identity error.
pub async fn check_scale_health(
    app: &OpenScaleApp,
    scale_id: Uuid,
) -> Result<ScaleHealthCheckResult, AppError> {
    let scale = app
        .scale_repo()
        .get_by_id(app.store_id, scale_id)
        .await?
        .ok_or(AppError::ScaleNotRegistered(scale_id))?;

    let handle = match app.scales.get(scale_id).await {
        Ok(h) => h,
        Err(AppError::ScaleNotRegistered(_)) => app.scales.register_scale(&scale).await,
        Err(err) => return Err(err),
    };

    let previous_status = scale.status;
    let checked_at = Utc::now();

    match handle.health_check().await {
        Ok(()) => {
            let mut detected_serial: Option<String> = None;
            let mut identity_conflict: Option<String> = None;

            // Verify physical identity (serial number / MAC) when missing or on status transition.
            if (scale.serial_number.is_none() || previous_status != ScaleStatus::Online)
                && let Ok(info) = handle.get_info().await
            {
                detected_serial = info
                    .serial_number
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);

                if let Some(ref actual_sn) = detected_serial {
                    match scale
                        .serial_number
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        Some(expected_sn) if !expected_sn.eq_ignore_ascii_case(actual_sn) => {
                            let msg = format!(
                                "IP {} pertenece a serie {} pero respondió serie {}",
                                scale.ip_address, expected_sn, actual_sn
                            );
                            tracing::error!(
                                scale_id = %scale_id,
                                scale_name = %scale.name,
                                ip = %scale.ip_address,
                                expected_serial = %expected_sn,
                                detected_serial = %actual_sn,
                                "Scale identity conflict detected during health check"
                            );
                            identity_conflict = Some(msg);
                            app.scales.emit_identity_conflict(
                                scale_id,
                                scale.ip_address.clone(),
                                expected_sn.to_string(),
                                actual_sn.clone(),
                            );
                        }
                        None => {
                            // Backfill missing serial/MAC automatically once discovered
                            let mut updated = scale.clone();
                            updated.serial_number = Some(actual_sn.clone());
                            if updated.mac_address.is_none() {
                                updated.mac_address = info.mac_address.clone();
                            }
                            updated.meta.updated_at = checked_at;
                            let _ = app.scale_repo().upsert(&updated).await;
                        }
                        _ => {}
                    }
                }
            }

            let next_status = if identity_conflict.is_some() {
                ScaleStatus::Error
            } else {
                ScaleStatus::Online
            };

            app.scale_repo()
                .update_status(app.store_id, scale_id, next_status, Some(checked_at))
                .await?;

            if previous_status != next_status {
                let conn_state = if next_status == ScaleStatus::Error {
                    ConnectionState::Error
                } else {
                    ConnectionState::Connected
                };
                app.scales
                    .emit_connection_changed(scale_id, conn_state, identity_conflict.clone());
            }

            // Automatically retry network-failed outbox items when a scale reconnects (never
            // auto-retries protocol rejections, which stay queued for manual review). Department
            // moves are also resumed while the scale stays online: the app may have been closed
            // halfway, or the scale may have been back before anyone noticed it was gone.
            let resume = next_status == ScaleStatus::Online
                && !app.sync.review_pending(scale_id).await?
                && (previous_status != next_status
                    || app.sync.has_runnable_moves(scale_id).await?);
            if resume {
                let should_spawn = in_flight_retries()
                    .lock()
                    .map(|mut guard| guard.insert(scale_id))
                    .unwrap_or(false);
                if should_spawn {
                    let app_clone = app.clone();
                    tokio::spawn(async move {
                        match app_clone.retry_scale_pending_sync(scale_id, false).await {
                            Ok(report)
                                if report.sent_plus + report.deleted_plus > 0
                                    || report.failed_plus > 0 =>
                            {
                                let delivered = report.sent_plus + report.deleted_plus;
                                tracing::info!(
                                    scale_id = %scale_id,
                                    delivered = delivered,
                                    failed = report.failed_plus,
                                    "Auto-retried pending sync items after scale reconnect"
                                );
                                app_clone.scales.emit_sync_retried(
                                    scale_id,
                                    delivered,
                                    report.failed_plus,
                                );
                            }
                            Ok(_) => {}
                            Err(err) => {
                                tracing::warn!(
                                    scale_id = %scale_id,
                                    error = %err,
                                    "Auto-retry on reconnect failed"
                                );
                            }
                        }
                        if let Ok(mut guard) = in_flight_retries().lock() {
                            guard.remove(&scale_id);
                        }
                    });
                }
            }

            Ok(ScaleHealthCheckResult {
                scale_id,
                previous_status,
                status: next_status,
                last_seen_at: Some(checked_at),
                checked_at,
                error: identity_conflict.clone(),
                detected_serial,
                identity_conflict,
            })
        }
        Err(err) => {
            let error_msg = err.to_string();
            app.scale_repo()
                .update_status(app.store_id, scale_id, ScaleStatus::Offline, None)
                .await?;

            if previous_status != ScaleStatus::Offline {
                tracing::warn!(
                    scale_id = %scale_id,
                    scale_name = %scale.name,
                    ip = %scale.ip_address,
                    port = scale.data_port,
                    previous_status = ?previous_status,
                    error = %error_msg,
                    error_debug = ?err,
                    "Scale became offline during health check"
                );
                app.scales.emit_connection_changed(
                    scale_id,
                    ConnectionState::Disconnected,
                    Some(error_msg.clone()),
                );
            }

            Ok(ScaleHealthCheckResult {
                scale_id,
                previous_status,
                status: ScaleStatus::Offline,
                last_seen_at: scale.last_seen_at,
                checked_at,
                error: Some(error_msg),
                detected_serial: None,
                identity_conflict: None,
            })
        }
    }
}

/// Checks all active registered scales concurrently so a timed-out offline scale
/// does not delay health checks for the remaining scales.
pub async fn check_all_scales_health(
    app: &OpenScaleApp,
) -> Result<Vec<ScaleHealthCheckResult>, AppError> {
    let scales = app.list_scales().await?;
    let mut join_set = JoinSet::new();

    for scale in scales {
        let app_clone = app.clone();
        join_set.spawn(async move { check_scale_health(&app_clone, scale.id).await });
    }

    let mut results = Vec::new();
    while let Some(joined) = join_set.join_next().await {
        if let Ok(Ok(res)) = joined {
            results.push(res);
        }
    }

    Ok(results)
}

/// Spawns a background Tokio task that periodically monitors all registered scales
/// for network disconnection and recovery.
pub fn start_health_monitor(app: OpenScaleApp, interval: Duration) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(interval);
        ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);

        loop {
            ticker.tick().await;
            let _ = check_all_scales_health(&app).await;
        }
    })
}
