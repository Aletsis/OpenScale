import {
  type Branch,
  type CatalogFleetMode,
  DEFAULT_STORE_ID,
  type DepartmentTemplateScope,
  type DiscoveredScale,
  type DiscoveredScaleMatch,
  type MovedKey,
  type Plu,
  type PluKey,
  ReleaseCheckError,
  type Scale,
  type ScaleImportResult,
  type SyncMode,
  applyBulkPriceAdjustment,
  applyMovedKeys,
  buildPluDepartmentOptions,
  checkLatestGitHubRelease,
  configSourceBadgeVariant,
  exportPlusToXlsxBuffer,
  filterPlus,
  matchesConfigSourceFilter,
  parseDepartmentDidFilter,
  parsePlusFromCsv,
  parsePlusFromXlsxBuffer,
  resolveScaleConfig,
  serializePlusToCsv,
  summarizeReportWarnings,
  validateImportedPlusForFleetMode,
} from "@openscale/client";
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  LabelFormatsView,
  MasterTablesView,
  SalesReportsView,
  useOpenScaleTransport,
  useToast,
} from "@openscale/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpCircle,
  Building2,
  Check,
  ClipboardCheck,
  Database,
  Download,
  Layers,
  Pencil,
  Percent,
  Plus,
  RefreshCw,
  Scale as ScaleIcon,
  Search,
  Send,
  Settings,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import desktopPackage from "../package.json";
import {
  DISMISSED_RELEASE_STORAGE_KEY,
  MAX_SYNC_HISTORY,
  RELEASE_CHECK_STALE_MS,
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  type SyncHistoryEntry,
  type Tab,
  errorText,
  isScaleRegistered,
  loadSyncHistory,
  saveSyncHistory,
  triggerBlobDownload,
} from "./app-helpers.js";
import { AddScaleDialog } from "./components/AddScaleDialog.js";
import { AppSidebar } from "./components/AppSidebar.js";
import { BackupsView } from "./components/BackupsView.js";
import { BarcodeEditorView } from "./components/BarcodeEditorView.js";
import { BranchesDialog } from "./components/BranchesDialog.js";
import { BulkPriceAdjustDialog } from "./components/BulkPriceAdjustDialog.js";
import { CatalogMigrationDialog } from "./components/CatalogMigrationDialog.js";
import { DeltaSyncDialog } from "./components/DeltaSyncDialog.js";
import { DepartmentNotices } from "./components/DepartmentNotices.js";
import { DepartmentReviewDialog } from "./components/DepartmentReviewDialog.js";
import { InitialFleetModeDialog } from "./components/InitialFleetModeDialog.js";
import { KeyboardDesignerView } from "./components/KeyboardDesignerView.js";
import { LabelDesignerView } from "./components/LabelDesignerView.js";
import { MovedKeysDialog } from "./components/MovedKeysDialog.js";
import { OperatorsView } from "./components/OperatorsView.js";
import { PluFormDialog } from "./components/PluFormDialog.js";
import { PriceChangeView } from "./components/PriceChangeView.js";
import { ReleaseUpdateDialog } from "./components/ReleaseUpdateDialog.js";
import { ScaleAuditDialog } from "./components/ScaleAuditDialog.js";
import { ScaleEditDialog } from "./components/ScaleEditDialog.js";
import { ScaleImportDialog } from "./components/ScaleImportDialog.js";
import { ScaleIndividualConfigDialog } from "./components/ScaleIndividualConfigDialog.js";
import { ScaleSettingsView } from "./components/ScaleSettingsView.js";
import { ServiceConsoleView } from "./components/ServiceConsoleView.js";
import { SyncHistoryView } from "./components/SyncHistoryView.js";

/** How often the notices are refreshed while a scale finishes moving departments. */
const MOVING_REFRESH_MS = 15_000;

