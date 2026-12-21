import type {
  BackupEntry,
  BackupPolicy,
  BackupVerificationResult,
  BackupsDirInfo,
  BarcodeDeployReport,
  BarcodeFormat,
  Branch,
  BranchOperator,
  BranchPluPrice,
  CatalogFleetMode,
  CatalogMigrationApplyRequest,
  CatalogMigrationApplyResult,
  DatabaseBackupSelection,
  DatabaseRestoreResult,
  DeltaSyncPreview,
  Department,
  DepartmentDeleteResult,
  DepartmentDependencies,
  DepartmentSyncReport,
  DiscoveredScale,
  DiscoveredScaleMatch,
  ExportedBackupPayload,
  FleetModeSummary,
  ImportSelection,
  InstallCheckResult,
  KeyboardDeployPayload,
  KeyboardDeployReport,
  KeyboardDeployTarget,
  KeyboardDesignRecord,
  LabelFormat,
  LabelFormatModel,
  LcdFrameDto,
  LogInfoDto,
  LogReadResultDto,
  MachineParametersWireDto,
  MigrationDiagnosticReport,
  MigrationDirection,
  MoveDeliveryReport,
  MovedKey,
  NetworkParametersWireDto,
  OpenScaleTransport,
  OperatorImportResult,
  OperatorSyncReport,
  Plu,
  PluKey,
  PriceChangeItem,
  PriceChangeReport,
  ReviewDecisions,
  SalesSnapshot,
  Scale,
  ScaleBackupSelection,
  ScaleConfigProfile,
  ScaleDepartmentNotice,
  ScaleDepartmentReview,
  ScaleEvent,
  ScaleFamily,
  ScaleHealthCheckResult,
  ScaleImportApplyRequest,
  ScaleImportPreview,
  ScaleImportResult,
  ScaleKeyboardSnapshot,
  ScaleMediaAssetDto,
  ScalePluAuditReport,
  ScalePluSyncState,
  ScaleRestoreResult,
  ScaleReviewApplyRequest,
  ScaleReviewPlan,
  ScaleReviewResult,
  ScaleSalesReport,
  ScaleSettings748,
  ScheduledBackupResult,
  ServiceWeightReading,
  StoredText,
  SyncJobItemRecord,
  SyncJobRecord,
  SyncMode,
  SyncReport,
  Tare,
  TaxRate,
  Unsubscribe,
  XtiAssetInfoDto,
  XtiDiagnosticsDto,
  XtiLocalPrinterConfigDto,
  XtiMachineParamsDto,
  XtiNetworkParamsDto,
  XtiOperatorRoleDto,
  XtiPrinterRecordDto,
  XtiRebootType,
} from "@openscale/client";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/**
 * Phase 1 Desktop Standalone transport powered by Tauri v2 IPC commands.
 */
export class TauriIpcTransport implements OpenScaleTransport {
  // Branches, Settings & Config Profiles
  listBranches(): Promise<Branch[]> {
    return invoke<Branch[]>("list_branches");
  }

  listScaleConfigProfiles(family?: string | null): Promise<ScaleConfigProfile[]> {
    return invoke<ScaleConfigProfile[]>("list_scale_config_profiles", { family: family ?? null });
  }

  saveScaleConfigProfile(profile: ScaleConfigProfile): Promise<ScaleConfigProfile> {
    return invoke<ScaleConfigProfile>("save_scale_config_profile", { profile });
  }

  deleteScaleConfigProfile(scope: string, targetId: string, family: string): Promise<boolean> {
    return invoke<boolean>("delete_scale_config_profile", { scope, targetId, family });
  }

  getFleetModeSummary(): Promise<FleetModeSummary> {
    return invoke<FleetModeSummary>("get_fleet_mode_summary");
  }

  setInitialFleetMode(mode: CatalogFleetMode): Promise<FleetModeSummary> {
    return invoke<FleetModeSummary>("set_initial_fleet_mode", { mode });
  }

  diagnoseCatalogMigration(direction: MigrationDirection): Promise<MigrationDiagnosticReport> {
    return invoke<MigrationDiagnosticReport>("diagnose_catalog_migration", { direction });
  }

  applyCatalogMigration(
    request: CatalogMigrationApplyRequest,
  ): Promise<CatalogMigrationApplyResult> {
    return invoke<CatalogMigrationApplyResult>("apply_catalog_migration", { request });
  }

