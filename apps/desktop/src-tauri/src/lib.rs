mod commands;
mod drivers;
mod logging;

use std::error::Error as StdError;
use std::path::PathBuf;
use std::sync::Arc;

use commands::backups::*;
use commands::branches::*;
use commands::catalog::*;
use commands::hardware::*;
use commands::master_tables::*;
use commands::operators::*;
use commands::scales::*;
use commands::sync::*;
use commands::system::*;
use logging::{LogManager, format_error_chain};
use openscale_app::{
    BACKUPS_DIR_NAME, DEFAULT_HEALTH_CHECK_INTERVAL, InstallCheckResult, OpenScaleApp,
    default_system_data_dir, default_user_data_dir, forward_scale_events,
    inspect_installation_with_fallback, record_installation_with_fallback,
};
use openscale_storage::{Database, StorageConfig, apply_pending_restore};
use tauri::{Emitter, Manager};

pub(crate) struct DesktopState {
    pub(crate) app: OpenScaleApp,
    pub(crate) logger: Arc<LogManager>,
    pub(crate) data_dir: PathBuf,
    pub(crate) install_info: InstallCheckResult,
}

/// Handles headless CLI inspection/recording flags so installers and scripts on any OS
/// (Windows, Linux, macOS) can query or record installation status without launching the GUI.
///
/// Supported flags:
/// - `--version` / `-V`
/// - `--install-status [candidate_version]`
/// - `--record-install [--source <source>] [--data-dir <dir>]`
pub fn try_run_cli<I, S>(args: I) -> Option<i32>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let args: Vec<String> = args.into_iter().map(Into::into).collect();
    let first = args.first()?.as_str();
    let pkg_version = env!("CARGO_PKG_VERSION");

    match first {
        "--version" | "-V" => {
            println!("OpenScale {pkg_version}");
            Some(0)
        }
        "--install-status" => {
            let mut candidate = pkg_version.to_string();
            let mut custom_data_dir: Option<PathBuf> = None;
            let mut idx = 1;
            while idx < args.len() {
                match args[idx].as_str() {
                    "--data-dir" => {
                        if let Some(val) = args.get(idx + 1) {
                            custom_data_dir = Some(PathBuf::from(val));
                            idx += 2;
                            continue;
                        }
                    }
                    arg if !arg.starts_with("--") => {
                        candidate = arg.to_string();
                    }
                    _ => {}
                }
                idx += 1;
            }

            let Some(user_dir) = custom_data_dir.or_else(default_user_data_dir) else {
                eprintln!("Unable to resolve application data directory");
                return Some(2);
            };
            let sys_dir = default_system_data_dir();
            match inspect_installation_with_fallback(&user_dir, sys_dir.as_deref(), &candidate) {
                Ok(result) => match serde_json::to_string_pretty(&result) {
                    Ok(json) => {
                        println!("{json}");
                        Some(0)
                    }
                    Err(err) => {
                        eprintln!("Failed to serialize install status: {err}");
                        Some(1)
                    }
                },
                Err(err) => {
                    eprintln!("Failed to inspect installation: {err}");
                    Some(1)
                }
            }
        }
        "--record-install" => {
            let mut source = "cli".to_string();
            let mut custom_data_dir: Option<PathBuf> = None;
            let mut idx = 1;
            while idx < args.len() {
                match args[idx].as_str() {
                    "--source" => {
                        if let Some(val) = args.get(idx + 1) {
                            source = val.clone();
                            idx += 2;
                            continue;
                        }
                    }
                    "--data-dir" => {
                        if let Some(val) = args.get(idx + 1) {
                            custom_data_dir = Some(PathBuf::from(val));
                            idx += 2;
                            continue;
                        }
                    }
                    _ => {}
                }
                idx += 1;
            }

            let Some(user_dir) = custom_data_dir.or_else(default_user_data_dir) else {
                eprintln!("Unable to resolve application data directory");
                return Some(2);
            };
            let sys_dir = default_system_data_dir();
            let install_path = std::env::current_exe()
                .ok()
                .map(|p| p.display().to_string());
            match record_installation_with_fallback(
                &user_dir,
                sys_dir.as_deref(),
                pkg_version,
                install_path,
                &source,
            ) {
                Ok(result) => match serde_json::to_string_pretty(&result) {
                    Ok(json) => {
                        println!("{json}");
                        Some(0)
                    }
                    Err(err) => {
                        eprintln!("Failed to serialize recorded install status: {err}");
                        Some(1)
                    }
                },
                Err(err) => {
                    eprintln!("Failed to record installation: {err}");
                    Some(1)
                }
            }
        }
        _ => None,
    }
}

