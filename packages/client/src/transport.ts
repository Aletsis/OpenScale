import type { LabelFormatModel } from "./label-designer.js";
import type { ScaleSettings748 } from "./scale-banks-748.js";
import type { ScaleConfigProfile } from "./scale-config-hierarchy.js";
import type { MachineParametersWireDto } from "./scale-machine-defaults.js";
import type { NetworkParametersWireDto } from "./scale-network-defaults.js";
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
  LcdFrameDto,
  LogInfoDto,
  LogReadResultDto,
  MigrationDiagnosticReport,
  MigrationDirection,
  MoveDeliveryReport,
  MovedKey,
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
  ScheduledBackupResult,
  ServiceWeightReading,
  StoredText,
  SyncJobItemRecord,
  SyncJobRecord,
  SyncMode,
  SyncReport,
  Tare,
  TaxRate,
  XtiAssetInfoDto,
  XtiDiagnosticsDto,
  XtiLocalPrinterConfigDto,
  XtiMachineParamsDto,
  XtiNetworkParamsDto,
  XtiOperatorRoleDto,
  XtiPrinterRecordDto,
  XtiRebootType,
} from "./types.js";

export type Unsubscribe = () => void;

/**
 * Transport abstraction allowing 100% UI reuse between:
 * - Phase 1 Desktop Standalone (`TauriIpcTransport`)
 * - Phase 2+ Desktop Remote & Phase 4 Web App (`HttpWsTransport`)
 */
export interface OpenScaleTransport {
  // Branches, Settings & Config Profiles
  listBranches?(): Promise<Branch[]>;
  listScaleConfigProfiles?(family?: string | null): Promise<ScaleConfigProfile[]>;
  saveScaleConfigProfile?(profile: ScaleConfigProfile): Promise<ScaleConfigProfile>;
  deleteScaleConfigProfile?(scope: string, targetId: string, family: string): Promise<boolean>;
  getFleetModeSummary?(): Promise<FleetModeSummary>;
  setInitialFleetMode?(mode: CatalogFleetMode): Promise<FleetModeSummary>;
  diagnoseCatalogMigration?(direction: MigrationDirection): Promise<MigrationDiagnosticReport>;
  applyCatalogMigration?(
    request: CatalogMigrationApplyRequest,
  ): Promise<CatalogMigrationApplyResult>;
  reviewScaleDepartments?(
    scaleId: string,
    includeAcknowledged: boolean,
  ): Promise<ScaleDepartmentReview>;
  planScaleReview?(scaleId: string, decisions: ReviewDecisions): Promise<ScaleReviewPlan>;
  applyScaleReview?(scaleId: string, request: ScaleReviewApplyRequest): Promise<ScaleReviewResult>;
  deliverDepartmentMoves?(scaleId: string): Promise<MoveDeliveryReport>;
  overwriteRefusedProducts?(scaleId: string): Promise<MoveDeliveryReport>;
  listDepartmentNotices?(): Promise<ScaleDepartmentNotice[]>;
  findMovedKeys?(keys: PluKey[]): Promise<MovedKey[]>;
  getAppSetting?(key: string): Promise<string | null>;
  setAppSetting?(key: string, valueJson: string): Promise<void>;
  upsertBranch?(branch: Branch): Promise<Branch>;
  deleteBranch?(branchId: string): Promise<boolean>;
  listBranchPluKeys?(branchId: string): Promise<PluKey[]>;
  setBranchPluKeys?(branchId: string, keys: PluKey[]): Promise<number>;
  listBranchPluPrices?(branchId?: string | null): Promise<BranchPluPrice[]>;
  setBranchPluPrice?(
    branchId: string,
    key: PluKey,
    price1: number,
    price2: number,
    price3: number,
  ): Promise<BranchPluPrice>;
  deleteBranchPluPrice?(branchId: string, key: PluKey): Promise<boolean>;
  listScalePluSyncStates?(): Promise<ScalePluSyncState[]>;

  // Master Tables, Barcodes & Labels
  listDepartments?(): Promise<Department[]>;
  upsertDepartment?(dept: Department): Promise<Department>;
  inspectDepartmentDependencies?(did: number): Promise<DepartmentDependencies>;
  deleteDepartment?(did: number, confirmUnassign: boolean): Promise<DepartmentDeleteResult>;
  syncDepartmentsToScales?(
    scaleIds: string[],
    includeDeletions?: boolean,
  ): Promise<DepartmentSyncReport>;
  listScaleMediaAssets?(scaleId: string): Promise<ScaleMediaAssetDto[]>;
  listTares?(): Promise<Tare[]>;
  upsertTare?(tare: Tare): Promise<Tare>;
  listTaxRates?(): Promise<TaxRate[]>;
  upsertTaxRate?(tax: TaxRate): Promise<TaxRate>;
  listStoredTexts?(): Promise<StoredText[]>;
  upsertStoredText?(text: StoredText): Promise<StoredText>;
  listBarcodeFormats?(family?: ScaleFamily | null): Promise<BarcodeFormat[]>;
  upsertBarcodeFormat?(fmt: BarcodeFormat): Promise<BarcodeFormat>;
  scaleListBarcodeFormats?(scaleId: string): Promise<BarcodeFormat[]>;
  scaleWriteBarcodeFormat?(scaleId: string, fmt: BarcodeFormat): Promise<BarcodeFormat>;
  scaleDeployBarcodeFormat?(
    fmt: BarcodeFormat,
    scaleIds: string[],
    setAsDefault: boolean,
  ): Promise<BarcodeDeployReport>;
  listLabelFormats?(family?: ScaleFamily | null): Promise<LabelFormat[]>;
  upsertLabelFormat?(fmt: LabelFormat): Promise<LabelFormat>;
  deleteLabelFormat?(id: string): Promise<boolean>;
  scaleListLabelFormats?(scaleId: string): Promise<LabelFormat[]>;
  scaleWriteLabelFormat?(scaleId: string, fmt: LabelFormat): Promise<LabelFormat>;
  syncMasterTables?(scaleId: string): Promise<number>;

