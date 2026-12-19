import {
  type Branch,
  type CatalogFleetMode,
  DEFAULT_BANKS_748,
  DEFAULT_MACHINE_DEFAULTS,
  DEFAULT_NETWORK_DEFAULTS,
  type Department,
  type DepartmentTemplateScope,
  type FleetModeSummary,
  type InstallCheckResult,
  type InstallKind,
  type LogInfoDto,
  type LogReadResultDto,
  type MachineDefaultKey,
  type MachineDefaultsConfig,
  type NetworkDefaultKey,
  type NetworkDefaultsConfig,
  type Scale,
  type ScaleConfigProfile,
  type ScaleConfigScope,
  type ScaleSettings748,
  configSourceBadgeVariant,
  countBlockOverrides,
  makeBranchDepartmentTargetId,
  matchesConfigSourceFilter,
  normalizeMachineDefaults,
  normalizeNetworkDefaults,
  parseProfileOverrides,
  resolveParentBaselineForScope,
  resolveScaleConfig,
} from "@openscale/client";
import { Badge, Button, useOpenScaleTransport } from "@openscale/ui";
import {
  Building2,
  Download,
  FileText,
  FolderOpen,
  Globe,
  Layers,
  Loader2,
  Network,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Settings,
  Sliders,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ScaleBanksEditor } from "./ScaleBanksEditor.js";
import { ScaleMachineDefaultsEditor } from "./ScaleMachineDefaultsEditor.js";
import { ScaleNetworkDefaultsEditor } from "./ScaleNetworkDefaultsEditor.js";
import { XtiProfileSettingsPanel } from "./XtiProfileSettingsPanel.js";

export type GlobalMachineParamsConfig = MachineDefaultsConfig;
export const DEFAULT_GLOBAL_MACHINE_PARAMS: GlobalMachineParamsConfig = DEFAULT_MACHINE_DEFAULTS;
export type GlobalNetworkParamsConfig = NetworkDefaultsConfig;
export const DEFAULT_GLOBAL_NETWORK_PARAMS: GlobalNetworkParamsConfig = DEFAULT_NETWORK_DEFAULTS;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function installKindBadgeVariant(kind: InstallKind): "default" | "success" | "warning" {
  switch (kind) {
    case "fresh_install":
    case "upgrade":
    case "legacy_upgrade":
      return "success";
    case "reinstall_or_repair":
      return "default";
    case "downgrade":
      return "warning";
  }
}

interface ScaleSettingsViewProps {
  scales: Scale[];
  branches: Branch[];
  departments: Department[];
  storeId: string;
  onStatus: (msg: string) => void;
  onOpenScaleConfig?: (scale: Scale) => void;
  onProfilesChanged?: () => void;
}