  reviewScaleDepartments(
    scaleId: string,
    includeAcknowledged: boolean,
  ): Promise<ScaleDepartmentReview> {
    return invoke<ScaleDepartmentReview>("review_scale_departments", {
      scaleId,
      includeAcknowledged,
    });
  }

  planScaleReview(scaleId: string, decisions: ReviewDecisions): Promise<ScaleReviewPlan> {
    return invoke<ScaleReviewPlan>("plan_scale_review", { scaleId, decisions });
  }

  applyScaleReview(scaleId: string, request: ScaleReviewApplyRequest): Promise<ScaleReviewResult> {
    return invoke<ScaleReviewResult>("apply_scale_review", { scaleId, request });
  }

  deliverDepartmentMoves(scaleId: string): Promise<MoveDeliveryReport> {
    return invoke<MoveDeliveryReport>("deliver_department_moves", { scaleId });
  }

  overwriteRefusedProducts(scaleId: string): Promise<MoveDeliveryReport> {
    return invoke<MoveDeliveryReport>("overwrite_refused_products", { scaleId });
  }

  listDepartmentNotices(): Promise<ScaleDepartmentNotice[]> {
    return invoke<ScaleDepartmentNotice[]>("list_department_notices");
  }

  findMovedKeys(keys: PluKey[]): Promise<MovedKey[]> {
    return invoke<MovedKey[]>("find_moved_keys", { keys });
  }

  getAppSetting(key: string): Promise<string | null> {
    return invoke<string | null>("get_app_setting", { key });
  }

  setAppSetting(key: string, valueJson: string): Promise<void> {
    return invoke<void>("set_app_setting", { key, valueJson });
  }

  upsertBranch(branch: Branch): Promise<Branch> {
    return invoke<Branch>("upsert_branch", { branch });
  }

  deleteBranch(branchId: string): Promise<boolean> {
    return invoke<boolean>("delete_branch", { branchId });
  }

  listBranchPluKeys(branchId: string): Promise<PluKey[]> {
    return invoke<PluKey[]>("list_branch_plu_keys", { branchId });
  }

  setBranchPluKeys(branchId: string, keys: PluKey[]): Promise<number> {
    return invoke<number>("set_branch_plu_keys", { branchId, keys });
  }

  listBranchPluPrices(branchId?: string | null): Promise<BranchPluPrice[]> {
    return invoke<BranchPluPrice[]>("list_branch_plu_prices", { branchId: branchId ?? null });
  }

  setBranchPluPrice(
    branchId: string,
    key: PluKey,
    price1: number,
    price2: number,
    price3: number,
  ): Promise<BranchPluPrice> {
    return invoke<BranchPluPrice>("set_branch_plu_price", {
      branchId,
      key,
      price1,
      price2,
      price3,
    });
  }

  deleteBranchPluPrice(branchId: string, key: PluKey): Promise<boolean> {
    return invoke<boolean>("delete_branch_plu_price", { branchId, key });
  }

  listScalePluSyncStates(): Promise<ScalePluSyncState[]> {
    return invoke<ScalePluSyncState[]>("list_scale_plu_sync_states");
  }

  // Master Tables, Barcodes & Labels
  listDepartments(): Promise<Department[]> {
    return invoke<Department[]>("list_departments");
  }

  upsertDepartment(dept: Department): Promise<Department> {
    return invoke<Department>("upsert_department", { dept });
  }

  inspectDepartmentDependencies(did: number): Promise<DepartmentDependencies> {
    return invoke<DepartmentDependencies>("inspect_department_dependencies", { did });
  }

  deleteDepartment(did: number, confirmUnassign: boolean): Promise<DepartmentDeleteResult> {
    return invoke<DepartmentDeleteResult>("delete_department", {
      did,
      confirmUnassign,
    });
  }

  syncDepartmentsToScales(
    scaleIds: string[],
    includeDeletions = false,
  ): Promise<DepartmentSyncReport> {
    return invoke<DepartmentSyncReport>("sync_departments_to_scales", {
      scaleIds,
      includeDeletions,
    });
  }