  // Branch Operators
  listBranchOperators?(branchId: string): Promise<BranchOperator[]>;
  upsertBranchOperatorsBatch?(branchId: string, operators: BranchOperator[]): Promise<number>;
  deleteBranchOperator?(branchId: string, operatorId: number): Promise<boolean>;
  copyBranchOperators?(fromBranchId: string, toBranchId: string): Promise<number>;
  importOperatorsFromScale?(scaleId: string, branchId: string): Promise<OperatorImportResult>;
  syncBranchOperators?(
    branchId: string,
    scaleIds: string[] | null,
    operatorIds?: number[] | null,
    onlyConfigured?: boolean,
    syncKeys?: boolean,
  ): Promise<OperatorSyncReport>;

  // Sales & Reports
  listSalesSnapshots?(scaleId?: string | null): Promise<SalesSnapshot[]>;
  captureSalesSnapshot?(scaleId: string, period: number): Promise<ScaleSalesReport>;

  // Scales
  discoverScales(): Promise<DiscoveredScale[]>;
  discoverScalesWithIdentity?(): Promise<DiscoveredScaleMatch[]>;
  probeScale?(ipAddress: string, dataPort: number): Promise<DiscoveredScale | null>;
  reassignScaleIp?(scaleId: string, newIp: string): Promise<Scale>;
  swapScaleIps?(scaleAId: string, scaleBId: string): Promise<[Scale, Scale]>;
  listScales(): Promise<Scale[]>;
  upsertScale(scale: Scale): Promise<Scale>;
  deleteScale(scaleId: string): Promise<boolean>;
  checkScaleHealth(scaleId: string): Promise<ScaleHealthCheckResult>;
  checkAllScalesHealth(): Promise<ScaleHealthCheckResult[]>;

  // Master PLU Catalog
  listPlus(): Promise<Plu[]>;
  getPlu(key: PluKey): Promise<Plu | null>;
  upsertPlu(plu: Plu): Promise<Plu>;
  deletePlu(key: PluKey): Promise<boolean>;

  // Synchronization
  importFromScale(scaleId: string): Promise<number>;
  previewImportFromScale(scaleId: string, selection: ImportSelection): Promise<ScaleImportPreview>;
  applyScaleImport(request: ScaleImportApplyRequest): Promise<ScaleImportResult>;
  auditScalePlus?(scaleId: string): Promise<ScalePluAuditReport>;
  syncScale(scaleId: string, mode: SyncMode): Promise<SyncReport>;
  previewDeltaSync?(scaleId: string): Promise<DeltaSyncPreview>;
  syncScaleWithOptions?(
    scaleId: string,
    mode: SyncMode,
    includeDeletes: boolean,
  ): Promise<SyncReport>;
  syncScalesBatch?(
    scaleIds: string[],
    mode: SyncMode,
    includeDeletes: boolean,
  ): Promise<SyncReport[]>;
  listSyncJobs?(limit?: number): Promise<SyncJobRecord[]>;
  listPendingSyncItems?(scaleId?: string | null): Promise<SyncJobItemRecord[]>;
  retryScalePendingSync?(scaleId: string, includeRejected?: boolean): Promise<SyncReport>;
  dismissSyncItem?(itemId: string): Promise<boolean>;
  applyPriceChanges?(
    items: PriceChangeItem[],
    targetScaleIds: string[],
    sendImmediately: boolean,
    branchId?: string | null,
  ): Promise<PriceChangeReport>;
  deployKeyboardDesign?(
    target: KeyboardDeployTarget,
    payload: KeyboardDeployPayload,
  ): Promise<KeyboardDeployReport>;
  listKeyboardDesigns?(
    family?: ScaleFamily | null,
    branchId?: string | null,
  ): Promise<KeyboardDesignRecord[]>;
  getKeyboardDesign?(id: string): Promise<KeyboardDesignRecord | null>;
  saveKeyboardDesign?(design: KeyboardDesignRecord): Promise<KeyboardDesignRecord>;
  deleteKeyboardDesign?(id: string): Promise<boolean>;
  readKeyboardsFromScale?(scaleId: string): Promise<ScaleKeyboardSnapshot[]>;

  // XS Hardware Configuration, Raw Labels & Service Port (TCP 3001 / 28822)
  xsReadMachineParams?(host: string, port?: number | null): Promise<MachineParametersWireDto>;
  xsWriteMachineParams?(
    host: string,
    params: MachineParametersWireDto,
    port?: number | null,
  ): Promise<void>;
  xsReadNetworkParams?(host: string, port?: number | null): Promise<NetworkParametersWireDto>;
  xsWriteNetworkParams?(
    host: string,
    params: NetworkParametersWireDto,
    port?: number | null,
  ): Promise<void>;
  xsListLabelFormats?(host: string, port?: number | null): Promise<LabelFormatModel[]>;
  xsReadLabelFormat?(host: string, pfid: number, port?: number | null): Promise<LabelFormatModel>;
  xsWriteLabelFormat?(host: string, record: LabelFormatModel, port?: number | null): Promise<void>;
  xsServiceReadWeight?(host: string, port?: number | null): Promise<ServiceWeightReading>;
  xsServiceBalance?(host: string, port?: number | null): Promise<string>;
  xsServiceReadSettings?(host: string, port?: number | null): Promise<ScaleSettings748>;
  xsServiceWriteSettings?(
    host: string,
    settings: ScaleSettings748,
    port?: number | null,
  ): Promise<string>;
  xsServiceReadLcd?(host: string, port?: number | null): Promise<LcdFrameDto>;
  xsServiceSendKey?(
    host: string,
    scanCode: number,
    keyState?: number | null,
    port?: number | null,
  ): Promise<string>;
  xsServiceReadDiagLog?(host: string, logType: string, port?: number | null): Promise<string[]>;
  xsServiceAction?(host: string, action: string, port?: number | null): Promise<string>;

