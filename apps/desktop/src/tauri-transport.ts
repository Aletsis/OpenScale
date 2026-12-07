import type {
  Branch,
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
  OpenScaleTransport,
  Plu,
  PluKey,
  PriceChangeItem,
  PriceChangeReport,
  Scale,
  ScaleConfigProfile,
  ScaleEvent,
  ScaleHealthCheckResult,
  ScaleImportApplyRequest,
  ScaleImportPreview,
  ScaleImportResult,
  ScalePluAuditReport,
  ScalePluSyncState,
  SyncJobItemRecord,
  SyncJobRecord,
  SyncMode,
  SyncReport,
  Unsubscribe,
  ZeroDeptPolicy,
} from "@openscale/client";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/**
 * Phase 1 Desktop Standalone transport powered by Tauri v2 IPC commands.
 */
export class TauriIpcTransport implements OpenScaleTransport {
  listBranches(): Promise<Branch[]> {
    return invoke<Branch[]>("list_branches");
  }

  listDepartments(): Promise<Department[]> {
    return invoke<Department[]>("list_departments");
  }

  listScaleConfigProfiles(family?: string | null): Promise<ScaleConfigProfile[]> {
    return invoke<ScaleConfigProfile[]>("list_scale_config_profiles", { family: family ?? null });
  }

  getAppSetting(key: string): Promise<string | null> {
    return invoke<string | null>("get_app_setting", { key });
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

  discoverScales(): Promise<DiscoveredScale[]> {
    return invoke<DiscoveredScale[]>("discover_scales");
  }

  discoverScalesWithIdentity(): Promise<DiscoveredScaleMatch[]> {
    return invoke<DiscoveredScaleMatch[]>("discover_scales_with_identity");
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
    return invoke<DeltaSyncPreview>("preview_delta_sync", { scaleId });
  }

  syncScaleWithOptions(
    scaleId: string,
    mode: SyncMode,
    includeDeletes: boolean,
    zeroDeptPolicy?: ZeroDeptPolicy,
  ): Promise<SyncReport> {
    return invoke<SyncReport>("sync_scale_with_options", {
      scaleId,
      mode,
      includeDeletes,
      zeroDeptPolicy: zeroDeptPolicy ?? null,
    });
  }

  syncScalesBatch(
    scaleIds: string[],
    mode: SyncMode,
    includeDeletes: boolean,
    zeroDeptPolicy?: ZeroDeptPolicy,
  ): Promise<SyncReport[]> {
    return invoke<SyncReport[]>("sync_scales_batch", {
      scaleIds,
      mode,
      includeDeletes,
      zeroDeptPolicy: zeroDeptPolicy ?? null,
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

  getInstallInfo(): Promise<InstallCheckResult> {
    return invoke<InstallCheckResult>("get_install_info");
  }

  checkVersionTransition(candidateVersion: string): Promise<InstallCheckResult> {
    return invoke<InstallCheckResult>("check_version_transition", { candidateVersion });
  }

  openExternalUrl(url: string): Promise<void> {
    return invoke<void>("open_external_url", { url });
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