  listScaleMediaAssets(scaleId: string): Promise<ScaleMediaAssetDto[]> {
    return invoke<ScaleMediaAssetDto[]>("list_scale_media_assets", { scaleId });
  }

  listTares(): Promise<Tare[]> {
    return invoke<Tare[]>("list_tares");
  }

  upsertTare(tare: Tare): Promise<Tare> {
    return invoke<Tare>("upsert_tare", { tare });
  }

  listTaxRates(): Promise<TaxRate[]> {
    return invoke<TaxRate[]>("list_tax_rates");
  }

  upsertTaxRate(tax: TaxRate): Promise<TaxRate> {
    return invoke<TaxRate>("upsert_tax_rate", { tax });
  }

  listStoredTexts(): Promise<StoredText[]> {
    return invoke<StoredText[]>("list_stored_texts");
  }

  upsertStoredText(text: StoredText): Promise<StoredText> {
    return invoke<StoredText>("upsert_stored_text", { text });
  }

  listBarcodeFormats(family?: ScaleFamily | null): Promise<BarcodeFormat[]> {
    return invoke<BarcodeFormat[]>("list_barcode_formats", { family: family ?? null });
  }

  upsertBarcodeFormat(fmt: BarcodeFormat): Promise<BarcodeFormat> {
    return invoke<BarcodeFormat>("upsert_barcode_format", { fmt });
  }

  scaleListBarcodeFormats(scaleId: string): Promise<BarcodeFormat[]> {
    return invoke<BarcodeFormat[]>("scale_list_barcode_formats", { scaleId });
  }

  scaleWriteBarcodeFormat(scaleId: string, fmt: BarcodeFormat): Promise<BarcodeFormat> {
    return invoke<BarcodeFormat>("scale_write_barcode_format", { scaleId, fmt });
  }

  scaleDeployBarcodeFormat(
    fmt: BarcodeFormat,
    scaleIds: string[],
    setAsDefault: boolean,
  ): Promise<BarcodeDeployReport> {
    return invoke<BarcodeDeployReport>("scale_deploy_barcode_format", {
      fmt,
      scaleIds,
      setAsDefault,
    });
  }

  listLabelFormats(family?: ScaleFamily | null): Promise<LabelFormat[]> {
    return invoke<LabelFormat[]>("list_label_formats", { family: family ?? null });
  }

  upsertLabelFormat(fmt: LabelFormat): Promise<LabelFormat> {
    return invoke<LabelFormat>("upsert_label_format", { fmt });
  }

  deleteLabelFormat(id: string): Promise<boolean> {
    return invoke<boolean>("delete_label_format", { id });
  }

  scaleListLabelFormats(scaleId: string): Promise<LabelFormat[]> {
    return invoke<LabelFormat[]>("scale_list_label_formats", { scaleId });
  }

  scaleWriteLabelFormat(scaleId: string, fmt: LabelFormat): Promise<LabelFormat> {
    return invoke<LabelFormat>("scale_write_label_format", { scaleId, fmt });
  }

  syncMasterTables(scaleId: string): Promise<number> {
    return invoke<number>("sync_master_tables", { scaleId });
  }

  // Branch Operators
  listBranchOperators(branchId: string): Promise<BranchOperator[]> {
    return invoke<BranchOperator[]>("list_branch_operators", { branchId });
  }

  upsertBranchOperatorsBatch(branchId: string, operators: BranchOperator[]): Promise<number> {
    return invoke<number>("upsert_branch_operators_batch", { branchId, operators });
  }

  deleteBranchOperator(branchId: string, operatorId: number): Promise<boolean> {
    return invoke<boolean>("delete_branch_operator", { branchId, operatorId });
  }

  copyBranchOperators(fromBranchId: string, toBranchId: string): Promise<number> {
    return invoke<number>("copy_branch_operators", { fromBranchId, toBranchId });
  }

  importOperatorsFromScale(scaleId: string, branchId: string): Promise<OperatorImportResult> {
    return invoke<OperatorImportResult>("import_operators_from_scale", { scaleId, branchId });
  }

  syncBranchOperators(
    branchId: string,
    scaleIds: string[] | null,
    operatorIds: number[] | null = null,
    onlyConfigured = false,
    syncKeys = false,
  ): Promise<OperatorSyncReport> {
    return invoke<OperatorSyncReport>("sync_branch_operators", {
      branchId,
      scaleIds,
      operatorIds,
      onlyConfigured,
      syncKeys,
    });
  }

