import type { LabelFormatModel } from "./label-designer.js";
import type { ScaleSettings748 } from "./scale-banks-748.js";
import type { ScaleConfigProfile } from "./scale-config-hierarchy.js";
import type { MachineParametersWireDto } from "./scale-machine-defaults.js";
import type { NetworkParametersWireDto } from "./scale-network-defaults.js";
import type {
  BarcodeDeployReport,
  BarcodeFormat,
  Branch,
  BranchOperator,
  BranchPluPrice,
  DeltaSyncPreview,
  Department,
  DiscoveredScale,
  DiscoveredScaleMatch,
  ImportSelection,
  InstallCheckResult,
  KeyboardDeployPayload,
  KeyboardDeployReport,
  KeyboardDeployTarget,
  LabelFormat,
  LcdFrameDto,
  LogInfoDto,
  LogReadResultDto,
  OperatorImportResult,
  OperatorSyncReport,
  Plu,
  PluKey,
  PriceChangeItem,
  PriceChangeReport,
  SalesSnapshot,
  Scale,
  ScaleEvent,
  ScaleFamily,
  ScaleHealthCheckResult,
  ScaleImportApplyRequest,
  ScaleImportPreview,
  ScaleImportResult,
  ScalePluAuditReport,
  ScalePluSyncState,
  ScaleSalesReport,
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
  ZeroDeptPolicy,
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
    zeroDeptPolicy?: ZeroDeptPolicy,
  ): Promise<SyncReport>;
  syncScalesBatch?(
    scaleIds: string[],
    mode: SyncMode,
    includeDeletes: boolean,
    zeroDeptPolicy?: ZeroDeptPolicy,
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

  // Real-time events
  subscribe(listener: (event: ScaleEvent) => void): Unsubscribe;
}

export interface HttpWsTransportOptions {
  baseUrl: string;
  apiKey?: string;
  bearerToken?: string;
}

/**
 * REST + WebSocket transport targeting `openscaled` (Phase 2+).
 */
export class HttpWsTransport implements OpenScaleTransport {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;

  constructor(options: HttpWsTransportOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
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
    return (await response.json()) as T;
  }

  discoverScales(): Promise<DiscoveredScale[]> {
    return this.request<DiscoveredScale[]>("/api/v1/scales/discover", { method: "POST" });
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

  syncScale(scaleId: string, mode: SyncMode): Promise<SyncReport> {
    return this.request<SyncReport>(`/api/v1/scales/${encodeURIComponent(scaleId)}/sync`, {
      method: "POST",
      body: JSON.stringify({ mode }),
    });
  }

  subscribe(listener: (event: ScaleEvent) => void): Unsubscribe {
    const wsUrl = `${this.baseUrl.replace(/^http/, "ws")}/api/v1/ws`;
    const socket = new WebSocket(wsUrl);
    socket.addEventListener("message", (msg) => {
      try {
        listener(JSON.parse(String(msg.data)) as ScaleEvent);
      } catch {
        // Ignore malformed frames
      }
    });
    return () => {
      socket.close();
    };
  }
}