  // XTi Hardware Configuration & Diagnostics (TCP 3002)
  xtiReadMachineParams?(
    host: string,
    port?: number | null,
    machineId?: string | null,
  ): Promise<XtiMachineParamsDto>;
  xtiWriteMachineParams?(
    host: string,
    patch: Record<string, string>,
    port?: number | null,
    machineId?: string | null,
  ): Promise<XtiMachineParamsDto>;
  xtiReadNetworkParams?(host: string, port?: number | null): Promise<XtiNetworkParamsDto>;
  xtiWriteNetworkParams?(
    host: string,
    patch: Record<string, string>,
    port?: number | null,
  ): Promise<XtiNetworkParamsDto>;
  xtiListLocalPrinters?(host: string, port?: number | null): Promise<XtiLocalPrinterConfigDto[]>;
  xtiWriteLocalPrinter?(
    host: string,
    printerId: number,
    patch: Record<string, string>,
    port?: number | null,
  ): Promise<XtiLocalPrinterConfigDto>;
  xtiListPrinters?(host: string, port?: number | null): Promise<XtiPrinterRecordDto[]>;
  xtiReadAssetInfo?(host: string, port?: number | null): Promise<XtiAssetInfoDto>;
  xtiReadDiagnostics?(host: string, port?: number | null): Promise<XtiDiagnosticsDto>;
  xtiRebootScale?(host: string, rebootType: XtiRebootType, port?: number | null): Promise<void>;
  xtiListOperatorRoles?(host: string, port?: number | null): Promise<XtiOperatorRoleDto[]>;

  // Installation, Version Detection & Logs
  getInstallInfo?(): Promise<InstallCheckResult>;
  checkVersionTransition?(candidateVersion: string): Promise<InstallCheckResult>;
  openExternalUrl?(url: string): Promise<void>;
  getLogInfo?(): Promise<LogInfoDto>;
  readLogEntries?(
    fileName?: string | null,
    maxLines?: number | null,
    levelFilter?: string | null,
  ): Promise<LogReadResultDto>;
  openLogsDir?(): Promise<void>;

  // Native Backups & Restores
  getBackupsDirInfo?(): Promise<BackupsDirInfo>;
  openBackupsDir?(): Promise<void>;
  getBackupPolicy?(): Promise<BackupPolicy>;
  saveBackupPolicy?(policy: BackupPolicy): Promise<BackupPolicy>;
  listBackups?(): Promise<BackupEntry[]>;
  createDatabaseBackup?(
    selection: DatabaseBackupSelection,
    note?: string | null,
  ): Promise<BackupEntry>;
  createScaleBackup?(
    scaleId: string,
    selection: ScaleBackupSelection,
    note?: string | null,
  ): Promise<BackupEntry>;
  verifyBackup?(backupId: string): Promise<BackupVerificationResult>;
  deleteBackup?(backupId: string): Promise<boolean>;
  exportBackup?(backupId: string): Promise<ExportedBackupPayload>;
  importBackup?(fileName: string, base64Data: string): Promise<BackupEntry>;
  restoreDatabaseBackup?(
    backupId: string,
    selection: DatabaseBackupSelection,
    createSafetyBackup: boolean,
  ): Promise<DatabaseRestoreResult>;
  restoreScaleBackup?(
    backupId: string,
    targetScaleId: string,
    selection: ScaleBackupSelection,
    createSafetyBackup: boolean,
  ): Promise<ScaleRestoreResult>;
  runScheduledBackupCheck?(force: boolean): Promise<ScheduledBackupResult>;
  restartApp?(): Promise<void>;

  // Real-time events
  subscribe(listener: (event: ScaleEvent) => void): Unsubscribe;
}

export interface HttpWsTransportOptions {
  baseUrl: string;
  apiKey?: string;
  bearerToken?: string;
  /** Initial reconnect delay in milliseconds for WebSocket backoff (default: 500). */
  wsReconnectBaseMs?: number;
  /** Maximum reconnect delay in milliseconds for WebSocket backoff (default: 30000). */
  wsReconnectMaxMs?: number;
}

/**
 * REST + WebSocket transport targeting `openscaled` (Phase 2+).
 */
export class HttpWsTransport implements OpenScaleTransport {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  private readonly wsReconnectBaseMs: number;
  private readonly wsReconnectMaxMs: number;