export function ScaleSettingsView({
  scales,
  branches,
  departments,
  storeId,
  onStatus,
  onOpenScaleConfig,
  onProfilesChanged,
}: ScaleSettingsViewProps) {
  const { t } = useTranslation();
  const [subTab, setSubTab] = useState<"machine" | "network" | "banks" | "xti" | "app">("machine");

  const formatLogChannelLabel = (channel: string): string =>
    t(`settings.app.channels.${channel}`, { defaultValue: channel });

  const formatInstallKindLabel = (kind: InstallKind): string =>
    t(`settings.app.installKinds.${kind}`);

  // All stored profiles for avery_berkel_xs
  const [profiles, setProfiles] = useState<ScaleConfigProfile[]>([]);

  // Template scope selection
  const [templateLevel, setTemplateLevel] = useState<"global" | "branch" | "department">("global");
  const [selectedBranchId, setSelectedBranchId] = useState<string>("");
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>("");

  // Active editor state for the selected template
  const [activeProfileId, setActiveProfileId] = useState<string>(() => crypto.randomUUID());
  const [activeProfileExists, setActiveProfileExists] = useState(false);
  const [machineParams, setMachineParams] = useState<GlobalMachineParamsConfig>(
    DEFAULT_GLOBAL_MACHINE_PARAMS,
  );
  const [networkParams, setNetworkParams] = useState<GlobalNetworkParamsConfig>(
    DEFAULT_GLOBAL_NETWORK_PARAMS,
  );
  const [banks748, setBanks748] = useState<ScaleSettings748>(DEFAULT_BANKS_748);
  const [overrides, setOverrides] = useState<Set<string>>(new Set());

  // App general settings
  const [healthIntervalSecs, setHealthIntervalSecs] = useState(15);
  const [currencySymbol, setCurrencySymbol] = useState("$");
  const [blockSyncOnIdentityConflict, setBlockSyncOnIdentityConflict] = useState(true);
  const [departmentTemplateScope, setDepartmentTemplateScope] =
    useState<DepartmentTemplateScope>("global");

  // Application log viewer state
  const [logInfo, setLogInfo] = useState<LogInfoDto | null>(null);
  const [installInfo, setInstallInfo] = useState<InstallCheckResult | null>(null);
  const [fleetSummary, setFleetSummary] = useState<FleetModeSummary | null>(null);
  const [isSavingFleetMode, setIsSavingFleetMode] = useState(false);
  const [logChannelFilter, setLogChannelFilter] = useState<string>("ALL");
  const [selectedLogFile, setSelectedLogFile] = useState<string>("");
  const [logLevelFilter, setLogLevelFilter] = useState<"ALL" | "ERROR" | "WARN">("ALL");
  const [logResult, setLogResult] = useState<LogReadResultDto | null>(null);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);

  // Tracker & push-to-scales filters
  const [branchFilter, setBranchFilter] = useState<string>("all");
  const [departmentFilter, setDepartmentFilter] = useState<string>("all");
  const [sourceFilter, setSourceFilter] = useState<
    "all" | "global" | "branch" | "department" | "scale"
  >("all");
  const [selectedScaleIds, setSelectedScaleIds] = useState<Set<string>>(new Set());
  const [isSaving, setIsSaving] = useState(false);
  const [isApplying, setIsApplying] = useState(false);

  // Default selected branch / department when lists load
  useEffect(() => {
    if (!selectedBranchId && branches.length > 0) {
      setSelectedBranchId(branches[0]?.id ?? "");
    }
  }, [branches, selectedBranchId]);

  useEffect(() => {
    if (!selectedDepartmentId && departments.length > 0) {
      setSelectedDepartmentId(departments[0]?.id ?? "");
    }
  }, [departments, selectedDepartmentId]);

  const transport = useOpenScaleTransport();
  const loadProfilesAndSettings = useCallback(async () => {
    try {
      const [allProfiles, generalRaw] = await Promise.all([
        transport.listScaleConfigProfiles?.("avery_berkel_xs") ?? Promise.resolve([]),
        transport.getAppSetting?.("general") ?? Promise.resolve(null),
      ]);
      setProfiles(allProfiles);
      if (generalRaw) {
        const parsed = JSON.parse(generalRaw) as {
          health_interval_secs?: number;
          currency_symbol?: string;
          block_sync_on_identity_conflict?: boolean;
          department_template_scope?: string;
        };
        if (parsed.health_interval_secs) setHealthIntervalSecs(parsed.health_interval_secs);
        if (parsed.currency_symbol) setCurrencySymbol(parsed.currency_symbol);
        if (typeof parsed.block_sync_on_identity_conflict === "boolean") {
          setBlockSyncOnIdentityConflict(parsed.block_sync_on_identity_conflict);
        }
        if (
          parsed.department_template_scope === "branch" ||
          parsed.department_template_scope === "global"
        ) {
          setDepartmentTemplateScope(parsed.department_template_scope);
        }
      }
    } catch {
      // Use defaults in non-Tauri environments
    }
  }, [transport]);

  useEffect(() => {
    void loadProfilesAndSettings();
  }, [loadProfilesAndSettings]);

  // Compute the concrete DB scope & target_id for the currently selected template
  const activeScopeSpec = useMemo<{
    scope: ScaleConfigScope;
    targetId: string;
    ready: boolean;
    title: string;
    inheritHint: string;
  }>(() => {
    if (templateLevel === "global") {
      return {
        scope: "global",
        targetId: "global",
        ready: true,
        title: t("settings.scopes.globalTitle"),
        inheritHint: t("settings.scopes.globalHint"),
      };
    }
    if (templateLevel === "branch") {
      const branch = branches.find((b) => b.id === selectedBranchId);
      return {
        scope: "branch",
        targetId: selectedBranchId,
        ready: Boolean(selectedBranchId),
        title: branch
          ? t("settings.scopes.branchTitle", { code: branch.code, name: branch.name })
          : t("settings.scopes.branchTitleFallback"),
        inheritHint: t("settings.scopes.branchHint"),
      };
    }
    const dept = departments.find((d) => d.id === selectedDepartmentId);
    if (departmentTemplateScope === "branch") {
      const branch = branches.find((b) => b.id === selectedBranchId);
      return {
        scope: "branch_department",
        targetId:
          selectedBranchId && selectedDepartmentId
            ? makeBranchDepartmentTargetId(selectedBranchId, selectedDepartmentId)
            : "",
        ready: Boolean(selectedBranchId && selectedDepartmentId),
        title:
          branch && dept
            ? t("settings.scopes.branchDeptTitle", {
                code: branch.code,
                branch: branch.name,
                did: dept.did,
                dept: dept.name,
              })
            : t("settings.scopes.branchDeptTitleFallback"),
        inheritHint: t("settings.scopes.branchDeptHint"),
      };
    }
    return {
      scope: "department",
      targetId: selectedDepartmentId,
      ready: Boolean(selectedDepartmentId),
      title: dept
        ? t("settings.scopes.deptTitle", { did: dept.did, name: dept.name })
        : t("settings.scopes.deptTitleFallback"),
      inheritHint: t("settings.scopes.deptHint"),
    };
  }, [
    templateLevel,
    selectedBranchId,
    selectedDepartmentId,
    departmentTemplateScope,
    branches,
    departments,
    t,
  ]);

  // Parent baseline for the active template scope
  const parentBaseline = useMemo(
    () =>
      resolveParentBaselineForScope(
        activeScopeSpec.scope,
        {
          family: "avery_berkel_xs",
          branchId: selectedBranchId || null,
          departmentId: selectedDepartmentId || null,
        },
        profiles,
        { departmentTemplateScope, branches, departments },
      ),
    [
      activeScopeSpec.scope,
      selectedBranchId,
      selectedDepartmentId,
      profiles,
      departmentTemplateScope,
      branches,
      departments,
    ],
  );

  // Sync editor state whenever selected template or loaded profiles change
  useEffect(() => {
    if (!activeScopeSpec.ready) {
      setActiveProfileExists(false);
      setOverrides(new Set());
      setMachineParams(parentBaseline.machine);
      setNetworkParams(parentBaseline.network);
      setBanks748(parentBaseline.banks);
      return;
    }

    const existing = profiles.find(
      (p) =>
        p.scope === activeScopeSpec.scope &&
        p.target_id === activeScopeSpec.targetId &&
        p.family === "avery_berkel_xs",
    );

    if (!existing) {
      setActiveProfileId(crypto.randomUUID());
      setActiveProfileExists(false);
      setOverrides(new Set());
      setMachineParams(parentBaseline.machine);
      setNetworkParams(parentBaseline.network);
      setBanks748(parentBaseline.banks);
      return;
    }

    setActiveProfileId(existing.id);
    setActiveProfileExists(true);

    const parsedMachine = existing.machine_params_json
      ? (JSON.parse(existing.machine_params_json) as Partial<GlobalMachineParamsConfig>)
      : null;
    const parsedNetwork = existing.network_params_json
      ? (JSON.parse(existing.network_params_json) as Partial<GlobalNetworkParamsConfig>)
      : null;
    const parsedBanks = existing.banks_748_json
      ? (JSON.parse(existing.banks_748_json) as ScaleSettings748)
      : null;

    if (activeScopeSpec.scope === "global") {
      setOverrides(new Set());
      setMachineParams(normalizeMachineDefaults(parsedMachine));
      setNetworkParams(normalizeNetworkDefaults(parsedNetwork));
      setBanks748(parsedBanks ?? DEFAULT_BANKS_748);
    } else {
      const ov = parseProfileOverrides(existing);
      setOverrides(ov);

      const mergedMachine: GlobalMachineParamsConfig = { ...parentBaseline.machine };
      if (parsedMachine) {
        for (const key of Object.keys(DEFAULT_GLOBAL_MACHINE_PARAMS) as MachineDefaultKey[]) {
          if (ov.has(key) && parsedMachine[key] !== undefined) {
            (mergedMachine as unknown as Record<string, unknown>)[key] = parsedMachine[key];
          }
        }
      }
      setMachineParams(normalizeMachineDefaults(mergedMachine));

      const mergedNetwork: GlobalNetworkParamsConfig = { ...parentBaseline.network };
      if (parsedNetwork) {
        for (const key of Object.keys(DEFAULT_GLOBAL_NETWORK_PARAMS) as NetworkDefaultKey[]) {
          if (ov.has(`net:${key}`) && parsedNetwork[key] !== undefined) {
            (mergedNetwork as unknown as Record<string, unknown>)[key] = parsedNetwork[key];
          }
        }
      }
      setNetworkParams(normalizeNetworkDefaults(mergedNetwork));

      setBanks748(ov.has("banks_748") && parsedBanks ? parsedBanks : parentBaseline.banks);
    }
  }, [activeScopeSpec, profiles, parentBaseline]);

  const overrideCounts = useMemo(() => countBlockOverrides(overrides), [overrides]);
  const isGlobalScope = activeScopeSpec.scope === "global";

  // Handlers for editing active template fields
  const handleMachineChange = <K extends MachineDefaultKey>(
    key: K,
    nextVal: GlobalMachineParamsConfig[K],
  ) => {
    setMachineParams((prev) => ({ ...prev, [key]: nextVal }));
    if (!isGlobalScope) {
      setOverrides((prev) => new Set(prev).add(key));
    }
  };

  const handleResetMachineOverride = (key: MachineDefaultKey) => {
    setMachineParams((prev) => ({ ...prev, [key]: parentBaseline.machine[key] }));
    setOverrides((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };

  const handleNetworkChange = <K extends NetworkDefaultKey>(
    key: K,
    nextVal: GlobalNetworkParamsConfig[K],
  ) => {
    setNetworkParams((prev) => ({ ...prev, [key]: nextVal }));
    if (!isGlobalScope) {
      setOverrides((prev) => new Set(prev).add(`net:${key}`));
    }
  };

  const handleResetNetworkOverride = (key: NetworkDefaultKey) => {
    setNetworkParams((prev) => ({ ...prev, [key]: parentBaseline.network[key] }));
    setOverrides((prev) => {
      const next = new Set(prev);
      next.delete(`net:${key}`);
      return next;
    });
  };

  const handleBanksChange = (next: ScaleSettings748) => {
    setBanks748(next);
    if (!isGlobalScope) {
      setOverrides((prev) => new Set(prev).add("banks_748"));
    }
  };

  const handleResetActiveBlock = () => {
    if (isGlobalScope) return;
    if (subTab === "machine") {
      setMachineParams(parentBaseline.machine);
      setOverrides((prev) => {
        const next = new Set<string>();
        for (const k of prev) {
          if (k === "banks_748" || k.startsWith("net:")) next.add(k);
        }
        return next;
      });
    } else if (subTab === "network") {
      setNetworkParams(parentBaseline.network);
      setOverrides((prev) => {
        const next = new Set<string>();
        for (const k of prev) {
          if (!k.startsWith("net:")) next.add(k);
        }
        return next;
      });
    } else if (subTab === "banks") {
      setBanks748(parentBaseline.banks);
      setOverrides((prev) => {
        const next = new Set(prev);
        next.delete("banks_748");
        return next;
      });
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      if (subTab === "app") {
        await transport.setAppSetting?.(
          "general",
          JSON.stringify({
            health_interval_secs: healthIntervalSecs,
            currency_symbol: currencySymbol,
            block_sync_on_identity_conflict: blockSyncOnIdentityConflict,
            department_template_scope: departmentTemplateScope,
          }),
        );
        onProfilesChanged?.();
        onStatus(t("settings.messages.appSaved"));
        return;
      }

      if (!activeScopeSpec.ready) {
        onStatus(t("settings.messages.selectScopeFirst"));
        return;
      }

      const profileDto: ScaleConfigProfile = {
        id: activeProfileId,
        store_id: storeId,
        scope: activeScopeSpec.scope,
        target_id: activeScopeSpec.targetId,
        family: "avery_berkel_xs",
        machine_params_json: JSON.stringify(machineParams),
        network_params_json: JSON.stringify(networkParams),
        banks_748_json: JSON.stringify(banks748),
        overrides_json: isGlobalScope ? "[]" : JSON.stringify(Array.from(overrides)),
        updated_at: new Date().toISOString(),
      };

      await transport.saveScaleConfigProfile?.(profileDto);
      await loadProfilesAndSettings();
      onProfilesChanged?.();
      onStatus(t("settings.messages.templateSaved", { title: activeScopeSpec.title }));
    } catch (err) {
      onStatus(t("settings.messages.saveError", { error: String(err) }));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteTemplate = async () => {
    if (isGlobalScope || !activeScopeSpec.ready || !activeProfileExists) return;
    setIsSaving(true);
    try {
      await transport.deleteScaleConfigProfile?.(
        activeScopeSpec.scope,
        activeScopeSpec.targetId,
        "avery_berkel_xs",
      );
      await loadProfilesAndSettings();
      onProfilesChanged?.();
      onStatus(t("settings.messages.templateDeleted", { title: activeScopeSpec.title }));
    } catch (err) {
      onStatus(t("settings.messages.deleteError", { error: String(err) }));
    } finally {
      setIsSaving(false);
    }
  };

  // Logs management
  const visibleLogFiles = useMemo(() => {
    if (!logInfo) return [];
    if (logChannelFilter === "ALL") return logInfo.files;
    return logInfo.files.filter((f) => f.channel === logChannelFilter);
  }, [logInfo, logChannelFilter]);

  const loadLogs = useCallback(
    async (fileNameOverride?: string, filterOverride?: "ALL" | "ERROR" | "WARN") => {
      setIsLoadingLogs(true);
      try {
        if (!transport.getLogInfo || !transport.readLogEntries) {
          throw new Error("Logs API is not supported by this transport");
        }
        const info = await transport.getLogInfo();
        setLogInfo(info);
        const targetFile =
          fileNameOverride !== undefined
            ? fileNameOverride
            : selectedLogFile || info.files[0]?.name || "";
        if (!selectedLogFile && targetFile) {
          setSelectedLogFile(targetFile);
        }
        const activeFilter = filterOverride ?? logLevelFilter;
        const result = await transport.readLogEntries(
          targetFile || null,
          500,
          activeFilter === "ALL" ? null : activeFilter,
        );
        setLogResult(result);
      } catch (err) {
        onStatus(t("settings.messages.readLogsError", { error: String(err) }));
      } finally {
        setIsLoadingLogs(false);
      }
    },
    [logLevelFilter, onStatus, selectedLogFile, t, transport],
  );

  useEffect(() => {
    if (subTab === "app") {
      void loadLogs();
      if (transport.getInstallInfo) {
        void transport
          .getInstallInfo()
          .then(setInstallInfo)
          .catch(() => {
            // Non-Tauri environments
          });
      }
      if (transport.getFleetModeSummary) {
        void transport
          .getFleetModeSummary()
          .then(setFleetSummary)
          .catch(() => {
            // Non-Tauri environments
          });
      }
    }
  }, [subTab, loadLogs, transport]);

  const handleOpenLogsDir = async () => {
    try {
      await transport.openLogsDir?.();
    } catch (err) {
      onStatus(t("settings.messages.openLogsDirError", { error: String(err) }));
    }
  };

  const handleDownloadLog = async () => {
    try {
      if (!transport.readLogEntries) {
        throw new Error("readLogEntries is not supported by this transport");
      }
      const targetFile = selectedLogFile || logInfo?.files[0]?.name || null;
      const full = await transport.readLogEntries(targetFile, 10000, null);
      const blob = new Blob([full.content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = full.file_name || "openscale.log";
      anchor.click();
      URL.revokeObjectURL(url);
      onStatus(t("settings.messages.logExported", { file: full.file_name }));
    } catch (err) {
      onStatus(t("settings.messages.exportLogError", { error: String(err) }));
    }
  };

  // Resolution & tracking for all XS scales
  const allXsScales = useMemo(() => scales.filter((s) => s.family === "avery_berkel_xs"), [scales]);

  const resolvedByScaleId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof resolveScaleConfig>>();
    for (const s of allXsScales) {
      map.set(
        s.id,
        resolveScaleConfig(s, profiles, {
          departmentTemplateScope,
          branches,
          departments,
        }),
      );
    }
    return map;
  }, [allXsScales, profiles, departmentTemplateScope, branches, departments]);

  const branchById = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);
  const departmentById = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);

  const trackerStats = useMemo(() => {
    let branchCount = 0;
    let deptCount = 0;
    let indivCount = 0;
    let globalOnlyCount = 0;
    for (const s of allXsScales) {
      const r = resolvedByScaleId.get(s.id);
      if (!r) continue;
      if (matchesConfigSourceFilter(r, "scale")) indivCount += 1;
      if (matchesConfigSourceFilter(r, "department")) deptCount += 1;
      if (matchesConfigSourceFilter(r, "branch")) branchCount += 1;
      if (matchesConfigSourceFilter(r, "global")) globalOnlyCount += 1;
    }
    return { branchCount, deptCount, indivCount, globalOnlyCount };
  }, [allXsScales, resolvedByScaleId]);

  const visibleXsScales = useMemo(() => {
    return allXsScales.filter((s) => {
      if (branchFilter === "unassigned" && s.branch_id) return false;
      if (branchFilter !== "all" && branchFilter !== "unassigned" && s.branch_id !== branchFilter) {
        return false;
      }
      if (departmentFilter === "unassigned" && s.department_id) return false;
      if (
        departmentFilter !== "all" &&
        departmentFilter !== "unassigned" &&
        s.department_id !== departmentFilter
      ) {
        return false;
      }
      if (sourceFilter !== "all") {
        const resolved = resolvedByScaleId.get(s.id);
        if (!resolved || !matchesConfigSourceFilter(resolved, sourceFilter)) {
          return false;
        }
      }
      return true;
    });
  }, [allXsScales, branchFilter, departmentFilter, sourceFilter, resolvedByScaleId]);

  const handleApplyResolvedToSelected = async (applyBanks: boolean) => {
    const targets = visibleXsScales.filter((s) => selectedScaleIds.has(s.id));
    if (targets.length === 0) {
      onStatus(t("settings.messages.selectScaleRequired"));
      return;
    }
    setIsApplying(true);
    let ok = 0;
    let fail = 0;
    try {
      for (const scale of targets) {
        try {
          const resolved = resolveScaleConfig(scale, profiles, {
            departmentTemplateScope,
            branches,
            departments,
          });

          if (
            !transport.xsReadMachineParams ||
            !transport.xsWriteMachineParams ||
            !transport.xsReadNetworkParams ||
            !transport.xsWriteNetworkParams
          ) {
            throw new Error("XS config sync is not supported by this transport");
          }

          // Read live 80-byte MACHINE_PARAMETERS first to preserve unknown bytes safely
          const liveParams = await transport.xsReadMachineParams(scale.ip_address, scale.data_port);
          const merged = { ...liveParams };
          for (const key of Object.keys(DEFAULT_GLOBAL_MACHINE_PARAMS) as MachineDefaultKey[]) {
            (merged as Record<string, unknown>)[key] = resolved.machine[key];
          }
          await transport.xsWriteMachineParams(scale.ip_address, merged, scale.data_port);

          // Read live NETWORK_PARAMETERS (CMD 86/71/126) and write resolved values
          const liveNet = await transport.xsReadNetworkParams(scale.ip_address, scale.data_port);
          const mergedNet = { ...liveNet };
          for (const key of Object.keys(DEFAULT_GLOBAL_NETWORK_PARAMS) as NetworkDefaultKey[]) {
            (mergedNet as Record<string, unknown>)[key] = resolved.network[key];
          }
          await transport.xsWriteNetworkParams(scale.ip_address, mergedNet, scale.data_port);

          if (applyBanks) {
            await transport.xsServiceWriteSettings?.(
              scale.ip_address,
              resolved.banks,
              scale.service_port,
            );
          }
          ok += 1;
        } catch {
          fail += 1;
        }
      }
      onStatus(
        t("settings.messages.appliedToScales", {
          ok,
          total: targets.length,
          failedPart: fail > 0 ? t("settings.messages.appliedFailedPart", { failed: fail }) : "",
        }),
      );
    } finally {
      setIsApplying(false);
    }
  };

  // Helper to show override count badge in branch/department dropdowns
  const getProfileOverrideSummary = (scope: ScaleConfigScope, targetId: string): string => {
    const p = profiles.find(
      (item) =>
        item.scope === scope && item.target_id === targetId && item.family === "avery_berkel_xs",
    );
    if (!p) return "";
    const c = countBlockOverrides(parseProfileOverrides(p));
    const total = c.machine + c.network + c.banks;
    return total > 0 ? t("settings.scopeBar.overrideCountSuffix", { count: total }) : "";
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation + Save */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3">
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant={subTab === "machine" ? "default" : "outline"}
            onClick={() => setSubTab("machine")}
          >
            <Sliders className="h-3.5 w-3.5" /> {t("settings.tabs.machine")}
          </Button>
          <Button
            size="sm"
            variant={subTab === "network" ? "default" : "outline"}
            onClick={() => setSubTab("network")}
          >
            <Network className="h-3.5 w-3.5" /> {t("settings.tabs.network")}
          </Button>
          <Button
            size="sm"
            variant={subTab === "banks" ? "default" : "outline"}
            onClick={() => setSubTab("banks")}
          >
            {t("settings.tabs.banks")}
          </Button>
          <Button
            size="sm"
            variant={subTab === "xti" ? "default" : "outline"}
            onClick={() => setSubTab("xti")}
          >
            <Sliders className="h-3.5 w-3.5" /> XTi / XTRA
          </Button>
          <Button
            size="sm"
            variant={subTab === "app" ? "default" : "outline"}
            onClick={() => setSubTab("app")}
          >
            <Globe className="h-3.5 w-3.5" /> {t("settings.tabs.app")}
          </Button>
        </div>
        {subTab !== "xti" && (
          <Button size="sm" disabled={isSaving} onClick={() => void handleSave()}>
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {subTab === "app" ? t("settings.saveApp") : t("settings.saveTemplate")}
          </Button>
        )}
      </div>

      {subTab === "xti" && (
        <XtiProfileSettingsPanel
          scales={scales}
          branches={branches}
          storeId={storeId}
          onStatus={onStatus}
          onProfilesChanged={onProfilesChanged}
        />
      )}

      {/* Template Scope Selector Bar (Global / Branch / Department) */}
      {subTab !== "app" && subTab !== "xti" && (
        <div className="space-y-2.5 rounded-md border border-border bg-card p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-muted-foreground">
                {t("settings.scopeBar.levelLabel")}
              </span>
              <Button
                size="sm"
                variant={templateLevel === "global" ? "default" : "outline"}
                onClick={() => setTemplateLevel("global")}
              >
                <Globe className="h-3.5 w-3.5" /> {t("settings.scopeBar.global")}
              </Button>
              <Button
                size="sm"
                variant={templateLevel === "branch" ? "default" : "outline"}
                onClick={() => setTemplateLevel("branch")}
                disabled={branches.length === 0}
              >
                <Building2 className="h-3.5 w-3.5" /> {t("settings.scopeBar.byBranch")}
              </Button>
              <Button
                size="sm"
                variant={templateLevel === "department" ? "default" : "outline"}
                onClick={() => setTemplateLevel("department")}
                disabled={departments.length === 0}
              >
                <Layers className="h-3.5 w-3.5" />{" "}
                {departmentTemplateScope === "branch"
                  ? t("settings.scopeBar.byBranchDept")
                  : t("settings.scopeBar.byDept")}
              </Button>
            </div>

            {!isGlobalScope && activeScopeSpec.ready && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleResetActiveBlock}
                  title={t("settings.scopeBar.inheritBlockTitle")}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> {t("settings.scopeBar.inheritBlock")}
                </Button>
                {activeProfileExists && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    disabled={isSaving}
                    onClick={() => void handleDeleteTemplate()}
                    title={t("settings.scopeBar.deleteTemplateTitle")}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> {t("settings.scopeBar.deleteTemplate")}
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Entity pickers for branch / department */}
          {templateLevel !== "global" && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {(templateLevel === "branch" || departmentTemplateScope === "branch") && (
                <label className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">
                    {t("settings.scopeBar.branchLabel")}
                  </span>
                  <select
                    value={selectedBranchId}
                    onChange={(ev) => setSelectedBranchId(ev.target.value)}
                    className="rounded border border-border bg-background px-2.5 py-1 text-xs"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        [{b.code}] {b.name}
                        {templateLevel === "branch"
                          ? getProfileOverrideSummary("branch", b.id)
                          : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {templateLevel === "department" && (
                <label className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">
                    {t("settings.scopeBar.departmentLabel")}
                  </span>
                  <select
                    value={selectedDepartmentId}
                    onChange={(ev) => setSelectedDepartmentId(ev.target.value)}
                    className="rounded border border-border bg-background px-2.5 py-1 text-xs"
                  >
                    {departments.map((d) => {
                      const targetId =
                        departmentTemplateScope === "branch"
                          ? makeBranchDepartmentTargetId(selectedBranchId, d.id)
                          : d.id;
                      const sc: ScaleConfigScope =
                        departmentTemplateScope === "branch" ? "branch_department" : "department";
                      return (
                        <option key={d.id} value={d.id}>
                          DID {d.did} — {d.name}
                          {getProfileOverrideSummary(sc, targetId)}
                        </option>
                      );
                    })}
                  </select>
                </label>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/40 px-2.5 py-1.5">
            <div>
              <span className="font-semibold text-foreground">{activeScopeSpec.title}</span>
              <span className="ml-2 text-muted-foreground">{activeScopeSpec.inheritHint}</span>
            </div>
            {!isGlobalScope && (
              <div className="flex flex-wrap gap-1.5">
                <Badge variant={overrideCounts.machine > 0 ? "success" : "default"}>
                  CMD 24:{" "}
                  {overrideCounts.machine > 0
                    ? t("settings.scopeBar.ownCount", { count: overrideCounts.machine })
                    : t("settings.scopeBar.inherited")}
                </Badge>
                <Badge variant={overrideCounts.network > 0 ? "success" : "default"}>
                  {t("settings.scopeBar.net86")}{" "}
                  {overrideCounts.network > 0
                    ? t("settings.scopeBar.ownCount", { count: overrideCounts.network })
                    : t("settings.scopeBar.inherited")}
                </Badge>
                <Badge variant={overrideCounts.banks > 0 ? "success" : "default"}>
                  #748:{" "}
                  {overrideCounts.banks > 0
                    ? t("settings.scopeBar.own")
                    : t("settings.scopeBar.inherited")}
                </Badge>
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === "machine" && (
        <div className="space-y-4 rounded-md border border-border bg-card p-4 text-sm">
          <div>
            <h3 className="font-semibold">{t("settings.machine.title")}</h3>
            <p className="text-xs text-muted-foreground">
              {t("settings.machine.cascade", {
                deptLevel:
                  departmentTemplateScope === "branch"
                    ? t("settings.machine.deptBranchLevel")
                    : t("settings.machine.deptGlobalLevel"),
              })}
            </p>
          </div>
          <ScaleMachineDefaultsEditor
            value={machineParams}
            baseline={parentBaseline.machine}
            overrides={isGlobalScope ? undefined : overrides}
            onResetOverride={isGlobalScope ? undefined : handleResetMachineOverride}
            onChange={handleMachineChange}
          />
        </div>
      )}

      {subTab === "network" && (
        <div className="space-y-4 rounded-md border border-border bg-card p-4 text-sm">
          <div>
            <h3 className="font-semibold">{t("settings.network.title")}</h3>
            <p className="text-xs text-muted-foreground">
              {t("settings.network.cascade", {
                deptLevel:
                  departmentTemplateScope === "branch"
                    ? t("settings.machine.deptBranchLevel")
                    : t("settings.machine.deptGlobalLevel"),
              })}
            </p>
          </div>
          <ScaleNetworkDefaultsEditor
            value={networkParams}
            baseline={parentBaseline.network}
            overrides={isGlobalScope ? undefined : overrides}
            overridePrefix="net:"
            onResetOverride={isGlobalScope ? undefined : handleResetNetworkOverride}
            onChange={handleNetworkChange}
          />
        </div>
      )}

      {subTab === "banks" && (
        <div className="space-y-3 rounded-md border border-border bg-card p-4">
          {!isGlobalScope && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/40 px-3 py-2 text-xs">
              <span>
                {t("settings.banks.statusPrefix")}{" "}
                <strong className="text-foreground">
                  {overrides.has("banks_748")
                    ? t("settings.banks.customized")
                    : t("settings.banks.inheritedFrom", {
                        source: t(
                          `scales.configSource.${parentBaseline.blocks.banks.effectiveSource}`,
                        ),
                      })}
                </strong>
              </span>
              {overrides.has("banks_748") && (
                <Button size="sm" variant="outline" onClick={handleResetActiveBlock}>
                  <RotateCcw className="h-3.5 w-3.5" /> {t("settings.banks.revertButton")}
                </Button>
              )}
            </div>
          )}
          <ScaleBanksEditor
            value={banks748}
            baseline={parentBaseline.banks}
            onChange={handleBanksChange}
          />
        </div>
      )}

      {subTab === "app" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 rounded-md border border-border bg-card p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                {t("settings.app.healthInterval")}
              </span>
              <input
                type="number"
                min={5}
                max={300}
                value={healthIntervalSecs}
                onChange={(ev) => setHealthIntervalSecs(Math.max(5, Number(ev.target.value) || 15))}
                className="rounded border border-border bg-background px-2.5 py-1.5 font-mono"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                {t("settings.app.currencySymbol")}
              </span>
              <input
                type="text"
                maxLength={4}
                value={currencySymbol}
                onChange={(ev) => setCurrencySymbol(ev.target.value)}
                className="rounded border border-border bg-background px-2.5 py-1.5 font-mono"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                {t("settings.app.deptTemplateScope")}
              </span>
              <select
                value={departmentTemplateScope}
                onChange={(ev) =>
                  setDepartmentTemplateScope(ev.target.value as DepartmentTemplateScope)
                }
                className="rounded border border-border bg-background px-2.5 py-1.5 text-xs"
              >
                <option value="global">{t("settings.app.deptScopeGlobal")}</option>
                <option value="branch">{t("settings.app.deptScopeBranch")}</option>
              </select>
            </label>
            <label className="flex items-center gap-2 pt-5">
              <input
                type="checkbox"
                checked={blockSyncOnIdentityConflict}
                onChange={(ev) => setBlockSyncOnIdentityConflict(ev.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span className="text-xs">{t("settings.app.blockSyncOnConflict")}</span>
            </label>
          </div>

          {fleetSummary && (
            <div className="space-y-2.5 rounded-md border border-border bg-card p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold">Modo de catálogo (Flota XS / XTi)</h3>
                  <Badge variant={fleetSummary.mode === "mixed" ? "warning" : "default"}>
                    {fleetSummary.mode === "xs_only"
                      ? "Solo XS"
                      : fleetSummary.mode === "xti_only"
                        ? "Solo XTi"
                        : "Mixto (XS + XTi)"}
                  </Badge>
                </div>
                <span className="font-mono text-muted-foreground">
                  XS: {fleetSummary.xs_count} · XTi: {fleetSummary.xti_count}
                  {fleetSummary.has_xti_51 ? " (incluye XTi 5.1)" : ""}
                </span>
              </div>
              {fleetSummary.source === "scales" ? (
                <p className="text-muted-foreground">
                  Calculado automáticamente a partir de las básculas activas registradas en la
                  tienda.
                </p>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-muted-foreground">
                    Sin básculas registradas aún. Puedes cambiar el modo inicial del catálogo:
                  </p>
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        ["xs_only", "Solo XS"],
                        ["xti_only", "Solo XTi"],
                        ["mixed", "Mixto"],
                      ] as Array<[CatalogFleetMode, string]>
                    ).map(([mode, label]) => (
                      <Button
                        key={mode}
                        size="sm"
                        variant={fleetSummary.mode === mode ? "default" : "outline"}
                        disabled={isSavingFleetMode}
                        onClick={async () => {
                          if (!transport.setInitialFleetMode) {
                            return;
                          }
                          setIsSavingFleetMode(true);
                          try {
                            const updated = await transport.setInitialFleetMode(mode);
                            setFleetSummary(updated);
                          } finally {
                            setIsSavingFleetMode(false);
                          }
                        }}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {installInfo && (
            <div className="space-y-2 rounded-md border border-border bg-card p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold">{t("settings.app.installTitle")}</h3>
                  <Badge variant={installKindBadgeVariant(installInfo.kind)}>
                    {formatInstallKindLabel(installInfo.kind)}
                  </Badge>
                </div>
                <span className="font-mono text-muted-foreground">
                  v{installInfo.candidate_version} ({installInfo.os}/{installInfo.arch})
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 text-muted-foreground sm:grid-cols-2">
                <div>
                  {t("settings.app.previousVersion")}{" "}
                  <span className="font-mono text-foreground">
                    {installInfo.installed_version
                      ? `v${installInfo.installed_version}`
                      : t("settings.app.none")}
                  </span>
                </div>
                <div className="truncate">
                  {t("settings.app.manifest")}{" "}
                  <span className="font-mono text-foreground select-all">
                    {installInfo.manifest_path}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="space-y-3 rounded-md border border-border bg-card p-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  <FileText className="h-4 w-4 text-primary" />
                  {t("settings.app.logsTitle")}
                </h3>
                <p className="text-muted-foreground">{t("settings.app.logsDescription")}</p>
                {logInfo && (
                  <p className="font-mono text-[11px] text-muted-foreground select-all">
                    {t("settings.app.logsDir", { dir: logInfo.log_dir })}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void handleOpenLogsDir()}>
                  <FolderOpen className="h-3.5 w-3.5" />
                  {t("settings.app.openFolder")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => void handleDownloadLog()}>
                  <Download className="h-3.5 w-3.5" />
                  {t("settings.app.downloadLog")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={isLoadingLogs}
                  onClick={() => void loadLogs()}
                >
                  {isLoadingLogs ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  {t("settings.app.refresh")}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={logChannelFilter}
                onChange={(ev) => {
                  const nextChannel = ev.target.value;
                  setLogChannelFilter(nextChannel);
                  const matching =
                    logInfo?.files.filter(
                      (f) => nextChannel === "ALL" || f.channel === nextChannel,
                    ) ?? [];
                  const nextFile = matching[0]?.name ?? "";
                  setSelectedLogFile(nextFile);
                  if (nextFile) {
                    void loadLogs(nextFile, logLevelFilter);
                  }
                }}
                className="rounded border border-border bg-background px-2 py-1 text-xs"
              >
                <option value="ALL">{t("settings.app.allModules")}</option>
                {(logInfo?.channels ?? []).map((ch) => (
                  <option key={ch} value={ch}>
                    {formatLogChannelLabel(ch)}
                  </option>
                ))}
              </select>

              <select
                value={selectedLogFile}
                onChange={(ev) => {
                  const nextFile = ev.target.value;
                  setSelectedLogFile(nextFile);
                  void loadLogs(nextFile, logLevelFilter);
                }}
                className="rounded border border-border bg-background px-2 py-1 font-mono text-xs"
              >
                {visibleLogFiles.length === 0 ? (
                  <option value="">{t("settings.app.noLogFiles")}</option>
                ) : (
                  visibleLogFiles.map((f) => (
                    <option key={f.name} value={f.name}>
                      {f.name} ({formatBytes(f.size_bytes)}){" "}
                      {f.is_current ? t("settings.app.currentTag") : ""}
                    </option>
                  ))
                )}
              </select>

              <div className="flex items-center gap-1">
                {(["ALL", "WARN", "ERROR"] as const).map((lvl) => (
                  <Button
                    key={lvl}
                    size="sm"
                    variant={logLevelFilter === lvl ? "default" : "outline"}
                    onClick={() => {
                      setLogLevelFilter(lvl);
                      void loadLogs(selectedLogFile, lvl);
                    }}
                  >
                    {lvl === "ALL" ? t("settings.app.allLevels") : lvl}
                  </Button>
                ))}
              </div>

              {logResult && (
                <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                  {t("settings.app.linesCount", {
                    returned: logResult.returned_lines,
                    total: logResult.total_lines,
                  })}
                </span>
              )}
            </div>

            <pre className="max-h-96 overflow-auto rounded border border-border bg-background p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground lg:max-h-[45vh]">
              {logResult?.content || t("settings.app.noLogEntries")}
            </pre>
          </div>
        </div>
      )}

      {/* Tracking Matrix + Push Resolved Config to Selected Scales */}
      {subTab !== "app" && subTab !== "xti" && (
        <div className="space-y-3 rounded-md border border-border bg-card p-4 text-xs">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">{t("settings.tracker.title")}</h3>
              <p className="text-muted-foreground">{t("settings.tracker.description")}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="default">
                {t("settings.tracker.totalXs", { count: allXsScales.length })}
              </Badge>
              <Badge variant="default">
                {t("settings.tracker.branchBadge", { count: trackerStats.branchCount })}
              </Badge>
              <Badge variant="success">
                {t("settings.tracker.deptBadge", { count: trackerStats.deptCount })}
              </Badge>
              <Badge variant="warning">
                {t("settings.tracker.indivBadge", { count: trackerStats.indivCount })}
              </Badge>
              <Badge variant="default">
                {t("settings.tracker.globalOnlyBadge", { count: trackerStats.globalOnlyCount })}
              </Badge>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t("settings.tracker.filterBranchAria")}
                value={branchFilter}
                onChange={(ev) => setBranchFilter(ev.target.value)}
                className="rounded border border-border bg-background px-2 py-1"
              >
                <option value="all">{t("settings.tracker.allBranches")}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    [{b.code}] {b.name}
                  </option>
                ))}
                <option value="unassigned">{t("settings.tracker.noBranch")}</option>
              </select>

              <select
                aria-label={t("settings.tracker.filterDeptAria")}
                value={departmentFilter}
                onChange={(ev) => setDepartmentFilter(ev.target.value)}
                className="rounded border border-border bg-background px-2 py-1"
              >
                <option value="all">{t("settings.tracker.allDepts")}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    DID {d.did} — {d.name}
                  </option>
                ))}
                <option value="unassigned">{t("settings.tracker.noDept")}</option>
              </select>

              <select
                aria-label={t("settings.tracker.filterSourceAria")}
                value={sourceFilter}
                onChange={(ev) =>
                  setSourceFilter(
                    ev.target.value as "all" | "global" | "branch" | "department" | "scale",
                  )
                }
                className="rounded border border-border bg-background px-2 py-1"
              >
                <option value="all">{t("settings.tracker.anySource")}</option>
                <option value="global">{t("settings.tracker.globalOnly")}</option>
                <option value="branch">{t("settings.tracker.usesBranch")}</option>
                <option value="department">{t("settings.tracker.usesDept")}</option>
                <option value="scale">{t("settings.tracker.usesScale")}</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSelectedScaleIds(new Set(visibleXsScales.map((s) => s.id)))}
              >
                {t("settings.tracker.selectVisible", { count: visibleXsScales.length })}
              </Button>
              {selectedScaleIds.size > 0 && (
                <Button size="sm" variant="ghost" onClick={() => setSelectedScaleIds(new Set())}>
                  {t("settings.tracker.clearSelection")}
                </Button>
              )}
            </div>
          </div>

          {visibleXsScales.length === 0 ? (
            <div className="rounded border border-dashed border-border py-6 text-center text-muted-foreground">
              {t("settings.tracker.empty")}
            </div>
          ) : (
            <div className="overflow-x-auto rounded border border-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="w-8 px-2.5 py-2" />
                    <th className="px-2.5 py-2 font-medium">{t("settings.tracker.colScale")}</th>
                    <th className="px-2.5 py-2 font-medium">{t("settings.tracker.colBranch")}</th>
                    <th className="px-2.5 py-2 font-medium">{t("settings.tracker.colDept")}</th>
                    <th className="px-2.5 py-2 font-medium">{t("settings.tracker.colCmd24")}</th>
                    <th className="px-2.5 py-2 font-medium">{t("settings.tracker.colNet86")}</th>
                    <th className="px-2.5 py-2 font-medium">{t("settings.tracker.colBanks748")}</th>
                    {onOpenScaleConfig && <th className="w-10 px-2 py-2" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {visibleXsScales.map((s) => {
                    const checked = selectedScaleIds.has(s.id);
                    const resolved = resolvedByScaleId.get(s.id);
                    const branch = s.branch_id ? branchById.get(s.branch_id) : null;
                    const dept = s.department_id ? departmentById.get(s.department_id) : null;

                    return (
                      <tr key={s.id} className={checked ? "bg-primary/5" : "hover:bg-muted/20"}>
                        <td className="px-2.5 py-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedScaleIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(s.id)) next.delete(s.id);
                                else next.add(s.id);
                                return next;
                              })
                            }
                            className="h-3.5 w-3.5 accent-primary"
                          />
                        </td>
                        <td className="px-2.5 py-2">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-foreground">{s.name}</span>
                            <Badge variant={s.status === "online" ? "success" : "default"}>
                              {s.ip_address}
                            </Badge>
                          </div>
                        </td>
                        <td className="px-2.5 py-2 text-muted-foreground">
                          {branch ? `[${branch.code}] ${branch.name}` : t("scales.unassigned")}
                        </td>
                        <td className="px-2.5 py-2 text-muted-foreground">
                          {dept ? `DID ${dept.did} — ${dept.name}` : t("scales.noDepartment")}
                        </td>
                        <td className="px-2.5 py-2">
                          {resolved && (
                            <Badge
                              variant={configSourceBadgeVariant(
                                resolved.blocks.machine.effectiveSource,
                              )}
                              title={t(
                                `scales.configSource.${resolved.blocks.machine.effectiveSource}`,
                              )}
                            >
                              {t(`scales.configSource.${resolved.blocks.machine.effectiveSource}`)}
                              {resolved.blocks.machine.overrideCount > 0 &&
                              resolved.blocks.machine.effectiveSource !== "global"
                                ? ` (${resolved.blocks.machine.overrideCount})`
                                : ""}
                            </Badge>
                          )}
                        </td>
                        <td className="px-2.5 py-2">
                          {resolved && (
                            <Badge
                              variant={configSourceBadgeVariant(
                                resolved.blocks.network.effectiveSource,
                              )}
                              title={t(
                                `scales.configSource.${resolved.blocks.network.effectiveSource}`,
                              )}
                            >
                              {t(`scales.configSource.${resolved.blocks.network.effectiveSource}`)}
                              {resolved.blocks.network.overrideCount > 0 &&
                              resolved.blocks.network.effectiveSource !== "global"
                                ? ` (${resolved.blocks.network.overrideCount})`
                                : ""}
                            </Badge>
                          )}
                        </td>
                        <td className="px-2.5 py-2">
                          {resolved && (
                            <Badge
                              variant={configSourceBadgeVariant(
                                resolved.blocks.banks.effectiveSource,
                              )}
                              title={t(
                                `scales.configSource.${resolved.blocks.banks.effectiveSource}`,
                              )}
                            >
                              {t(`scales.configSource.${resolved.blocks.banks.effectiveSource}`)}
                            </Badge>
                          )}
                        </td>
                        {onOpenScaleConfig && (
                          <td className="px-2 py-2">
                            <Button
                              size="icon"
                              variant="ghost"
                              onClick={() => onOpenScaleConfig(s)}
                              title={t("settings.tracker.openScaleConfigTitle", { name: s.name })}
                              aria-label={t("settings.tracker.configureScaleAria", {
                                name: s.name,
                              })}
                            >
                              <Settings className="h-3.5 w-3.5" />
                            </Button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={isApplying || selectedScaleIds.size === 0}
              onClick={() => void handleApplyResolvedToSelected(false)}
            >
              {isApplying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              {t("settings.tracker.pushParams")}
            </Button>
            <Button
              size="sm"
              disabled={isApplying || selectedScaleIds.size === 0}
              onClick={() => void handleApplyResolvedToSelected(true)}
            >
              {isApplying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              {t("settings.tracker.pushAll")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
