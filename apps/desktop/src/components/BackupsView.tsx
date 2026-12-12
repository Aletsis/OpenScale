import type {
  BackupEntry,
  BackupPolicy,
  BackupVerificationResult,
  BackupsDirInfo,
  DatabaseBackupSelection,
  Scale,
  ScaleBackupSelection,
} from "@openscale/client";
import { Badge, Button, Dialog, useOpenScaleTransport } from "@openscale/ui";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Database,
  Download,
  FolderOpen,
  HardDrive,
  Play,
  RefreshCw,
  RotateCcw,
  Scale as ScaleIcon,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { INPUT_CLASS, triggerBlobDownload } from "../app-helpers.js";

export interface BackupsViewProps {
  scales: Scale[];
  onStatus: (message: string, variant?: "info" | "success" | "warning" | "error") => void;
  onDatabaseRestored?: () => Promise<void> | void;
}

type SubTab = "library" | "create" | "policy";
type LibraryFilter = "all" | "database" | "scale" | "manual" | "auto" | "pre_restore";

const ALL_DB_SELECTION: DatabaseBackupSelection = {
  catalog: true,
  scales_and_branches: true,
  operators: true,
  settings_and_profiles: true,
  history_and_reports: true,
};

const DB_SECTION_KEYS: Array<keyof DatabaseBackupSelection> = [
  "catalog",
  "scales_and_branches",
  "operators",
  "settings_and_profiles",
  "history_and_reports",
];

const ALL_SCALE_SELECTION: ScaleBackupSelection = {
  plus: true,
  departments: true,
  tares: true,
  tax_rates: true,
  stored_texts: true,
  barcode_formats: true,
  label_formats: true,
  operators: true,
  settings_748: true,
  machine_params: true,
  network_params: true,
  local_printers: true,
};

const SCALE_SECTION_KEYS: Array<keyof ScaleBackupSelection> = [
  "plus",
  "departments",
  "tares",
  "tax_rates",
  "stored_texts",
  "barcode_formats",
  "label_formats",
  "operators",
  "settings_748",
  "machine_params",
  "network_params",
  "local_printers",
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString();
}

function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const binary = window.atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return window.btoa(binary);
}

function defaultScaleSelectionFor(scale: Scale | undefined): ScaleBackupSelection {
  if (!scale) {
    return { ...ALL_SCALE_SELECTION };
  }
  return {
    ...ALL_SCALE_SELECTION,
    settings_748: scale.family === "avery_berkel_xs",
    local_printers: scale.family === "avery_berkel_xti",
  };
}

