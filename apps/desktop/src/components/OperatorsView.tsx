import type {
  Branch,
  BranchOperator,
  OperatorImportResult,
  OperatorSyncReport,
  Scale,
} from "@openscale/client";
import { Badge, Button } from "@openscale/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import {
  Building2,
  Check,
  Copy,
  Download,
  RotateCcw,
  Save,
  Search,
  Send,
  Trash2,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

const DEFAULT_STORE_ID = "01900000-0000-7000-8000-000000000001";
const MAX_OPERATORS = 99;
const MAX_SCALE_PAYROLL_LEN = 16;
const MAX_SCALE_PIN_LEN = 7;
const SECURITY_LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

interface OperatorsViewProps {
  branches: Branch[];
  scales: Scale[];
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
}

interface OperatorDraftFields {
  payroll_number: string;
  name: string;
  pin: string;
  security_level: number;
  training_mode: boolean;
  logged_on: boolean;
}

interface DraftRow extends OperatorDraftFields {
  operator_id: number;
  existing?: BranchOperator;
}

type FilterMode = "all" | "configured" | "dirty";

const INPUT_CLASS =
  "w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground transition-colors placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

const SELECT_COMPACT_CLASS =
  "w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

function isRowConfigured(row: OperatorDraftFields): boolean {
  return (
    row.payroll_number.trim() !== "" ||
    row.name.trim() !== "" ||
    row.pin.trim() !== "" ||
    row.security_level !== 0 ||
    row.training_mode ||
    !row.logged_on
  );
}

function isRowDirty(row: DraftRow): boolean {
  const origPayroll = row.existing?.payroll_number ?? "";
  const origName = row.existing?.name ?? "";
  const origPin = row.existing?.pin ?? "";
  const origSecurity = row.existing?.security_level ?? 0;
  const origTraining = row.existing?.training_mode ?? false;
  const origLoggedOn = row.existing?.logged_on ?? true;
  return (
    row.payroll_number.trim() !== origPayroll ||
    row.name.trim() !== origName ||
    row.pin.trim() !== origPin ||
    row.security_level !== origSecurity ||
    row.training_mode !== origTraining ||
    row.logged_on !== origLoggedOn
  );
}

