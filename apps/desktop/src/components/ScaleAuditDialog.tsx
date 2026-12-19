import {
  type Branch,
  type ConfigFieldDiff,
  type Department,
  type DepartmentTemplateScope,
  type Scale,
  type ScaleConfigProfile,
  type ScalePluAuditReport,
  configSourceBadgeVariant,
  diffBanks748ConfigForAudit,
  diffMachineConfigForAudit,
  diffNetworkConfigForAudit,
  formatConfigSourceShort,
  resolveScaleConfig,
} from "@openscale/client";
import { Badge, Button, Dialog, useOpenScaleTransport } from "@openscale/ui";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  Database,
  Loader2,
  Network,
  RefreshCw,
  Settings,
  Sliders,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export interface AuditSectionsSelection {
  plus: boolean;
  machine: boolean;
  network: boolean;
  banks: boolean;
}

interface ScaleAuditEntry {
  scale: Scale;
  status: "pending" | "running" | "done" | "error";
  auditedAt?: string;
  pluReport?: ScalePluAuditReport | null;
  pluError?: string | null;
  machineDiffs: ConfigFieldDiff[];
  machineError?: string | null;
  networkDiffs: ConfigFieldDiff[];
  networkError?: string | null;
  banksDiffs: ConfigFieldDiff[];
  banksError?: string | null;
  configUnsupported?: boolean;
}

type DetailTab = "plus" | "machine" | "network" | "banks";

const PLU_FIELD_LABELS: Record<string, string> = {
  description: "Descripción",
  button_text: "Texto botón",
  price_1: "Precio 1",
  price_2: "Precio 2",
  price_3: "Precio 3",
  product_type: "Tipo producto",
  ean: "EAN",
  sku: "SKU",
  group_id: "Grupo",
  barcode_format_id: "Cód. barras",
  label_format_id: "Etiqueta (PFID)",
  tare_id: "Tara ID",
  tare_grams: "Tara (g)",
  date_offset_1: "Caducidad 1 (días)",
  date_print_control_1: "Control fecha 1",
  date_offset_2: "Caducidad 2 (días)",
  date_print_control_2: "Control fecha 2",
  tax_rate_id_1: "Impuesto 1",
  tax_rate_id_2: "Impuesto 2",
  text_areas: "Textos / Ingredientes",
};

interface ScaleAuditDialogProps {
  open: boolean;
  scales: Scale[];
  branches: Branch[];
  departments: Department[];
  scaleConfigProfiles: ScaleConfigProfile[];
  departmentTemplateScope: DepartmentTemplateScope;
  initialScaleId?: string | null;
  onClose: () => void;
  onFullSyncScale?: (scaleId: string) => void;
  onOpenIndividualConfig?: (scale: Scale) => void;
}