  constructor(options: HttpWsTransportOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.wsReconnectBaseMs = options.wsReconnectBaseMs ?? 500;
    this.wsReconnectMaxMs = options.wsReconnectMaxMs ?? 30_000;
    this.headers = {
      "Content-Type": "application/json",
    };
    if (options.apiKey) {
      this.headers["X-API-Key"] = options.apiKey;
    }
    if (options.bearerToken) {
      this.headers.Authorization = `Bearer ${options.bearerToken}`;
    }
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        ...this.headers,
        ...(init?.headers ?? {}),
      },
    });
    if (!response.ok) {
      throw new Error(`OpenScale API error (${response.status}): ${await response.text()}`);
    }
    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }

  private withQuery(
    path: string,
    params: Record<string, string | number | boolean | null | undefined>,
  ): string {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) {
        search.set(key, String(value));
      }
    }
    const qs = search.toString();
    return qs ? `${path}?${qs}` : path;
  }

  // --- Branches, Settings & Config Profiles ---

  listBranches(): Promise<Branch[]> {
    return this.request<Branch[]>("/api/v1/branches");
  }

  listScaleConfigProfiles(family?: string | null): Promise<ScaleConfigProfile[]> {
    return this.request<ScaleConfigProfile[]>(
      this.withQuery("/api/v1/config-profiles", { family }),
    );
  }

  saveScaleConfigProfile(profile: ScaleConfigProfile): Promise<ScaleConfigProfile> {
    return this.request<ScaleConfigProfile>("/api/v1/config-profiles", {
      method: "PUT",
      body: JSON.stringify(profile),
    });
  }

  async deleteScaleConfigProfile(
    scope: string,
    targetId: string,
    family: string,
  ): Promise<boolean> {
    await this.request<void>(
      `/api/v1/config-profiles/${encodeURIComponent(scope)}/${encodeURIComponent(targetId)}/${encodeURIComponent(family)}`,
      { method: "DELETE" },
    );
    return true;
  }

  getAppSetting(key: string): Promise<string | null> {
    return this.request<string | null>(`/api/v1/settings/${encodeURIComponent(key)}`);
  }

  async setAppSetting(key: string, valueJson: string): Promise<void> {
    await this.request<void>(`/api/v1/settings/${encodeURIComponent(key)}`, {
      method: "PUT",
      body: JSON.stringify({ value_json: valueJson }),
    });
  }

  upsertBranch(branch: Branch): Promise<Branch> {
    return this.request<Branch>(`/api/v1/branches/${encodeURIComponent(branch.id)}`, {
      method: "PUT",
      body: JSON.stringify(branch),
    });
  }

  async deleteBranch(branchId: string): Promise<boolean> {
    await this.request<void>(`/api/v1/branches/${encodeURIComponent(branchId)}`, {
      method: "DELETE",
    });
    return true;
  }

  listBranchPluKeys(branchId: string): Promise<PluKey[]> {
    return this.request<PluKey[]>(`/api/v1/branches/${encodeURIComponent(branchId)}/plu-keys`);
  }

  setBranchPluKeys(branchId: string, keys: PluKey[]): Promise<number> {
    return this.request<number>(`/api/v1/branches/${encodeURIComponent(branchId)}/plu-keys`, {
      method: "PUT",
      body: JSON.stringify({ keys }),
    });
  }

  listBranchPluPrices(branchId?: string | null): Promise<BranchPluPrice[]> {
    return this.request<BranchPluPrice[]>(
      this.withQuery("/api/v1/branches/plu-prices", { branch_id: branchId }),
    );
  }

  setBranchPluPrice(
    branchId: string,
    key: PluKey,
    price1: number,
    price2: number,
    price3: number,
  ): Promise<BranchPluPrice> {
    return this.request<BranchPluPrice>(
      `/api/v1/branches/${encodeURIComponent(branchId)}/plu-prices/${key.did}/${key.plu}`,
      {
        method: "PUT",
        body: JSON.stringify({ price_1: price1, price_2: price2, price_3: price3 }),
      },
    );
  }

  async deleteBranchPluPrice(branchId: string, key: PluKey): Promise<boolean> {
    await this.request<void>(
      `/api/v1/branches/${encodeURIComponent(branchId)}/plu-prices/${key.did}/${key.plu}`,
      { method: "DELETE" },
    );
    return true;
  }

  listScalePluSyncStates(): Promise<ScalePluSyncState[]> {
    return this.request<ScalePluSyncState[]>("/api/v1/scales/plu-sync-states");
  }

  // --- Master Tables, Barcodes & Labels ---

  listDepartments(): Promise<Department[]> {
    return this.request<Department[]>("/api/v1/master-tables/departments");
  }

  upsertDepartment(dept: Department): Promise<Department> {
    return this.request<Department>(`/api/v1/master-tables/departments/${dept.did}`, {
      method: "PUT",
      body: JSON.stringify(dept),
    });
  }

  listTares(): Promise<Tare[]> {
    return this.request<Tare[]>("/api/v1/master-tables/tares");
  }

  upsertTare(tare: Tare): Promise<Tare> {
    return this.request<Tare>(`/api/v1/master-tables/tares/${tare.cid}`, {
      method: "PUT",
      body: JSON.stringify(tare),
    });
  }

  listTaxRates(): Promise<TaxRate[]> {
    return this.request<TaxRate[]>("/api/v1/master-tables/tax-rates");
  }

  upsertTaxRate(tax: TaxRate): Promise<TaxRate> {
    return this.request<TaxRate>(`/api/v1/master-tables/tax-rates/${tax.tax_id}`, {
      method: "PUT",
      body: JSON.stringify(tax),
    });
  }

  listStoredTexts(): Promise<StoredText[]> {
    return this.request<StoredText[]>("/api/v1/master-tables/stored-texts");
  }

  upsertStoredText(text: StoredText): Promise<StoredText> {
    return this.request<StoredText>(`/api/v1/master-tables/stored-texts/${text.text_id}`, {
      method: "PUT",
      body: JSON.stringify(text),
    });
  }

  listBarcodeFormats(family?: ScaleFamily | null): Promise<BarcodeFormat[]> {
    return this.request<BarcodeFormat[]>(
      this.withQuery("/api/v1/master-tables/barcode-formats", { family }),
    );
  }

  upsertBarcodeFormat(fmt: BarcodeFormat): Promise<BarcodeFormat> {
    return this.request<BarcodeFormat>(`/api/v1/master-tables/barcode-formats/${fmt.bid}`, {
      method: "PUT",
      body: JSON.stringify(fmt),
    });
  }

  scaleListBarcodeFormats(scaleId: string): Promise<BarcodeFormat[]> {
    return this.request<BarcodeFormat[]>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/barcode-formats`,
    );
  }

  scaleWriteBarcodeFormat(scaleId: string, fmt: BarcodeFormat): Promise<BarcodeFormat> {
    return this.request<BarcodeFormat>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/barcode-formats/${fmt.bid}`,
      {
        method: "PUT",
        body: JSON.stringify(fmt),
      },
    );
  }

  scaleDeployBarcodeFormat(
    fmt: BarcodeFormat,
    scaleIds: string[],
    setAsDefault: boolean,
  ): Promise<BarcodeDeployReport> {
    return this.request<BarcodeDeployReport>("/api/v1/master-tables/barcode-formats/deploy", {
      method: "POST",
      body: JSON.stringify({ fmt, scale_ids: scaleIds, set_as_default: setAsDefault }),
    });
  }

  listLabelFormats(family?: ScaleFamily | null): Promise<LabelFormat[]> {
    return this.request<LabelFormat[]>(
      this.withQuery("/api/v1/master-tables/label-formats", { family }),
    );
  }

  upsertLabelFormat(fmt: LabelFormat): Promise<LabelFormat> {
    return this.request<LabelFormat>(
      `/api/v1/master-tables/label-formats/${encodeURIComponent(fmt.id)}`,
      {
        method: "PUT",
        body: JSON.stringify(fmt),
      },
    );
  }

  deleteLabelFormat(id: string): Promise<boolean> {
    return this.request<boolean>(`/api/v1/master-tables/label-formats/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }

  scaleListLabelFormats(scaleId: string): Promise<LabelFormat[]> {
    return this.request<LabelFormat[]>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/label-formats`,
    );
  }

  scaleWriteLabelFormat(scaleId: string, fmt: LabelFormat): Promise<LabelFormat> {
    return this.request<LabelFormat>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/label-formats/${encodeURIComponent(fmt.id)}`,
      {
        method: "PUT",
        body: JSON.stringify(fmt),
      },
    );
  }

  syncMasterTables(scaleId: string): Promise<number> {
    return this.request<number>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/master-tables/sync`,
      { method: "POST" },
    );
  }

  // --- Branch Operators ---

  listBranchOperators(branchId: string): Promise<BranchOperator[]> {
    return this.request<BranchOperator[]>(
      `/api/v1/branches/${encodeURIComponent(branchId)}/operators`,
    );
  }

  upsertBranchOperatorsBatch(branchId: string, operators: BranchOperator[]): Promise<number> {
    return this.request<number>(`/api/v1/branches/${encodeURIComponent(branchId)}/operators`, {
      method: "PUT",
      body: JSON.stringify({ operators }),
    });
  }

  async deleteBranchOperator(branchId: string, operatorId: number): Promise<boolean> {
    await this.request<void>(
      `/api/v1/branches/${encodeURIComponent(branchId)}/operators/${operatorId}`,
      { method: "DELETE" },
    );
    return true;
  }

  copyBranchOperators(fromBranchId: string, toBranchId: string): Promise<number> {
    return this.request<number>(
      `/api/v1/branches/${encodeURIComponent(fromBranchId)}/operators/copy`,
      {
        method: "POST",
        body: JSON.stringify({ to_branch_id: toBranchId }),
      },
    );
  }

  importOperatorsFromScale(scaleId: string, branchId: string): Promise<OperatorImportResult> {
    return this.request<OperatorImportResult>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/operators/import`,
      {
        method: "POST",
        body: JSON.stringify({ branch_id: branchId }),
      },
    );
  }

  syncBranchOperators(
    branchId: string,
    scaleIds: string[] | null,
    operatorIds?: number[] | null,
    onlyConfigured?: boolean,
    syncKeys?: boolean,
  ): Promise<OperatorSyncReport> {
    return this.request<OperatorSyncReport>(
      `/api/v1/branches/${encodeURIComponent(branchId)}/operators/sync`,
      {
        method: "POST",
        body: JSON.stringify({
          scale_ids: scaleIds,
          operator_ids: operatorIds ?? null,
          only_configured: onlyConfigured ?? false,
          sync_keys: syncKeys ?? false,
        }),
      },
    );
  }

  // --- Sales & Reports ---

  listSalesSnapshots(scaleId?: string | null): Promise<SalesSnapshot[]> {
    return this.request<SalesSnapshot[]>(
      this.withQuery("/api/v1/sales/snapshots", { scale_id: scaleId }),
    );
  }

  captureSalesSnapshot(scaleId: string, period: number): Promise<ScaleSalesReport> {
    return this.request<ScaleSalesReport>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/sales/capture`,
      {
        method: "POST",
        body: JSON.stringify({ period }),
      },
    );
  }

  // --- Scales ---

  discoverScales(): Promise<DiscoveredScale[]> {
    return this.request<DiscoveredScale[]>("/api/v1/scales/discover", { method: "POST" });
  }

  discoverScalesWithIdentity(): Promise<DiscoveredScaleMatch[]> {
    return this.request<DiscoveredScaleMatch[]>("/api/v1/scales/discover-with-identity", {
      method: "POST",
    });
  }

  probeScale(ipAddress: string, dataPort: number): Promise<DiscoveredScale | null> {
    return this.request<DiscoveredScale | null>("/api/v1/scales/probe", {
      method: "POST",
      body: JSON.stringify({ ip_address: ipAddress, data_port: dataPort }),
    });
  }

  reassignScaleIp(scaleId: string, newIp: string): Promise<Scale> {
    return this.request<Scale>(`/api/v1/scales/${encodeURIComponent(scaleId)}/ip`, {
      method: "PUT",
      body: JSON.stringify({ new_ip: newIp }),
    });
  }

  swapScaleIps(scaleAId: string, scaleBId: string): Promise<[Scale, Scale]> {
    return this.request<[Scale, Scale]>("/api/v1/scales/swap-ips", {
      method: "POST",
      body: JSON.stringify({ scale_a_id: scaleAId, scale_b_id: scaleBId }),
    });
  }

  listScales(): Promise<Scale[]> {
    return this.request<Scale[]>("/api/v1/scales");
  }

  upsertScale(scale: Scale): Promise<Scale> {
    return this.request<Scale>(`/api/v1/scales/${encodeURIComponent(scale.id)}`, {
      method: "PUT",
      body: JSON.stringify(scale),
    });
  }

  async deleteScale(scaleId: string): Promise<boolean> {
    await this.request<void>(`/api/v1/scales/${encodeURIComponent(scaleId)}`, {
      method: "DELETE",
    });
    return true;
  }

  checkScaleHealth(scaleId: string): Promise<ScaleHealthCheckResult> {
    return this.request<ScaleHealthCheckResult>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/health`,
      { method: "POST" },
    );
  }

  checkAllScalesHealth(): Promise<ScaleHealthCheckResult[]> {
    return this.request<ScaleHealthCheckResult[]>("/api/v1/scales/health", { method: "POST" });
  }

  // --- Master PLU Catalog ---

  listPlus(): Promise<Plu[]> {
    return this.request<Plu[]>("/api/v1/plus");
  }

  getPlu(key: PluKey): Promise<Plu | null> {
    return this.request<Plu | null>(`/api/v1/plus/${key.did}/${key.plu}`);
  }

  upsertPlu(plu: Plu): Promise<Plu> {
    return this.request<Plu>(`/api/v1/plus/${plu.key.did}/${plu.key.plu}`, {
      method: "PUT",
      body: JSON.stringify(plu),
    });
  }

  async deletePlu(key: PluKey): Promise<boolean> {
    await this.request<void>(`/api/v1/plus/${key.did}/${key.plu}`, { method: "DELETE" });
    return true;
  }

  // --- Synchronization ---

  importFromScale(scaleId: string): Promise<number> {
    return this.request<number>(`/api/v1/scales/${encodeURIComponent(scaleId)}/import`, {
      method: "POST",
    });
  }

  previewImportFromScale(scaleId: string, selection: ImportSelection): Promise<ScaleImportPreview> {
    return this.request<ScaleImportPreview>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/import/preview`,
      {
        method: "POST",
        body: JSON.stringify(selection),
      },
    );
  }

  applyScaleImport(request: ScaleImportApplyRequest): Promise<ScaleImportResult> {
    return this.request<ScaleImportResult>(
      `/api/v1/scales/${encodeURIComponent(request.scale_id)}/import/apply`,
      {
        method: "POST",
        body: JSON.stringify(request),
      },
    );
  }

  auditScalePlus(scaleId: string): Promise<ScalePluAuditReport> {
    return this.request<ScalePluAuditReport>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/audit-plus`,
      { method: "POST" },
    );
  }

  syncScale(scaleId: string, mode: SyncMode): Promise<SyncReport> {
    return this.request<SyncReport>(`/api/v1/scales/${encodeURIComponent(scaleId)}/sync`, {
      method: "POST",
      body: JSON.stringify({ mode }),
    });
  }

  previewDeltaSync(scaleId: string): Promise<DeltaSyncPreview> {
    return this.request<DeltaSyncPreview>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/sync/preview`,
    );
  }

  syncScaleWithOptions(
    scaleId: string,
    mode: SyncMode,
    includeDeletes: boolean,
  ): Promise<SyncReport> {
    return this.request<SyncReport>(`/api/v1/scales/${encodeURIComponent(scaleId)}/sync`, {
      method: "POST",
      body: JSON.stringify({
        mode,
        include_deletes: includeDeletes,
      }),
    });
  }

  syncScalesBatch(
    scaleIds: string[],
    mode: SyncMode,
    includeDeletes: boolean,
  ): Promise<SyncReport[]> {
    return this.request<SyncReport[]>("/api/v1/sync/batch", {
      method: "POST",
      body: JSON.stringify({
        scale_ids: scaleIds,
        mode,
        include_deletes: includeDeletes,
      }),
    });
  }

  listSyncJobs(limit?: number): Promise<SyncJobRecord[]> {
    return this.request<SyncJobRecord[]>(this.withQuery("/api/v1/sync/jobs", { limit }));
  }

  listPendingSyncItems(scaleId?: string | null): Promise<SyncJobItemRecord[]> {
    return this.request<SyncJobItemRecord[]>(
      this.withQuery("/api/v1/sync/pending-items", { scale_id: scaleId }),
    );
  }

  retryScalePendingSync(scaleId: string, includeRejected?: boolean): Promise<SyncReport> {
    return this.request<SyncReport>(
      `/api/v1/scales/${encodeURIComponent(scaleId)}/sync/retry-pending`,
      {
        method: "POST",
        body: JSON.stringify({ include_rejected: includeRejected ?? false }),
      },
    );
  }

  async dismissSyncItem(itemId: string): Promise<boolean> {
    await this.request<void>(`/api/v1/sync/pending-items/${encodeURIComponent(itemId)}/dismiss`, {
      method: "POST",
    });
    return true;
  }

  applyPriceChanges(
    items: PriceChangeItem[],
    targetScaleIds: string[],
    sendImmediately: boolean,
    branchId?: string | null,
  ): Promise<PriceChangeReport> {
    return this.request<PriceChangeReport>("/api/v1/catalog/price-changes", {
      method: "POST",
      body: JSON.stringify({
        items,
        target_scale_ids: targetScaleIds,
        send_immediately: sendImmediately,
        branch_id: branchId ?? null,
      }),
    });
  }

  deployKeyboardDesign(
    target: KeyboardDeployTarget,
    payload: KeyboardDeployPayload,
  ): Promise<KeyboardDeployReport> {
    return this.request<KeyboardDeployReport>("/api/v1/keyboards/deploy", {
      method: "POST",
      body: JSON.stringify({ target, payload }),
    });
  }

  listKeyboardDesigns(
    family?: ScaleFamily | null,
    branchId?: string | null,
  ): Promise<KeyboardDesignRecord[]> {
    const params = new URLSearchParams();
    if (family) params.set("family", family);
    if (branchId) params.set("branch_id", branchId);
    const qs = params.toString();
    return this.request<KeyboardDesignRecord[]>(`/api/v1/keyboards${qs ? `?${qs}` : ""}`);
  }

  getKeyboardDesign(id: string): Promise<KeyboardDesignRecord | null> {
    return this.request<KeyboardDesignRecord | null>(`/api/v1/keyboards/${id}`);
  }

  saveKeyboardDesign(design: KeyboardDesignRecord): Promise<KeyboardDesignRecord> {
    return this.request<KeyboardDesignRecord>("/api/v1/keyboards", {
      method: "PUT",
      body: JSON.stringify(design),
    });
  }

  deleteKeyboardDesign(id: string): Promise<boolean> {
    return this.request<boolean>(`/api/v1/keyboards/${id}`, {
      method: "DELETE",
    });
  }

  readKeyboardsFromScale(scaleId: string): Promise<ScaleKeyboardSnapshot[]> {
    return this.request<ScaleKeyboardSnapshot[]>(`/api/v1/scales/${scaleId}/keyboards`);
  }

  // --- XS Hardware Configuration, Raw Labels & Service Port ---

  xsReadMachineParams(host: string, port?: number | null): Promise<MachineParametersWireDto> {
    return this.request<MachineParametersWireDto>(
      this.withQuery("/api/v1/hardware/xs/machine-params", { host, port }),
    );
  }

  async xsWriteMachineParams(
    host: string,
    params: MachineParametersWireDto,
    port?: number | null,
  ): Promise<void> {
    await this.request<void>("/api/v1/hardware/xs/machine-params", {
      method: "PUT",
      body: JSON.stringify({ host, port: port ?? null, params }),
    });
  }

  xsReadNetworkParams(host: string, port?: number | null): Promise<NetworkParametersWireDto> {
    return this.request<NetworkParametersWireDto>(
      this.withQuery("/api/v1/hardware/xs/network-params", { host, port }),
    );
  }

  async xsWriteNetworkParams(
    host: string,
    params: NetworkParametersWireDto,
    port?: number | null,
  ): Promise<void> {
    await this.request<void>("/api/v1/hardware/xs/network-params", {
      method: "PUT",
      body: JSON.stringify({ host, port: port ?? null, params }),
    });
  }

  xsListLabelFormats(host: string, port?: number | null): Promise<LabelFormatModel[]> {
    return this.request<LabelFormatModel[]>(
      this.withQuery("/api/v1/hardware/xs/label-formats", { host, port }),
    );
  }

  xsReadLabelFormat(host: string, pfid: number, port?: number | null): Promise<LabelFormatModel> {
    return this.request<LabelFormatModel>(
      this.withQuery(`/api/v1/hardware/xs/label-formats/${pfid}`, { host, port }),
    );
  }

  async xsWriteLabelFormat(
    host: string,
    record: LabelFormatModel,
    port?: number | null,
  ): Promise<void> {
    await this.request<void>("/api/v1/hardware/xs/label-formats", {
      method: "PUT",
      body: JSON.stringify({ host, port: port ?? null, record }),
    });
  }

  xsServiceReadWeight(host: string, port?: number | null): Promise<ServiceWeightReading> {
    return this.request<ServiceWeightReading>(
      this.withQuery("/api/v1/hardware/xs/service/weight", { host, port }),
    );
  }

  xsServiceBalance(host: string, port?: number | null): Promise<string> {
    return this.request<string>("/api/v1/hardware/xs/service/balance", {
      method: "POST",
      body: JSON.stringify({ host, port: port ?? null }),
    });
  }

  xsServiceReadSettings(host: string, port?: number | null): Promise<ScaleSettings748> {
    return this.request<ScaleSettings748>(
      this.withQuery("/api/v1/hardware/xs/service/settings", { host, port }),
    );
  }

  xsServiceWriteSettings(
    host: string,
    settings: ScaleSettings748,
    port?: number | null,
  ): Promise<string> {
    return this.request<string>("/api/v1/hardware/xs/service/settings", {
      method: "PUT",
      body: JSON.stringify({ host, port: port ?? null, settings }),
    });
  }

  xsServiceReadLcd(host: string, port?: number | null): Promise<LcdFrameDto> {
    return this.request<LcdFrameDto>(
      this.withQuery("/api/v1/hardware/xs/service/lcd", { host, port }),
    );
  }

  xsServiceSendKey(
    host: string,
    scanCode: number,
    keyState?: number | null,
    port?: number | null,
  ): Promise<string> {
    return this.request<string>("/api/v1/hardware/xs/service/key", {
      method: "POST",
      body: JSON.stringify({
        host,
        port: port ?? null,
        scan_code: scanCode,
        key_state: keyState ?? null,
      }),
    });
  }

  xsServiceReadDiagLog(host: string, logType: string, port?: number | null): Promise<string[]> {
    return this.request<string[]>(
      this.withQuery("/api/v1/hardware/xs/service/diag-log", { host, port, log_type: logType }),
    );
  }

  xsServiceAction(host: string, action: string, port?: number | null): Promise<string> {
    return this.request<string>("/api/v1/hardware/xs/service/action", {
      method: "POST",
      body: JSON.stringify({ host, port: port ?? null, action }),
    });
  }

  // --- XTi Hardware Configuration & Diagnostics ---

  xtiReadMachineParams(
    host: string,
    port?: number | null,
    machineId?: string | null,
  ): Promise<XtiMachineParamsDto> {
    return this.request<XtiMachineParamsDto>(
      this.withQuery("/api/v1/hardware/xti/machine-params", {
        host,
        port,
        machine_id: machineId,
      }),
    );
  }

  xtiWriteMachineParams(
    host: string,
    patch: Record<string, string>,
    port?: number | null,
    machineId?: string | null,
  ): Promise<XtiMachineParamsDto> {
    return this.request<XtiMachineParamsDto>("/api/v1/hardware/xti/machine-params", {
      method: "PUT",
      body: JSON.stringify({ host, port: port ?? null, machine_id: machineId ?? null, patch }),
    });
  }

  xtiReadNetworkParams(host: string, port?: number | null): Promise<XtiNetworkParamsDto> {
    return this.request<XtiNetworkParamsDto>(
      this.withQuery("/api/v1/hardware/xti/network-params", { host, port }),
    );
  }

  xtiWriteNetworkParams(
    host: string,
    patch: Record<string, string>,
    port?: number | null,
  ): Promise<XtiNetworkParamsDto> {
    return this.request<XtiNetworkParamsDto>("/api/v1/hardware/xti/network-params", {
      method: "PUT",
      body: JSON.stringify({ host, port: port ?? null, patch }),
    });
  }

  xtiListLocalPrinters(host: string, port?: number | null): Promise<XtiLocalPrinterConfigDto[]> {
    return this.request<XtiLocalPrinterConfigDto[]>(
      this.withQuery("/api/v1/hardware/xti/local-printers", { host, port }),
    );
  }

  xtiWriteLocalPrinter(
    host: string,
    printerId: number,
    patch: Record<string, string>,
    port?: number | null,
  ): Promise<XtiLocalPrinterConfigDto> {
    return this.request<XtiLocalPrinterConfigDto>(
      `/api/v1/hardware/xti/local-printers/${printerId}`,
      {
        method: "PUT",
        body: JSON.stringify({ host, port: port ?? null, patch }),
      },
    );
  }

  xtiListPrinters(host: string, port?: number | null): Promise<XtiPrinterRecordDto[]> {
    return this.request<XtiPrinterRecordDto[]>(
      this.withQuery("/api/v1/hardware/xti/printers", { host, port }),
    );
  }

  xtiReadAssetInfo(host: string, port?: number | null): Promise<XtiAssetInfoDto> {
    return this.request<XtiAssetInfoDto>(
      this.withQuery("/api/v1/hardware/xti/asset-info", { host, port }),
    );
  }

  xtiReadDiagnostics(host: string, port?: number | null): Promise<XtiDiagnosticsDto> {
    return this.request<XtiDiagnosticsDto>(
      this.withQuery("/api/v1/hardware/xti/diagnostics", { host, port }),
    );
  }

  async xtiRebootScale(
    host: string,
    rebootType: XtiRebootType,
    port?: number | null,
  ): Promise<void> {
    await this.request<void>("/api/v1/hardware/xti/reboot", {
      method: "POST",
      body: JSON.stringify({ host, port: port ?? null, reboot_type: rebootType }),
    });
  }

  xtiListOperatorRoles(host: string, port?: number | null): Promise<XtiOperatorRoleDto[]> {
    return this.request<XtiOperatorRoleDto[]>(
      this.withQuery("/api/v1/hardware/xti/operator-roles", { host, port }),
    );
  }

  // --- Installation, Version Detection & Logs ---

  getInstallInfo(): Promise<InstallCheckResult> {
    return this.request<InstallCheckResult>("/api/v1/system/install-info");
  }

  checkVersionTransition(candidateVersion: string): Promise<InstallCheckResult> {
    return this.request<InstallCheckResult>("/api/v1/system/version-transition", {
      method: "POST",
      body: JSON.stringify({ candidate_version: candidateVersion }),
    });
  }

  async openExternalUrl(url: string): Promise<void> {
    if (typeof window !== "undefined" && typeof window.open === "function") {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  getLogInfo(): Promise<LogInfoDto> {
    return this.request<LogInfoDto>("/api/v1/system/logs");
  }

  readLogEntries(
    fileName?: string | null,
    maxLines?: number | null,
    levelFilter?: string | null,
  ): Promise<LogReadResultDto> {
    return this.request<LogReadResultDto>(
      this.withQuery("/api/v1/system/logs/entries", {
        file_name: fileName,
        max_lines: maxLines,
        level_filter: levelFilter,
      }),
    );
  }

  // --- Real-time events with exponential backoff reconnection ---

  subscribe(listener: (event: ScaleEvent) => void): Unsubscribe {
    const wsUrl = `${this.baseUrl.replace(/^http/, "ws")}/api/v1/ws`;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let closed = false;

    const connect = () => {
      if (closed) return;
      const current = new WebSocket(wsUrl);
      socket = current;

      current.addEventListener("open", () => {
        attempt = 0;
      });

      current.addEventListener("message", (msg) => {
        try {
          listener(JSON.parse(String(msg.data)) as ScaleEvent);
        } catch {
          // Ignore malformed frames
        }
      });

      current.addEventListener("close", () => {
        if (closed || socket !== current) return;
        const delay = Math.min(this.wsReconnectBaseMs * 2 ** attempt, this.wsReconnectMaxMs);
        attempt += 1;
        reconnectTimer = setTimeout(connect, delay);
      });
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      socket?.close();
      socket = null;
    };
  }
}