export function OperatorsView({ branches, scales, onSuccess, onError }: OperatorsViewProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [selectedBranchId, setSelectedBranchId] = useState<string>(branches[0]?.id ?? "");
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [drafts, setDrafts] = useState<Record<number, OperatorDraftFields>>({});
  const [importScaleId, setImportScaleId] = useState<string>("");
  const [syncTargetScaleId, setSyncTargetScaleId] = useState<string>("all_branch");
  const [onlyConfiguredSync, setOnlyConfiguredSync] = useState<boolean>(false);
  const [copySourceBranchId, setCopySourceBranchId] = useState<string>("");
  const [lastSyncReport, setLastSyncReport] = useState<OperatorSyncReport | null>(null);

  useEffect(() => {
    const firstBranchId = branches[0]?.id ?? "";
    if (!selectedBranchId && firstBranchId) {
      setSelectedBranchId(firstBranchId);
    } else if (selectedBranchId && !branches.some((b) => b.id === selectedBranchId)) {
      setSelectedBranchId(firstBranchId);
    }
  }, [branches, selectedBranchId]);

  const branchScalesXs = useMemo(
    () => scales.filter((s) => s.branch_id === selectedBranchId && s.family === "avery_berkel_xs"),
    [scales, selectedBranchId],
  );

  const allXsScales = useMemo(() => scales.filter((s) => s.family === "avery_berkel_xs"), [scales]);

  const otherBranches = useMemo(
    () => branches.filter((b) => b.id !== selectedBranchId),
    [branches, selectedBranchId],
  );

  useEffect(() => {
    const firstBranchScaleId = branchScalesXs[0]?.id ?? "";
    const firstAnyScaleId = allXsScales[0]?.id ?? "";
    if (firstBranchScaleId) {
      setImportScaleId((prev) =>
        branchScalesXs.some((s) => s.id === prev) ? prev : firstBranchScaleId,
      );
    } else if (firstAnyScaleId) {
      setImportScaleId((prev) => (allXsScales.some((s) => s.id === prev) ? prev : firstAnyScaleId));
    } else {
      setImportScaleId("");
    }
  }, [branchScalesXs, allXsScales]);

  useEffect(() => {
    if (selectedBranchId) {
      setSyncTargetScaleId("all_branch");
      setLastSyncReport(null);
      setDrafts({});
    }
  }, [selectedBranchId]);

  useEffect(() => {
    const firstOtherBranchId = otherBranches[0]?.id ?? "";
    if (firstOtherBranchId) {
      setCopySourceBranchId((prev) =>
        otherBranches.some((b) => b.id === prev) ? prev : firstOtherBranchId,
      );
    } else {
      setCopySourceBranchId("");
    }
  }, [otherBranches]);

  const operatorsQuery = useQuery({
    queryKey: ["branch_operators", selectedBranchId],
    enabled: Boolean(selectedBranchId),
    queryFn: () =>
      invoke<BranchOperator[]>("list_branch_operators", { branchId: selectedBranchId }),
  });

  const savedBySlot = useMemo(() => {
    const map = new Map<number, BranchOperator>();
    for (const op of operatorsQuery.data ?? []) {
      map.set(op.operator_id, op);
    }
    return map;
  }, [operatorsQuery.data]);

  const rows: DraftRow[] = useMemo(() => {
    const result: DraftRow[] = [];
    for (let id = 1; id <= MAX_OPERATORS; id++) {
      const existing = savedBySlot.get(id);
      const draft = drafts[id];
      result.push({
        operator_id: id,
        payroll_number: draft ? draft.payroll_number : (existing?.payroll_number ?? ""),
        name: draft ? draft.name : (existing?.name ?? ""),
        pin: draft ? draft.pin : (existing?.pin ?? ""),
        security_level: draft ? draft.security_level : (existing?.security_level ?? 0),
        training_mode: draft ? draft.training_mode : (existing?.training_mode ?? false),
        logged_on: draft ? draft.logged_on : (existing?.logged_on ?? true),
        existing,
      });
    }
    return result;
  }, [savedBySlot, drafts]);

  const dirtyRows = useMemo(() => rows.filter(isRowDirty), [rows]);

  const configuredCount = useMemo(() => rows.filter(isRowConfigured).length, [rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      const configured = isRowConfigured(row);
      const dirty = isRowDirty(row);
      if (filterMode === "configured" && !configured) {
        return false;
      }
      if (filterMode === "dirty" && !dirty) {
        return false;
      }
      if (!q) {
        return true;
      }
      const modeLabel = (
        row.training_mode ? t("operators.table.modeTraining") : t("operators.table.modeNormal")
      ).toLowerCase();
      const sessionLabel = (
        row.logged_on ? t("operators.table.sessionOn") : t("operators.table.sessionOff")
      ).toLowerCase();
      return (
        String(row.operator_id).includes(q) ||
        row.payroll_number.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        row.pin.toLowerCase().includes(q) ||
        modeLabel.includes(q) ||
        sessionLabel.includes(q)
      );
    });
  }, [rows, search, filterMode, t]);

  const updateDraft = (operatorId: number, patch: Partial<OperatorDraftFields>) => {
    const existing = savedBySlot.get(operatorId);
    setDrafts((prev) => {
      const current: OperatorDraftFields = prev[operatorId] ?? {
        payroll_number: existing?.payroll_number ?? "",
        name: existing?.name ?? "",
        pin: existing?.pin ?? "",
        security_level: existing?.security_level ?? 0,
        training_mode: existing?.training_mode ?? false,
        logged_on: existing?.logged_on ?? true,
      };
      return {
        ...prev,
        [operatorId]: { ...current, ...patch },
      };
    });
  };

  const saveAllMutation = useMutation({
    mutationFn: async (rowsToSave: DraftRow[]) => {
      if (!selectedBranchId || rowsToSave.length === 0) {
        return 0;
      }
      const now = new Date().toISOString();
      const toUpsert: BranchOperator[] = [];
      const toDelete: number[] = [];

      for (const row of rowsToSave) {
        const payroll = row.payroll_number.trim().slice(0, MAX_SCALE_PAYROLL_LEN);
        const name = row.name.trim();
        const pin = row.pin.replace(/\D/g, "").slice(0, MAX_SCALE_PIN_LEN);
        const securityLevel = Math.max(0, Math.min(9, Math.trunc(row.security_level)));
        const isEmpty = !isRowConfigured({
          payroll_number: payroll,
          name,
          pin,
          security_level: securityLevel,
          training_mode: row.training_mode,
          logged_on: row.logged_on,
        });
        if (isEmpty) {
          if (row.existing) {
            toDelete.push(row.operator_id);
          }
        } else {
          toUpsert.push({
            id: row.existing?.id ?? crypto.randomUUID(),
            branch_id: selectedBranchId,
            operator_id: row.operator_id,
            payroll_number: payroll,
            name,
            pin,
            security_level: securityLevel,
            training_mode: row.training_mode,
            logged_on: row.logged_on,
            meta: row.existing
              ? {
                  ...row.existing.meta,
                  sync_version: row.existing.meta.sync_version + 1,
                  updated_at: now,
                }
              : {
                  store_id: DEFAULT_STORE_ID,
                  sync_version: 1,
                  updated_at: now,
                  deleted_at: null,
                },
          });
        }
      }

      if (toUpsert.length > 0) {
        await invoke<number>("upsert_branch_operators_batch", {
          branchId: selectedBranchId,
          operators: toUpsert,
        });
      }
      for (const opId of toDelete) {
        await invoke<boolean>("delete_branch_operator", {
          branchId: selectedBranchId,
          operatorId: opId,
        });
      }
      return toUpsert.length + toDelete.length;
    },
    onSuccess: (count) => {
      setDrafts({});
      void queryClient.invalidateQueries({ queryKey: ["branch_operators", selectedBranchId] });
      onSuccess(t("operators.messages.saved", { count }));
    },
    onError: (err) => onError(String(err)),
  });

  const importMutation = useMutation({
    mutationFn: async () => {
      if (!importScaleId || !selectedBranchId) {
        throw new Error(t("operators.messages.selectScaleAndBranch"));
      }
      return invoke<OperatorImportResult>("import_operators_from_scale", {
        scaleId: importScaleId,
        branchId: selectedBranchId,
      });
    },
    onSuccess: (res) => {
      setDrafts({});
      void queryClient.invalidateQueries({ queryKey: ["branch_operators", selectedBranchId] });
      onSuccess(
        t("operators.messages.imported", {
          imported: res.imported,
          total: res.total_read,
          skipped: res.skipped_default,
        }),
      );
    },
    onError: (err) => onError(String(err)),
  });

  const copyMutation = useMutation({
    mutationFn: async () => {
      if (!copySourceBranchId || !selectedBranchId) {
        throw new Error(t("operators.messages.selectSourceBranch"));
      }
      return invoke<number>("copy_branch_operators", {
        fromBranchId: copySourceBranchId,
        toBranchId: selectedBranchId,
      });
    },
    onSuccess: (count) => {
      setDrafts({});
      void queryClient.invalidateQueries({ queryKey: ["branch_operators", selectedBranchId] });
      onSuccess(t("operators.messages.copied", { count }));
    },
    onError: (err) => onError(String(err)),
  });

  const syncMutation = useMutation({
    mutationFn: async () => {
      if (!selectedBranchId) {
        throw new Error(t("operators.messages.selectBranch"));
      }
      if (dirtyRows.length > 0) {
        await saveAllMutation.mutateAsync(dirtyRows);
      }
      const scaleIds = syncTargetScaleId === "all_branch" ? null : [syncTargetScaleId];
      return invoke<OperatorSyncReport>("sync_branch_operators", {
        branchId: selectedBranchId,
        scaleIds,
        operatorIds: null,
        onlyConfigured: onlyConfiguredSync,
      });
    },
    onSuccess: (report) => {
      setLastSyncReport(report);
      if (report.scale_results.length === 0) {
        onError(t("operators.messages.noXsScales"));
        return;
      }
      const totalUpdated = report.scale_results.reduce((acc, r) => acc + r.updated, 0);
      const totalFailed = report.scale_results.reduce((acc, r) => acc + r.failed, 0);
      if (totalFailed === 0) {
        onSuccess(
          t("operators.messages.syncSuccess", {
            scales: report.scale_results.length,
            updated: totalUpdated,
          }),
        );
      } else {
        onError(
          t("operators.messages.syncPartialError", {
            updated: totalUpdated,
            failed: totalFailed,
          }),
        );
      }
    },
    onError: (err) => onError(String(err)),
  });

  const selectedBranch = branches.find((b) => b.id === selectedBranchId);

  return (
    <div className="space-y-4">
      {/* Header card: Branch selector + stats */}
      <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" />
              <span className="text-sm font-medium">{t("operators.branchLabel")}</span>
              <select
                aria-label={t("operators.branchLabel")}
                value={selectedBranchId}
                onChange={(ev) => setSelectedBranchId(ev.target.value)}
                className="rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name} ({branch.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default" className="gap-1">
                <Users className="h-3 w-3" />
                {t("operators.configuredBadge", {
                  configured: configuredCount,
                  max: MAX_OPERATORS,
                })}
              </Badge>
              <Badge variant={branchScalesXs.length > 0 ? "success" : "default"}>
                {t("operators.xsScalesBadge", { count: branchScalesXs.length })}
              </Badge>
              {dirtyRows.length > 0 && (
                <Badge variant="warning">
                  {t("operators.unsavedBadge", { count: dirtyRows.length })}
                </Badge>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {dirtyRows.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDrafts({})}
                disabled={saveAllMutation.isPending}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t("operators.discard")}
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => saveAllMutation.mutate(dirtyRows)}
              disabled={dirtyRows.length === 0 || saveAllMutation.isPending}
            >
              <Save className="h-3.5 w-3.5" />
              {saveAllMutation.isPending ? t("operators.saving") : t("operators.saveChanges")}
            </Button>
          </div>
        </div>

        <p className="mt-2 text-xs text-muted-foreground">
          {t("operators.help.prefix")}
          <strong>{t("operators.help.payroll")}</strong>{" "}
          {t("operators.help.payrollDetail", { max: MAX_SCALE_PAYROLL_LEN })}{" "}
          <strong>{t("operators.help.pin")}</strong>{" "}
          {t("operators.help.pinDetail", { max: MAX_SCALE_PIN_LEN })}{" "}
          <strong>{t("operators.help.security")}</strong> {t("operators.help.securityDetail")}{" "}
          <strong>{t("operators.help.mode")}</strong> {t("operators.help.modeDetail")}{" "}
          <strong>{t("operators.help.session")}</strong> {t("operators.help.sessionDetail")}{" "}
          <strong>{t("operators.help.name")}</strong> {t("operators.help.nameDetail")}
        </p>
      </div>

      {/* Sync / Import / Copy bar */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {/* Push to scales */}
        <div className="rounded-lg border border-border bg-card p-3.5 shadow-sm lg:col-span-2">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("operators.sync.label")}
                </span>
                <select
                  value={syncTargetScaleId}
                  onChange={(ev) => setSyncTargetScaleId(ev.target.value)}
                  className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground"
                >
                  <option value="all_branch">
                    {t("operators.sync.allBranch", {
                      branch: selectedBranch?.name ?? t("operators.sync.thisBranch"),
                      count: branchScalesXs.length,
                    })}
                  </option>
                  {branchScalesXs.map((scale) => (
                    <option key={scale.id} value={scale.id}>
                      {scale.name} ({scale.ip_address})
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2 pb-1.5 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={onlyConfiguredSync}
                  onChange={(ev) => setOnlyConfiguredSync(ev.target.checked)}
                  className="h-4 w-4 rounded border-border accent-primary"
                />
                {t("operators.sync.onlyConfigured")}
              </label>
            </div>

            <Button
              size="sm"
              onClick={() => syncMutation.mutate()}
              disabled={
                syncMutation.isPending ||
                (syncTargetScaleId === "all_branch" && branchScalesXs.length === 0)
              }
            >
              <Send className="h-3.5 w-3.5" />
              {syncMutation.isPending
                ? t("operators.sync.sending")
                : t("operators.sync.sendButton")}
            </Button>
          </div>

          {lastSyncReport && lastSyncReport.scale_results.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-2.5 text-xs">
              {lastSyncReport.scale_results.map((res) => (
                <div
                  key={res.scale_id}
                  className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 ${
                    res.failed === 0 && !res.error
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-destructive/30 bg-destructive/10 text-destructive"
                  }`}
                >
                  <Check className="h-3.5 w-3.5" />
                  <span className="font-medium">{res.scale_name}:</span>
                  <span>
                    {t("operators.sync.okCount", { updated: res.updated })}
                    {res.failed > 0 ? t("operators.sync.failedPart", { failed: res.failed }) : ""}
                  </span>
                  {res.error && <span className="opacity-80">({res.error})</span>}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Import / Copy */}
        <div className="flex flex-col justify-between gap-2.5 rounded-lg border border-border bg-card p-3.5 shadow-sm">
          <div className="flex items-end gap-2">
            <label className="flex flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground">
                {t("operators.import.label")}
              </span>
              <select
                value={importScaleId}
                onChange={(ev) => setImportScaleId(ev.target.value)}
                disabled={allXsScales.length === 0}
                className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
              >
                {allXsScales.length === 0 ? (
                  <option value="">{t("operators.import.noScales")}</option>
                ) : (
                  allXsScales.map((scale) => (
                    <option key={scale.id} value={scale.id}>
                      {scale.name} ({scale.ip_address})
                    </option>
                  ))
                )}
              </select>
            </label>
            <Button
              size="sm"
              variant="outline"
              onClick={() => importMutation.mutate()}
              disabled={!importScaleId || importMutation.isPending}
            >
              <Download className="h-3.5 w-3.5" />
              {importMutation.isPending
                ? t("operators.import.reading")
                : t("operators.import.button")}
            </Button>
          </div>

          {otherBranches.length > 0 && (
            <div className="flex items-end gap-2 border-t border-border pt-2">
              <label className="flex flex-1 flex-col gap-1">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("operators.copy.label")}
                </span>
                <select
                  value={copySourceBranchId}
                  onChange={(ev) => setCopySourceBranchId(ev.target.value)}
                  className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                >
                  {otherBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </label>
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyMutation.mutate()}
                disabled={!copySourceBranchId || copyMutation.isPending}
              >
                <Copy className="h-3.5 w-3.5" />
                {t("operators.copy.button")}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Filter & Search bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(ev) => setSearch(ev.target.value)}
            placeholder={t("operators.filters.searchPlaceholder")}
            className={`${INPUT_CLASS} pl-8`}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant={filterMode === "all" ? "default" : "outline"}
            onClick={() => setFilterMode("all")}
          >
            {t("operators.filters.all")}
          </Button>
          <Button
            size="sm"
            variant={filterMode === "configured" ? "default" : "outline"}
            onClick={() => setFilterMode("configured")}
          >
            {t("operators.filters.configured", { count: configuredCount })}
          </Button>
          <Button
            size="sm"
            variant={filterMode === "dirty" ? "default" : "outline"}
            onClick={() => setFilterMode("dirty")}
            disabled={dirtyRows.length === 0 && filterMode !== "dirty"}
          >
            {t("operators.filters.dirty", { count: dirtyRows.length })}
          </Button>
        </div>
      </div>

      {/* Operators 1-99 Table */}
      <div className="overflow-hidden rounded-lg border border-border bg-card shadow-sm">
        <div className="max-h-[60vh] overflow-auto">
          <table className="w-full min-w-[980px] border-collapse text-sm">
            <thead className="sticky top-0 z-10 border-b border-border bg-muted/80 backdrop-blur-sm">
              <tr className="text-left text-xs font-medium text-muted-foreground">
                <th className="w-16 px-2.5 py-2.5">{t("operators.columns.opNumber")}</th>
                <th className="w-44 px-2.5 py-2.5">
                  {t("operators.columns.payroll")}{" "}
                  <span className="font-normal opacity-75">
                    {t("operators.columns.payrollTag")}
                  </span>
                </th>
                <th className="min-w-[160px] px-2.5 py-2.5">
                  {t("operators.columns.name")}{" "}
                  <span className="font-normal opacity-75">{t("operators.columns.nameTag")}</span>
                </th>
                <th className="w-28 px-2.5 py-2.5" title={t("operators.columns.pinTooltip")}>
                  {t("operators.columns.pin")}
                </th>
                <th className="w-24 px-2.5 py-2.5" title={t("operators.columns.securityTooltip")}>
                  {t("operators.columns.security")}
                </th>
                <th className="w-36 px-2.5 py-2.5" title={t("operators.columns.saleModeTooltip")}>
                  {t("operators.columns.saleMode")}
                </th>
                <th className="w-40 px-2.5 py-2.5" title={t("operators.columns.sessionTooltip")}>
                  {t("operators.columns.session")}
                </th>
                <th className="w-28 px-2.5 py-2.5">{t("operators.columns.status")}</th>
                <th className="w-20 px-2.5 py-2.5 text-right">{t("operators.columns.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-sm text-muted-foreground">
                    {t("operators.table.empty")}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const dirty = isRowDirty(row);
                  const configured = isRowConfigured(row);
                  return (
                    <tr
                      key={row.operator_id}
                      className={
                        dirty
                          ? "bg-amber-500/5 transition-colors hover:bg-amber-500/10"
                          : "transition-colors hover:bg-muted/40"
                      }
                    >
                      <td className="px-2.5 py-2">
                        <span className="inline-flex h-7 w-10 items-center justify-center rounded-md bg-muted font-mono text-xs font-semibold tabular-nums">
                          {String(row.operator_id).padStart(2, "0")}
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5">
                        <input
                          type="text"
                          maxLength={MAX_SCALE_PAYROLL_LEN}
                          value={row.payroll_number}
                          onChange={(ev) =>
                            updateDraft(row.operator_id, { payroll_number: ev.target.value })
                          }
                          placeholder={t("operators.table.payrollPlaceholder", {
                            id: row.operator_id,
                          })}
                          className={`${INPUT_CLASS} font-mono`}
                        />
                      </td>
                      <td className="px-2.5 py-1.5">
                        <input
                          type="text"
                          maxLength={80}
                          value={row.name}
                          onChange={(ev) => updateDraft(row.operator_id, { name: ev.target.value })}
                          placeholder={t("operators.table.namePlaceholder")}
                          className={INPUT_CLASS}
                        />
                      </td>
                      <td className="px-2.5 py-1.5">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={MAX_SCALE_PIN_LEN}
                          value={row.pin}
                          onChange={(ev) =>
                            updateDraft(row.operator_id, {
                              pin: ev.target.value.replace(/\D/g, "").slice(0, MAX_SCALE_PIN_LEN),
                            })
                          }
                          placeholder={t("operators.table.pinPlaceholder")}
                          className={`${INPUT_CLASS} font-mono tabular-nums`}
                        />
                      </td>
                      <td className="px-2.5 py-1.5">
                        <select
                          value={row.security_level}
                          onChange={(ev) =>
                            updateDraft(row.operator_id, {
                              security_level: Number(ev.target.value),
                            })
                          }
                          className={SELECT_COMPACT_CLASS}
                        >
                          {SECURITY_LEVELS.map((lvl) => (
                            <option key={lvl} value={lvl}>
                              {lvl === 0
                                ? t("operators.table.secBasic")
                                : lvl === 9
                                  ? t("operators.table.secSupervisor")
                                  : String(lvl)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2.5 py-1.5">
                        <select
                          value={row.training_mode ? "training" : "normal"}
                          onChange={(ev) =>
                            updateDraft(row.operator_id, {
                              training_mode: ev.target.value === "training",
                            })
                          }
                          className={`${SELECT_COMPACT_CLASS} ${
                            row.training_mode
                              ? "border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                              : ""
                          }`}
                        >
                          <option value="normal">{t("operators.table.modeNormal")}</option>
                          <option value="training">{t("operators.table.modeTraining")}</option>
                        </select>
                      </td>
                      <td className="px-2.5 py-1.5">
                        <select
                          value={row.logged_on ? "on" : "off"}
                          onChange={(ev) =>
                            updateDraft(row.operator_id, {
                              logged_on: ev.target.value === "on",
                            })
                          }
                          className={`${SELECT_COMPACT_CLASS} ${
                            !row.logged_on
                              ? "border-destructive/40 bg-destructive/5 text-destructive"
                              : ""
                          }`}
                        >
                          <option value="on">{t("operators.table.sessionOn")}</option>
                          <option value="off">{t("operators.table.sessionOff")}</option>
                        </select>
                      </td>
                      <td className="px-2.5 py-1.5">
                        {dirty ? (
                          <Badge variant="warning" className="text-[11px]">
                            {t("operators.table.statusUnsaved")}
                          </Badge>
                        ) : configured ? (
                          <Badge variant="success" className="text-[11px]">
                            {t("operators.table.statusConfigured")}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {t("operators.table.statusUnassigned")}
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          {dirty && (
                            <Button
                              size="sm"
                              variant="ghost"
                              title={t("operators.table.saveRowTitle")}
                              aria-label={t("operators.table.saveRowTitle")}
                              disabled={saveAllMutation.isPending}
                              onClick={() => saveAllMutation.mutate([row])}
                            >
                              <Save className="h-3.5 w-3.5 text-primary" />
                            </Button>
                          )}
                          {configured && (
                            <Button
                              size="sm"
                              variant="ghost"
                              title={t("operators.table.resetRowTitle")}
                              aria-label={t("operators.table.resetRowTitle")}
                              onClick={() =>
                                updateDraft(row.operator_id, {
                                  payroll_number: "",
                                  name: "",
                                  pin: "",
                                  security_level: 0,
                                  training_mode: false,
                                  logged_on: true,
                                })
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
