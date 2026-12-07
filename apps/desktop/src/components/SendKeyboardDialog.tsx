import {
  type Branch,
  type Department,
  type KeyboardDeployMode,
  type KeyboardDeployReport,
  type KeyboardDeployTarget,
  type KeyboardDesignModel,
  type KeyboardValidationIssue,
  type Plu,
  type Scale,
  buildKeyboardDeployPayload,
  filterScalesForKeyboardTarget,
  getKeyboardCapabilityProfile,
  validateKeyboardDesign,
} from "@openscale/client";
import { Badge, Button, Dialog, useOpenScaleTransport } from "@openscale/ui";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FolderTree,
  Layers,
  Loader2,
  Monitor,
  Search,
  Send,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

interface SendKeyboardDialogProps {
  open: boolean;
  design: KeyboardDesignModel;
  scales: Scale[];
  branches: Branch[];
  departments: Department[];
  plus: Plu[];
  onClose: () => void;
  onStatus: (msg: string) => void;
}

const INPUT_CLS =
  "w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/30";

export function SendKeyboardDialog({
  open,
  design,
  scales,
  branches,
  departments,
  plus,
  onClose,
  onStatus,
}: SendKeyboardDialogProps) {
  const { t, i18n } = useTranslation();
  const isEs = i18n.language.startsWith("es");
  const transport = useOpenScaleTransport();

  const [mode, setMode] = useState<KeyboardDeployMode>("branch");
  const [selectedBranchId, setSelectedBranchId] = useState<string>("");
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string>("");
  const [selectedScaleIds, setSelectedScaleIds] = useState<Set<string>>(new Set());
  const [scaleSearch, setScaleSearch] = useState("");
  const [includeUnassigned, setIncludeUnassigned] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [report, setReport] = useState<KeyboardDeployReport | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Initialize sensible defaults when the dialog opens
  useEffect(() => {
    if (!open) return;
    setReport(null);
    setErrorMessage(null);
    setScaleSearch("");
    if (!selectedBranchId && branches.length > 0) {
      setSelectedBranchId(branches[0]?.id ?? "");
    }
    if (!selectedDepartmentId && departments.length > 0) {
      setSelectedDepartmentId(departments[0]?.id ?? "");
    }
    if (branches.length === 0 && departments.length === 0) {
      setMode("individual");
    }
    setSelectedScaleIds((prev) => {
      if (prev.size > 0) return prev;
      const online = scales.filter((s) => s.status === "online").map((s) => s.id);
      return new Set(online.length > 0 ? online : scales.map((s) => s.id));
    });
  }, [open, branches, departments, scales, selectedBranchId, selectedDepartmentId]);

  const branchById = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);
  const deptById = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);

  const capability = useMemo(
    () => getKeyboardCapabilityProfile(design.capabilityId),
    [design.capabilityId],
  );

  // Enforce family compatibility: XM touchscreen XML designs -> XTi scales; XS/M/IM -> XS scales
  const expectedScaleFamily =
    capability?.scaleFamily === "XM" ? "avery_berkel_xti" : "avery_berkel_xs";
  const compatibleScales = useMemo(
    () => scales.filter((s) => s.family === expectedScaleFamily),
    [scales, expectedScaleFamily],
  );

  const validationErrors: KeyboardValidationIssue[] = useMemo(() => {
    if (!open) return [];
    return validateKeyboardDesign(design, { plus, departments }).filter(
      (i) => i.severity === "error",
    );
  }, [open, design, plus, departments]);

  const assignedKeyCount = useMemo(() => {
    let count = 0;
    for (const kb of design.keyboards) {
      const absorbedIds = new Set(kb.keys.flatMap((key) => key.contains));
      for (const k of kb.keys) {
        if (!absorbedIds.has(k.id) && k.operationId > 0) count += 1;
      }
    }
    return count;
  }, [design]);

  // Build the active KeyboardDeployTarget from UI state
  const activeTarget = useMemo<KeyboardDeployTarget | null>(() => {
    switch (mode) {
      case "branch":
        return selectedBranchId ? { mode: "branch", branch_id: selectedBranchId } : null;
      case "department":
        return selectedDepartmentId
          ? { mode: "department", department_id: selectedDepartmentId }
          : null;
      case "branch_department":
        return selectedBranchId && selectedDepartmentId
          ? {
              mode: "branch_department",
              branch_id: selectedBranchId,
              department_id: selectedDepartmentId,
            }
          : null;
      case "individual":
        return { mode: "individual", scale_ids: Array.from(selectedScaleIds) };
    }
  }, [mode, selectedBranchId, selectedDepartmentId, selectedScaleIds]);

  const targetScales = useMemo(() => {
    if (!activeTarget) return [];
    return filterScalesForKeyboardTarget(compatibleScales, activeTarget);
  }, [compatibleScales, activeTarget]);

  // Filtered scale list for Individual checkbox picker
  const searchableScales = useMemo(() => {
    const q = scaleSearch.trim().toLowerCase();
    if (!q) return compatibleScales;
    return compatibleScales.filter((s) => {
      const branch = s.branch_id ? branchById.get(s.branch_id) : undefined;
      const dept = s.department_id ? deptById.get(s.department_id) : undefined;
      return (
        s.name.toLowerCase().includes(q) ||
        s.ip_address.toLowerCase().includes(q) ||
        (branch?.name.toLowerCase().includes(q) ?? false) ||
        (dept?.name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [compatibleScales, scaleSearch, branchById, deptById]);

  const toggleIndividualScale = (id: string) => {
    setSelectedScaleIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSend = async () => {
    if (!activeTarget || targetScales.length === 0) return;
    setIsSending(true);
    setErrorMessage(null);
    setReport(null);
    try {
      const payload = buildKeyboardDeployPayload(design, { includeUnassigned });
      const res = transport.deployKeyboardDesign
        ? await transport.deployKeyboardDesign(activeTarget, payload)
        : await invoke<KeyboardDeployReport>("deploy_keyboard_design", {
            target: activeTarget,
            payload,
          });
      setReport(res);
      onStatus(
        t("keyboards.sendDialog.resultSummary", {
          succeeded: res.succeeded_scales,
          failed: res.failed_scales,
        }),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
      onStatus(`${isEs ? "Error al enviar teclado" : "Keyboard deploy error"}: ${msg}`);
    } finally {
      setIsSending(false);
    }
  };

  const modeTabs: Array<{
    id: KeyboardDeployMode;
    label: string;
    icon: typeof Building2;
  }> = [
    { id: "branch", label: t("keyboards.sendDialog.modeBranch"), icon: Building2 },
    { id: "department", label: t("keyboards.sendDialog.modeDepartment"), icon: FolderTree },
    {
      id: "branch_department",
      label: t("keyboards.sendDialog.modeBranchDepartment"),
      icon: Layers,
    },
    { id: "individual", label: t("keyboards.sendDialog.modeIndividual"), icon: Monitor },
  ];

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!isSending) onClose();
      }}
      title={t("keyboards.sendDialog.title")}
    >
      <div className="space-y-4">
        {/* Design Summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-foreground">{design.name}</span>
            <Badge variant="default" className="text-[10px]">
              #{design.menuId}
            </Badge>
            <Badge variant="default" className="text-[10px]">
              {capability.scaleName} · {isEs ? capability.variantNameEs : capability.variantName}
            </Badge>
          </div>
          <span className="text-muted-foreground">
            {isEs ? `${assignedKeyCount} teclas asignadas` : `${assignedKeyCount} assigned keys`}
          </span>
        </div>

        {/* Validation Warning */}
        {validationErrors.length > 0 && (
          <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-medium">
                {isEs
                  ? `Este diseño tiene ${validationErrors.length} error(es) de validación:`
                  : `This design has ${validationErrors.length} validation error(s):`}
              </p>
              <p className="mt-0.5 text-[11px] opacity-90">{validationErrors[0]?.message}</p>
            </div>
          </div>
        )}

        {/* 4 Target Mode Selector Tabs */}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {modeTabs.map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                disabled={isSending}
                onClick={() => {
                  setMode(tab.id);
                  setReport(null);
                  setErrorMessage(null);
                }}
                className={`flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium transition-colors ${
                  active
                    ? "border-primary bg-primary text-primary-foreground shadow-sm"
                    : "border-border bg-background text-foreground hover:bg-muted"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Mode-specific Controls */}
        {(mode === "branch" || mode === "branch_department") && (
          <div className="space-y-1">
            <label htmlFor="send-kb-branch" className="text-xs font-medium text-foreground">
              {t("keyboards.sendDialog.selectBranch")}
            </label>
            {branches.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t("keyboards.sendDialog.noBranches")}
              </p>
            ) : (
              <select
                id="send-kb-branch"
                className={INPUT_CLS}
                disabled={isSending}
                value={selectedBranchId}
                onChange={(e) => {
                  setSelectedBranchId(e.target.value);
                  setReport(null);
                }}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    [{b.code}] {b.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {(mode === "department" || mode === "branch_department") && (
          <div className="space-y-1">
            <label htmlFor="send-kb-dept" className="text-xs font-medium text-foreground">
              {t("keyboards.sendDialog.selectDepartment")}
            </label>
            {departments.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t("keyboards.sendDialog.noDepartments")}
              </p>
            ) : (
              <select
                id="send-kb-dept"
                className={INPUT_CLS}
                disabled={isSending}
                value={selectedDepartmentId}
                onChange={(e) => {
                  setSelectedDepartmentId(e.target.value);
                  setReport(null);
                }}
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    DID {d.did} — {d.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {mode === "individual" && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  className={`${INPUT_CLS} pl-7`}
                  placeholder={t("keyboards.sendDialog.searchScale")}
                  value={scaleSearch}
                  onChange={(e) => setScaleSearch(e.target.value)}
                  disabled={isSending}
                />
              </div>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isSending}
                  onClick={() =>
                    setSelectedScaleIds(
                      new Set(scales.filter((s) => s.status === "online").map((s) => s.id)),
                    )
                  }
                >
                  {t("keyboards.sendDialog.selectOnline")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isSending}
                  onClick={() => setSelectedScaleIds(new Set(scales.map((s) => s.id)))}
                >
                  {t("keyboards.sendDialog.selectAll")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isSending}
                  onClick={() => setSelectedScaleIds(new Set())}
                >
                  {t("keyboards.sendDialog.selectNone")}
                </Button>
              </div>
            </div>

            <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-border p-1.5">
              {searchableScales.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  {t("keyboards.sendDialog.noMatchingScales")}
                </p>
              ) : (
                searchableScales.map((s) => {
                  const checked = selectedScaleIds.has(s.id);
                  const branch = s.branch_id ? branchById.get(s.branch_id) : undefined;
                  const dept = s.department_id ? deptById.get(s.department_id) : undefined;
                  return (
                    <label
                      key={s.id}
                      className={`flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-xs transition-colors ${
                        checked ? "bg-primary/10" : "hover:bg-muted/60"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isSending}
                          onChange={() => toggleIndividualScale(s.id)}
                          className="h-3.5 w-3.5 rounded border-border"
                        />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{s.name}</div>
                          <div className="truncate text-[11px] text-muted-foreground">
                            {s.ip_address}
                            {branch ? ` · [${branch.code}] ${branch.name}` : ""}
                            {dept ? ` · DID ${dept.did} ${dept.name}` : ""}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge variant="default" className="text-[10px]">
                          {s.family === "avery_berkel_xti" ? "XTi" : "XS"}
                        </Badge>
                        <Badge
                          variant={s.status === "online" ? "success" : "default"}
                          className="text-[10px]"
                        >
                          {s.status === "online"
                            ? t("keyboards.sendDialog.onlineBadge")
                            : t("keyboards.sendDialog.offlineBadge")}
                        </Badge>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Target Scales Preview (for Branch / Department / Branch+Department modes) */}
        {mode !== "individual" && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">
                {t("keyboards.sendDialog.targetScalesTitle", { count: targetScales.length })}
              </span>
            </div>
            <div className="max-h-44 space-y-1 overflow-y-auto rounded-md border border-border p-1.5">
              {targetScales.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  {t("keyboards.sendDialog.noMatchingScales")}
                </p>
              ) : (
                targetScales.map((s) => {
                  const branch = s.branch_id ? branchById.get(s.branch_id) : undefined;
                  const dept = s.department_id ? deptById.get(s.department_id) : undefined;
                  return (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-2 rounded bg-muted/30 px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">{s.name}</div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {s.ip_address}
                          {branch ? ` · [${branch.code}] ${branch.name}` : ""}
                          {dept ? ` · DID ${dept.did} ${dept.name}` : ""}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge variant="default" className="text-[10px]">
                          {s.family === "avery_berkel_xti" ? "XTi" : "XS"}
                        </Badge>
                        <Badge
                          variant={s.status === "online" ? "success" : "default"}
                          className="text-[10px]"
                        >
                          {s.status === "online"
                            ? t("keyboards.sendDialog.onlineBadge")
                            : t("keyboards.sendDialog.offlineBadge")}
                        </Badge>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Option: Clear unassigned keys */}
        <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
          <input
            type="checkbox"
            checked={includeUnassigned}
            disabled={isSending}
            onChange={(e) => setIncludeUnassigned(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-border"
          />
          <span>{t("keyboards.sendDialog.includeUnassigned")}</span>
        </label>

        {/* Error banner */}
        {errorMessage && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {errorMessage}
          </div>
        )}

        {/* Deployment Results */}
        {report && (
          <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
            <div className="flex items-center justify-between text-xs font-medium">
              <span>
                {t("keyboards.sendDialog.resultSummary", {
                  succeeded: report.succeeded_scales,
                  failed: report.failed_scales,
                })}
              </span>
              <Badge
                variant={report.failed_scales === 0 ? "success" : "warning"}
                className="text-[10px]"
              >
                {report.succeeded_scales}/{report.total_scales}
              </Badge>
            </div>
            <div className="max-h-36 space-y-1 overflow-y-auto">
              {report.results.map((r) => (
                <div
                  key={r.scale_id}
                  className="flex items-start justify-between gap-2 rounded border border-border/60 bg-background px-2.5 py-1.5 text-xs"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    {r.success ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    ) : (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate font-medium">{r.scale_name}</div>
                      {r.success ? (
                        <div className="text-[11px] text-muted-foreground">
                          {t("keyboards.sendDialog.keysSentCount", { count: r.keys_sent })}
                        </div>
                      ) : (
                        <div className="break-words text-[11px] text-destructive">
                          {r.error ?? "Error"}
                        </div>
                      )}
                    </div>
                  </div>
                  <Badge
                    variant={r.success ? "success" : "danger"}
                    className="shrink-0 text-[10px]"
                  >
                    {r.success ? "OK" : r.aborted_offline ? "Offline" : "Error"}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
          <Button variant="outline" size="sm" disabled={isSending} onClick={onClose}>
            {t("common.close")}
          </Button>
          <Button
            size="sm"
            disabled={isSending || targetScales.length === 0}
            onClick={() => void handleSend()}
          >
            {isSending ? (
              <>
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                {t("keyboards.sendDialog.sending")}
              </>
            ) : (
              <>
                <Send className="mr-1.5 h-3.5 w-3.5" />
                {t("keyboards.sendDialog.sendNow", { count: targetScales.length })}
              </>
            )}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