function formatMoney(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function countPluDiffs(report: ScalePluAuditReport | null | undefined): number {
  if (!report) return 0;
  return (
    report.modified_plus.length +
    report.extra_on_scale_plus.length +
    report.missing_on_scale_plus.length
  );
}

function countEntryDiffs(entry: ScaleAuditEntry, includeCalibration: boolean): number {
  const bankCount = includeCalibration
    ? entry.banksDiffs.length
    : entry.banksDiffs.filter((d) => !d.isCalibration).length;
  return (
    countPluDiffs(entry.pluReport) +
    entry.machineDiffs.length +
    entry.networkDiffs.length +
    bankCount
  );
}

function hasAnyError(entry: ScaleAuditEntry): boolean {
  return Boolean(entry.pluError || entry.machineError || entry.networkError || entry.banksError);
}

export function ScaleAuditDialog({
  open,
  scales,
  branches,
  departments,
  scaleConfigProfiles,
  departmentTemplateScope,
  initialScaleId,
  onClose,
  onFullSyncScale,
  onOpenIndividualConfig,
}: ScaleAuditDialogProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();

  const [step, setStep] = useState<"select" | "results">("select");
  const [branchFilter, setBranchFilter] = useState<string>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sections, setSections] = useState<AuditSectionsSelection>({
    plus: true,
    machine: true,
    network: true,
    banks: true,
  });
  const [entries, setEntries] = useState<Record<string, ScaleAuditEntry>>({});
  const [orderedIds, setOrderedIds] = useState<string[]>([]);
  const [activeScaleId, setActiveScaleId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("plus");
  const [showCalibrationDiffs, setShowCalibrationDiffs] = useState(false);
  const [isAuditing, setIsAuditing] = useState(false);
  const runIdRef = useRef(0);

  const visibleScales = useMemo(() => {
    if (branchFilter === "all") return scales;
    return scales.filter((s) => s.branch_id === branchFilter);
  }, [scales, branchFilter]);

  const auditSingleScale = useCallback(
    async (
      scale: Scale,
      selectedSections: AuditSectionsSelection,
      runId: number,
    ): Promise<ScaleAuditEntry> => {
      const isXs = scale.family === "avery_berkel_xs";
      const resolved = resolveScaleConfig(scale, scaleConfigProfiles, {
        departmentTemplateScope,
        branches,
        departments,
      });

      const entry: ScaleAuditEntry = {
        scale,
        status: "running",
        pluReport: null,
        pluError: null,
        machineDiffs: [],
        machineError: null,
        networkDiffs: [],
        networkError: null,
        banksDiffs: [],
        banksError: null,
        configUnsupported:
          !isXs && (selectedSections.machine || selectedSections.network || selectedSections.banks),
      };

      if (selectedSections.plus) {
        if (!transport.auditScalePlus) {
          entry.pluError = t("scales.auditDialog.transportUnsupported");
        } else {
          try {
            entry.pluReport = await transport.auditScalePlus(scale.id);
          } catch (err) {
            entry.pluError = String(err);
          }
        }
      }

      if (isXs && selectedSections.machine) {
        try {
          if (!transport.xsReadMachineParams) {
            throw new Error("xsReadMachineParams is not supported by this transport");
          }
          const liveM = await transport.xsReadMachineParams(scale.ip_address, scale.data_port);
          entry.machineDiffs = diffMachineConfigForAudit(resolved, liveM);
        } catch (err) {
          entry.machineError = String(err);
        }
      }

      if (isXs && selectedSections.network) {
        try {
          if (!transport.xsReadNetworkParams) {
            throw new Error("xsReadNetworkParams is not supported by this transport");
          }
          const liveNet = await transport.xsReadNetworkParams(scale.ip_address, scale.data_port);
          entry.networkDiffs = diffNetworkConfigForAudit(resolved, liveNet);
        } catch (err) {
          entry.networkError = String(err);
        }
      }

      if (isXs && selectedSections.banks) {
        try {
          if (!transport.xsServiceReadSettings) {
            throw new Error("xsServiceReadSettings is not supported by this transport");
          }
          const liveBanks = await transport.xsServiceReadSettings(
            scale.ip_address,
            scale.service_port,
          );
          entry.banksDiffs = diffBanks748ConfigForAudit(resolved, liveBanks);
        } catch (err) {
          entry.banksError = String(err);
        }
      }

      const allFailed =
        (!selectedSections.plus || Boolean(entry.pluError)) &&
        (!isXs || !selectedSections.machine || Boolean(entry.machineError)) &&
        (!isXs || !selectedSections.network || Boolean(entry.networkError)) &&
        (!isXs || !selectedSections.banks || Boolean(entry.banksError));

      entry.status = allFailed ? "error" : "done";
      entry.auditedAt = new Date().toISOString();

      if (runIdRef.current === runId) {
        setEntries((prev) => ({ ...prev, [scale.id]: entry }));
      }
      return entry;
    },
    [branches, departmentTemplateScope, departments, scaleConfigProfiles, t, transport],
  );

  const runAuditForScales = useCallback(
    async (targetScales: Scale[], selectedSections: AuditSectionsSelection) => {
      if (targetScales.length === 0) return;
      const runId = ++runIdRef.current;
      setIsAuditing(true);
      setStep("results");

      const ids = targetScales.map((s) => s.id);
      setOrderedIds(ids);
      setActiveScaleId(ids[0] ?? null);

      const initialEntries: Record<string, ScaleAuditEntry> = {};
      for (const s of targetScales) {
        initialEntries[s.id] = {
          scale: s,
          status: "pending",
          machineDiffs: [],
          networkDiffs: [],
          banksDiffs: [],
        };
      }
      setEntries(initialEntries);

      // Run scales sequentially to avoid saturating TCP connections / service port locks
      for (const scale of targetScales) {
        if (runIdRef.current !== runId) break;
        setEntries((prev) => ({
          ...prev,
          [scale.id]: {
            ...(prev[scale.id] ?? {
              scale,
              machineDiffs: [],
              networkDiffs: [],
              banksDiffs: [],
            }),
            status: "running",
          },
        }));
        await auditSingleScale(scale, selectedSections, runId);
      }

      if (runIdRef.current === runId) {
        setIsAuditing(false);
      }
    },
    [auditSingleScale],
  );

  // Initialize dialog state whenever it opens
  useEffect(() => {
    if (!open) {
      runIdRef.current += 1;
      setIsAuditing(false);
      return;
    }

    const defaultSections: AuditSectionsSelection = {
      plus: true,
      machine: true,
      network: true,
      banks: true,
    };
    setSections(defaultSections);
    setBranchFilter("all");
    setShowCalibrationDiffs(false);
    setDetailTab("plus");

    if (initialScaleId) {
      const target = scales.find((s) => s.id === initialScaleId);
      setSelectedIds(new Set([initialScaleId]));
      if (target) {
        void runAuditForScales([target], defaultSections);
        return;
      }
    }

    setStep("select");
    setEntries({});
    setOrderedIds([]);
    setActiveScaleId(null);
    const onlineIds = scales.filter((s) => s.status === "online").map((s) => s.id);
    setSelectedIds(new Set(onlineIds.length > 0 ? onlineIds : scales.map((s) => s.id)));
  }, [open, initialScaleId, scales, runAuditForScales]);

  const toggleScale = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const selectedScaleList = useMemo(
    () => visibleScales.filter((s) => selectedIds.has(s.id)),
    [visibleScales, selectedIds],
  );

  const hasAnySection = sections.plus || sections.machine || sections.network || sections.banks;

  const summary = useMemo(() => {
    let completed = 0;
    let clean = 0;
    let drifted = 0;
    let errored = 0;
    for (const id of orderedIds) {
      const entry = entries[id];
      if (!entry || entry.status === "pending" || entry.status === "running") continue;
      completed += 1;
      if (entry.status === "error") {
        errored += 1;
      } else if (countEntryDiffs(entry, showCalibrationDiffs) > 0) {
        drifted += 1;
      } else {
        clean += 1;
      }
    }
    return { total: orderedIds.length, completed, clean, drifted, errored };
  }, [orderedIds, entries, showCalibrationDiffs]);

  const activeEntry = activeScaleId ? (entries[activeScaleId] ?? null) : null;

  const visibleBanksDiffs = useMemo(() => {
    if (!activeEntry) return [];
    if (showCalibrationDiffs) return activeEntry.banksDiffs;
    return activeEntry.banksDiffs.filter((d) => !d.isCalibration);
  }, [activeEntry, showCalibrationDiffs]);

  const hiddenCalibrationCount = useMemo(() => {
    if (!activeEntry || showCalibrationDiffs) return 0;
    return activeEntry.banksDiffs.filter((d) => d.isCalibration).length;
  }, [activeEntry, showCalibrationDiffs]);

  const handleReauditSingle = async (scale: Scale) => {
    const runId = ++runIdRef.current;
    setIsAuditing(true);
    setEntries((prev) => ({
      ...prev,
      [scale.id]: {
        ...(prev[scale.id] ?? {
          scale,
          machineDiffs: [],
          networkDiffs: [],
          banksDiffs: [],
        }),
        status: "running",
      },
    }));
    await auditSingleScale(scale, sections, runId);
    if (runIdRef.current === runId) {
      setIsAuditing(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title={t("scales.auditDialog.title")}
      description={t("scales.auditDialog.description")}
      closeLabel={t("common.close")}
      footer={
        step === "select" ? (
          <>
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={selectedScaleList.length === 0 || !hasAnySection}
              onClick={() => void runAuditForScales(selectedScaleList, sections)}
            >
              <ClipboardCheck className="h-4 w-4" />
              {t("scales.auditDialog.startAudit", { count: selectedScaleList.length })}
            </Button>
          </>
        ) : (
          <>
            {!initialScaleId && (
              <Button variant="outline" disabled={isAuditing} onClick={() => setStep("select")}>
                {t("scales.auditDialog.changeSelection")}
              </Button>
            )}
            <Button
              variant="secondary"
              disabled={isAuditing || orderedIds.length === 0}
              onClick={() => {
                const targetScales = orderedIds
                  .map((id) => entries[id]?.scale)
                  .filter((s): s is Scale => Boolean(s));
                void runAuditForScales(targetScales, sections);
              }}
            >
              <RefreshCw className={isAuditing ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
              {t("scales.auditDialog.reauditAll")}
            </Button>
            <Button onClick={onClose}>{t("common.close")}</Button>
          </>
        )
      }
    >
      {step === "select" && (
        <div className="space-y-4">
          <div className="rounded-lg border border-border bg-muted/30 p-3.5">
            <p className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("scales.auditDialog.sectionsTitle")}
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-card p-2.5 hover:bg-muted/40">
                <input
                  type="checkbox"
                  checked={sections.plus}
                  onChange={(e) => setSections((p) => ({ ...p, plus: e.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-primary"
                />
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-medium">
                    <Database className="h-3.5 w-3.5 text-primary" />
                    {t("scales.auditDialog.sectionPlus")}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("scales.auditDialog.sectionPlusHint")}
                  </p>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-card p-2.5 hover:bg-muted/40">
                <input
                  type="checkbox"
                  checked={sections.machine}
                  onChange={(e) => setSections((p) => ({ ...p, machine: e.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-primary"
                />
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-medium">
                    <Cpu className="h-3.5 w-3.5 text-primary" />
                    {t("scales.auditDialog.sectionMachine")}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("scales.auditDialog.sectionMachineHint")}
                  </p>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-card p-2.5 hover:bg-muted/40">
                <input
                  type="checkbox"
                  checked={sections.network}
                  onChange={(e) => setSections((p) => ({ ...p, network: e.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-primary"
                />
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-medium">
                    <Network className="h-3.5 w-3.5 text-primary" />
                    {t("scales.auditDialog.sectionNetwork")}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("scales.auditDialog.sectionNetworkHint")}
                  </p>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-card p-2.5 hover:bg-muted/40">
                <input
                  type="checkbox"
                  checked={sections.banks}
                  onChange={(e) => setSections((p) => ({ ...p, banks: e.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-primary"
                />
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-medium">
                    <Sliders className="h-3.5 w-3.5 text-primary" />
                    {t("scales.auditDialog.sectionBanks")}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("scales.auditDialog.sectionBanksHint")}
                  </p>
                </div>
              </label>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t("scales.auditDialog.selectScalesTitle")}
              </p>
              <div className="flex items-center gap-2">
                {branches.length > 0 && (
                  <select
                    value={branchFilter}
                    onChange={(e) => setBranchFilter(e.target.value)}
                    className="rounded-md border border-border bg-background px-2.5 py-1 text-xs"
                  >
                    <option value="all">{t("scales.deltaSyncDialog.allBranches")}</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedIds(new Set(visibleScales.map((s) => s.id)))}
                >
                  {t("scales.auditDialog.selectAll")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                  {t("scales.auditDialog.selectNone")}
                </Button>
              </div>
            </div>

            <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {visibleScales.map((scale) => {
                const branch = branches.find((b) => b.id === scale.branch_id);
                const checked = selectedIds.has(scale.id);
                return (
                  <label
                    key={scale.id}
                    className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 hover:bg-muted/40"
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleScale(scale.id)}
                        className="h-4 w-4 accent-primary"
                      />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium">{scale.name}</span>
                          {branch && <Badge variant="default">{branch.name}</Badge>}
                        </div>
                        <p className="font-mono text-xs text-muted-foreground">
                          {scale.ip_address}:{scale.data_port} ·{" "}
                          {scale.family === "avery_berkel_xs" ? "XS / M-Series" : "XTi / Xtra"}
                        </p>
                      </div>
                    </div>
                    <Badge
                      variant={
                        scale.status === "online"
                          ? "success"
                          : scale.status === "offline" || scale.status === "error"
                            ? "danger"
                            : "default"
                      }
                    >
                      {t(`scales.status.${scale.status}`)}
                    </Badge>
                  </label>
                );
              })}
              {visibleScales.length === 0 && (
                <p className="p-6 text-center text-sm text-muted-foreground">
                  {t("scales.auditDialog.noScales")}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {step === "results" && (
        <div className="space-y-4">
          {/* KPI Summary */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-border bg-muted/30 px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                {t("scales.auditDialog.kpiAudited")}
              </p>
              <p className="mt-0.5 text-xl font-bold tabular-nums">
                {summary.completed} / {summary.total}
              </p>
            </div>
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                {t("scales.auditDialog.kpiClean")}
              </p>
              <p className="mt-0.5 text-xl font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                {summary.clean}
              </p>
            </div>
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                {t("scales.auditDialog.kpiDrifted")}
              </p>
              <p className="mt-0.5 text-xl font-bold text-amber-600 tabular-nums dark:text-amber-400">
                {summary.drifted}
              </p>
            </div>
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-destructive">
                {t("scales.auditDialog.kpiErrors")}
              </p>
              <p className="mt-0.5 text-xl font-bold text-destructive tabular-nums">
                {summary.errored}
              </p>
            </div>
          </div>

          {/* Scale selector pills (when multiple scales audited) */}
          {orderedIds.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {orderedIds.map((id) => {
                const entry = entries[id];
                if (!entry) return null;
                const totalDiffs = countEntryDiffs(entry, showCalibrationDiffs);
                const isSelected = activeScaleId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveScaleId(id)}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      isSelected
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border bg-card text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                    }`}
                  >
                    <span>{entry.scale.name}</span>
                    {entry.status === "running" || entry.status === "pending" ? (
                      <Loader2 className="h-3 w-3 animate-spin text-primary" />
                    ) : entry.status === "error" ? (
                      <Badge variant="danger">{t("scales.auditDialog.statusError")}</Badge>
                    ) : totalDiffs === 0 ? (
                      <Badge variant="success">{t("scales.auditDialog.statusClean")}</Badge>
                    ) : (
                      <Badge variant="warning">
                        {t("scales.auditDialog.statusDiffs", { count: totalDiffs })}
                      </Badge>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Active scale detail panel */}
          {activeEntry && (
            <div className="space-y-3 rounded-lg border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-semibold">{activeEntry.scale.name}</h4>
                    <span className="font-mono text-xs text-muted-foreground">
                      {activeEntry.scale.ip_address}:{activeEntry.scale.data_port}
                    </span>
                    {activeEntry.status === "running" || activeEntry.status === "pending" ? (
                      <Badge variant="default" className="gap-1">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        {t("scales.auditDialog.auditing")}
                      </Badge>
                    ) : activeEntry.status === "error" ? (
                      <Badge variant="danger" className="gap-1">
                        <XCircle className="h-3 w-3" />
                        {t("scales.auditDialog.statusError")}
                      </Badge>
                    ) : countEntryDiffs(activeEntry, showCalibrationDiffs) === 0 ? (
                      <Badge variant="success" className="gap-1">
                        <CheckCircle2 className="h-3 w-3" />
                        {t("scales.auditDialog.statusInSync")}
                      </Badge>
                    ) : (
                      <Badge variant="warning" className="gap-1">
                        <AlertTriangle className="h-3 w-3" />
                        {t("scales.auditDialog.statusDiffs", {
                          count: countEntryDiffs(activeEntry, showCalibrationDiffs),
                        })}
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isAuditing}
                    onClick={() => void handleReauditSingle(activeEntry.scale)}
                  >
                    <RefreshCw
                      className={
                        activeEntry.status === "running"
                          ? "h-3.5 w-3.5 animate-spin"
                          : "h-3.5 w-3.5"
                      }
                    />
                    {t("scales.auditDialog.reaudit")}
                  </Button>
                  {onFullSyncScale && countPluDiffs(activeEntry.pluReport) > 0 && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        onFullSyncScale(activeEntry.scale.id);
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {t("scales.fullSync")}
                    </Button>
                  )}
                  {onOpenIndividualConfig &&
                    activeEntry.scale.family === "avery_berkel_xs" &&
                    (activeEntry.machineDiffs.length > 0 ||
                      activeEntry.networkDiffs.length > 0 ||
                      visibleBanksDiffs.length > 0) && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          onOpenIndividualConfig(activeEntry.scale);
                        }}
                      >
                        <Settings className="h-3.5 w-3.5" />
                        {t("scales.auditDialog.openConfig")}
                      </Button>
                    )}
                </div>
              </div>

              {activeEntry.status === "running" || activeEntry.status === "pending" ? (
                <div className="flex flex-col items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                  <p>{t("scales.auditDialog.readingScale", { name: activeEntry.scale.name })}</p>
                </div>
              ) : (
                <>
                  {/* Partial error warnings */}
                  {hasAnyError(activeEntry) && (
                    <div className="space-y-1.5 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                      {activeEntry.pluError && (
                        <p>
                          <strong>PLUs:</strong> {activeEntry.pluError}
                        </p>
                      )}
                      {activeEntry.machineError && (
                        <p>
                          <strong>CMD 24 (Máquina):</strong> {activeEntry.machineError}
                        </p>
                      )}
                      {activeEntry.networkError && (
                        <p>
                          <strong>CMD 86 (Red):</strong> {activeEntry.networkError}
                        </p>
                      )}
                      {activeEntry.banksError && (
                        <p>
                          <strong>Bancos #748 (Puerto servicio):</strong> {activeEntry.banksError}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Detail Tabs */}
                  <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
                    <Button
                      size="sm"
                      variant={detailTab === "plus" ? "default" : "ghost"}
                      onClick={() => setDetailTab("plus")}
                    >
                      <Database className="h-3.5 w-3.5" />
                      {t("scales.auditDialog.tabPlus")}
                      <Badge
                        variant={countPluDiffs(activeEntry.pluReport) > 0 ? "warning" : "success"}
                        className="ml-1"
                      >
                        {countPluDiffs(activeEntry.pluReport)}
                      </Badge>
                    </Button>

                    <Button
                      size="sm"
                      variant={detailTab === "machine" ? "default" : "ghost"}
                      onClick={() => setDetailTab("machine")}
                    >
                      <Cpu className="h-3.5 w-3.5" />
                      {t("scales.auditDialog.tabMachine")}
                      <Badge
                        variant={activeEntry.machineDiffs.length > 0 ? "warning" : "success"}
                        className="ml-1"
                      >
                        {activeEntry.machineDiffs.length}
                      </Badge>
                    </Button>

                    <Button
                      size="sm"
                      variant={detailTab === "network" ? "default" : "ghost"}
                      onClick={() => setDetailTab("network")}
                    >
                      <Network className="h-3.5 w-3.5" />
                      {t("scales.auditDialog.tabNetwork")}
                      <Badge
                        variant={activeEntry.networkDiffs.length > 0 ? "warning" : "success"}
                        className="ml-1"
                      >
                        {activeEntry.networkDiffs.length}
                      </Badge>
                    </Button>

                    <Button
                      size="sm"
                      variant={detailTab === "banks" ? "default" : "ghost"}
                      onClick={() => setDetailTab("banks")}
                    >
                      <Sliders className="h-3.5 w-3.5" />
                      {t("scales.auditDialog.tabBanks")}
                      <Badge
                        variant={visibleBanksDiffs.length > 0 ? "warning" : "success"}
                        className="ml-1"
                      >
                        {visibleBanksDiffs.length}
                      </Badge>
                    </Button>
                  </div>

                  {/* TAB: PLUs */}
                  {detailTab === "plus" && (
                    <div className="space-y-4">
                      {!sections.plus ? (
                        <p className="py-6 text-center text-xs text-muted-foreground">
                          {t("scales.auditDialog.sectionSkipped")}
                        </p>
                      ) : activeEntry.pluReport ? (
                        <>
                          <div className="flex flex-wrap gap-2 text-xs">
                            <Badge variant="default">
                              {t("scales.auditDialog.expectedPlus", {
                                count: activeEntry.pluReport.expected_total,
                              })}
                            </Badge>
                            <Badge variant="default">
                              {t("scales.auditDialog.actualPlus", {
                                count: activeEntry.pluReport.actual_total,
                              })}
                            </Badge>
                            <Badge variant="success">
                              {t("scales.auditDialog.matchingPlus", {
                                count: activeEntry.pluReport.matching_count,
                              })}
                            </Badge>
                            {activeEntry.pluReport.modified_plus.length > 0 && (
                              <Badge variant="warning">
                                {t("scales.auditDialog.modifiedPlus", {
                                  count: activeEntry.pluReport.modified_plus.length,
                                })}
                              </Badge>
                            )}
                            {activeEntry.pluReport.extra_on_scale_plus.length > 0 && (
                              <Badge variant="warning">
                                {t("scales.auditDialog.extraPlus", {
                                  count: activeEntry.pluReport.extra_on_scale_plus.length,
                                })}
                              </Badge>
                            )}
                            {activeEntry.pluReport.missing_on_scale_plus.length > 0 && (
                              <Badge variant="danger">
                                {t("scales.auditDialog.missingPlus", {
                                  count: activeEntry.pluReport.missing_on_scale_plus.length,
                                })}
                              </Badge>
                            )}
                            {(activeEntry.pluReport.moving_plus ?? 0) > 0 && (
                              <Badge variant="warning">
                                {t("scales.auditDialog.movingPlus", {
                                  count: activeEntry.pluReport.moving_plus,
                                })}
                              </Badge>
                            )}
                          </div>

                          {countPluDiffs(activeEntry.pluReport) === 0 ? (
                            <div className="flex items-center justify-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 py-6 text-sm text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-4 w-4" />
                              {t("scales.auditDialog.plusAllMatch")}
                            </div>
                          ) : (
                            <div className="space-y-4">
                              {/* Modified PLUs */}
                              {activeEntry.pluReport.modified_plus.length > 0 && (
                                <div className="space-y-2">
                                  <h5 className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                                    {t("scales.auditDialog.modifiedPlusHeading", {
                                      count: activeEntry.pluReport.modified_plus.length,
                                    })}
                                  </h5>
                                  <div className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                                    {activeEntry.pluReport.modified_plus.map((item) => (
                                      <div
                                        key={`${item.key.did}:${item.key.plu}`}
                                        className="space-y-1.5 p-3"
                                      >
                                        <div className="flex items-center justify-between gap-2">
                                          <div className="flex items-center gap-2">
                                            <span className="font-mono text-xs font-semibold text-primary">
                                              {item.key.did}:{item.key.plu}
                                            </span>
                                            <span className="text-xs font-medium">
                                              {item.description}
                                            </span>
                                          </div>
                                          <Badge variant="warning">
                                            {t("scales.auditDialog.fieldsChanged", {
                                              count: item.diffs.length,
                                            })}
                                          </Badge>
                                        </div>
                                        <div className="overflow-x-auto">
                                          <table className="w-full text-left text-xs">
                                            <thead>
                                              <tr className="border-b border-border/60 text-[11px] text-muted-foreground">
                                                <th className="py-1 pr-3 font-medium">
                                                  {t("scales.auditDialog.colField")}
                                                </th>
                                                <th className="py-1 pr-3 font-medium">
                                                  {t("scales.auditDialog.colExpected")}
                                                </th>
                                                <th className="py-1 font-medium">
                                                  {t("scales.auditDialog.colActual")}
                                                </th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-border/40">
                                              {item.diffs.map((d) => (
                                                <tr key={d.field}>
                                                  <td className="py-1 pr-3 font-medium">
                                                    {PLU_FIELD_LABELS[d.field] ?? d.field}
                                                  </td>
                                                  <td className="py-1 pr-3 font-mono text-emerald-700 dark:text-emerald-400">
                                                    {d.local_value || "—"}
                                                  </td>
                                                  <td className="py-1 font-mono text-amber-700 dark:text-amber-300">
                                                    {d.remote_value || "—"}
                                                  </td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </table>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              {/* Extra PLUs on scale */}
                              {activeEntry.pluReport.extra_on_scale_plus.length > 0 && (
                                <div className="space-y-2">
                                  <h5 className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                                    {t("scales.auditDialog.extraPlusHeading", {
                                      count: activeEntry.pluReport.extra_on_scale_plus.length,
                                    })}
                                  </h5>
                                  <div className="max-h-48 overflow-y-auto rounded-lg border border-border">
                                    <table className="w-full text-left text-xs">
                                      <thead className="sticky top-0 bg-muted/80 text-[11px] text-muted-foreground">
                                        <tr>
                                          <th className="px-3 py-1.5 font-medium">DID:PLU</th>
                                          <th className="px-3 py-1.5 font-medium">
                                            {t("catalog.columns.description")}
                                          </th>
                                          <th className="px-3 py-1.5 text-right font-medium">
                                            {t("catalog.columns.price1")}
                                          </th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-border/60">
                                        {activeEntry.pluReport.extra_on_scale_plus.map((item) => (
                                          <tr key={`${item.key.did}:${item.key.plu}`}>
                                            <td className="px-3 py-1.5 font-mono">
                                              {item.key.did}:{item.key.plu}
                                            </td>
                                            <td className="px-3 py-1.5">{item.description}</td>
                                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                                              {formatMoney(item.price_1)}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}

                              {/* Missing PLUs on scale */}
                              {activeEntry.pluReport.missing_on_scale_plus.length > 0 && (
                                <div className="space-y-2">
                                  <h5 className="text-xs font-semibold uppercase tracking-wide text-destructive">
                                    {t("scales.auditDialog.missingPlusHeading", {
                                      count: activeEntry.pluReport.missing_on_scale_plus.length,
                                    })}
                                  </h5>
                                  <div className="max-h-48 overflow-y-auto rounded-lg border border-border">
                                    <table className="w-full text-left text-xs">
                                      <thead className="sticky top-0 bg-muted/80 text-[11px] text-muted-foreground">
                                        <tr>
                                          <th className="px-3 py-1.5 font-medium">DID:PLU</th>
                                          <th className="px-3 py-1.5 font-medium">
                                            {t("catalog.columns.description")}
                                          </th>
                                          <th className="px-3 py-1.5 text-right font-medium">
                                            {t("catalog.columns.price1")}
                                          </th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-border/60">
                                        {activeEntry.pluReport.missing_on_scale_plus.map((item) => (
                                          <tr key={`${item.key.did}:${item.key.plu}`}>
                                            <td className="px-3 py-1.5 font-mono">
                                              {item.key.did}:{item.key.plu}
                                            </td>
                                            <td className="px-3 py-1.5">{item.description}</td>
                                            <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                                              {formatMoney(item.price_1)}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </>
                      ) : null}
                    </div>
                  )}

                  {/* TAB: MACHINE / NETWORK / BANKS */}
                  {(detailTab === "machine" ||
                    detailTab === "network" ||
                    detailTab === "banks") && (
                    <div className="space-y-3">
                      {activeEntry.scale.family !== "avery_berkel_xs" ? (
                        <p className="py-6 text-center text-xs text-muted-foreground">
                          {t("scales.auditDialog.xsOnlyConfig")}
                        </p>
                      ) : !sections[detailTab] ? (
                        <p className="py-6 text-center text-xs text-muted-foreground">
                          {t("scales.auditDialog.sectionSkipped")}
                        </p>
                      ) : (
                        <>
                          {detailTab === "banks" &&
                            (hiddenCalibrationCount > 0 || showCalibrationDiffs) && (
                              <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
                                <span className="text-muted-foreground">
                                  {showCalibrationDiffs
                                    ? t("scales.auditDialog.showingCalibration")
                                    : t("scales.auditDialog.hiddenCalibration", {
                                        count: hiddenCalibrationCount,
                                      })}
                                </span>
                                <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                                  <input
                                    type="checkbox"
                                    checked={showCalibrationDiffs}
                                    onChange={(e) => setShowCalibrationDiffs(e.target.checked)}
                                    className="h-3.5 w-3.5 accent-primary"
                                  />
                                  {t("scales.auditDialog.includeCalibration")}
                                </label>
                              </div>
                            )}

                          {(() => {
                            const diffs =
                              detailTab === "machine"
                                ? activeEntry.machineDiffs
                                : detailTab === "network"
                                  ? activeEntry.networkDiffs
                                  : visibleBanksDiffs;

                            const sectionErr =
                              detailTab === "machine"
                                ? activeEntry.machineError
                                : detailTab === "network"
                                  ? activeEntry.networkError
                                  : activeEntry.banksError;

                            if (sectionErr) {
                              return null;
                            }

                            if (diffs.length === 0) {
                              return (
                                <div className="flex items-center justify-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 py-6 text-sm text-emerald-700 dark:text-emerald-300">
                                  <CheckCircle2 className="h-4 w-4" />
                                  {t("scales.auditDialog.configAllMatch")}
                                </div>
                              );
                            }

                            return (
                              <div className="max-h-72 overflow-y-auto rounded-lg border border-border">
                                <table className="w-full text-left text-xs">
                                  <thead className="sticky top-0 bg-muted/80 text-[11px] text-muted-foreground">
                                    <tr>
                                      <th className="px-3 py-2 font-medium">
                                        {t("scales.auditDialog.colParameter")}
                                      </th>
                                      <th className="px-3 py-2 font-medium">
                                        {t("scales.auditDialog.colSource")}
                                      </th>
                                      <th className="px-3 py-2 font-medium">
                                        {t("scales.auditDialog.colExpected")}
                                      </th>
                                      <th className="px-3 py-2 font-medium">
                                        {t("scales.auditDialog.colActual")}
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-border/60">
                                    {diffs.map((d) => (
                                      <tr key={`${d.block}:${d.key}`}>
                                        <td className="px-3 py-2">
                                          <div className="font-medium">{d.label}</div>
                                          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                            <span className="font-mono">{d.code}</span>
                                            {d.isCalibration && (
                                              <Badge variant="default">
                                                {t("scales.auditDialog.calibrationTag")}
                                              </Badge>
                                            )}
                                          </div>
                                        </td>
                                        <td className="px-3 py-2">
                                          <Badge variant={configSourceBadgeVariant(d.source)}>
                                            {formatConfigSourceShort(d.source)}
                                          </Badge>
                                        </td>
                                        <td className="px-3 py-2 font-mono text-emerald-700 dark:text-emerald-400">
                                          {d.expectedValue}
                                        </td>
                                        <td className="px-3 py-2 font-mono text-amber-700 dark:text-amber-300">
                                          {d.actualValue}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            );
                          })()}
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}