  // Sales & Reports
  listSalesSnapshots(scaleId?: string | null): Promise<SalesSnapshot[]> {
    return invoke<SalesSnapshot[]>("list_sales_snapshots", { scaleId: scaleId ?? null });
  }

  captureSalesSnapshot(scaleId: string, period: number): Promise<ScaleSalesReport> {
    return invoke<ScaleSalesReport>("capture_sales_snapshot", { scaleId, period });
  }

  // Scales
  discoverScales(): Promise<DiscoveredScale[]> {
    return invoke<DiscoveredScale[]>("discover_scales");
  }

  discoverScalesWithIdentity(): Promise<DiscoveredScaleMatch[]> {
    return invoke<DiscoveredScaleMatch[]>("discover_scales_with_identity");
  }

  probeScale(ipAddress: string, dataPort: number): Promise<DiscoveredScale | null> {
    return invoke<DiscoveredScale | null>("probe_scale", { ipAddress, dataPort });
  }

  reassignScaleIp(scaleId: string, newIp: string): Promise<Scale> {
    return invoke<Scale>("reassign_scale_ip", { scaleId, newIp });
  }

  swapScaleIps(scaleAId: string, scaleBId: string): Promise<[Scale, Scale]> {
    return invoke<[Scale, Scale]>("swap_scale_ips", { scaleAId, scaleBId });
  }

  listScales(): Promise<Scale[]> {
    return invoke<Scale[]>("list_scales");
  }

  upsertScale(scale: Scale): Promise<Scale> {
    return invoke<Scale>("upsert_scale", { scale });
  }

  deleteScale(scaleId: string): Promise<boolean> {
    return invoke<boolean>("delete_scale", { scaleId });
  }

  checkScaleHealth(scaleId: string): Promise<ScaleHealthCheckResult> {
    return invoke<ScaleHealthCheckResult>("check_scale_health", { scaleId });
  }

  checkAllScalesHealth(): Promise<ScaleHealthCheckResult[]> {
    return invoke<ScaleHealthCheckResult[]>("check_all_scales_health");
  }

  // Master PLU Catalog
  listPlus(): Promise<Plu[]> {
    return invoke<Plu[]>("list_plus");
  }

  getPlu(key: PluKey): Promise<Plu | null> {
    return invoke<Plu | null>("get_plu", { key });
  }

  upsertPlu(plu: Plu): Promise<Plu> {
    return invoke<Plu>("upsert_plu", { plu });
  }

  deletePlu(key: PluKey): Promise<boolean> {
    return invoke<boolean>("delete_plu", { key });
  }

  // Synchronization
  importFromScale(scaleId: string): Promise<number> {
    return invoke<number>("import_from_scale", { scaleId });
  }

  previewImportFromScale(scaleId: string, selection: ImportSelection): Promise<ScaleImportPreview> {
    return invoke<ScaleImportPreview>("preview_import_from_scale", { scaleId, selection });
  }

  applyScaleImport(request: ScaleImportApplyRequest): Promise<ScaleImportResult> {
    return invoke<ScaleImportResult>("apply_scale_import", { request });
  }

  auditScalePlus(scaleId: string): Promise<ScalePluAuditReport> {
    return invoke<ScalePluAuditReport>("audit_scale_plus", { scaleId });
  }

  syncScale(scaleId: string, mode: SyncMode): Promise<SyncReport> {
    return invoke<SyncReport>("sync_scale", { scaleId, mode });
  }

  previewDeltaSync(scaleId: string): Promise<DeltaSyncPreview> {
    return invoke<DeltaSyncPreview>("preview_delta_sync", {
      scaleId,
    });
  }

  syncScaleWithOptions(
    scaleId: string,
    mode: SyncMode,
    includeDeletes: boolean,
  ): Promise<SyncReport> {
    return invoke<SyncReport>("sync_scale_with_options", {
      scaleId,
      mode,
      includeDeletes,
    });
  }

  syncScalesBatch(
    scaleIds: string[],
    mode: SyncMode,
    includeDeletes: boolean,
  ): Promise<SyncReport[]> {
    return invoke<SyncReport[]>("sync_scales_batch", {
      scaleIds,
      mode,
      includeDeletes,
    });
  }