export function BackupsView({ scales, onStatus, onDatabaseRestored }: BackupsViewProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [subTab, setSubTab] = useState<SubTab>("library");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [dirInfo, setDirInfo] = useState<BackupsDirInfo | null>(null);
  const [policy, setPolicy] = useState<BackupPolicy | null>(null);
  const [loading, setLoading] = useState(false);

  // Create DB Backup state
  const [dbSelection, setDbSelection] = useState<DatabaseBackupSelection>({ ...ALL_DB_SELECTION });
  const [dbNote, setDbNote] = useState("");
  const [creatingDb, setCreatingDb] = useState(false);

  // Create Scale Backup state
  const [selectedScaleId, setSelectedScaleId] = useState<string>(() => scales[0]?.id ?? "");
  const [scaleSelection, setScaleSelection] = useState<ScaleBackupSelection>(() =>
    defaultScaleSelectionFor(scales[0]),
  );
  const [scaleNote, setScaleNote] = useState("");
  const [creatingScale, setCreatingScale] = useState(false);

  // Policy saving / scheduled run state
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [runningAutoNow, setRunningAutoNow] = useState(false);

  // Import / verify / delete state
  const [importing, setImporting] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [verifications, setVerifications] = useState<Record<string, BackupVerificationResult>>({});
  const [deleteTarget, setDeleteTarget] = useState<BackupEntry | null>(null);

  // Restore dialog state
  const [restoreTarget, setRestoreTarget] = useState<BackupEntry | null>(null);
  const [restoreDbSelection, setRestoreDbSelection] = useState<DatabaseBackupSelection>({
    ...ALL_DB_SELECTION,
  });
  const [restoreScaleSelection, setRestoreScaleSelection] = useState<ScaleBackupSelection>({
    ...ALL_SCALE_SELECTION,
    network_params: false,
  });
  const [restoreTargetScaleId, setRestoreTargetScaleId] = useState<string>("");
  const [restoreSafetyBackup, setRestoreSafetyBackup] = useState<boolean>(true);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    const firstScale = scales[0];
    if (!selectedScaleId && firstScale) {
      setSelectedScaleId(firstScale.id);
      setScaleSelection(defaultScaleSelectionFor(firstScale));
    }
  }, [scales, selectedScaleId]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [list, info, pol] = await Promise.all([
        transport.listBackups?.() ?? Promise.resolve([]),
        transport.getBackupsDirInfo?.() ?? Promise.resolve(null),
        transport.getBackupPolicy?.() ?? Promise.resolve(null),
      ]);
      setBackups(list);
      setDirInfo(info);
      if (pol) {
        setPolicy(pol);
        setRestoreSafetyBackup(pol.pre_restore_safety_backup);
      }
    } catch (err) {
      onStatus(String(err), "error");
    } finally {
      setLoading(false);
    }
  }, [transport, onStatus]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredBackups = useMemo(() => {
    return backups.filter((entry) => {
      if (filter === "all") return true;
      if (filter === "database") return entry.manifest.kind === "database";
      if (filter === "scale") return entry.manifest.kind === "scale";
      return entry.manifest.trigger === filter;
    });
  }, [backups, filter]);

  const selectedSourceScale = useMemo(
    () => scales.find((s) => s.id === selectedScaleId),
    [scales, selectedScaleId],
  );

  const compatibleRestoreScales = useMemo(() => {
    const family = restoreTarget?.manifest.summary.scale?.scale_family;
    if (!family) return [];
    return scales.filter((s) => s.family === family);
  }, [restoreTarget, scales]);

  const handleOpenRestoreDialog = (entry: BackupEntry) => {
    setRestoreTarget(entry);
    setRestoreSafetyBackup(policy?.pre_restore_safety_backup ?? true);
    if (entry.manifest.kind === "database") {
      const included = entry.manifest.summary.db_selection ?? { ...ALL_DB_SELECTION };
      setRestoreDbSelection({ ...included });
    } else {
      const s = entry.manifest.summary.scale;
      const includedSet = new Set(entry.manifest.summary.included_sections);
      setRestoreScaleSelection({
        plus: includedSet.has("plus") && (s?.plus ?? 0) > 0,
        departments: includedSet.has("departments") && (s?.departments ?? 0) > 0,
        tares: includedSet.has("tares") && (s?.tares ?? 0) > 0,
        tax_rates: includedSet.has("tax_rates") && (s?.tax_rates ?? 0) > 0,
        stored_texts: includedSet.has("stored_texts") && (s?.stored_texts ?? 0) > 0,
        barcode_formats: includedSet.has("barcode_formats") && (s?.barcode_formats ?? 0) > 0,
        label_formats: includedSet.has("label_formats") && (s?.label_formats ?? 0) > 0,
        operators: includedSet.has("operators") && (s?.operators ?? 0) > 0,
        settings_748: Boolean(s?.has_settings_748),
        machine_params: Boolean(s?.has_machine_params),
        network_params: false,
        local_printers: (s?.local_printers ?? 0) > 0,
      });
      const family = s?.scale_family;
      const compat = family ? scales.filter((sc) => sc.family === family) : [];
      const exactMatch = compat.find((sc) => sc.id === s?.scale_id);
      setRestoreTargetScaleId(exactMatch?.id ?? compat[0]?.id ?? "");
    }
  };

  const handleCreateDatabaseBackup = async () => {
    if (!Object.values(dbSelection).some(Boolean)) {
      onStatus(t("backups.list.selectAtLeastOne"), "warning");
      return;
    }
    if (!transport.createDatabaseBackup) return;
    setCreatingDb(true);
    try {
      await transport.createDatabaseBackup(dbSelection, dbNote.trim() || null);
      setDbNote("");
      onStatus(t("backups.createDb.success"), "success");
      await loadAll();
      setSubTab("library");
    } catch (err) {
      onStatus(String(err), "error");
    } finally {
      setCreatingDb(false);
    }
  };

  const handleCreateScaleBackup = async () => {
    if (!selectedScaleId || !transport.createScaleBackup) return;
    if (!Object.values(scaleSelection).some(Boolean)) {
      onStatus(t("backups.list.selectAtLeastOne"), "warning");
      return;
    }
    setCreatingScale(true);
    try {
      const entry = await transport.createScaleBackup(
        selectedScaleId,
        scaleSelection,
        scaleNote.trim() || null,
      );
      setScaleNote("");
      onStatus(
        t("backups.createScale.success", {
          name: entry.manifest.summary.scale?.scale_name ?? selectedSourceScale?.name ?? "",
        }),
        "success",
      );
      await loadAll();
      setSubTab("library");
    } catch (err) {
      onStatus(String(err), "error");
    } finally {
      setCreatingScale(false);
    }
  };

  const handleVerifyBackup = async (backupId: string) => {
    if (!transport.verifyBackup) return;
    setVerifyingId(backupId);
    try {
      const result = await transport.verifyBackup(backupId);
      setVerifications((prev) => ({ ...prev, [backupId]: result }));
      onStatus(
        result.valid
          ? t("backups.list.verifiedOk")
          : `${t("backups.list.verifiedFail")}: ${result.error ?? ""}`,
        result.valid ? "success" : "error",
      );
    } catch (err) {
      onStatus(String(err), "error");
    } finally {
      setVerifyingId(null);
    }
  };

  const handleExportBackup = async (backupId: string) => {
    if (!transport.exportBackup) return;
    try {
      const payload = await transport.exportBackup(backupId);
      const bytes = base64ToUint8Array(payload.base64_data);
      triggerBlobDownload(bytes, payload.file_name, "application/octet-stream");
      onStatus(t("backups.list.exported", { file: payload.file_name }), "success");
    } catch (err) {
      onStatus(String(err), "error");
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !transport.importBackup) return;
    setImporting(true);
    try {
      const buffer = await file.arrayBuffer();
      const base64 = arrayBufferToBase64(buffer);
      const imported = await transport.importBackup(file.name, base64);
      onStatus(t("backups.list.imported", { file: imported.file_name }), "success");
      await loadAll();
      setSubTab("library");
    } catch (err) {
      onStatus(String(err), "error");
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !transport.deleteBackup) return;
    try {
      await transport.deleteBackup(deleteTarget.manifest.id);
      setDeleteTarget(null);
      onStatus(t("backups.list.deleted"), "info");
      await loadAll();
    } catch (err) {
      onStatus(String(err), "error");
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;
    setRestoring(true);
    try {
      if (restoreTarget.manifest.kind === "database") {
        if (!Object.values(restoreDbSelection).some(Boolean)) {
          onStatus(t("backups.list.selectAtLeastOne"), "warning");
          return;
        }
        const res = await transport.restoreDatabaseBackup?.(
          restoreTarget.manifest.id,
          restoreDbSelection,
          restoreSafetyBackup,
        );
        setRestoreTarget(null);
        await loadAll();
        if (res?.restart_required) {
          onStatus(t("backups.restoreDialog.dbStagedSuccess"), "warning");
        } else {
          onStatus(
            t("backups.restoreDialog.dbLiveSuccess", { rows: res?.restored_rows ?? 0 }),
            "success",
          );
          await onDatabaseRestored?.();
        }
      } else {
        if (!restoreTargetScaleId) return;
        if (!Object.values(restoreScaleSelection).some(Boolean)) {
          onStatus(t("backups.list.selectAtLeastOne"), "warning");
          return;
        }
        const res = await transport.restoreScaleBackup?.(
          restoreTarget.manifest.id,
          restoreTargetScaleId,
          restoreScaleSelection,
          restoreSafetyBackup,
        );
        setRestoreTarget(null);
        await loadAll();
        if (res) {
          onStatus(
            t("backups.restoreDialog.scaleSuccess", {
              name: res.target_scale_name,
              ok: res.total_succeeded,
              failed: res.total_failed,
            }),
            res.total_failed > 0 ? "warning" : "success",
          );
        }
      }
    } catch (err) {
      onStatus(String(err), "error");
    } finally {
      setRestoring(false);
    }
  };

  const handleSavePolicy = async () => {
    if (!policy || !transport.saveBackupPolicy) return;
    setSavingPolicy(true);
    try {
      const saved = await transport.saveBackupPolicy(policy);
      setPolicy(saved);
      onStatus(t("backups.policy.saved"), "success");
    } catch (err) {
      onStatus(String(err), "error");
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleRunAutoBackupNow = async () => {
    if (!transport.runScheduledBackupCheck) return;
    setRunningAutoNow(true);
    try {
      await transport.runScheduledBackupCheck(true);
      onStatus(t("backups.policy.runNowDone"), "success");
      await loadAll();
    } catch (err) {
      onStatus(String(err), "error");
    } finally {
      setRunningAutoNow(false);
    }
  };

  const isRestoreDbFullStaged = useMemo(() => {
    if (restoreTarget?.manifest.kind !== "database") return false;
    const backupSelection = restoreTarget.manifest.summary.db_selection;
    const backupIsFull = !backupSelection || Object.values(backupSelection).every(Boolean);
    const selectedIsFull = Object.values(restoreDbSelection).every(Boolean);
    return backupIsFull && selectedIsFull;
  }, [restoreTarget, restoreDbSelection]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{t("backups.title")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("backups.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".osbak,.db,.sqlite,.sqlite3"
            className="hidden"
            onChange={(e) => void handleImportFile(e)}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" />
            {importing ? t("backups.importing") : t("backups.importFile")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void transport.openBackupsDir?.()}
            title={dirInfo?.path}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            {t("backups.openFolder")}
          </Button>
          <Button size="sm" variant="outline" disabled={loading} onClick={() => void loadAll()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            {t("backups.refresh")}
          </Button>
        </div>
      </div>

      {/* Pending Full Restore Banner */}
      {dirInfo?.pending_restore && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="font-semibold text-amber-800 dark:text-amber-300">
                {t("backups.pendingRestoreBanner.title")}
              </p>
              <p className="text-xs text-amber-700/90 dark:text-amber-300/80">
                {t("backups.pendingRestoreBanner.description")}
              </p>
            </div>
          </div>
          <Button size="sm" variant="default" onClick={() => void transport.restartApp?.()}>
            <RotateCcw className="h-3.5 w-3.5" />
            {t("backups.pendingRestoreBanner.restartNow")}
          </Button>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-border pb-2">
        <Button
          size="sm"
          variant={subTab === "library" ? "default" : "ghost"}
          onClick={() => setSubTab("library")}
        >
          <Archive className="h-3.5 w-3.5" />
          {t("backups.tabs.library")} ({backups.length})
        </Button>
        <Button
          size="sm"
          variant={subTab === "create" ? "default" : "ghost"}
          onClick={() => setSubTab("create")}
        >
          <HardDrive className="h-3.5 w-3.5" />
          {t("backups.tabs.create")}
        </Button>
        <Button
          size="sm"
          variant={subTab === "policy" ? "default" : "ghost"}
          onClick={() => setSubTab("policy")}
        >
          <Clock className="h-3.5 w-3.5" />
          {t("backups.tabs.policy")}
        </Button>
      </div>

      {/* TAB 1: Backups Library */}
      {subTab === "library" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", t("backups.filters.all")],
                ["database", t("backups.filters.database")],
                ["scale", t("backups.filters.scale")],
                ["manual", t("backups.filters.manual")],
                ["auto", t("backups.filters.auto")],
                ["pre_restore", t("backups.filters.preRestore")],
              ] as Array<[LibraryFilter, string]>
            ).map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={filter === key ? "secondary" : "ghost"}
                onClick={() => setFilter(key)}
              >
                {label}
              </Button>
            ))}
          </div>

          {filteredBackups.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
              {t("backups.list.empty")}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredBackups.map((entry) => {
                const { manifest } = entry;
                const verification = verifications[manifest.id];
                const dbCounts = manifest.summary.db_counts;
                const scaleSummary = manifest.summary.scale;

                return (
                  <div
                    key={manifest.id}
                    className="rounded-lg border border-border bg-card p-4 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {manifest.kind === "database" ? (
                            <Database className="h-4 w-4 text-primary" />
                          ) : (
                            <ScaleIcon className="h-4 w-4 text-primary" />
                          )}
                          <span className="truncate font-mono text-xs font-semibold">
                            {entry.file_name}
                          </span>
                          <Badge variant={manifest.kind === "database" ? "default" : "success"}>
                            {t(`backups.kind.${manifest.kind}`)}
                          </Badge>
                          <Badge
                            variant={
                              manifest.trigger === "pre_restore"
                                ? "warning"
                                : manifest.trigger === "auto"
                                  ? "default"
                                  : "success"
                            }
                          >
                            {t(`backups.trigger.${manifest.trigger}`)}
                          </Badge>
                          {verification && (
                            <Badge variant={verification.valid ? "success" : "danger"}>
                              <CheckCircle2 className="mr-1 h-3 w-3" />
                              {verification.valid
                                ? t("backups.list.verifiedOk")
                                : t("backups.list.verifiedFail")}
                            </Badge>
                          )}
                        </div>

                        {manifest.note && (
                          <p className="text-sm text-foreground">{manifest.note}</p>
                        )}

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>{formatTimestamp(manifest.created_at)}</span>
                          <span>•</span>
                          <span>{formatBytes(entry.file_size_bytes)}</span>
                          <span>•</span>
                          <span>v{manifest.app_version}</span>
                          {manifest.schema_version != null && (
                            <>
                              <span>•</span>
                              <span>
                                {t("backups.list.schemaVersion", {
                                  version: manifest.schema_version,
                                })}
                              </span>
                            </>
                          )}
                          <span>•</span>
                          <span className="font-mono">
                            SHA-256: {manifest.payload_sha256.slice(0, 12)}…
                          </span>
                        </div>

                        {dbCounts && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
                            <span className="rounded bg-muted px-2 py-0.5">
                              {dbCounts.plus} PLUs
                            </span>
                            <span className="rounded bg-muted px-2 py-0.5">
                              {dbCounts.scales} {t("nav.scales")}
                            </span>
                            <span className="rounded bg-muted px-2 py-0.5">
                              {dbCounts.branches} {t("scales.columns.branch")}
                            </span>
                            <span className="rounded bg-muted px-2 py-0.5">
                              {dbCounts.operators} {t("nav.operators")}
                            </span>
                            <span className="rounded bg-muted px-2 py-0.5">
                              {dbCounts.label_formats} {t("nav.labels")}
                            </span>
                            <span className="rounded bg-muted px-2 py-0.5">
                              {dbCounts.barcode_formats} {t("nav.barcodes")}
                            </span>
                          </div>
                        )}

                        {scaleSummary && (
                          <div className="space-y-1 pt-1">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span className="rounded bg-primary/10 px-2 py-0.5 font-medium text-foreground">
                                {scaleSummary.scale_name} ({scaleSummary.scale_ip})
                              </span>
                              <span className="rounded bg-muted px-2 py-0.5">
                                {scaleSummary.plus} PLUs
                              </span>
                              <span className="rounded bg-muted px-2 py-0.5">
                                {scaleSummary.departments} {t("backups.scaleSections.departments")}
                              </span>
                              <span className="rounded bg-muted px-2 py-0.5">
                                {scaleSummary.label_formats} {t("nav.labels")}
                              </span>
                              <span className="rounded bg-muted px-2 py-0.5">
                                {scaleSummary.barcode_formats} {t("nav.barcodes")}
                              </span>
                              <span className="rounded bg-muted px-2 py-0.5">
                                {scaleSummary.operators} {t("nav.operators")}
                              </span>
                              {scaleSummary.has_settings_748 && (
                                <span className="rounded bg-muted px-2 py-0.5">#748</span>
                              )}
                              {scaleSummary.has_machine_params && (
                                <span className="rounded bg-muted px-2 py-0.5">
                                  {t("backups.scaleSections.machine_params")}
                                </span>
                              )}
                              {scaleSummary.has_network_params && (
                                <span className="rounded bg-muted px-2 py-0.5">
                                  {t("backups.scaleSections.network_params")}
                                </span>
                              )}
                            </div>
                            {scaleSummary.unsupported_sections.length > 0 && (
                              <p className="text-[11px] text-muted-foreground">
                                {t("backups.list.unsupportedSections", {
                                  sections: scaleSummary.unsupported_sections.join(", "),
                                })}
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="default"
                          onClick={() => handleOpenRestoreDialog(entry)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {t("backups.list.restore")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={verifyingId === manifest.id}
                          onClick={() => void handleVerifyBackup(manifest.id)}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {verifyingId === manifest.id
                            ? t("backups.list.verifying")
                            : t("backups.list.verify")}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleExportBackup(manifest.id)}
                        >
                          <Download className="h-3.5 w-3.5" />
                          {t("backups.list.export")}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setDeleteTarget(entry)}
                          title={t("backups.list.delete")}
                          aria-label={t("backups.list.delete")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Create Backup (Database + Physical Scale) */}
      {subTab === "create" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Local Database Backup Card */}
          <div className="flex flex-col justify-between rounded-xl border border-border bg-card p-5 shadow-2xs">
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Database className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold">{t("backups.createDb.title")}</h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t("backups.createDb.description")}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("backups.dbSections.title")}
                  </span>
                  <button
                    type="button"
                    className="text-xs font-medium text-primary hover:underline"
                    onClick={() => setDbSelection({ ...ALL_DB_SELECTION })}
                  >
                    {t("backups.createDb.selectAll")}
                  </button>
                </div>
                <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
                  {DB_SECTION_KEYS.map((key) => (
                    <label key={key} className="flex cursor-pointer items-start gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4 rounded border-border accent-primary"
                        checked={dbSelection[key]}
                        onChange={(e) =>
                          setDbSelection((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                      />
                      <span className="leading-tight">
                        <span className="block font-medium">{t(`backups.dbSections.${key}`)}</span>
                        <span className="text-xs text-muted-foreground">
                          {t(`backups.dbSections.${key}Desc`)}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="backup-db-note"
                  className="text-xs font-medium text-muted-foreground"
                >
                  {t("backups.createDb.noteLabel")}
                </label>
                <input
                  id="backup-db-note"
                  type="text"
                  className={INPUT_CLASS}
                  placeholder={t("backups.createDb.notePlaceholder")}
                  value={dbNote}
                  onChange={(e) => setDbNote(e.target.value)}
                />
              </div>
            </div>

            <div className="mt-5 pt-2">
              <Button
                className="w-full"
                disabled={creatingDb}
                onClick={() => void handleCreateDatabaseBackup()}
              >
                <Database className="h-4 w-4" />
                {creatingDb ? t("backups.createDb.creating") : t("backups.createDb.button")}
              </Button>
            </div>
          </div>

          {/* Physical Scale Backup Card */}
          <div className="flex flex-col justify-between rounded-xl border border-border bg-card p-5 shadow-2xs">
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <ScaleIcon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold">{t("backups.createScale.title")}</h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t("backups.createScale.description")}
                  </p>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="backup-source-scale"
                  className="text-xs font-medium text-muted-foreground"
                >
                  {t("backups.createScale.scaleLabel")}
                </label>
                {scales.length === 0 ? (
                  <p className="rounded-md border border-dashed border-border p-2.5 text-xs text-muted-foreground">
                    {t("backups.createScale.noScales")}
                  </p>
                ) : (
                  <select
                    id="backup-source-scale"
                    className={INPUT_CLASS}
                    value={selectedScaleId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedScaleId(nextId);
                      setScaleSelection(
                        defaultScaleSelectionFor(scales.find((s) => s.id === nextId)),
                      );
                    }}
                  >
                    {scales.map((scale) => (
                      <option key={scale.id} value={scale.id}>
                        {scale.name} ({scale.ip_address}) —{" "}
                        {scale.family === "avery_berkel_xs" ? "XS / M-Series" : "XTi / XTRA"}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("backups.scaleSections.title")}
                  </span>
                  <button
                    type="button"
                    className="text-xs font-medium text-primary hover:underline"
                    onClick={() => setScaleSelection(defaultScaleSelectionFor(selectedSourceScale))}
                  >
                    {t("backups.createScale.selectAll")}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-background/60 p-3">
                  {SCALE_SECTION_KEYS.map((key) => {
                    const unsupportedForFamily =
                      (key === "settings_748" &&
                        selectedSourceScale?.family === "avery_berkel_xti") ||
                      (key === "local_printers" &&
                        selectedSourceScale?.family === "avery_berkel_xs");
                    return (
                      <label
                        key={key}
                        className={`flex cursor-pointer items-center gap-2 text-xs ${
                          unsupportedForFamily ? "opacity-45" : ""
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 rounded border-border accent-primary"
                          checked={scaleSelection[key]}
                          disabled={unsupportedForFamily}
                          onChange={(e) =>
                            setScaleSelection((prev) => ({ ...prev, [key]: e.target.checked }))
                          }
                        />
                        <span>{t(`backups.scaleSections.${key}`)}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="backup-scale-note"
                  className="text-xs font-medium text-muted-foreground"
                >
                  {t("backups.createScale.noteLabel")}
                </label>
                <input
                  id="backup-scale-note"
                  type="text"
                  className={INPUT_CLASS}
                  placeholder={t("backups.createScale.notePlaceholder")}
                  value={scaleNote}
                  onChange={(e) => setScaleNote(e.target.value)}
                />
              </div>
            </div>

            <div className="mt-5 pt-2">
              <Button
                className="w-full"
                disabled={creatingScale || scales.length === 0 || !selectedScaleId}
                onClick={() => void handleCreateScaleBackup()}
              >
                <ScaleIcon className="h-4 w-4" />
                {creatingScale
                  ? t("backups.createScale.creating")
                  : t("backups.createScale.button")}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Automatic Backup Policy */}
      {subTab === "policy" && policy && (
        <div className="max-w-2xl space-y-5 rounded-xl border border-border bg-card p-5 shadow-2xs">
          <div>
            <h3 className="text-base font-semibold">{t("backups.policy.title")}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("backups.policy.description")}
            </p>
          </div>

          <div className="space-y-4">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-border accent-primary"
                checked={policy.auto_backup_enabled}
                onChange={(e) =>
                  setPolicy((prev) =>
                    prev ? { ...prev, auto_backup_enabled: e.target.checked } : prev,
                  )
                }
              />
              {t("backups.policy.enabled")}
            </label>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1">
                <label
                  htmlFor="backup-policy-interval"
                  className="text-xs font-medium text-muted-foreground"
                >
                  {t("backups.policy.intervalLabel")}
                </label>
                <select
                  id="backup-policy-interval"
                  className={INPUT_CLASS}
                  value={policy.interval_hours}
                  onChange={(e) =>
                    setPolicy((prev) =>
                      prev ? { ...prev, interval_hours: Number(e.target.value) } : prev,
                    )
                  }
                >
                  {[6, 12, 24, 72, 168].map((hours) => (
                    <option key={hours} value={hours}>
                      {t(`backups.policy.intervals.${hours}`)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="backup-policy-max-auto"
                  className="text-xs font-medium text-muted-foreground"
                >
                  {t("backups.policy.maxAutoLabel")}
                </label>
                <input
                  id="backup-policy-max-auto"
                  type="number"
                  min={1}
                  max={100}
                  className={INPUT_CLASS}
                  value={policy.max_auto_backups}
                  onChange={(e) =>
                    setPolicy((prev) =>
                      prev ? { ...prev, max_auto_backups: Number(e.target.value) || 1 } : prev,
                    )
                  }
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="backup-policy-max-pre-restore"
                  className="text-xs font-medium text-muted-foreground"
                >
                  {t("backups.policy.maxPreRestoreLabel")}
                </label>
                <input
                  id="backup-policy-max-pre-restore"
                  type="number"
                  min={1}
                  max={50}
                  className={INPUT_CLASS}
                  value={policy.max_pre_restore_backups}
                  onChange={(e) =>
                    setPolicy((prev) =>
                      prev
                        ? { ...prev, max_pre_restore_backups: Number(e.target.value) || 1 }
                        : prev,
                    )
                  }
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-border accent-primary"
                  checked={policy.pre_restore_safety_backup}
                  onChange={(e) =>
                    setPolicy((prev) =>
                      prev ? { ...prev, pre_restore_safety_backup: e.target.checked } : prev,
                    )
                  }
                />
                {t("backups.policy.preRestoreSafety")}
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-border accent-primary"
                  checked={policy.backup_on_startup_if_due}
                  onChange={(e) =>
                    setPolicy((prev) =>
                      prev ? { ...prev, backup_on_startup_if_due: e.target.checked } : prev,
                    )
                  }
                />
                {t("backups.policy.onStartup")}
              </label>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t("backups.policy.defaultSectionsLabel")}
              </span>
              <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-background/60 p-3 sm:grid-cols-2">
                {DB_SECTION_KEYS.map((key) => (
                  <label key={key} className="flex cursor-pointer items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 rounded border-border accent-primary"
                      checked={policy.default_db_selection[key]}
                      onChange={(e) =>
                        setPolicy((prev) =>
                          prev
                            ? {
                                ...prev,
                                default_db_selection: {
                                  ...prev.default_db_selection,
                                  [key]: e.target.checked,
                                },
                              }
                            : prev,
                        )
                      }
                    />
                    <span>{t(`backups.dbSections.${key}`)}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="text-xs text-muted-foreground">
              <span className="font-medium">{t("backups.policy.lastAutoLabel")}: </span>
              {policy.last_auto_backup_at
                ? formatTimestamp(policy.last_auto_backup_at)
                : t("backups.policy.never")}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Button disabled={savingPolicy} onClick={() => void handleSavePolicy()}>
              {savingPolicy ? t("backups.policy.saving") : t("backups.policy.save")}
            </Button>
            <Button
              variant="outline"
              disabled={runningAutoNow}
              onClick={() => void handleRunAutoBackupNow()}
            >
              <Play className="h-3.5 w-3.5" />
              {runningAutoNow ? t("backups.policy.runningNow") : t("backups.policy.runNow")}
            </Button>
          </div>
        </div>
      )}

      {/* Restore Dialog */}
      <Dialog
        open={Boolean(restoreTarget)}
        onClose={() => !restoring && setRestoreTarget(null)}
        title={
          restoreTarget?.manifest.kind === "database"
            ? t("backups.restoreDialog.dbTitle")
            : t("backups.restoreDialog.scaleTitle")
        }
        description={restoreTarget?.file_name}
        size="md"
        footer={
          <>
            <Button variant="outline" disabled={restoring} onClick={() => setRestoreTarget(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="default"
              disabled={
                restoring || (restoreTarget?.manifest.kind === "scale" && !restoreTargetScaleId)
              }
              onClick={() => void handleConfirmRestore()}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {restoring
                ? t("backups.restoreDialog.restoring")
                : t("backups.restoreDialog.confirmButton")}
            </Button>
          </>
        }
      >
        {restoreTarget?.manifest.kind === "database" && (
          <div className="space-y-4">
            <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
              {DB_SECTION_KEYS.map((key) => {
                const availableInBackup =
                  restoreTarget.manifest.summary.db_selection?.[key] ?? true;
                return (
                  <label
                    key={key}
                    className={`flex cursor-pointer items-start gap-2.5 text-sm ${
                      !availableInBackup ? "opacity-45" : ""
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 rounded border-border accent-primary"
                      checked={restoreDbSelection[key]}
                      disabled={!availableInBackup}
                      onChange={(e) =>
                        setRestoreDbSelection((prev) => ({
                          ...prev,
                          [key]: e.target.checked,
                        }))
                      }
                    />
                    <span className="leading-tight">
                      <span className="block font-medium">{t(`backups.dbSections.${key}`)}</span>
                      <span className="text-xs text-muted-foreground">
                        {t(`backups.dbSections.${key}Desc`)}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              {isRestoreDbFullStaged
                ? t("backups.restoreDialog.dbFullNotice")
                : t("backups.restoreDialog.dbSelectiveNotice")}
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-border accent-primary"
                checked={restoreSafetyBackup}
                onChange={(e) => setRestoreSafetyBackup(e.target.checked)}
              />
              {t("backups.restoreDialog.safetyBackupLabel")}
            </label>
          </div>
        )}

        {restoreTarget?.manifest.kind === "scale" && (
          <div className="space-y-4">
            <div className="space-y-1">
              <label
                htmlFor="backup-restore-target-scale"
                className="text-xs font-medium text-muted-foreground"
              >
                {t("backups.restoreDialog.targetScaleLabel")}
              </label>
              {compatibleRestoreScales.length === 0 ? (
                <p className="rounded-md border border-dashed border-border p-2.5 text-xs text-destructive">
                  {t("backups.restoreDialog.noCompatibleScales", {
                    family: restoreTarget.manifest.summary.scale?.scale_family ?? "",
                  })}
                </p>
              ) : (
                <select
                  id="backup-restore-target-scale"
                  className={INPUT_CLASS}
                  value={restoreTargetScaleId}
                  onChange={(e) => setRestoreTargetScaleId(e.target.value)}
                >
                  {compatibleRestoreScales.map((scale) => (
                    <option key={scale.id} value={scale.id}>
                      {scale.name} ({scale.ip_address})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-background/60 p-3">
              {SCALE_SECTION_KEYS.map((key) => {
                const included = restoreTarget.manifest.summary.included_sections.includes(key);
                return (
                  <label
                    key={key}
                    className={`flex cursor-pointer items-center gap-2 text-xs ${
                      !included ? "opacity-45" : ""
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 rounded border-border accent-primary"
                      checked={restoreScaleSelection[key]}
                      disabled={!included}
                      onChange={(e) =>
                        setRestoreScaleSelection((prev) => ({
                          ...prev,
                          [key]: e.target.checked,
                        }))
                      }
                    />
                    <span>{t(`backups.scaleSections.${key}`)}</span>
                  </label>
                );
              })}
            </div>

            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300">
              {t("backups.restoreDialog.networkWarning")}
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-border accent-primary"
                checked={restoreSafetyBackup}
                onChange={(e) => setRestoreSafetyBackup(e.target.checked)}
              />
              {t("backups.restoreDialog.safetyBackupLabel")}
            </label>
          </div>
        )}
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={t("backups.list.deleteTitle")}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void handleConfirmDelete()}>
              {t("backups.list.delete")}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {t("backups.list.deleteConfirm", { file: deleteTarget?.file_name ?? "" })}
        </p>
      </Dialog>
    </div>
  );
}