export function App() {
  const { t, i18n } = useTranslation();
  const transport = useOpenScaleTransport();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<Tab>("scales");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);
  const [darkMode, setDarkMode] = useState(() =>
    document.documentElement.classList.contains("dark"),
  );
  const [discovered, setDiscovered] = useState<DiscoveredScale[]>([]);
  const [identityAlerts, setIdentityAlerts] = useState<DiscoveredScaleMatch[]>([]);
  const [liveIdentityConflicts, setLiveIdentityConflicts] = useState<Record<string, string>>({});
  const [syncHistory, setSyncHistory] = useState<SyncHistoryEntry[]>(() => loadSyncHistory());
  const [importDialogScale, setImportDialogScale] = useState<Scale | null>(null);
  const [importDialogFromSave, setImportDialogFromSave] = useState(false);
  const [reviewing, setReviewing] = useState<{ scaleId: string; thenImport: boolean } | null>(null);
  const promptedExclusions = useRef(new Set<string>());
  const [oldNumbersFile, setOldNumbersFile] = useState<{
    name: string;
    plus: Plu[];
    moved: MovedKey[];
  } | null>(null);
  const [pendingDeleteScale, setPendingDeleteScale] = useState<Scale | null>(null);
  const [isDeletingScale, setIsDeletingScale] = useState(false);
  const [showBranchesDialog, setShowBranchesDialog] = useState(false);
  const [showAddScaleDialog, setShowAddScaleDialog] = useState(false);
  const [editingScale, setEditingScale] = useState<Scale | null>(null);
  const [configuringScale, setConfiguringScale] = useState<Scale | null>(null);
  const [selectedBranchFilter, setSelectedBranchFilter] = useState<string>("all");
  const [selectedDepartmentFilter, setSelectedDepartmentFilter] = useState<string>("all");
  const [selectedConfigSourceFilter, setSelectedConfigSourceFilter] = useState<
    "all" | "global" | "branch" | "department" | "scale"
  >("all");
  const [catalogBranchId, setCatalogBranchId] = useState<string>("all");
  const [showDeltaSyncDialog, setShowDeltaSyncDialog] = useState(false);
  const [deltaSyncInitialScaleId, setDeltaSyncInitialScaleId] = useState<string | null>(null);
  const [showAuditDialog, setShowAuditDialog] = useState(false);
  const [auditInitialScaleId, setAuditInitialScaleId] = useState<string | null>(null);
  const [showReleaseDialog, setShowReleaseDialog] = useState(false);
  const [dismissedReleaseVersion, setDismissedReleaseVersion] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(DISMISSED_RELEASE_STORAGE_KEY);
    } catch {
      return null;
    }
  });

  // Catalog state
  const [search, setSearch] = useState("");
  const [catalogDepartmentFilter, setCatalogDepartmentFilter] = useState<string>("all");
  const [showForm, setShowForm] = useState(false);
  const [editingPlu, setEditingPlu] = useState<Plu | null>(null);
  const [isSavingPlu, setIsSavingPlu] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [bulkMode, setBulkMode] = useState<"percent" | "fixed_cents">("percent");
  const [bulkValue, setBulkValue] = useState("5");
  const [isApplyingBulk, setIsApplyingBulk] = useState(false);
  const [pendingDeletePlu, setPendingDeletePlu] = useState<Plu | null>(null);
  const [isDeletingPlu, setIsDeletingPlu] = useState(false);

  // Inline price editing state
  const [inlinePriceId, setInlinePriceId] = useState<string | null>(null);
  const [inlinePriceValue, setInlinePriceValue] = useState("");
  const [isSavingInlinePrice, setIsSavingInlinePrice] = useState(false);

  const [isSavingInitialFleetMode, setIsSavingInitialFleetMode] = useState(false);
  const [showMigrationDialog, setShowMigrationDialog] = useState(false);
  const prevFleetModeRef = useRef<CatalogFleetMode | null>(null);

  const branchesQuery = useQuery({
    queryKey: ["branches"],
    queryFn: () => (transport.listBranches ? transport.listBranches() : Promise.resolve([])),
  });

  const departmentsQuery = useQuery({
    queryKey: ["departments"],
    queryFn: () => (transport.listDepartments ? transport.listDepartments() : Promise.resolve([])),
  });

  const scaleProfilesQuery = useQuery({
    queryKey: ["scale_config_profiles"],
    queryFn: () =>
      transport.listScaleConfigProfiles
        ? transport.listScaleConfigProfiles(null)
        : Promise.resolve([]),
  });

  const generalSettingsQuery = useQuery({
    queryKey: ["app_settings_general"],
    queryFn: () =>
      transport.getAppSetting ? transport.getAppSetting("general") : Promise.resolve(null),
  });

  const scalesQuery = useQuery({
    queryKey: ["scales"],
    queryFn: () => transport.listScales(),
  });

  const fleetFingerprint = (scalesQuery.data ?? [])
    .map((s) => `${s.id}:${s.family}:${s.protocol_version ?? ""}:${s.firmware_version ?? ""}`)
    .join("|");

  const fleetModeQuery = useQuery({
    queryKey: ["fleet_mode_summary", fleetFingerprint],
    queryFn: () =>
      transport.getFleetModeSummary ? transport.getFleetModeSummary() : Promise.resolve(null),
  });

  const plusQuery = useQuery({
    queryKey: ["plus"],
    queryFn: () => transport.listPlus(),
  });

  useEffect(() => {
    const currentMode = fleetModeQuery.data?.mode ?? null;
    if (!currentMode) {
      return;
    }
    const prev = prevFleetModeRef.current;
    prevFleetModeRef.current = currentMode;
    if (prev && prev !== "mixed" && currentMode === "mixed" && (plusQuery.data?.length ?? 0) > 0) {
      toast({ variant: "info", message: t("notifications.mixedFleetDifferences") });
    }
  }, [fleetModeQuery.data?.mode, plusQuery.data?.length, t, toast]);

  // Anything that changes the catalog or the fleet can leave a department out of a scale.
  const departmentNoticesQuery = useQuery({
    queryKey: ["department_notices", fleetFingerprint, plusQuery.dataUpdatedAt],
    enabled: Boolean(transport.listDepartmentNotices),
    placeholderData: (previous) => previous,
    refetchInterval: (query) =>
      query.state.data?.some((n) => n.moving) ? MOVING_REFRESH_MS : false,
    queryFn: () =>
      transport.listDepartmentNotices ? transport.listDepartmentNotices() : Promise.resolve([]),
  });

  // Asks once per session about departments that do not fit a family and nobody decided about.
  const isReviewBlocked =
    reviewing !== null ||
    importDialogScale !== null ||
    showAddScaleDialog ||
    showForm ||
    showMigrationDialog ||
    editingScale !== null ||
    oldNumbersFile !== null ||
    departmentNoticesQuery.isFetching;
  useEffect(() => {
    if (isReviewBlocked) {
      return;
    }
    for (const notice of departmentNoticesQuery.data ?? []) {
      const family = scalesQuery.data?.find((s) => s.id === notice.scale_id)?.family;
      const fresh = notice.excluded
        .filter((e) => !e.acknowledged)
        .map((e) => `${family}:${e.did}`)
        .filter((id) => !promptedExclusions.current.has(id));
      if (family && !notice.review_pending && fresh.length > 0) {
        for (const id of fresh) {
          promptedExclusions.current.add(id);
        }
        setReviewing({ scaleId: notice.scale_id, thenImport: false });
        return;
      }
    }
  }, [isReviewBlocked, departmentNoticesQuery.data, scalesQuery.data]);

  const pendingSyncQuery = useQuery({
    queryKey: ["pending_sync_items"],
    enabled: Boolean(transport.listPendingSyncItems),
    queryFn: () =>
      transport.listPendingSyncItems ? transport.listPendingSyncItems(null) : Promise.resolve([]),
  });

  const installInfoQuery = useQuery({
    queryKey: ["install_info"],
    enabled: Boolean(transport.getInstallInfo),
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: () => (transport.getInstallInfo ? transport.getInstallInfo() : Promise.resolve(null)),
  });

  const currentAppVersion = installInfoQuery.data?.candidate_version ?? desktopPackage.version;
  const currentAppOs = installInfoQuery.data?.os ?? null;

  const latestReleaseQuery = useQuery({
    queryKey: ["github_latest_release", currentAppVersion, currentAppOs],
    queryFn: ({ signal }) =>
      checkLatestGitHubRelease({
        currentVersion: currentAppVersion,
        os: currentAppOs,
        signal,
      }),
    staleTime: RELEASE_CHECK_STALE_MS,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const releaseCheck = latestReleaseQuery.data ?? null;
  const hasUpdateAvailable = Boolean(releaseCheck?.updateAvailable);
  const showUpdateBanner =
    hasUpdateAvailable &&
    releaseCheck !== null &&
    dismissedReleaseVersion !== releaseCheck.latestVersion;

  const handleDismissUpdateBanner = useCallback((version: string) => {
    setDismissedReleaseVersion(version);
    try {
      window.localStorage.setItem(DISMISSED_RELEASE_STORAGE_KEY, version);
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const handleOpenExternalUrl = useCallback(
    async (url: string) => {
      try {
        if (transport.openExternalUrl) {
          await transport.openExternalUrl(url);
        } else {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        toast({ variant: "error", message: t("notifications.error", { message }) });
      }
    },
    [t, toast, transport],
  );

  const handleManualReleaseCheck = useCallback(async () => {
    const result = await latestReleaseQuery.refetch();
    if (result.error) {
      const err = result.error;
      if (err instanceof ReleaseCheckError) {
        if (err.code === "NO_RELEASES") {
          toast({ variant: "info", message: t("updates.noReleasesToast") });
          return;
        }
        if (err.code === "RATE_LIMITED") {
          toast({ variant: "error", message: t("updates.rateLimitedToast") });
          return;
        }
      }
      const message = err instanceof Error ? err.message : String(err);
      toast({ variant: "error", message: t("updates.checkErrorToast", { message }) });
      return;
    }

    const data = result.data;
    if (!data) {
      return;
    }
    if (data.updateAvailable) {
      toast({
        variant: "success",
        message: t("updates.availableToast", { version: data.latestVersion }),
      });
      setShowReleaseDialog(true);
    } else {
      toast({
        variant: "info",
        message: t("updates.upToDateToast", { version: data.currentVersion }),
      });
    }
  }, [latestReleaseQuery, t, toast]);

  const branches = branchesQuery.data ?? [];
  const departments = departmentsQuery.data ?? [];
  const scaleConfigProfiles = scaleProfilesQuery.data ?? [];
  const departmentTemplateScope = useMemo<DepartmentTemplateScope>(() => {
    const raw = generalSettingsQuery.data;
    if (!raw) return "global";
    try {
      const parsed = JSON.parse(raw) as { department_template_scope?: string };
      return parsed.department_template_scope === "branch" ? "branch" : "global";
    } catch {
      return "global";
    }
  }, [generalSettingsQuery.data]);
  const scales = scalesQuery.data ?? [];
  const reviewedScale = scales.find((s) => s.id === reviewing?.scaleId) ?? null;
  const allPlus = plusQuery.data ?? [];
  const pendingSyncItems = pendingSyncQuery.data ?? [];

  const branchById = useMemo(
    () => new Map(branches.map((branch) => [branch.id, branch])),
    [branches],
  );

  const departmentById = useMemo(
    () => new Map(departments.map((dept) => [dept.id, dept])),
    [departments],
  );
  const departmentByDid = useMemo(
    () => new Map(departments.map((dept) => [dept.did, dept])),
    [departments],
  );

  const resolvedConfigByScaleId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof resolveScaleConfig>>();
    for (const scale of scales) {
      map.set(
        scale.id,
        resolveScaleConfig(scale, scaleConfigProfiles, {
          departmentTemplateScope,
          branches,
          departments,
        }),
      );
    }
    return map;
  }, [scales, scaleConfigProfiles, departmentTemplateScope, branches, departments]);

  const selectedCatalogBranch = useMemo(
    () => (catalogBranchId === "all" ? null : (branchById.get(catalogBranchId) ?? null)),
    [branchById, catalogBranchId],
  );

  const branchPluKeysQuery = useQuery({
    queryKey: ["branch_plu_keys", catalogBranchId],
    enabled:
      selectedCatalogBranch?.catalog_mode === "selected" && Boolean(transport.listBranchPluKeys),
    queryFn: () =>
      transport.listBranchPluKeys
        ? transport.listBranchPluKeys(catalogBranchId)
        : Promise.resolve([]),
  });

  const branchPluKeySet = useMemo(() => {
    const set = new Set<string>();
    for (const k of branchPluKeysQuery.data ?? []) {
      set.add(`${k.did}:${k.plu}`);
    }
    return set;
  }, [branchPluKeysQuery.data]);

  const filteredScales = useMemo(() => {
    return scales.filter((s) => {
      if (selectedBranchFilter === "unassigned" && s.branch_id) return false;
      if (
        selectedBranchFilter !== "all" &&
        selectedBranchFilter !== "unassigned" &&
        s.branch_id !== selectedBranchFilter
      ) {
        return false;
      }
      if (selectedDepartmentFilter === "unassigned" && s.department_id) return false;
      if (
        selectedDepartmentFilter !== "all" &&
        selectedDepartmentFilter !== "unassigned" &&
        s.department_id !== selectedDepartmentFilter
      ) {
        return false;
      }
      if (selectedConfigSourceFilter !== "all") {
        const resolved = resolvedConfigByScaleId.get(s.id);
        if (!resolved || !matchesConfigSourceFilter(resolved, selectedConfigSourceFilter)) {
          return false;
        }
      }
      return true;
    });
  }, [
    scales,
    selectedBranchFilter,
    selectedDepartmentFilter,
    selectedConfigSourceFilter,
    resolvedConfigByScaleId,
  ]);

  const unregisteredDiscovered = useMemo(
    () => discovered.filter((item) => !isScaleRegistered(item, scales)),
    [discovered, scales],
  );

  const onlineScalesCount = useMemo(
    () => scales.filter((scale) => scale.status === "online").length,
    [scales],
  );

  const offlineScalesCount = useMemo(
    () => scales.filter((scale) => scale.status === "offline" || scale.status === "error").length,
    [scales],
  );

  const pluDepartmentOptions = useMemo(
    () => buildPluDepartmentOptions(allPlus, departments),
    [allPlus, departments],
  );

  const selectedCatalogDepartmentDid = useMemo(
    () => parseDepartmentDidFilter(catalogDepartmentFilter),
    [catalogDepartmentFilter],
  );

  useEffect(() => {
    if (
      selectedCatalogDepartmentDid !== null &&
      !pluDepartmentOptions.some((opt) => opt.did === selectedCatalogDepartmentDid)
    ) {
      setCatalogDepartmentFilter("all");
    }
  }, [selectedCatalogDepartmentDid, pluDepartmentOptions]);

  const isCatalogFiltered = Boolean(search.trim()) || selectedCatalogDepartmentDid !== null;

  const filteredPlus = useMemo(
    () =>
      filterPlus(allPlus, {
        search,
        departmentDid: selectedCatalogDepartmentDid,
      }),
    [allPlus, search, selectedCatalogDepartmentDid],
  );

  const appendHistory = useCallback((entry: Omit<SyncHistoryEntry, "id" | "timestamp">) => {
    const fullEntry: SyncHistoryEntry = {
      ...entry,
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
    };
    setSyncHistory((prev) => {
      const next = [fullEntry, ...prev].slice(0, MAX_SYNC_HISTORY);
      saveSyncHistory(next);
      return next;
    });
  }, []);

  const clearHistory = () => {
    setSyncHistory([]);
    saveSyncHistory([]);
  };

  const getScaleLabel = (scaleId: string) => {
    const found = scales.find((s) => s.id === scaleId);
    return found ? `${found.name} (${found.ip_address})` : scaleId;
  };

  useEffect(() => {
    return transport.subscribe((event) => {
      if (event.type === "identity_conflict") {
        const msg = t("notifications.identityConflict", {
          ip: event.ip_address,
          expected: event.expected_serial,
          actual: event.actual_serial,
        });
        setLiveIdentityConflicts((prev) => ({ ...prev, [event.scale_id]: msg }));
        toast({ variant: "error", message: msg });
        appendHistory({
          operation: "connection",
          target: event.ip_address,
          status: "error",
          details: msg,
        });
        void queryClient.invalidateQueries({ queryKey: ["scales"] });
        return;
      }
      if (event.type === "sync_retried") {
        const currentScales = queryClient.getQueryData<Scale[]>(["scales"]) ?? [];
        const targetScale = currentScales.find((item) => item.id === event.scale_id);
        const label = targetScale
          ? `${targetScale.name} (${targetScale.ip_address})`
          : event.scale_id;
        const msg =
          event.failed > 0
            ? t("notifications.syncRetriedWithFailed", {
                label,
                sent: event.sent,
                failed: event.failed,
              })
            : t("notifications.syncRetried", { label, sent: event.sent });
        toast({ variant: event.failed > 0 ? "warning" : "success", message: msg });
        appendHistory({
          operation: "delta",
          target: label,
          status: event.failed > 0 ? "warning" : "success",
          details: msg,
        });
        void queryClient.invalidateQueries({ queryKey: ["pending_sync_items"] });
        return;
      }
      if (event.type !== "connection_changed") {
        return;
      }

      const nextStatus: Scale["status"] | null =
        event.state === "connected"
          ? "online"
          : event.state === "disconnected"
            ? "offline"
            : event.state === "error"
              ? "error"
              : null;

      if (!nextStatus) {
        return;
      }

      const currentScales = queryClient.getQueryData<Scale[]>(["scales"]) ?? [];
      const targetScale = currentScales.find((item) => item.id === event.scale_id);
      const nowIso = new Date().toISOString();

      queryClient.setQueryData<Scale[]>(["scales"], (prev) =>
        prev?.map((item) =>
          item.id === event.scale_id
            ? {
                ...item,
                status: nextStatus,
                last_seen_at: nextStatus === "online" ? nowIso : item.last_seen_at,
              }
            : item,
        ),
      );
      void queryClient.invalidateQueries({ queryKey: ["scales"] });

      if (!targetScale) {
        return;
      }

      const isNowOffline = nextStatus === "offline" || nextStatus === "error";
      const wasOffline = targetScale.status === "offline" || targetScale.status === "error";

      if (isNowOffline && !wasOffline) {
        const message = t("notifications.scaleOffline", {
          name: targetScale.name,
          ip: targetScale.ip_address,
        });
        toast({ variant: "error", message });
        appendHistory({
          operation: "connection",
          target: `${targetScale.name} (${targetScale.ip_address})`,
          status: "error",
          details: event.message ? `${message} — ${event.message}` : message,
        });
      } else if (nextStatus === "online" && wasOffline) {
        const message = t("notifications.scaleOnline", {
          name: targetScale.name,
          ip: targetScale.ip_address,
        });
        toast({ variant: "success", message });
        appendHistory({
          operation: "connection",
          target: `${targetScale.name} (${targetScale.ip_address})`,
          status: "success",
          details: message,
        });
      }
    });
  }, [appendHistory, queryClient, t, toast, transport]);

  const checkHealthMutation = useMutation({
    mutationFn: () => transport.checkAllScalesHealth(),
    onSuccess: async (results) => {
      await queryClient.invalidateQueries({ queryKey: ["scales"] });
      const online = results.filter((item) => item.status === "online").length;
      const offline = results.length - online;
      toast({
        variant: offline > 0 ? "warning" : "success",
        message: t("notifications.healthCheckDone", { online, offline }),
      });
    },
    onError: (err) => {
      toast({
        variant: "error",
        message: t("notifications.error", { message: String(err) }),
      });
    },
  });

  const discoverMutation = useMutation({
    mutationFn: async (): Promise<DiscoveredScaleMatch[]> => {
      if (transport.discoverScalesWithIdentity) {
        return transport.discoverScalesWithIdentity();
      }
      const raw = await transport.discoverScales();
      return raw.map((item) => ({
        discovered: item,
        identity: isScaleRegistered(item, scales)
          ? { kind: "matched" as const, scale_id: "", scale_name: "" }
          : { kind: "new_scale" as const },
      }));
    },
    onSuccess: (matches) => {
      const newItems = matches
        .filter((m) => m.identity.kind === "new_scale")
        .map((m) => m.discovered);
      const alerts = matches.filter(
        (m) => m.identity.kind === "ip_changed" || m.identity.kind === "ip_taken_by_other_scale",
      );
      const existingCount = matches.filter((m) => m.identity.kind === "matched").length;
      setDiscovered(newItems);
      setIdentityAlerts(alerts);
      if (newItems.length > 0 || alerts.length > 0) {
        setShowAddScaleDialog(false);
      }

      let message: string;
      let variant: "success" | "info" | "warning" = "info";
      if (alerts.length > 0) {
        variant = "warning";
        message = t("notifications.lanAlerts", {
          alerts: alerts.length,
          newCount: newItems.length,
        });
      } else if (matches.length === 0) {
        message = t("notifications.lanNone");
      } else if (newItems.length === 0) {
        message = t("notifications.lanAllRegistered", { count: matches.length });
      } else if (existingCount > 0) {
        variant = "success";
        message = t("notifications.lanFoundFiltered", {
          newCount: newItems.length,
          existingCount,
        });
      } else {
        variant = "success";
        message = t("notifications.lanFound", { count: newItems.length });
      }

      toast({ variant, message });
      appendHistory({
        operation: "discover",
        target: "LAN",
        status: alerts.length > 0 ? "warning" : "success",
        details: message,
      });
    },
    onError: (err) => {
      const message = t("notifications.error", { message: String(err) });
      toast({ variant: "error", message });
      appendHistory({
        operation: "discover",
        target: "LAN",
        status: "error",
        details: String(err),
      });
    },
  });

  const handleScaleImportCompleted = async (result: ScaleImportResult, scale: Scale) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["plus"] }),
      queryClient.invalidateQueries({ queryKey: ["departments"] }),
      queryClient.invalidateQueries({ queryKey: ["tares"] }),
      queryClient.invalidateQueries({ queryKey: ["tax_rates"] }),
      queryClient.invalidateQueries({ queryKey: ["stored_texts"] }),
      queryClient.invalidateQueries({ queryKey: ["barcode_formats"] }),
      queryClient.invalidateQueries({ queryKey: ["label_formats"] }),
    ]);

    const message =
      result.total_imported === 0 && result.kept_local_conflicts === 0
        ? t("notifications.scaleImportEmpty", { unchanged: result.skipped_unchanged })
        : t("notifications.scaleImportSummary", {
            imported: result.total_imported,
            keptLocal: result.kept_local_conflicts,
            unchanged: result.skipped_unchanged,
          });

    toast({ variant: "success", message });
    appendHistory({
      operation: "import",
      target: `${scale.name} (${scale.ip_address})`,
      status: "success",
      details: message,
    });
  };

  const syncScaleMutation = useMutation({
    mutationFn: ({ scaleId, mode }: { scaleId: string; mode: SyncMode }) =>
      transport.syncScale(scaleId, mode),
    onSuccess: (report, variables) => {
      const firstFailure = report.failures?.[0];
      const failureHint = firstFailure
        ? ` · ${firstFailure.entity_key}: ${firstFailure.error}${report.aborted_offline ? t("notifications.syncOfflineHint") : ""}`
        : "";
      const warningHint = summarizeReportWarnings([report]);
      const message = `${t("notifications.syncComplete", {
        mode: report.mode,
        sent: report.sent_plus,
        skipped: report.skipped_unchanged,
        failed: report.failed_plus,
      })}${failureHint}${warningHint}`;
      const status = report.failed_plus > 0 || warningHint ? "warning" : "success";
      toast({ variant: status, message });
      appendHistory({
        operation: variables.mode,
        target: getScaleLabel(variables.scaleId),
        status,
        details: message,
      });
      void queryClient.invalidateQueries({ queryKey: ["pending_sync_items"] });
    },
    onError: (err, variables) => {
      const message = t("notifications.error", { message: String(err) });
      toast({ variant: "error", message });
      appendHistory({
        operation: variables.mode,
        target: getScaleLabel(variables.scaleId),
        status: "error",
        details: String(err),
      });
    },
  });

  const retryScalePendingMutation = useMutation({
    mutationFn: ({
      scaleId,
      includeRejected,
    }: {
      scaleId: string;
      includeRejected: boolean;
    }) => {
      if (!transport.retryScalePendingSync) {
        return Promise.reject(new Error("Reintento no disponible en este transporte"));
      }
      return transport.retryScalePendingSync(scaleId, includeRejected);
    },
    onSuccess: (report, variables) => {
      const delivered = report.sent_plus + (report.deleted_plus ?? 0);
      const warningHint = summarizeReportWarnings([report]);
      const msg = `Reintento en ${getScaleLabel(variables.scaleId)}: ${delivered} enviado(s), ${report.failed_plus} fallido(s).${warningHint}`;
      const status = report.failed_plus > 0 || warningHint ? "warning" : "success";
      toast({ variant: status, message: msg });
      appendHistory({
        operation: "delta",
        target: getScaleLabel(variables.scaleId),
        status,
        details: msg,
      });
      void queryClient.invalidateQueries({ queryKey: ["pending_sync_items"] });
    },
    onError: (err) => {
      toast({ variant: "error", message: t("notifications.error", { message: String(err) }) });
    },
  });

  const dismissPendingMutation = useMutation({
    mutationFn: (itemId: string) => {
      if (!transport.dismissSyncItem) {
        return Promise.resolve(false);
      }
      return transport.dismissSyncItem(itemId);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["pending_sync_items"] });
    },
  });

  const toggleTheme = () => {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      window.localStorage.setItem("openscale.theme", next ? "dark" : "light");
      return next;
    });
  };

  const toggleLanguage = () => {
    const next = i18n.language === "en" ? "es" : "en";
    window.localStorage.setItem("openscale.lang", next);
    void i18n.changeLanguage(next);
  };

  const registerDiscovered = async (item: DiscoveredScale) => {
    try {
      const now = new Date().toISOString();
      const scale: Scale = {
        id: crypto.randomUUID(),
        branch_id:
          selectedBranchFilter !== "all" && selectedBranchFilter !== "unassigned"
            ? selectedBranchFilter
            : (branches[0]?.id ?? null),
        group_id: null,
        name: item.model ?? item.ip_address,
        family: item.family,
        ip_address: item.ip_address,
        data_port: item.data_port,
        service_port: item.service_port,
        serial_number: item.serial_number ?? null,
        model: item.model ?? null,
        firmware_version: item.firmware_version ?? null,
        mac_address: item.mac_address ?? null,
        status: "online",
        last_seen_at: now,
        meta: {
          store_id: DEFAULT_STORE_ID,
          sync_version: 1,
          updated_at: now,
          deleted_at: null,
        },
      };
      const saved = await transport.upsertScale(scale);
      await queryClient.invalidateQueries({ queryKey: ["scales"] });
      toast({
        variant: "success",
        message: t("notifications.scaleSaved", { name: saved.name, ip: saved.ip_address }),
      });
      setImportDialogFromSave(true);
      if (transport.reviewScaleDepartments) {
        setReviewing({ scaleId: saved.id, thenImport: true });
      } else {
        setImportDialogScale(saved);
      }
    } catch (err) {
      toast({
        variant: "error",
        message: t("notifications.error", { message: String(err) }),
      });
    }
  };

  const handleReassignScaleIp = async (scaleId: string, newIp: string, scaleName: string) => {
    if (!transport.reassignScaleIp) {
      return;
    }
    try {
      await transport.reassignScaleIp(scaleId, newIp);
      setIdentityAlerts((prev) =>
        prev.filter((m) => !(m.identity.kind === "ip_changed" && m.identity.scale_id === scaleId)),
      );
      setLiveIdentityConflicts((prev) => {
        const next = { ...prev };
        delete next[scaleId];
        return next;
      });
      await queryClient.invalidateQueries({ queryKey: ["scales"] });
      toast({
        variant: "success",
        message: t("notifications.scaleIpUpdated", { name: scaleName, ip: newIp }),
      });
    } catch (err) {
      toast({ variant: "error", message: t("notifications.error", { message: String(err) }) });
    }
  };

  const handleSwapScaleIps = async (scaleAId: string, scaleBId: string) => {
    if (!transport.swapScaleIps) {
      return;
    }
    try {
      await transport.swapScaleIps(scaleAId, scaleBId);
      setIdentityAlerts((prev) =>
        prev.filter(
          (m) =>
            !(
              m.identity.kind === "ip_taken_by_other_scale" &&
              (m.identity.existing_scale_id === scaleAId ||
                m.identity.other_registered_scale_id === scaleBId)
            ),
        ),
      );
      await queryClient.invalidateQueries({ queryKey: ["scales"] });
      toast({
        variant: "success",
        message: t("notifications.scaleIpsSwapped"),
      });
    } catch (err) {
      toast({ variant: "error", message: t("notifications.error", { message: String(err) }) });
    }
  };

  const handleSaveBranch = async (branch: Branch) => {
    if (!transport.upsertBranch) {
      return;
    }
    try {
      await transport.upsertBranch(branch);
      await queryClient.invalidateQueries({ queryKey: ["branches"] });
      toast({ variant: "success", message: t("notifications.branchSaved", { name: branch.name }) });
    } catch (err) {
      toast({ variant: "error", message: t("notifications.error", { message: String(err) }) });
    }
  };

  const handleDeleteBranch = async (branch: Branch) => {
    if (!transport.deleteBranch) {
      return;
    }
    try {
      await transport.deleteBranch(branch.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["branches"] }),
        queryClient.invalidateQueries({ queryKey: ["scales"] }),
      ]);
      if (selectedBranchFilter === branch.id) {
        setSelectedBranchFilter("all");
      }
      if (catalogBranchId === branch.id) {
        setCatalogBranchId("all");
      }
      toast({
        variant: "success",
        message: t("notifications.branchDeleted", { name: branch.name }),
      });
    } catch (err) {
      toast({ variant: "error", message: t("notifications.error", { message: String(err) }) });
    }
  };

  const handleUpdateScale = async (updated: Scale) => {
    const previous = scales.find((s) => s.id === updated.id);
    try {
      await transport.upsertScale(updated);
      await queryClient.invalidateQueries({ queryKey: ["scales"] });
      void queryClient.invalidateQueries({ queryKey: ["department_notices"] });
      if (
        transport.reviewScaleDepartments &&
        (previous?.family !== updated.family ||
          previous.ip_address.trim() !== updated.ip_address.trim())
      ) {
        setReviewing({ scaleId: updated.id, thenImport: false });
      }
      toast({
        variant: "success",
        message: t("notifications.scaleUpdated", { name: updated.name, ip: updated.ip_address }),
      });
    } catch (err) {
      toast({ variant: "error", message: t("notifications.error", { message: String(err) }) });
    }
  };

  const handleToggleBranchPlu = async (plu: Plu) => {
    if (!selectedCatalogBranch || !transport.setBranchPluKeys) {
      return;
    }
    const keyStr = `${plu.key.did}:${plu.key.plu}`;
    const current = branchPluKeysQuery.data ?? [];
    const next: PluKey[] = branchPluKeySet.has(keyStr)
      ? current.filter((k) => `${k.did}:${k.plu}` !== keyStr)
      : [...current, plu.key];
    try {
      await transport.setBranchPluKeys(selectedCatalogBranch.id, next);
      await queryClient.invalidateQueries({
        queryKey: ["branch_plu_keys", selectedCatalogBranch.id],
      });
    } catch (err) {
      toast({ variant: "error", message: t("notifications.error", { message: String(err) }) });
    }
  };

  const handleAssignVisibleToBranch = async (assign: boolean) => {
    if (!selectedCatalogBranch || !transport.setBranchPluKeys) {
      return;
    }
    const visibleMap = new Map<string, PluKey>();
    for (const p of filteredPlus) {
      visibleMap.set(`${p.key.did}:${p.key.plu}`, p.key);
    }
    const merged = new Map<string, PluKey>();
    for (const k of branchPluKeysQuery.data ?? []) {
      merged.set(`${k.did}:${k.plu}`, k);
    }
    for (const [keyStr, key] of visibleMap) {
      if (assign) {
        merged.set(keyStr, key);
      } else {
        merged.delete(keyStr);
      }
    }
    try {
      const next = Array.from(merged.values());
      await transport.setBranchPluKeys(selectedCatalogBranch.id, next);
      await queryClient.invalidateQueries({
        queryKey: ["branch_plu_keys", selectedCatalogBranch.id],
      });
      toast({
        variant: "success",
        message: assign
          ? t("notifications.branchPlusAssigned", {
              count: visibleMap.size,
              branch: selectedCatalogBranch.name,
            })
          : t("notifications.branchPlusRemoved", {
              count: visibleMap.size,
              branch: selectedCatalogBranch.name,
            }),
      });
    } catch (err) {
      toast({ variant: "error", message: t("notifications.error", { message: String(err) }) });
    }
  };

  const handleConfirmDeleteScale = async () => {
    if (!pendingDeleteScale) {
      return;
    }
    setIsDeletingScale(true);
    try {
      await transport.deleteScale(pendingDeleteScale.id);
      await queryClient.invalidateQueries({ queryKey: ["scales"] });
      toast({
        variant: "success",
        message: t("notifications.scaleDeleted", {
          name: pendingDeleteScale.name,
          ip: pendingDeleteScale.ip_address,
        }),
      });
      setPendingDeleteScale(null);
    } catch (err) {
      toast({
        variant: "error",
        message: t("notifications.error", { message: String(err) }),
      });
    } finally {
      setIsDeletingScale(false);
    }
  };

  const openCreateForm = () => {
    setEditingPlu(null);
    setShowForm(true);
  };

  const openEditForm = (plu: Plu) => {
    setEditingPlu(plu);
    setShowForm(true);
  };

  const handleSavePlu = async (record: Plu) => {
    setIsSavingPlu(true);
    try {
      await transport.upsertPlu(record);
      await queryClient.invalidateQueries({ queryKey: ["plus"] });
      setShowForm(false);
      setEditingPlu(null);
      toast({
        variant: "success",
        message: t("notifications.pluSaved", { did: record.key.did, plu: record.key.plu }),
      });
    } catch (err) {
      toast({
        variant: "error",
        message: t("notifications.error", { message: String(err) }),
      });
    } finally {
      setIsSavingPlu(false);
    }
  };

  const startInlinePriceEdit = (plu: Plu) => {
    setInlinePriceId(plu.id);
    setInlinePriceValue((plu.price_1 / 100).toFixed(2));
  };

  const cancelInlinePriceEdit = () => {
    setInlinePriceId(null);
    setInlinePriceValue("");
  };

  const commitInlinePriceEdit = async (plu: Plu) => {
    const parsed = Number.parseFloat(inlinePriceValue);
    if (!Number.isFinite(parsed) || parsed < 0) {
      toast({ variant: "warning", message: t("notifications.invalidPrice") });
      return;
    }

    const nextCents = Math.round(parsed * 100);
    if (nextCents === plu.price_1) {
      cancelInlinePriceEdit();
      return;
    }

    setIsSavingInlinePrice(true);
    try {
      const updated: Plu = {
        ...plu,
        price_1: nextCents,
        meta: {
          ...plu.meta,
          sync_version: plu.meta.sync_version + 1,
          updated_at: new Date().toISOString(),
        },
      };
      await transport.upsertPlu(updated);
      await queryClient.invalidateQueries({ queryKey: ["plus"] });
      toast({
        variant: "success",
        message: t("notifications.pluPriceUpdated", {
          did: plu.key.did,
          plu: plu.key.plu,
          price: (nextCents / 100).toFixed(2),
        }),
      });
      cancelInlinePriceEdit();
    } catch (err) {
      toast({
        variant: "error",
        message: t("notifications.error", { message: String(err) }),
      });
    } finally {
      setIsSavingInlinePrice(false);
    }
  };

  const handleConfirmDeletePlu = async () => {
    if (!pendingDeletePlu) {
      return;
    }
    setIsDeletingPlu(true);
    try {
      await transport.deletePlu(pendingDeletePlu.key);
      await queryClient.invalidateQueries({ queryKey: ["plus"] });
      toast({
        variant: "success",
        message: t("notifications.pluDeleted", {
          did: pendingDeletePlu.key.did,
          plu: pendingDeletePlu.key.plu,
        }),
      });
      setPendingDeletePlu(null);
    } catch (err) {
      toast({
        variant: "error",
        message: t("notifications.error", { message: String(err) }),
      });
    } finally {
      setIsDeletingPlu(false);
    }
  };

  const handleBulkPriceApply = async (event?: FormEvent) => {
    event?.preventDefault();
    const parsedVal = Number.parseFloat(bulkValue);
    if (!Number.isFinite(parsedVal) || filteredPlus.length === 0) {
      return;
    }
    setIsApplyingBulk(true);
    try {
      const adjusted = applyBulkPriceAdjustment(filteredPlus, {
        mode: bulkMode,
        value: bulkMode === "percent" ? parsedVal : Math.round(parsedVal * 100),
      });
      for (const item of adjusted) {
        await transport.upsertPlu(item);
      }
      await queryClient.invalidateQueries({ queryKey: ["plus"] });
      setShowBulk(false);
      toast({
        variant: "success",
        message: t("notifications.bulkUpdated", { count: adjusted.length }),
      });
    } catch (err) {
      toast({
        variant: "error",
        message: t("notifications.error", { message: String(err) }),
      });
    } finally {
      setIsApplyingBulk(false);
    }
  };

  const handleImportFile = async (file: File) => {
    try {
      const isExcel = /\.xlsx?$/i.test(file.name);
      const parsed = isExcel
        ? parsePlusFromXlsxBuffer(await file.arrayBuffer(), DEFAULT_STORE_ID)
        : parsePlusFromCsv(await file.text(), DEFAULT_STORE_ID);

      const moved = transport.findMovedKeys
        ? await transport.findMovedKeys(parsed.map((p) => p.key))
        : [];
      if (moved.length > 0) {
        setOldNumbersFile({ name: file.name, plus: parsed, moved });
        return;
      }
      await importPlus(parsed, file.name);
    } catch (err) {
      toast({ variant: "error", message: t("notifications.error", { message: errorText(err) }) });
    }
  };

  const importPlus = async (parsed: Plu[], filename: string) => {
    try {
      const activeFleetMode = fleetModeQuery.data?.mode ?? "mixed";
      const validation = validateImportedPlusForFleetMode(parsed, activeFleetMode);
      if (validation.blockingErrors.length > 0) {
        const preview = validation.blockingErrors
          .slice(0, 3)
          .map((e) => `Fila ${e.row ?? "?"} (${e.key ?? e.field}): ${e.message}`)
          .join(" | ");
        toast({
          variant: "error",
          message: `Importación detenida (${validation.blockingErrors.length} incompatibilidades con modo ${activeFleetMode}): ${preview}`,
        });
        return;
      }

      for (const item of parsed) {
        await transport.upsertPlu(item);
      }
      await queryClient.invalidateQueries({ queryKey: ["plus"] });
      if (validation.warnings.length > 0) {
        toast({
          variant: "warning",
          message: `Se importaron ${parsed.length} PLUs con ${validation.warnings.length} advertencia(s) de compatibilidad XS/XTi (ej. ${validation.warnings[0]?.message}).`,
        });
      } else {
        toast({
          variant: "success",
          message: t("notifications.importedFromFile", {
            count: parsed.length,
            filename,
          }),
        });
      }
    } catch (err) {
      toast({
        variant: "error",
        message: t("notifications.error", { message: String(err) }),
      });
    }
  };

  const handleExportCsv = () => {
    const activeFleetMode = fleetModeQuery.data?.mode ?? "mixed";
    const csv = serializePlusToCsv(filteredPlus, activeFleetMode);
    triggerBlobDownload(csv, "openscale-plus.csv", "text/csv;charset=utf-8");
    toast({
      variant: "info",
      message: t("notifications.exportedCsv", { count: filteredPlus.length }),
    });
  };

  const handleExportXlsx = () => {
    const activeFleetMode = fleetModeQuery.data?.mode ?? "mixed";
    const bytes = exportPlusToXlsxBuffer(filteredPlus, activeFleetMode);
    triggerBlobDownload(
      bytes.buffer as ArrayBuffer,
      "openscale-plus.xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    toast({
      variant: "info",
      message: t("notifications.exportedXlsx", { count: filteredPlus.length }),
    });
  };

  const discoveredColumns: ColumnDef<DiscoveredScale>[] = [
    {
      accessorKey: "family",
      header: t("scales.columns.protocol"),
      cell: ({ getValue }) => (
        <Badge variant="default">
          {getValue<string>() === "avery_berkel_xs" ? "XS / M-Series" : "XTi / XTRA"}
        </Badge>
      ),
    },
    {
      accessorKey: "ip_address",
      header: t("scales.columns.ip"),
      cell: ({ getValue }) => (
        <span className="font-mono text-xs tabular-nums">{getValue<string>()}</span>
      ),
    },
    {
      accessorKey: "data_port",
      header: t("scales.columns.port"),
      cell: ({ getValue }) => (
        <span className="font-mono text-xs tabular-nums">{getValue<number>()}</span>
      ),
    },
    {
      accessorKey: "model",
      header: t("scales.columns.model"),
      cell: ({ getValue }) => getValue<string>() ?? "—",
    },
    {
      accessorKey: "firmware_version",
      header: t("scales.columns.firmware"),
      cell: ({ getValue }) => (
        <span className="font-mono text-xs text-muted-foreground">{getValue<string>() ?? "—"}</span>
      ),
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={() => void registerDiscovered(row.original)}>
            {t("common.save")}
          </Button>
        </div>
      ),
    },
  ];

  const scaleColumns: ColumnDef<Scale>[] = [
    {
      accessorKey: "name",
      header: t("scales.columns.name"),
      cell: ({ getValue }) => <span className="font-medium">{getValue<string>()}</span>,
    },
    {
      id: "branch",
      header: t("scales.columns.branch"),
      accessorFn: (row) => (row.branch_id ? (branchById.get(row.branch_id)?.name ?? "—") : "—"),
      cell: ({ row }) => {
        const branch = row.original.branch_id ? branchById.get(row.original.branch_id) : null;
        return branch ? (
          <Badge variant="default" className="gap-1">
            <Building2 className="h-3 w-3" />
            {branch.name}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">{t("scales.unassigned")}</span>
        );
      },
    },
    {
      id: "department",
      header: t("scales.columns.department"),
      accessorFn: (row) =>
        row.department_id ? (departmentById.get(row.department_id)?.name ?? "—") : "—",
      cell: ({ row }) => {
        const dept = row.original.department_id
          ? departmentById.get(row.original.department_id)
          : null;
        return dept ? (
          <Badge variant="default" className="gap-1">
            <Layers className="h-3 w-3" />
            {dept.name}
          </Badge>
        ) : (
          <span className="text-xs text-muted-foreground">{t("scales.noDepartment")}</span>
        );
      },
    },
    {
      id: "configTemplates",
      header: t("scales.columns.templates"),
      enableSorting: false,
      cell: ({ row }) => {
        if (row.original.family !== "avery_berkel_xs") {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        const resolved = resolvedConfigByScaleId.get(row.original.id);
        if (!resolved) return null;
        const scale = row.original;
        const branch = scale.branch_id ? branchById.get(scale.branch_id) : null;
        const dept = scale.department_id ? departmentById.get(scale.department_id) : null;
        const formatBlockDetail = (
          source: typeof resolved.blocks.machine.effectiveSource,
          overrideCount: number,
        ) => {
          if (source === "default") {
            return t("scales.configSource.factoryDefaults");
          }
          let baseLabel: string;
          switch (source) {
            case "global":
              baseLabel = t("scales.configSource.global");
              break;
            case "branch":
              baseLabel = branch
                ? t("scales.configSource.branchLabel", { name: branch.name })
                : t("scales.configSource.branch");
              break;
            case "department":
              baseLabel = dept
                ? t("scales.configSource.departmentLabel", { name: dept.name })
                : t("scales.configSource.department");
              break;
            case "branch_department":
              baseLabel =
                branch && dept
                  ? `${branch.code} · ${dept.name}`
                  : dept
                    ? t("scales.configSource.departmentLabel", { name: dept.name })
                    : t("scales.configSource.branch_department");
              break;
            case "scale":
              baseLabel = t("scales.configSource.scaleLabel", { name: scale.name });
              break;
          }
          return overrideCount > 0 && source !== "global"
            ? t("scales.configSource.overrideCount", { label: baseLabel, count: overrideCount })
            : baseLabel;
        };
        const blocks = [
          { tag: "24", info: resolved.blocks.machine },
          { tag: "86", info: resolved.blocks.network },
          { tag: "#748", info: resolved.blocks.banks },
        ];
        return (
          <div className="flex flex-wrap gap-1">
            {blocks.map(({ tag, info }) => (
              <Badge
                key={tag}
                variant={configSourceBadgeVariant(info.effectiveSource)}
                className="px-1.5 py-0 text-[10px] font-normal"
                title={`${tag}: ${formatBlockDetail(info.effectiveSource, info.overrideCount)}`}
              >
                {tag}: {t(`scales.configSource.${info.effectiveSource}`)}
              </Badge>
            ))}
          </div>
        );
      },
    },
    {
      accessorKey: "ip_address",
      header: t("scales.columns.ip"),
      cell: ({ getValue }) => (
        <span className="font-mono text-xs tabular-nums">{getValue<string>()}</span>
      ),
    },
    {
      accessorKey: "serial_number",
      header: t("scales.columns.serial"),
      cell: ({ getValue }) => (
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {getValue<string | null>() ?? "—"}
        </span>
      ),
    },
    {
      accessorKey: "model",
      header: t("scales.columns.model"),
      cell: ({ getValue }) => getValue<string>() ?? "—",
    },
    {
      accessorKey: "status",
      header: t("scales.columns.status"),
      cell: ({ getValue }) => {
        const status = getValue<Scale["status"]>();
        const variant =
          status === "online"
            ? "success"
            : status === "offline" || status === "error"
              ? "danger"
              : status === "syncing"
                ? "warning"
                : "default";
        return (
          <Badge variant={variant} className="gap-1.5">
            {status === "online" && <Wifi className="h-3 w-3" />}
            {(status === "offline" || status === "error") && <WifiOff className="h-3 w-3" />}
            {t(`scales.status.${status}`)}
          </Badge>
        );
      },
    },
    {
      accessorKey: "last_seen_at",
      header: t("scales.columns.lastSeen"),
      cell: ({ getValue }) => {
        const raw = getValue<string | null>();
        if (!raw) {
          return <span className="text-xs text-muted-foreground">{t("scales.neverSeen")}</span>;
        }
        const date = new Date(raw);
        return (
          <span
            className="font-mono text-xs text-muted-foreground tabular-nums"
            title={date.toLocaleString()}
          >
            {date.toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            })}
          </span>
        );
      },
    },
    {
      id: "syncActions",
      header: t("catalog.columns.actions"),
      enableSorting: false,
      cell: ({ row }) => {
        const scaleId = row.original.id;
        const isDeltaSyncingThis =
          syncScaleMutation.isPending &&
          syncScaleMutation.variables?.scaleId === scaleId &&
          syncScaleMutation.variables?.mode === "delta";
        const isFullSyncingThis =
          syncScaleMutation.isPending &&
          syncScaleMutation.variables?.scaleId === scaleId &&
          syncScaleMutation.variables?.mode === "full";

        return (
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setImportDialogFromSave(false);
                const pending = departmentNoticesQuery.data?.some(
                  (n) => n.scale_id === scaleId && n.review_pending,
                );
                if (pending) {
                  setReviewing({ scaleId, thenImport: true });
                } else {
                  setImportDialogScale(row.original);
                }
              }}
            >
              <Download className="h-3.5 w-3.5" />
              {t("scales.importCatalog")}
            </Button>
            <Button
              size="sm"
              disabled={syncScaleMutation.isPending}
              onClick={() => syncScaleMutation.mutate({ scaleId, mode: "delta" })}
            >
              <RefreshCw
                className={isDeltaSyncingThis ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"}
              />
              {isDeltaSyncingThis ? t("scales.syncing") : t("scales.deltaSync")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={syncScaleMutation.isPending}
              onClick={() => syncScaleMutation.mutate({ scaleId, mode: "full" })}
            >
              <RefreshCw
                className={isFullSyncingThis ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"}
              />
              {isFullSyncingThis ? t("scales.syncing") : t("scales.fullSync")}
            </Button>
            <Button
              size="icon"
              variant="ghost"
              disabled={syncScaleMutation.isPending}
              onClick={() => {
                setAuditInitialScaleId(row.original.id);
                setShowAuditDialog(true);
              }}
              aria-label={t("scales.actions.auditScale")}
              title={t("scales.actions.auditScaleTitle")}
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              disabled={syncScaleMutation.isPending}
              onClick={() => setConfiguringScale(row.original)}
              aria-label={t("scales.actions.individualConfig")}
              title={t("scales.actions.individualConfigTitle")}
            >
              <Settings className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              disabled={syncScaleMutation.isPending}
              onClick={() => setEditingScale(row.original)}
              aria-label={t("common.edit")}
              title={t("scales.actions.editScaleTitle")}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              disabled={syncScaleMutation.isPending}
              onClick={() => setPendingDeleteScale(row.original)}
              aria-label={t("common.delete")}
              title={t("common.delete")}
            >
              <Trash2 className="h-3.5 w-3.5 text-destructive" />
            </Button>
          </div>
        );
      },
    },
  ];

  const pluColumns: ColumnDef<Plu>[] = [
    ...(selectedCatalogBranch?.catalog_mode === "selected"
      ? [
          {
            id: "branchAssigned",
            header: selectedCatalogBranch.code,
            enableSorting: false,
            cell: ({ row }: { row: { original: Plu } }) => {
              const plu = row.original;
              const checked = branchPluKeySet.has(`${plu.key.did}:${plu.key.plu}`);
              return (
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => void handleToggleBranchPlu(plu)}
                  aria-label={t("catalog.branchFilter.assignPluAria", {
                    plu: plu.key.plu,
                    branch: selectedCatalogBranch.name,
                  })}
                  className="h-4 w-4 cursor-pointer accent-primary"
                />
              );
            },
          } satisfies ColumnDef<Plu>,
        ]
      : []),
    {
      id: "did",
      header: t("catalog.columns.did"),
      accessorFn: (row) => row.key.did,
      cell: ({ getValue }) => {
        const did = getValue<number>();
        const deptName = departmentByDid.get(did)?.name;
        return (
          <span
            title={deptName ? `DID ${did} — ${deptName}` : undefined}
            className="font-mono text-xs text-muted-foreground tabular-nums"
          >
            {did}
          </span>
        );
      },
    },
    {
      id: "plu",
      header: t("catalog.columns.plu"),
      accessorFn: (row) => row.key.plu,
      cell: ({ getValue }) => (
        <span className="font-mono font-medium tabular-nums">{getValue<number>()}</span>
      ),
    },
    {
      accessorKey: "description",
      header: t("catalog.columns.description"),
      cell: ({ getValue }) => <span className="font-medium">{getValue<string>()}</span>,
    },
    {
      id: "price1",
      header: t("catalog.columns.price1"),
      accessorFn: (row) => row.price_1,
      cell: ({ row }) => {
        const plu = row.original;
        const isEditing = inlinePriceId === plu.id;

        if (isEditing) {
          return (
            <div className="flex items-center gap-1">
              <div className="relative w-24">
                <span className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-xs text-muted-foreground">
                  $
                </span>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={inlinePriceValue}
                  disabled={isSavingInlinePrice}
                  onChange={(ev) => setInlinePriceValue(ev.target.value)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter") {
                      ev.preventDefault();
                      void commitInlinePriceEdit(plu);
                    } else if (ev.key === "Escape") {
                      cancelInlinePriceEdit();
                    }
                  }}
                  className="w-full rounded border border-primary bg-background py-0.5 pr-1.5 pl-5 font-mono text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/25"
                />
              </div>
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6 text-emerald-600 dark:text-emerald-400"
                disabled={isSavingInlinePrice}
                onClick={() => void commitInlinePriceEdit(plu)}
                aria-label={t("common.save")}
              >
                <Check className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6 text-muted-foreground"
                disabled={isSavingInlinePrice}
                onClick={cancelInlinePriceEdit}
                aria-label={t("common.cancel")}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          );
        }

        return (
          <button
            type="button"
            onClick={() => startInlinePriceEdit(plu)}
            title={t("catalog.clickToEditPrice")}
            className="group inline-flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 font-mono font-medium tabular-nums transition-colors hover:bg-muted"
          >
            <span>${(plu.price_1 / 100).toFixed(2)}</span>
            <Pencil className="h-3 w-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
          </button>
        );
      },
    },
    {
      accessorKey: "ean",
      header: t("catalog.columns.ean"),
      cell: ({ getValue }) => (
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {getValue<string>() ?? "—"}
        </span>
      ),
    },
    {
      id: "actions",
      header: t("catalog.columns.actions"),
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex gap-1.5">
          <Button size="sm" variant="outline" onClick={() => openEditForm(row.original)}>
            {t("common.edit")}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            onClick={() => setPendingDeletePlu(row.original)}
            aria-label={t("common.delete")}
            title={t("common.delete")}
          >
            <Trash2 className="h-3.5 w-3.5 text-destructive" />
          </Button>
        </div>
      ),
    },
  ];

  const syncHistoryColumns: ColumnDef<SyncHistoryEntry>[] = [
    {
      accessorKey: "timestamp",
      header: t("syncHistory.columns.time"),
      cell: ({ getValue }) => (
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {new Date(getValue<string>()).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })}
        </span>
      ),
    },
    {
      accessorKey: "operation",
      header: t("syncHistory.columns.operation"),
      cell: ({ getValue }) => (
        <Badge variant="default">{t(`syncHistory.ops.${getValue<string>()}`)}</Badge>
      ),
    },
    {
      accessorKey: "target",
      header: t("syncHistory.columns.target"),
      cell: ({ getValue }) => <span className="font-medium">{getValue<string>()}</span>,
    },
    {
      accessorKey: "status",
      header: t("syncHistory.columns.status"),
      cell: ({ getValue }) => {
        const status = getValue<SyncHistoryEntry["status"]>();
        const variant =
          status === "success" ? "success" : status === "warning" ? "warning" : "danger";
        return <Badge variant={variant}>{t(`syncHistory.status.${status}`)}</Badge>;
      },
    },
    {
      accessorKey: "details",
      header: t("syncHistory.columns.details"),
      cell: ({ getValue }) => (
        <span className="text-xs text-muted-foreground">{getValue<string>()}</span>
      ),
    },
  ];

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground">
      <AppSidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={toggleSidebar}
        scalesCount={scales.length}
        offlineScalesCount={offlineScalesCount}
        plusCount={allPlus.length}
        pendingSyncCount={pendingSyncItems.length}
        syncHistoryCount={syncHistory.length}
        currentAppVersion={currentAppVersion}
        hasUpdateAvailable={hasUpdateAvailable}
        releaseCheck={releaseCheck}
        isCheckingRelease={latestReleaseQuery.isFetching}
        onOpenReleaseDialog={() => setShowReleaseDialog(true)}
        onManualReleaseCheck={() => void handleManualReleaseCheck()}
        darkMode={darkMode}
        onToggleTheme={toggleTheme}
        onToggleLanguage={toggleLanguage}
      />

      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4 lg:p-6 xl:px-8">
        <div
          className={
            activeTab === "keyboards"
              ? "flex min-h-0 w-full flex-1 flex-col gap-4"
              : "w-full space-y-6"
          }
        >
          {showUpdateBanner && releaseCheck && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/10 px-4 py-2.5 text-sm">
              <div className="flex items-center gap-2.5">
                <ArrowUpCircle className="h-4 w-4 shrink-0 text-primary" />
                <div>
                  <p className="font-medium leading-tight">
                    {t("updates.bannerTitle", { latest: releaseCheck.latestVersion })}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("updates.bannerSubtitle", { current: releaseCheck.currentVersion })}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => setShowReleaseDialog(true)}>
                  {t("updates.viewDetails")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => handleDismissUpdateBanner(releaseCheck.latestVersion)}
                  aria-label={t("updates.dismiss")}
                  title={t("updates.dismiss")}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
          {activeTab === "priceChange" && (
            <>
              <h2 className="text-xl font-semibold tracking-tight">{t("nav.priceChange")}</h2>
              <PriceChangeView
                plus={allPlus}
                scales={scales}
                branches={branches}
                onUpdated={(summary) => {
                  void queryClient.invalidateQueries({ queryKey: ["plus"] });
                  void queryClient.invalidateQueries({ queryKey: ["pending_sync_items"] });
                  toast({ variant: "success", message: summary });
                  appendHistory({
                    operation: "delta",
                    target: t("nav.priceChange"),
                    status: "success",
                    details: summary,
                  });
                }}
                onError={(msg) =>
                  toast({ variant: "error", message: t("notifications.error", { message: msg }) })
                }
              />
            </>
          )}

          {activeTab === "operators" && (
            <>
              <h2 className="text-xl font-semibold tracking-tight">{t("nav.operators")}</h2>
              <OperatorsView
                branches={branches}
                scales={scales}
                onSuccess={(message) => toast({ variant: "success", message })}
                onError={(message) =>
                  toast({ variant: "error", message: t("notifications.error", { message }) })
                }
              />
            </>
          )}

          {activeTab === "masterTables" && (
            <>
              <h2 className="text-xl font-semibold tracking-tight">{t("nav.masterTables")}</h2>
              <MasterTablesView
                scales={scales}
                onStatus={(message) => toast({ variant: "info", message })}
              />
            </>
          )}

          {activeTab === "reports" && (
            <>
              <h2 className="text-xl font-semibold tracking-tight">{t("nav.reports")}</h2>
              <SalesReportsView
                scales={scales}
                onStatus={(message) => toast({ variant: "info", message })}
              />
            </>
          )}

          {activeTab === "service" && (
            <>
              <h2 className="text-xl font-semibold tracking-tight">{t("nav.service")}</h2>
              <ServiceConsoleView
                scales={scales}
                onStatus={(message) => toast({ variant: "info", message })}
              />
            </>
          )}

          {activeTab === "barcodes" && (
            <>
              <h2 className="text-xl font-semibold tracking-tight">{t("barcodes.pageTitle")}</h2>
              <BarcodeEditorView
                branches={branches}
                scales={scales}
                plus={allPlus}
                onStatus={(message) => toast({ variant: "info", message })}
              />
            </>
          )}

          {activeTab === "keyboards" && (
            <div className="min-h-[540px] flex-1">
              <KeyboardDesignerView
                scales={scales}
                branches={branches}
                plus={allPlus}
                departments={departments}
                onStatus={(message) => toast({ variant: "info", message })}
              />
            </div>
          )}

          {activeTab === "labels" && (
            <>
              <h2 className="text-xl font-semibold tracking-tight">{t("labels.title")}</h2>
              <LabelDesignerView
                scales={scales}
                plus={allPlus}
                onStatus={(message) => toast({ variant: "info", message })}
              />
              <div className="border-t border-border pt-4">
                <h3 className="mb-3 text-sm font-semibold text-muted-foreground">
                  {t("labels.rawInspectorTitle")}
                </h3>
                <LabelFormatsView
                  scales={scales}
                  onStatus={(message) => toast({ variant: "info", message })}
                />
              </div>
            </>
          )}

          {activeTab === "settings" && (
            <>
              <h2 className="text-xl font-semibold tracking-tight">{t("settings.pageTitle")}</h2>
              <ScaleSettingsView
                scales={scales}
                branches={branches}
                departments={departments}
                storeId={DEFAULT_STORE_ID}
                onStatus={(message) => toast({ variant: "info", message })}
                onOpenScaleConfig={(scale) => setConfiguringScale(scale)}
                onProfilesChanged={() => {
                  void queryClient.invalidateQueries({ queryKey: ["scale_config_profiles"] });
                  void queryClient.invalidateQueries({ queryKey: ["app_settings_general"] });
                }}
              />
            </>
          )}

          {activeTab === "backups" && (
            <BackupsView
              scales={scales}
              onStatus={(message, variant) => toast({ variant: variant ?? "info", message })}
              onDatabaseRestored={async () => {
                await queryClient.invalidateQueries();
              }}
            />
          )}

          {activeTab === "scales" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-xl font-semibold tracking-tight">{t("nav.scales")}</h2>
                  {scales.length > 0 && (
                    <Badge variant="success" className="gap-1.5 font-normal">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                      {t("scales.monitoringActive")}
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    disabled={scales.length === 0}
                    onClick={() => {
                      setAuditInitialScaleId(null);
                      setShowAuditDialog(true);
                    }}
                  >
                    <ClipboardCheck className="h-4 w-4" />
                    {t("scales.auditScales")}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={scales.length === 0}
                    onClick={() => {
                      setDeltaSyncInitialScaleId(null);
                      setShowDeltaSyncDialog(true);
                    }}
                  >
                    <Send className="h-4 w-4" />
                    {t("scales.sendChangesOnly")}
                  </Button>
                  <Button variant="outline" onClick={() => setShowBranchesDialog(true)}>
                    <Building2 className="h-4 w-4" />
                    {t("scales.branchesCount", { count: branches.length })}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => checkHealthMutation.mutate()}
                    disabled={scales.length === 0 || checkHealthMutation.isPending}
                  >
                    <Activity
                      className={
                        checkHealthMutation.isPending ? "h-4 w-4 animate-pulse" : "h-4 w-4"
                      }
                    />
                    {checkHealthMutation.isPending
                      ? t("scales.checkingStatus")
                      : t("scales.checkStatus")}
                  </Button>
                  <Button onClick={() => setShowAddScaleDialog(true)}>
                    <Plus className="h-4 w-4" />
                    {t("scales.addScale")}
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-border bg-card px-4 py-3 shadow-xs">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t("scales.stats.registered")}
                  </p>
                  <p className="mt-1 text-2xl font-bold tabular-nums">{scales.length}</p>
                </div>
                <div className="rounded-lg border border-border bg-card px-4 py-3 shadow-xs">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t("scales.stats.online")}
                  </p>
                  <p className="mt-1 text-2xl font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                    {onlineScalesCount}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-card px-4 py-3 shadow-xs">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t("scales.stats.offline")}
                  </p>
                  <p
                    className={
                      offlineScalesCount > 0
                        ? "mt-1 text-2xl font-bold text-destructive tabular-nums"
                        : "mt-1 text-2xl font-bold text-muted-foreground tabular-nums"
                    }
                  >
                    {offlineScalesCount}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-card px-4 py-3 shadow-xs">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t("scales.stats.discovered")}
                  </p>
                  <p className="mt-1 text-2xl font-bold text-primary tabular-nums">
                    {unregisteredDiscovered.length}
                  </p>
                </div>
              </div>

              {(identityAlerts.length > 0 || Object.keys(liveIdentityConflicts).length > 0) && (
                <section className="space-y-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="h-4 w-4" />
                      {t("scales.identityAlerts.title")}
                    </h3>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setIdentityAlerts([]);
                        setLiveIdentityConflicts({});
                      }}
                    >
                      {t("scales.identityAlerts.dismiss")}
                    </Button>
                  </div>
                  <div className="space-y-2 text-xs">
                    {identityAlerts.map((match, idx) => {
                      const id = match.identity;
                      if (id.kind === "ip_changed") {
                        return (
                          <div
                            key={`ip-changed-${id.scale_id}-${idx}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2"
                          >
                            <div>
                              <span className="font-semibold text-foreground">{id.scale_name}</span>{" "}
                              <span className="text-muted-foreground">
                                (S/N <code className="font-mono">{id.serial_number ?? "—"}</code>){" "}
                                {t("scales.identityAlerts.ipChangedText")}{" "}
                                <code className="font-mono">{id.previous_ip}</code> →{" "}
                                <code className="font-mono font-semibold text-primary">
                                  {id.new_ip}
                                </code>
                              </span>
                            </div>
                            <Button
                              size="sm"
                              onClick={() =>
                                void handleReassignScaleIp(id.scale_id, id.new_ip, id.scale_name)
                              }
                            >
                              {t("scales.identityAlerts.updateIp")}
                            </Button>
                          </div>
                        );
                      }
                      if (id.kind === "ip_taken_by_other_scale") {
                        return (
                          <div
                            key={`ip-conflict-${id.existing_scale_id}-${idx}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-card px-3 py-2"
                          >
                            <div>
                              <span className="font-semibold text-destructive">
                                {t("scales.identityAlerts.ipConflictTitle", { ip: id.ip_address })}
                              </span>{" "}
                              {t("scales.identityAlerts.registeredFor")}{" "}
                              <strong>{id.existing_scale_name}</strong> (S/N{" "}
                              <code className="font-mono">{id.expected_serial ?? "—"}</code>)
                              {t("scales.identityAlerts.respondedWithSerial")}{" "}
                              <code className="font-mono font-semibold">
                                {id.actual_serial ?? t("scales.identityAlerts.unknownSerial")}
                              </code>
                              {id.other_registered_scale_name
                                ? ` (${id.other_registered_scale_name})`
                                : ` ${t("scales.identityAlerts.unregisteredScale")}`}
                              .
                            </div>
                            <div className="flex items-center gap-1.5">
                              {id.other_registered_scale_id && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() =>
                                    void handleSwapScaleIps(
                                      id.existing_scale_id,
                                      id.other_registered_scale_id as string,
                                    )
                                  }
                                >
                                  <ArrowLeftRight className="h-3.5 w-3.5" />
                                  {t("scales.identityAlerts.swapIps")}
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      }
                      return null;
                    })}
                    {Object.entries(liveIdentityConflicts).map(([scaleId, msg]) => (
                      <div
                        key={`live-conflict-${scaleId}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-card px-3 py-2 text-destructive"
                      >
                        <span>{msg}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <DepartmentNotices
                notices={departmentNoticesQuery.data ?? []}
                scales={scales}
                onReview={(scale) => setReviewing({ scaleId: scale.id, thenImport: false })}
                onChanged={() =>
                  void queryClient.invalidateQueries({ queryKey: ["department_notices"] })
                }
                onError={(message) =>
                  toast({ variant: "error", message: t("notifications.error", { message }) })
                }
              />

              {unregisteredDiscovered.length > 0 && (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-muted-foreground">
                      {t("scales.lanDiscovery")}
                    </h3>
                    <Badge variant="default">{unregisteredDiscovered.length}</Badge>
                  </div>
                  <DataTable
                    columns={discoveredColumns}
                    data={unregisteredDiscovered}
                    emptyMessage={t("common.noData")}
                    sortable
                  />
                </section>
              )}

              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-muted-foreground">
                    {t("scales.registered")}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                      <select
                        aria-label={t("scales.filters.branchAria")}
                        value={selectedBranchFilter}
                        onChange={(ev) => setSelectedBranchFilter(ev.target.value)}
                        className="rounded-md border border-border bg-card px-2.5 py-1 text-xs text-foreground"
                      >
                        <option value="all">
                          {t("scales.filters.allBranches", { count: scales.length })}
                        </option>
                        {branches.map((branch) => {
                          const count = scales.filter((s) => s.branch_id === branch.id).length;
                          return (
                            <option key={branch.id} value={branch.id}>
                              [{branch.code}] {branch.name} ({count})
                            </option>
                          );
                        })}
                        <option value="unassigned">
                          {t("scales.filters.unassignedBranch", {
                            count: scales.filter((s) => !s.branch_id).length,
                          })}
                        </option>
                      </select>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Layers className="h-3.5 w-3.5 text-muted-foreground" />
                      <select
                        aria-label={t("scales.filters.departmentAria")}
                        value={selectedDepartmentFilter}
                        onChange={(ev) => setSelectedDepartmentFilter(ev.target.value)}
                        className="rounded-md border border-border bg-card px-2.5 py-1 text-xs text-foreground"
                      >
                        <option value="all">
                          {t("scales.filters.allDepartments", { count: scales.length })}
                        </option>
                        {departments.map((dept) => {
                          const count = scales.filter((s) => s.department_id === dept.id).length;
                          return (
                            <option key={dept.id} value={dept.id}>
                              DID {dept.did} — {dept.name} ({count})
                            </option>
                          );
                        })}
                        <option value="unassigned">
                          {t("scales.filters.unassignedDepartment", {
                            count: scales.filter((s) => !s.department_id).length,
                          })}
                        </option>
                      </select>
                    </div>
                    <select
                      aria-label={t("scales.filters.templateAria")}
                      value={selectedConfigSourceFilter}
                      onChange={(ev) =>
                        setSelectedConfigSourceFilter(
                          ev.target.value as "all" | "global" | "branch" | "department" | "scale",
                        )
                      }
                      className="rounded-md border border-border bg-card px-2.5 py-1 text-xs text-foreground"
                    >
                      <option value="all">{t("scales.filters.anyTemplate")}</option>
                      <option value="global">{t("scales.filters.globalOnly")}</option>
                      <option value="branch">{t("scales.filters.branchTemplate")}</option>
                      <option value="department">{t("scales.filters.departmentTemplate")}</option>
                      <option value="scale">{t("scales.filters.scaleTemplate")}</option>
                    </select>
                  </div>
                </div>
                <DataTable
                  columns={scaleColumns}
                  data={filteredScales}
                  loading={scalesQuery.isLoading}
                  emptyMessage={t("common.noData")}
                  emptyDescription={t("scales.emptyHint")}
                  emptyIcon={<ScaleIcon className="h-8 w-8" />}
                  sortable
                />
              </section>
            </>
          )}

          {activeTab === "catalog" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-semibold tracking-tight">{t("catalog.title")}</h2>
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.xlsx,.xls"
                    className="hidden"
                    onChange={(ev) => {
                      const file = ev.target.files?.[0];
                      if (file) {
                        void handleImportFile(file);
                        ev.target.value = "";
                      }
                    }}
                  />
                  <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
                    <Upload className="h-4 w-4" />
                    {t("catalog.importFile")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setShowMigrationDialog(true);
                    }}
                    disabled={allPlus.length === 0}
                  >
                    {t("catalog.compatibilityCheck")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleExportCsv}
                    disabled={filteredPlus.length === 0}
                  >
                    <Download className="h-4 w-4" />
                    {t("catalog.exportCsv")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleExportXlsx}
                    disabled={filteredPlus.length === 0}
                  >
                    <Download className="h-4 w-4" />
                    {t("catalog.exportXlsx")}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setShowBulk(true)}
                    disabled={filteredPlus.length === 0}
                  >
                    <Percent className="h-4 w-4" />
                    {t("catalog.bulkPrice")}
                  </Button>
                  <Button size="sm" onClick={openCreateForm}>
                    <Plus className="h-4 w-4" />
                    {t("catalog.addPlu")}
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative w-full sm:w-72 lg:w-96">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={search}
                      onChange={(ev) => setSearch(ev.target.value)}
                      placeholder={t("catalog.searchPlaceholder")}
                      className="w-full rounded-md border border-border bg-card py-1.5 pr-8 pl-9 text-sm text-foreground transition-colors placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    {search && (
                      <button
                        type="button"
                        onClick={() => setSearch("")}
                        aria-label={t("common.clearSearch")}
                        className="absolute top-1/2 right-2 inline-flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Layers className="h-4 w-4 text-muted-foreground" />
                    <select
                      aria-label={t("catalog.departmentFilter.aria")}
                      value={catalogDepartmentFilter}
                      onChange={(ev) => setCatalogDepartmentFilter(ev.target.value)}
                      className="rounded-md border border-border bg-card px-2.5 py-1.5 text-xs text-foreground"
                    >
                      <option value="all">
                        {t("catalog.departmentFilter.all", { count: allPlus.length })}
                      </option>
                      {pluDepartmentOptions.map((opt) => (
                        <option key={opt.did} value={String(opt.did)}>
                          {opt.name
                            ? `DID ${opt.did} — ${opt.name} (${opt.count})`
                            : `DID ${opt.did} (${opt.count})`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {branches.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <Building2 className="h-4 w-4 text-muted-foreground" />
                      <select
                        aria-label={t("catalog.branchFilter.aria")}
                        value={catalogBranchId}
                        onChange={(ev) => setCatalogBranchId(ev.target.value)}
                        className="rounded-md border border-border bg-card px-2.5 py-1.5 text-xs text-foreground"
                      >
                        <option value="all">{t("catalog.branchFilter.master")}</option>
                        {branches.map((branch) => (
                          <option key={branch.id} value={branch.id}>
                            [{branch.code}] {branch.name} —{" "}
                            {branch.catalog_mode === "selected"
                              ? t("catalog.branchFilter.customCatalog")
                              : t("catalog.branchFilter.allPlus")}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {selectedCatalogBranch?.catalog_mode === "selected" && (
                    <>
                      <Badge variant="warning" className="tabular-nums">
                        {t("catalog.branchFilter.assignedCount", {
                          count: branchPluKeySet.size,
                          code: selectedCatalogBranch.code,
                        })}
                      </Badge>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleAssignVisibleToBranch(true)}
                      >
                        {t("catalog.branchFilter.assignVisible")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void handleAssignVisibleToBranch(false)}
                      >
                        {t("catalog.branchFilter.unassignVisible")}
                      </Button>
                    </>
                  )}
                  <Badge variant="default" className="tabular-nums">
                    {isCatalogFiltered
                      ? t("catalog.filteredCount", {
                          shown: filteredPlus.length,
                          total: allPlus.length,
                        })
                      : t("catalog.pluCount", { count: allPlus.length })}
                  </Badge>
                </div>
              </div>

              <DataTable
                columns={pluColumns}
                data={filteredPlus}
                loading={plusQuery.isLoading}
                emptyMessage={t("common.noData")}
                emptyDescription={
                  isCatalogFiltered ? t("catalog.emptyFilterHint") : t("catalog.emptyHint")
                }
                emptyIcon={<Database className="h-8 w-8" />}
                sortable
                initialSorting={[{ id: "plu", desc: false }]}
              />
            </>
          )}

          {activeTab === "sync" && (
            <SyncHistoryView
              syncHistory={syncHistory}
              syncHistoryColumns={syncHistoryColumns}
              pendingSyncItems={pendingSyncItems}
              isRetrying={retryScalePendingMutation.isPending}
              isDismissing={dismissPendingMutation.isPending}
              getScaleLabel={getScaleLabel}
              onClearHistory={clearHistory}
              onRetryScale={(scaleId, includeRejected) =>
                retryScalePendingMutation.mutate({ scaleId, includeRejected })
              }
              onDismissItem={(itemId) => dismissPendingMutation.mutate(itemId)}
            />
          )}
        </div>
      </main>

      <ScaleAuditDialog
        open={showAuditDialog}
        scales={scales}
        branches={branches}
        departments={departments}
        scaleConfigProfiles={scaleConfigProfiles}
        departmentTemplateScope={departmentTemplateScope}
        initialScaleId={auditInitialScaleId}
        onClose={() => setShowAuditDialog(false)}
        onFullSyncScale={(scaleId) => {
          setShowAuditDialog(false);
          syncScaleMutation.mutate({ scaleId, mode: "full" });
        }}
        onOpenIndividualConfig={(scale) => {
          setShowAuditDialog(false);
          setConfiguringScale(scale);
        }}
      />

      <DeltaSyncDialog
        open={showDeltaSyncDialog}
        scales={scales}
        branches={branches}
        initialScaleId={deltaSyncInitialScaleId}
        onClose={() => setShowDeltaSyncDialog(false)}
        onCompleted={(reports) => {
          const totalSent = reports.reduce((acc, r) => acc + r.report.sent_plus, 0);
          const totalDel = reports.reduce((acc, r) => acc + (r.report.deleted_plus ?? 0), 0);
          const totalFail = reports.reduce((acc, r) => acc + r.report.failed_plus, 0);
          const offlineCount = reports.filter((r) => r.report.aborted_offline).length;
          const msg = t("notifications.deltaBatchSummary", {
            scales: reports.length,
            sent: totalSent,
            deletedPart:
              totalDel > 0 ? t("notifications.deltaBatchDeletedPart", { count: totalDel }) : "",
            failedPart:
              totalFail > 0 ? t("notifications.deltaBatchFailedPart", { count: totalFail }) : "",
            offlinePart:
              offlineCount > 0
                ? t("notifications.deltaBatchOfflinePart", { count: offlineCount })
                : "",
          });
          const warningHint = summarizeReportWarnings(reports.map((r) => r.report));
          toast({
            variant: totalFail > 0 || warningHint ? "warning" : "success",
            message: `${msg}${warningHint}`,
          });
          for (const { scale, report } of reports) {
            const firstErr = report.failures?.[0];
            const errSummary = firstErr
              ? ` · ${firstErr.entity_key}: ${firstErr.error}${report.aborted_offline ? t("notifications.offlineQueuedTag") : ""}`
              : "";
            const scaleWarning = summarizeReportWarnings([report]);
            appendHistory({
              operation: "delta",
              target: `${scale.name} (${scale.ip_address})`,
              status: report.failed_plus > 0 || scaleWarning ? "warning" : "success",
              details: `${t("notifications.deltaScaleHistoryDetails", {
                sent: report.sent_plus,
                skipped: report.skipped_unchanged,
                deleted: report.deleted_plus ?? 0,
                failed: report.failed_plus,
                errSummary,
              })}${scaleWarning}`,
            });
          }
          void queryClient.invalidateQueries({ queryKey: ["pending_sync_items"] });
        }}
      />

      <AddScaleDialog
        open={showAddScaleDialog}
        existingScales={scales}
        isDiscovering={discoverMutation.isPending}
        onClose={() => setShowAddScaleDialog(false)}
        onProbe={async (ipAddress, dataPort) => {
          if (!transport.probeScale) {
            throw new Error(t("scales.addDialog.probeUnavailable"));
          }
          return transport.probeScale(ipAddress, dataPort);
        }}
        onAdd={async (item) => {
          await registerDiscovered(item);
        }}
        onDiscover={() => discoverMutation.mutate()}
      />

      <BranchesDialog
        open={showBranchesDialog}
        branches={branches}
        storeId={DEFAULT_STORE_ID}
        onClose={() => setShowBranchesDialog(false)}
        onSave={handleSaveBranch}
        onDelete={handleDeleteBranch}
      />

      <ScaleEditDialog
        open={editingScale !== null}
        scale={editingScale}
        branches={branches}
        departments={departments}
        onClose={() => setEditingScale(null)}
        onSave={handleUpdateScale}
      />

      <ScaleIndividualConfigDialog
        open={configuringScale !== null}
        scale={configuringScale}
        branches={branches}
        departments={departments}
        storeId={DEFAULT_STORE_ID}
        onClose={() => setConfiguringScale(null)}
        onStatus={(message) => toast({ variant: "info", message })}
        onSaved={() => {
          void queryClient.invalidateQueries({ queryKey: ["scale_config_profiles"] });
        }}
      />

      <CatalogMigrationDialog
        open={showMigrationDialog}
        onClose={() => setShowMigrationDialog(false)}
        onCompleted={() => {
          void queryClient.invalidateQueries({ queryKey: ["plus"] });
          void queryClient.invalidateQueries({ queryKey: ["tares"] });
          void queryClient.invalidateQueries({ queryKey: ["branches"] });
          void queryClient.invalidateQueries({ queryKey: ["keyboard_designs"] });
        }}
      />

      <InitialFleetModeDialog
        open={fleetModeQuery.data?.needs_initial_mode_setup === true}
        isSaving={isSavingInitialFleetMode}
        onConfirm={async (mode) => {
          if (!transport.setInitialFleetMode) {
            return;
          }
          setIsSavingInitialFleetMode(true);
          try {
            await transport.setInitialFleetMode(mode);
            await queryClient.invalidateQueries({ queryKey: ["fleet_mode_summary"] });
          } finally {
            setIsSavingInitialFleetMode(false);
          }
        }}
      />

      <PluFormDialog
        open={showForm}
        editingPlu={editingPlu}
        existingPlus={allPlus}
        storeId={DEFAULT_STORE_ID}
        fleetSummary={fleetModeQuery.data ?? null}
        isSaving={isSavingPlu}
        onClose={() => {
          setShowForm(false);
          setEditingPlu(null);
        }}
        onInvalidKey={() =>
          toast({
            variant: "warning",
            message: t("notifications.invalidDidPlu"),
          })
        }
        onSubmit={handleSavePlu}
      />

      <BulkPriceAdjustDialog
        open={showBulk}
        filteredCount={filteredPlus.length}
        bulkMode={bulkMode}
        bulkValue={bulkValue}
        isApplying={isApplyingBulk}
        onChangeMode={setBulkMode}
        onChangeValue={setBulkValue}
        onClose={() => setShowBulk(false)}
        onSubmit={(ev) => void handleBulkPriceApply(ev)}
      />

      <ConfirmDialog
        open={pendingDeletePlu !== null}
        onClose={() => setPendingDeletePlu(null)}
        onConfirm={() => void handleConfirmDeletePlu()}
        title={
          pendingDeletePlu
            ? t("catalog.deleteConfirmTitle", {
                did: pendingDeletePlu.key.did,
                plu: pendingDeletePlu.key.plu,
              })
            : ""
        }
        description={
          pendingDeletePlu
            ? t("catalog.deleteConfirmDescription", {
                description: pendingDeletePlu.description || `PLU ${pendingDeletePlu.key.plu}`,
              })
            : ""
        }
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        isPending={isDeletingPlu}
      />
      <ConfirmDialog
        open={pendingDeleteScale !== null}
        onClose={() => setPendingDeleteScale(null)}
        onConfirm={() => void handleConfirmDeleteScale()}
        title={
          pendingDeleteScale
            ? t("scales.deleteConfirmTitle", { name: pendingDeleteScale.name })
            : ""
        }
        description={
          pendingDeleteScale
            ? t("scales.deleteConfirmDescription", {
                name: pendingDeleteScale.name,
                ip: pendingDeleteScale.ip_address,
              })
            : ""
        }
        confirmLabel={t("common.delete")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        isPending={isDeletingScale}
      />
      {reviewedScale && (
        <DepartmentReviewDialog
          key={reviewedScale.id}
          scale={reviewedScale}
          scales={scales}
          onClose={() => {
            setReviewing(null);
            void queryClient.invalidateQueries({ queryKey: ["department_notices"] });
          }}
          onCompleted={(scale, unfinished) => {
            const thenImport = reviewing?.thenImport && !unfinished;
            setReviewing(null);
            void queryClient.invalidateQueries({ queryKey: ["department_notices"] });
            if (thenImport) {
              setImportDialogScale(scale);
            }
          }}
          onChanged={() => void queryClient.invalidateQueries()}
        />
      )}
      {oldNumbersFile && (
        <MovedKeysDialog
          moved={oldNumbersFile.moved}
          onCancel={() => setOldNumbersFile(null)}
          onContinue={(useNewNumbers) => {
            const { name, plus, moved } = oldNumbersFile;
            setOldNumbersFile(null);
            void importPlus(useNewNumbers ? applyMovedKeys(plus, moved) : plus, name);
          }}
        />
      )}
      <ScaleImportDialog
        open={importDialogScale !== null}
        scale={importDialogScale}
        fromSave={importDialogFromSave}
        onClose={() => setImportDialogScale(null)}
        onCompleted={(result, scale) => void handleScaleImportCompleted(result, scale)}
      />
      <ReleaseUpdateDialog
        open={showReleaseDialog}
        onClose={() => setShowReleaseDialog(false)}
        result={releaseCheck}
        isChecking={latestReleaseQuery.isFetching}
        onRecheck={() => void handleManualReleaseCheck()}
        onOpenUrl={(url) => void handleOpenExternalUrl(url)}
      />
    </div>
  );
}