  listSyncJobs(limit?: number): Promise<SyncJobRecord[]> {
    return invoke<SyncJobRecord[]>("list_sync_jobs", { limit: limit ?? 50 });
  }

  listPendingSyncItems(scaleId?: string | null): Promise<SyncJobItemRecord[]> {
    return invoke<SyncJobItemRecord[]>("list_pending_sync_items", { scaleId: scaleId ?? null });
  }

  retryScalePendingSync(scaleId: string, includeRejected = true): Promise<SyncReport> {
    return invoke<SyncReport>("retry_scale_pending_sync", { scaleId, includeRejected });
  }

  dismissSyncItem(itemId: string): Promise<boolean> {
    return invoke<boolean>("dismiss_sync_item", { itemId });
  }

  deployKeyboardDesign(
    target: KeyboardDeployTarget,
    payload: KeyboardDeployPayload,
  ): Promise<KeyboardDeployReport> {
    return invoke<KeyboardDeployReport>("deploy_keyboard_design", { target, payload });
  }

  listKeyboardDesigns(
    family?: ScaleFamily | null,
    branchId?: string | null,
  ): Promise<KeyboardDesignRecord[]> {
    return invoke<KeyboardDesignRecord[]>("list_keyboard_designs", {
      family: family ?? null,
      branchId: branchId ?? null,
    });
  }

  getKeyboardDesign(id: string): Promise<KeyboardDesignRecord | null> {
    return invoke<KeyboardDesignRecord | null>("get_keyboard_design", { id });
  }

  saveKeyboardDesign(design: KeyboardDesignRecord): Promise<KeyboardDesignRecord> {
    return invoke<KeyboardDesignRecord>("save_keyboard_design", { design });
  }

  deleteKeyboardDesign(id: string): Promise<boolean> {
    return invoke<boolean>("delete_keyboard_design", { id });
  }

  readKeyboardsFromScale(scaleId: string): Promise<ScaleKeyboardSnapshot[]> {
    return invoke<ScaleKeyboardSnapshot[]>("read_keyboards_from_scale", { scaleId });
  }

  applyPriceChanges(
    items: PriceChangeItem[],
    targetScaleIds: string[],
    sendImmediately: boolean,
    branchId?: string | null,
  ): Promise<PriceChangeReport> {
    return invoke<PriceChangeReport>("apply_price_changes", {
      items,
      targetScaleIds,
      sendImmediately,
      branchId: branchId ?? null,
    });
  }

  // XS Hardware Configuration, Raw Labels & Service Port
  xsReadMachineParams(host: string, port?: number | null): Promise<MachineParametersWireDto> {
    return invoke<MachineParametersWireDto>("xs_read_machine_params", {
      host,
      port: port ?? null,
    });
  }

  xsWriteMachineParams(
    host: string,
    params: MachineParametersWireDto,
    port?: number | null,
  ): Promise<void> {
    return invoke<void>("xs_write_machine_params", { host, port: port ?? null, params });
  }

  xsReadNetworkParams(host: string, port?: number | null): Promise<NetworkParametersWireDto> {
    return invoke<NetworkParametersWireDto>("xs_read_network_params", {
      host,
      port: port ?? null,
    });
  }

  xsWriteNetworkParams(
    host: string,
    params: NetworkParametersWireDto,
    port?: number | null,
  ): Promise<void> {
    return invoke<void>("xs_write_network_params", { host, port: port ?? null, params });
  }

  xsListLabelFormats(host: string, port?: number | null): Promise<LabelFormatModel[]> {
    return invoke<LabelFormatModel[]>("xs_list_label_formats", { host, port: port ?? null });
  }

  xsReadLabelFormat(host: string, pfid: number, port?: number | null): Promise<LabelFormatModel> {
    return invoke<LabelFormatModel>("xs_read_label_format", { host, port: port ?? null, pfid });
  }

  xsWriteLabelFormat(host: string, record: LabelFormatModel, port?: number | null): Promise<void> {
    return invoke<void>("xs_write_label_format", { host, port: port ?? null, record });
  }

  xsServiceReadWeight(host: string, port?: number | null): Promise<ServiceWeightReading> {
    return invoke<ServiceWeightReading>("xs_service_read_weight", { host, port: port ?? null });
  }