pub(crate) fn log_cmd_err<E>(command: &str, context: &str, err: E) -> String
where
    E: StdError + std::fmt::Debug + 'static,
{
    let err_msg = err.to_string();
    let chain = format_error_chain(&err);
    tracing::error!(
        target: "openscale_desktop::ipc",
        command = command,
        context = context,
        error = %err_msg,
        error_chain = %chain,
        error_debug = ?err,
        "IPC command failed"
    );
    err_msg
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_local_data_dir()
                .expect("resolve app local data dir");
            std::fs::create_dir_all(&data_dir)?;

            let log_dir = std::env::var("OPENSCALE_LOG_DIR")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .map(PathBuf::from)
                .unwrap_or_else(|| data_dir.join("logs"));
            let logger = LogManager::init(log_dir)?;
            logger.install_global();

            let current_exe = std::env::current_exe()
                .ok()
                .map(|p| p.display().to_string());
            let sys_dir = default_system_data_dir();
            let install_info = match record_installation_with_fallback(
                &data_dir,
                sys_dir.as_deref(),
                env!("CARGO_PKG_VERSION"),
                current_exe,
                "app_startup",
            ) {
                Ok(info) => info,
                Err(err) => {
                    tracing::warn!(
                        target: "openscale_desktop::startup",
                        error = %err,
                        "Failed to record installation manifest; falling back to inspection"
                    );
                    inspect_installation_with_fallback(
                        &data_dir,
                        sys_dir.as_deref(),
                        env!("CARGO_PKG_VERSION"),
                    )
                    .unwrap_or(InstallCheckResult {
                        installed_version: None,
                        candidate_version: env!("CARGO_PKG_VERSION").to_string(),
                        kind: openscale_app::InstallKind::FreshInstall,
                        has_existing_database: data_dir.join("openscale.db").exists(),
                        data_dir: data_dir.display().to_string(),
                        manifest_path: data_dir
                            .join(openscale_app::INSTALL_MANIFEST_FILENAME)
                            .display()
                            .to_string(),
                        os: std::env::consts::OS.to_string(),
                        arch: std::env::consts::ARCH.to_string(),
                        manifest: None,
                    })
                }
            };

            let db_path = data_dir.join("openscale.db");
            match apply_pending_restore(&db_path) {
                Ok(true) => {
                    tracing::info!(
                        target: "openscale_desktop::backup",
                        db_path = %db_path.display(),
                        "Applied staged full database restore before opening SQLite"
                    );
                }
                Ok(false) => {}
                Err(err) => {
                    tracing::error!(
                        target: "openscale_desktop::backup",
                        db_path = %db_path.display(),
                        error = %err,
                        "Failed to apply staged database restore on startup"
                    );
                }
            }
            tracing::info!(
                target: "openscale_desktop::startup",
                version = env!("CARGO_PKG_VERSION"),
                previous_version = ?install_info.installed_version,
                install_kind = install_info.kind.as_str(),
                os = std::env::consts::OS,
                arch = std::env::consts::ARCH,
                data_dir = %data_dir.display(),
                db_path = %db_path.display(),
                log_dir = %logger.log_dir().display(),
                log_file = %logger.current_log_path().display(),
                "Starting OpenScale desktop application"
            );

            let db_path_for_init = db_path.clone();
            let install_info_for_db = install_info.clone();
            let core = tauri::async_runtime::block_on(async move {
                let db = match Database::connect(&StorageConfig::new(db_path_for_init)).await {
                    Ok(db) => db,
                    Err(err) => {
                        tracing::error!(
                            target: "openscale_desktop::database",
                            error = %err,
                            error_chain = %format_error_chain(&err),
                            error_debug = ?err,
                            "Failed to initialize SQLite database"
                        );
                        return Err(err);
                    }
                };
                let app_core =
                    OpenScaleApp::with_driver_factory(db, Arc::new(drivers::HardwareDriverFactory));
                if let Ok(serialized) = serde_json::to_string(&install_info_for_db)
                    && let Err(err) = app_core.set_app_setting("install_state", &serialized).await
                {
                    tracing::warn!(
                        target: "openscale_desktop::database",
                        error = %err,
                        "Failed to mirror install_state into SQLite app_settings"
                    );
                }
                match app_core.list_scales().await {
                    Ok(saved_scales) => {
                        tracing::info!(
                            target: "openscale_desktop::database",
                            scale_count = saved_scales.len(),
                            "Loaded registered scales from database"
                        );
                        for scale in &saved_scales {
                            app_core.scales.register_scale(scale).await;
                        }
                    }
                    Err(err) => {
                        tracing::error!(
                            target: "openscale_desktop::database",
                            error = %err,
                            error_debug = ?err,
                            "Failed to load registered scales on startup"
                        );
                    }
                }
                Ok::<OpenScaleApp, openscale_storage::StorageError>(app_core)
            })?;

            // Forward real-time ScaleManager events to Tauri frontend
            let rx = core.scales.subscribe();
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(forward_scale_events(rx, move |event| {
                if let Err(err) = handle.emit("openscale://event", &event) {
                    tracing::warn!(
                        target: "openscale_desktop::events",
                        error = %err,
                        "Failed to emit openscale://event to frontend"
                    );
                }
            }));

            // Start periodic background connectivity monitor for all registered scales
            let monitor_app = core.clone();
            tauri::async_runtime::spawn(async move {
                let _ = monitor_app
                    .start_health_monitor(DEFAULT_HEALTH_CHECK_INTERVAL)
                    .await;
            });

            // Start background automatic local backup scheduler (checks on startup + every 30 min)
            let backup_app = core.clone();
            let backups_dir = data_dir.join(BACKUPS_DIR_NAME);
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(10)).await;
                let mut interval = tokio::time::interval(std::time::Duration::from_secs(30 * 60));
                loop {
                    interval.tick().await;
                    match backup_app
                        .run_scheduled_backup_if_due(&backups_dir, env!("CARGO_PKG_VERSION"), false)
                        .await
                    {
                        Ok(res) if res.executed => {
                            tracing::info!(
                                target: "openscale_desktop::backup",
                                backup_id = ?res.backup.as_ref().map(|b| &b.manifest.id),
                                "Scheduled automatic database backup completed"
                            );
                        }
                        Ok(_) => {}
                        Err(err) => {
                            tracing::warn!(
                                target: "openscale_desktop::backup",
                                error = %err,
                                "Scheduled automatic database backup check failed"
                            );
                        }
                    }
                }
            });

            app.manage(DesktopState {
                app: core,
                logger,
                data_dir,
                install_info,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_install_info,
            check_version_transition,
            discover_scales,
            discover_scales_with_identity,
            probe_scale,
            reassign_scale_ip,
            swap_scale_ips,
            get_fleet_mode_summary,
            set_initial_fleet_mode,
            diagnose_catalog_migration,
            apply_catalog_migration,
            get_app_setting,
            set_app_setting,
            get_scale_config_profile,
            list_scale_config_profiles,
            save_scale_config_profile,
            delete_scale_config_profile,
            list_branches,
            upsert_branch,
            delete_branch,
            list_branch_plu_keys,
            set_branch_plu_keys,
            list_branch_plu_prices,
            set_branch_plu_price,
            delete_branch_plu_price,
            list_scale_plu_sync_states,
            list_branch_operators,
            upsert_branch_operator,
            upsert_branch_operators_batch,
            delete_branch_operator,
            copy_branch_operators,
            import_operators_from_scale,
            sync_branch_operators,
            list_scales,
            upsert_scale,
            delete_scale,
            check_scale_health,
            check_all_scales_health,
            list_plus,
            get_plu,
            upsert_plu,
            delete_plu,
            import_from_scale,
            review_scale_departments,
            plan_scale_review,
            apply_scale_review,
            deliver_department_moves,
            overwrite_refused_products,
            list_department_notices,
            find_moved_keys,
            preview_import_from_scale,
            apply_scale_import,
            audit_scale_plus,
            sync_scale,
            preview_delta_sync,
            sync_scale_with_options,
            sync_scales_batch,
            list_sync_jobs,
            list_pending_sync_items,
            retry_scale_pending_sync,
            dismiss_sync_item,
            apply_price_changes,
            list_departments,
            upsert_department,
            inspect_department_dependencies,
            delete_department,
            sync_departments_to_scales,
            list_scale_media_assets,
            list_tares,
            upsert_tare,
            list_tax_rates,
            upsert_tax_rate,
            list_stored_texts,
            upsert_stored_text,
            list_barcode_formats,
            upsert_barcode_format,
            scale_list_barcode_formats,
            scale_write_barcode_format,
            scale_deploy_barcode_format,
            list_label_formats,
            upsert_label_format,
            delete_label_format,
            scale_list_label_formats,
            scale_write_label_format,
            deploy_keyboard_design,
            list_keyboard_designs,
            get_keyboard_design,
            save_keyboard_design,
            delete_keyboard_design,
            read_keyboards_from_scale,
            sync_master_tables,
            capture_sales_snapshot,
            list_sales_snapshots,
            xs_service_read_weight,
            xs_service_balance,
            xs_service_read_settings,
            xs_service_write_settings,
            xs_service_read_lcd,
            xs_service_send_key,
            xs_service_read_diag_log,
            xs_service_action,
            xs_read_machine_params,
            xs_write_machine_params,
            xs_read_network_params,
            xs_write_network_params,
            xti_read_machine_params,
            xti_write_machine_params,
            xti_read_network_params,
            xti_write_network_params,
            xti_list_local_printers,
            xti_write_local_printer,
            xti_list_printers,
            xti_read_asset_info,
            xti_read_diagnostics,
            xti_reboot_scale,
            xti_list_operator_roles,
            xs_list_label_formats,
            xs_read_label_format,
            xs_write_label_format,
            log_frontend_event,
            get_log_info,
            read_log_entries,
            open_logs_dir,
            open_external_url,
            get_backups_dir_info,
            open_backups_dir,
            get_backup_policy,
            save_backup_policy,
            list_backups,
            create_database_backup,
            create_scale_backup,
            verify_backup,
            delete_backup,
            export_backup,
            import_backup,
            restore_database_backup,
            restore_scale_backup,
            run_scheduled_backup_check,
            restart_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenScale desktop application");
}