  xsServiceBalance(host: string, port?: number | null): Promise<string> {
    return invoke<string>("xs_service_balance", { host, port: port ?? null });
  }

  xsServiceReadSettings(host: string, port?: number | null): Promise<ScaleSettings748> {
    return invoke<ScaleSettings748>("xs_service_read_settings", { host, port: port ?? null });
  }

  xsServiceWriteSettings(
    host: string,
    settings: ScaleSettings748,
    port?: number | null,
  ): Promise<string> {
    return invoke<string>("xs_service_write_settings", { host, port: port ?? null, settings });
  }

  xsServiceReadLcd(host: string, port?: number | null): Promise<LcdFrameDto> {
    return invoke<LcdFrameDto>("xs_service_read_lcd", { host, port: port ?? null });
  }

  xsServiceSendKey(
    host: string,
    scanCode: number,
    keyState?: number | null,
    port?: number | null,
  ): Promise<string> {
    return invoke<string>("xs_service_send_key", {
      host,
      port: port ?? null,
      scanCode,
      keyState: keyState ?? null,
    });
  }

  xsServiceReadDiagLog(host: string, logType: string, port?: number | null): Promise<string[]> {
    return invoke<string[]>("xs_service_read_diag_log", {
      host,
      port: port ?? null,
      logType,
    });
  }

  xsServiceAction(host: string, action: string, port?: number | null): Promise<string> {
    return invoke<string>("xs_service_action", { host, port: port ?? null, action });
  }

  // XTi Hardware Configuration & Diagnostics
  xtiReadMachineParams(
    host: string,
    port?: number | null,
    machineId?: string | null,
  ): Promise<XtiMachineParamsDto> {
    return invoke<XtiMachineParamsDto>("xti_read_machine_params", {
      host,
      port: port ?? null,
      machineId: machineId ?? null,
    });
  }

  xtiWriteMachineParams(
    host: string,
    patch: Record<string, string>,
    port?: number | null,
    machineId?: string | null,
  ): Promise<XtiMachineParamsDto> {
    return invoke<XtiMachineParamsDto>("xti_write_machine_params", {
      host,
      port: port ?? null,
      machineId: machineId ?? null,
      patch,
    });
  }

  xtiReadNetworkParams(host: string, port?: number | null): Promise<XtiNetworkParamsDto> {
    return invoke<XtiNetworkParamsDto>("xti_read_network_params", { host, port: port ?? null });
  }

  xtiWriteNetworkParams(
    host: string,
    patch: Record<string, string>,
    port?: number | null,
  ): Promise<XtiNetworkParamsDto> {
    return invoke<XtiNetworkParamsDto>("xti_write_network_params", {
      host,
      port: port ?? null,
      patch,
    });
  }

  xtiListLocalPrinters(host: string, port?: number | null): Promise<XtiLocalPrinterConfigDto[]> {
    return invoke<XtiLocalPrinterConfigDto[]>("xti_list_local_printers", {
      host,
      port: port ?? null,
    });
  }

  xtiWriteLocalPrinter(
    host: string,
    printerId: number,
    patch: Record<string, string>,
    port?: number | null,
  ): Promise<XtiLocalPrinterConfigDto> {
    return invoke<XtiLocalPrinterConfigDto>("xti_write_local_printer", {
      host,
      port: port ?? null,
      printerId,
      patch,
    });
  }

  xtiListPrinters(host: string, port?: number | null): Promise<XtiPrinterRecordDto[]> {
    return invoke<XtiPrinterRecordDto[]>("xti_list_printers", { host, port: port ?? null });
  }

  xtiReadAssetInfo(host: string, port?: number | null): Promise<XtiAssetInfoDto> {
    return invoke<XtiAssetInfoDto>("xti_read_asset_info", { host, port: port ?? null });
  }

  xtiReadDiagnostics(host: string, port?: number | null): Promise<XtiDiagnosticsDto> {
    return invoke<XtiDiagnosticsDto>("xti_read_diagnostics", { host, port: port ?? null });
  }

  xtiRebootScale(host: string, rebootType: XtiRebootType, port?: number | null): Promise<void> {
    return invoke<void>("xti_reboot_scale", { host, port: port ?? null, rebootType });
  }

  xtiListOperatorRoles(host: string, port?: number | null): Promise<XtiOperatorRoleDto[]> {
    return invoke<XtiOperatorRoleDto[]>("xti_list_operator_roles", { host, port: port ?? null });
  }

  // Installation, Version Detection & Logs
  getInstallInfo(): Promise<InstallCheckResult> {
    return invoke<InstallCheckResult>("get_install_info");
  }

  checkVersionTransition(candidateVersion: string): Promise<InstallCheckResult> {
    return invoke<InstallCheckResult>("check_version_transition", { candidateVersion });
  }

  openExternalUrl(url: string): Promise<void> {
    return invoke<void>("open_external_url", { url });
  }

  getLogInfo(): Promise<LogInfoDto> {
    return invoke<LogInfoDto>("get_log_info");
  }

  readLogEntries(
    fileName?: string | null,
    maxLines?: number | null,
    levelFilter?: string | null,
  ): Promise<LogReadResultDto> {
    return invoke<LogReadResultDto>("read_log_entries", {
      fileName: fileName ?? null,
      maxLines: maxLines ?? null,
      levelFilter: levelFilter ?? null,
    });
  }

  openLogsDir(): Promise<void> {
    return invoke<void>("open_logs_dir");
  }

  // Native Backups & Restores
  getBackupsDirInfo(): Promise<BackupsDirInfo> {
    return invoke<BackupsDirInfo>("get_backups_dir_info");
  }

  openBackupsDir(): Promise<void> {
    return invoke<void>("open_backups_dir");
  }

  getBackupPolicy(): Promise<BackupPolicy> {
    return invoke<BackupPolicy>("get_backup_policy");
  }

  saveBackupPolicy(policy: BackupPolicy): Promise<BackupPolicy> {
    return invoke<BackupPolicy>("save_backup_policy", { policy });
  }

  listBackups(): Promise<BackupEntry[]> {
    return invoke<BackupEntry[]>("list_backups");
  }

  createDatabaseBackup(
    selection: DatabaseBackupSelection,
    note?: string | null,
  ): Promise<BackupEntry> {
    return invoke<BackupEntry>("create_database_backup", {
      selection,
      note: note ?? null,
    });
  }

  createScaleBackup(
    scaleId: string,
    selection: ScaleBackupSelection,
    note?: string | null,
  ): Promise<BackupEntry> {
    return invoke<BackupEntry>("create_scale_backup", {
      scaleId,
      selection,
      note: note ?? null,
    });
  }

  verifyBackup(backupId: string): Promise<BackupVerificationResult> {
    return invoke<BackupVerificationResult>("verify_backup", { backupId });
  }

  deleteBackup(backupId: string): Promise<boolean> {
    return invoke<boolean>("delete_backup", { backupId });
  }

  exportBackup(backupId: string): Promise<ExportedBackupPayload> {
    return invoke<ExportedBackupPayload>("export_backup", { backupId });
  }

  importBackup(fileName: string, base64Data: string): Promise<BackupEntry> {
    return invoke<BackupEntry>("import_backup", { fileName, base64Data });
  }

  restoreDatabaseBackup(
    backupId: string,
    selection: DatabaseBackupSelection,
    createSafetyBackup: boolean,
  ): Promise<DatabaseRestoreResult> {
    return invoke<DatabaseRestoreResult>("restore_database_backup", {
      backupId,
      selection,
      createSafetyBackup,
    });
  }

  restoreScaleBackup(
    backupId: string,
    targetScaleId: string,
    selection: ScaleBackupSelection,
    createSafetyBackup: boolean,
  ): Promise<ScaleRestoreResult> {
    return invoke<ScaleRestoreResult>("restore_scale_backup", {
      backupId,
      targetScaleId,
      selection,
      createSafetyBackup,
    });
  }

  runScheduledBackupCheck(force: boolean): Promise<ScheduledBackupResult> {
    return invoke<ScheduledBackupResult>("run_scheduled_backup_check", { force });
  }

  restartApp(): Promise<void> {
    return invoke<void>("restart_app");
  }

  subscribe(listener: (event: ScaleEvent) => void): Unsubscribe {
    let unlisten: (() => void) | null = null;
    let disposed = false;

    void listen<ScaleEvent>("openscale://event", (ev) => {
      listener(ev.payload);
    }).then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }
}
