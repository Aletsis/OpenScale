import {
  type Branch,
  type BranchOperator,
  DEFAULT_STORE_ID,
  type KeyboardDeployPayload,
  type KeyboardDeployTarget,
  type KeyboardDesignModel,
  type OperatorSyncReport,
  type Scale,
  applyOperatorKeysToDesign,
  getKeyboardCapabilityProfile,
} from "@openscale/client";
import { Badge, Button, Dialog, useOpenScaleTransport } from "@openscale/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  Download,
  Grid3X3,
  Keyboard,
  RotateCcw,
  Save,
  Search,
  Send,
  Trash2,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { OperatorKeyPickerDialog } from "./OperatorKeyPickerDialog.js";

const MAX_OPERATORS = 99;
const MAX_SCALE_PAYROLL_LEN = 16;
const MAX_SCALE_PIN_LEN = 7;
const SECURITY_LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
const KTY_XS_STANDARD = 54;
const KTY_XS_TK = 55;
const KEYBOARD_DESIGNS_STORAGE_KEY = "openscale.keyboardDesigns";
const KEYBOARD_DESIGNS_APP_SETTING_KEY = "keyboard_designs";

function maxKeyPositionForType(kty: number): number {
  return kty === KTY_XS_TK ? 104 : 58;
}

function loadLocalKeyboardDesigns(): KeyboardDesignModel[] {
  try {
    const raw = window.localStorage.getItem(KEYBOARD_DESIGNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as KeyboardDesignModel[]) : [];
  } catch {
    return [];
  }
}

function saveLocalKeyboardDesigns(designs: KeyboardDesignModel[]) {
  try {
    window.localStorage.setItem(KEYBOARD_DESIGNS_STORAGE_KEY, JSON.stringify(designs));
  } catch {
    // Ignore storage quota errors
  }
}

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
  key_keyboard_type: number | null;
  key_position: number | null;
}

interface DraftRow extends OperatorDraftFields {
  operator_id: number;
  existing?: BranchOperator;
}

type FilterMode = "all" | "configured" | "dirty";

const INPUT_BASE_CLASS =
  "rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground transition-colors placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

const INPUT_CLASS = `w-full ${INPUT_BASE_CLASS}`;

const SELECT_COMPACT_BASE_CLASS =
  "rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

const SELECT_COMPACT_CLASS = `w-full ${SELECT_COMPACT_BASE_CLASS}`;

function isRowConfigured(row: OperatorDraftFields): boolean {
  return (
    row.payroll_number.trim() !== "" ||
    row.name.trim() !== "" ||
    row.pin.trim() !== "" ||
    row.security_level !== 0 ||
    row.training_mode ||
    !row.logged_on ||
    row.key_position !== null
  );
}

function isRowDirty(row: DraftRow): boolean {
  const origPayroll = row.existing?.payroll_number ?? "";
  const origName = row.existing?.name ?? "";
  const origPin = row.existing?.pin ?? "";
  const origSecurity = row.existing?.security_level ?? 0;
  const origTraining = row.existing?.training_mode ?? false;
  const origLoggedOn = row.existing?.logged_on ?? true;
  const origKeyPos = row.existing?.key_position ?? null;
  const origKeyType =
    origKeyPos !== null ? (row.existing?.key_keyboard_type ?? KTY_XS_STANDARD) : null;
  const curKeyPos = row.key_position;
  const curKeyType = curKeyPos !== null ? (row.key_keyboard_type ?? KTY_XS_STANDARD) : null;
  return (
    row.payroll_number.trim() !== origPayroll ||
    row.name.trim() !== origName ||
    row.pin.trim() !== origPin ||
    row.security_level !== origSecurity ||
    row.training_mode !== origTraining ||
    row.logged_on !== origLoggedOn ||
    curKeyType !== origKeyType ||
    curKeyPos !== origKeyPos
  );
}

export function OperatorsView({ branches, scales, onSuccess, onError }: OperatorsViewProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const transport = useOpenScaleTransport();
  const [selectedBranchId, setSelectedBranchId] = useState<string>(branches[0]?.id ?? "");
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [drafts, setDrafts] = useState<Record<number, OperatorDraftFields>>({});
  const [importScaleId, setImportScaleId] = useState<string>("");
  const [syncTargetScaleId, setSyncTargetScaleId] = useState<string>("all_branch");
  const [onlyConfiguredSync, setOnlyConfiguredSync] = useState<boolean>(false);
  const [syncKeys, setSyncKeys] = useState<boolean>(true);
  const [copySourceBranchId, setCopySourceBranchId] = useState<string>("");
  const [lastSyncReport, setLastSyncReport] = useState<OperatorSyncReport | null>(null);
  const [showApplyDesignDialog, setShowApplyDesignDialog] = useState(false);
  const [keyPickerOperatorId, setKeyPickerOperatorId] = useState<number | null>(null);
  const [savedDesigns, setSavedDesigns] = useState<KeyboardDesignModel[]>([]);
  const [selectedDesignId, setSelectedDesignId] = useState<string>("");
  const [isApplyingDesign, setIsApplyingDesign] = useState(false);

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
    queryFn: () => transport.listBranchOperators?.(selectedBranchId) ?? Promise.resolve([]),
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
        key_keyboard_type: draft ? draft.key_keyboard_type : (existing?.key_keyboard_type ?? null),
        key_position: draft ? draft.key_position : (existing?.key_position ?? null),
        existing,
      });
    }
    return result;
  }, [savedBySlot, drafts]);

  const dirtyRows = useMemo(() => rows.filter(isRowDirty), [rows]);

  const configuredCount = useMemo(() => rows.filter(isRowConfigured).length, [rows]);

  const assignedKeyRows = useMemo(
    () => rows.filter((r) => r.key_position !== null && r.key_keyboard_type !== null),
    [rows],
  );

  const keyConflicts = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const row of assignedKeyRows) {
      const key = `${row.key_keyboard_type}:${row.key_position}`;
      const list = map.get(key) ?? [];
      list.push(row.operator_id);
      map.set(key, list);
    }
    return map;
  }, [assignedKeyRows]);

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
      const keyLabel =
        row.key_position !== null
          ? `${row.key_keyboard_type === KTY_XS_TK ? "xs tk" : "xs 58"} t${row.key_position} tecla ${row.key_position}`
          : "";
      return (
        String(row.operator_id).includes(q) ||
        row.payroll_number.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        row.pin.toLowerCase().includes(q) ||
        modeLabel.includes(q) ||
        sessionLabel.includes(q) ||
        keyLabel.includes(q)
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
        key_keyboard_type: existing?.key_keyboard_type ?? null,
        key_position: existing?.key_position ?? null,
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
        const keyKeyboardType =
          row.key_position !== null
            ? row.key_keyboard_type === KTY_XS_TK
              ? KTY_XS_TK
              : KTY_XS_STANDARD
            : null;
        const keyPosition =
          row.key_position !== null && keyKeyboardType !== null
            ? Math.max(
                1,
                Math.min(maxKeyPositionForType(keyKeyboardType), Math.trunc(row.key_position)),
              )
            : null;
        const isEmpty = !isRowConfigured({
          payroll_number: payroll,
          name,
          pin,
          security_level: securityLevel,
          training_mode: row.training_mode,
          logged_on: row.logged_on,
          key_keyboard_type: keyKeyboardType,
          key_position: keyPosition,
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
            key_keyboard_type: keyKeyboardType,
            key_position: keyPosition,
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
        await transport.upsertBranchOperatorsBatch?.(selectedBranchId, toUpsert);
      }
      for (const opId of toDelete) {
        await transport.deleteBranchOperator?.(selectedBranchId, opId);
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
      if (!transport.importOperatorsFromScale) {
        throw new Error("importOperatorsFromScale is not supported by this transport");
      }
      return transport.importOperatorsFromScale(importScaleId, selectedBranchId);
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
      if (!transport.copyBranchOperators) {
        throw new Error("copyBranchOperators is not supported by this transport");
      }
      return transport.copyBranchOperators(copySourceBranchId, selectedBranchId);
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
      if (!transport.syncBranchOperators) {
        throw new Error("syncBranchOperators is not supported by this transport");
      }
      return transport.syncBranchOperators(
        selectedBranchId,
        scaleIds,
        null,
        onlyConfiguredSync,
        syncKeys,
      );
    },
    onSuccess: (report) => {
      setLastSyncReport(report);
      if (report.scale_results.length === 0) {
        onError(t("operators.messages.noXsScales"));
        return;
      }
      const totalUpdated = report.scale_results.reduce((acc, r) => acc + r.updated, 0);
      const totalFailed = report.scale_results.reduce(
        (acc, r) => acc + r.failed + (r.keys_failed ?? 0),
        0,
      );
      const totalKeysUpdated = report.scale_results.reduce(
        (acc, r) => acc + (r.keys_updated ?? 0),
        0,
      );
      if (totalFailed === 0) {
        onSuccess(
          totalKeysUpdated > 0
            ? t("operators.messages.syncSuccessWithKeys", {
                scales: report.scale_results.length,
                updated: totalUpdated,
                keys: totalKeysUpdated,
              })
            : t("operators.messages.syncSuccess", {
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

  const sendSingleKeyMutation = useMutation({
    mutationFn: async (row: DraftRow) => {
      if (!selectedBranchId || row.key_position === null || row.key_keyboard_type === null) {
        throw new Error(t("operators.messages.selectBranch"));
      }
      if (isRowDirty(row)) {
        await saveAllMutation.mutateAsync([row]);
      }
      const target: KeyboardDeployTarget =
        syncTargetScaleId === "all_branch"
          ? { mode: "branch", branch_id: selectedBranchId }
          : { mode: "individual", scale_ids: [syncTargetScaleId] };
      const kty = row.key_keyboard_type === KTY_XS_TK ? KTY_XS_TK : KTY_XS_STANDARD;
      const payload: KeyboardDeployPayload = {
        design_id: `operator-key-${selectedBranchId}-${row.operator_id}`,
        design_name: `Op. ${row.operator_id}`,
        menu_id: 1,
        keyboard_type: kty,
        keys: [
          {
            keyboard_id: 1,
            keyboard_type: kty,
            key_position: row.key_position,
            operation_id: 302,
            xs_scale_code: null,
            reference1: row.operator_id,
            reference2: 0,
            active: true,
          },
        ],
        xml: "",
      };
      if (!transport.deployKeyboardDesign) {
        throw new Error("deployKeyboardDesign is not supported by this transport");
      }
      const report = await transport.deployKeyboardDesign(target, payload);
      return { row, report };
    },
    onSuccess: ({ row, report }) => {
      if (report.total_scales === 0) {
        onError(t("operators.messages.noXsScales"));
        return;
      }
      const keyLabel = `${row.key_keyboard_type === KTY_XS_TK ? "TK" : "XS"} #${row.key_position}`;
      if (report.failed_scales === 0) {
        onSuccess(
          t("operators.messages.keySent", {
            key: keyLabel,
            op: row.operator_id,
            scales: report.succeeded_scales,
          }),
        );
      } else {
        onError(
          t("operators.messages.keySendPartialError", {
            key: keyLabel,
            op: row.operator_id,
            succeeded: report.succeeded_scales,
            failed: report.failed_scales,
          }),
        );
      }
    },
    onError: (err) => onError(String(err)),
  });

  const compatibleDesigns = useMemo(
    () =>
      savedDesigns.filter((d) => {
        const kty = d.keyboardType || getKeyboardCapabilityProfile(d.capabilityId).keyboardType;
        return kty === KTY_XS_STANDARD || kty === KTY_XS_TK;
      }),
    [savedDesigns],
  );

  const selectedDesign = useMemo(
    () => compatibleDesigns.find((d) => d.id === selectedDesignId) ?? compatibleDesigns[0] ?? null,
    [compatibleDesigns, selectedDesignId],
  );

  const selectedDesignKty = selectedDesign
    ? selectedDesign.keyboardType ||
      getKeyboardCapabilityProfile(selectedDesign.capabilityId).keyboardType
    : null;

  const matchingKeysForSelectedDesign = useMemo(() => {
    if (selectedDesignKty === null) return 0;
    return assignedKeyRows.filter((r) => r.key_keyboard_type === selectedDesignKty).length;
  }, [assignedKeyRows, selectedDesignKty]);

  const loadKeyboardDesigns = async (): Promise<KeyboardDesignModel[]> => {
    let designs = loadLocalKeyboardDesigns();
    try {
      const raw = (await transport.getAppSetting?.(KEYBOARD_DESIGNS_APP_SETTING_KEY)) ?? null;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          designs = parsed as KeyboardDesignModel[];
        }
      }
    } catch {
      // Fallback to localStorage designs
    }
    setSavedDesigns(designs);
    return designs;
  };

  const openKeyPicker = async (operatorId: number) => {
    setKeyPickerOperatorId(operatorId);
    await loadKeyboardDesigns();
  };

  const openApplyDesignDialog = async () => {
    const designs = await loadKeyboardDesigns();
    const firstCompat = designs.find((d) => {
      const kty = d.keyboardType || getKeyboardCapabilityProfile(d.capabilityId).keyboardType;
      return kty === KTY_XS_STANDARD || kty === KTY_XS_TK;
    });
    setSelectedDesignId(firstCompat?.id ?? "");
    setShowApplyDesignDialog(true);
  };

  const handleApplyToDesign = async () => {
    if (!selectedDesign) return;
    setIsApplyingDesign(true);
    try {
      const assignments = assignedKeyRows.map((row) => ({
        operatorId: row.operator_id,
        keyboardType: row.key_keyboard_type ?? KTY_XS_STANDARD,
        keyPosition: row.key_position ?? 1,
        label: row.name.trim() || row.payroll_number.trim() || `Op. ${row.operator_id}`,
      }));
      const result = applyOperatorKeysToDesign(selectedDesign, assignments);
      const nextList = savedDesigns.map((d) => (d.id === selectedDesign.id ? result.design : d));
      setSavedDesigns(nextList);
      saveLocalKeyboardDesigns(nextList);
      try {
        await transport.setAppSetting?.(KEYBOARD_DESIGNS_APP_SETTING_KEY, JSON.stringify(nextList));
      } catch {
        // Non-Tauri browser preview: localStorage already updated
      }
      setShowApplyDesignDialog(false);
      onSuccess(
        t("operators.applyDesign.applied", {
          applied: result.appliedCount,
          name: selectedDesign.name,
        }),
      );
    } catch (err) {
      onError(String(err));
    } finally {
      setIsApplyingDesign(false);
    }
  };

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
            <Button
              size="sm"
              variant="outline"
              onClick={() => void openApplyDesignDialog()}
              disabled={assignedKeyRows.length === 0}
            >
              <Keyboard className="h-3.5 w-3.5" />
              {t("operators.applyDesign.button")}
            </Button>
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

              <label className="flex items-center gap-2 pb-1.5 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={syncKeys}
                  onChange={(ev) => setSyncKeys(ev.target.checked)}
                  className="h-4 w-4 rounded border-border accent-primary"
                />
                {t("operators.sync.includeKeys", { count: assignedKeyRows.length })}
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
                    {(res.keys_updated ?? 0) > 0
                      ? t("operators.sync.keysOkPart", { keys: res.keys_updated ?? 0 })
                      : ""}
                    {res.failed + (res.keys_failed ?? 0) > 0
                      ? t("operators.sync.failedPart", {
                          failed: res.failed + (res.keys_failed ?? 0),
                        })
                      : ""}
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
        <div className="relative flex-1 min-w-[220px] max-w-md">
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
        <div className="min-h-[340px] max-h-[calc(100vh-21rem)] overflow-auto">
          <table className="w-full min-w-[1220px] border-collapse text-sm">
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
                <th
                  className="w-56 min-w-[216px] px-2.5 py-2.5"
                  title={t("operators.columns.keyTooltip")}
                >
                  {t("operators.columns.key")}
                </th>
                <th className="w-28 px-2.5 py-2.5">{t("operators.columns.status")}</th>
                <th className="w-24 px-2.5 py-2.5 text-right">{t("operators.columns.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-sm text-muted-foreground">
                    {t("operators.table.empty")}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const dirty = isRowDirty(row);
                  const configured = isRowConfigured(row);
                  const conflictOps =
                    row.key_keyboard_type !== null && row.key_position !== null
                      ? (
                          keyConflicts.get(`${row.key_keyboard_type}:${row.key_position}`) ?? []
                        ).filter((id) => id !== row.operator_id)
                      : [];
                  const maxKeyPos = maxKeyPositionForType(row.key_keyboard_type ?? KTY_XS_STANDARD);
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
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <select
                            aria-label={`${t("operators.columns.key")} ${row.operator_id}`}
                            value={row.key_keyboard_type ?? ""}
                            onChange={(ev) => {
                              const raw = ev.target.value;
                              if (!raw) {
                                updateDraft(row.operator_id, {
                                  key_keyboard_type: null,
                                  key_position: null,
                                });
                              } else {
                                const kty = Number(raw);
                                const maxPos = maxKeyPositionForType(kty);
                                const nextPos =
                                  row.key_position !== null
                                    ? Math.min(row.key_position, maxPos)
                                    : Math.min(row.operator_id, maxPos);
                                updateDraft(row.operator_id, {
                                  key_keyboard_type: kty,
                                  key_position: nextPos,
                                });
                              }
                            }}
                            className={`${SELECT_COMPACT_BASE_CLASS} w-[84px] shrink-0`}
                          >
                            <option value="">{t("operators.table.keyNone")}</option>
                            <option value={KTY_XS_STANDARD}>{t("operators.table.keyXs58")}</option>
                            <option value={KTY_XS_TK}>{t("operators.table.keyXsTk")}</option>
                          </select>
                          {row.key_keyboard_type !== null && (
                            <input
                              type="number"
                              min={1}
                              max={maxKeyPos}
                              value={row.key_position ?? ""}
                              onChange={(ev) => {
                                const raw = ev.target.value.trim();
                                if (!raw) {
                                  updateDraft(row.operator_id, { key_position: null });
                                  return;
                                }
                                const parsed = Number.parseInt(raw, 10);
                                if (Number.isFinite(parsed)) {
                                  const clamped = Math.max(1, Math.min(maxKeyPos, parsed));
                                  updateDraft(row.operator_id, { key_position: clamped });
                                }
                              }}
                              placeholder={t("operators.table.keyPosPlaceholder", {
                                max: maxKeyPos,
                              })}
                              className={`${INPUT_BASE_CLASS} w-14 shrink-0 px-2 py-1 text-xs font-mono tabular-nums ${
                                conflictOps.length > 0
                                  ? "border-amber-500 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                                  : ""
                              }`}
                            />
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 shrink-0 px-2"
                            title={t("operators.table.openKeyPickerTitle")}
                            aria-label={t("operators.table.openKeyPickerTitle")}
                            onClick={() => void openKeyPicker(row.operator_id)}
                          >
                            <Grid3X3 className="h-3.5 w-3.5 text-primary" />
                          </Button>
                          {conflictOps.length > 0 && (
                            <span
                              title={t("operators.table.keyDuplicateTooltip", {
                                others: conflictOps.map((id) => `#${id}`).join(", "),
                              })}
                              className="shrink-0 text-amber-600 dark:text-amber-400"
                            >
                              <AlertTriangle className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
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
                          {row.key_position !== null && row.key_keyboard_type !== null && (
                            <Button
                              size="sm"
                              variant="ghost"
                              title={t("operators.table.sendKeyTitle")}
                              aria-label={t("operators.table.sendKeyTitle")}
                              disabled={
                                sendSingleKeyMutation.isPending ||
                                (syncTargetScaleId === "all_branch" && branchScalesXs.length === 0)
                              }
                              onClick={() => sendSingleKeyMutation.mutate(row)}
                            >
                              <Keyboard className="h-3.5 w-3.5 text-primary" />
                            </Button>
                          )}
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
                                  key_keyboard_type: null,
                                  key_position: null,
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

      <OperatorKeyPickerDialog
        open={keyPickerOperatorId !== null}
        onClose={() => setKeyPickerOperatorId(null)}
        targetOperator={
          keyPickerOperatorId !== null
            ? (rows.find((r) => r.operator_id === keyPickerOperatorId) ?? null)
            : null
        }
        allOperators={rows}
        savedDesigns={savedDesigns}
        onAssign={(operatorId, keyboardType, keyPosition, unassignOperatorIds) => {
          for (const otherId of unassignOperatorIds) {
            updateDraft(otherId, { key_keyboard_type: null, key_position: null });
          }
          updateDraft(operatorId, {
            key_keyboard_type: keyboardType,
            key_position: keyPosition,
          });
        }}
        onUnassign={(operatorId) => {
          updateDraft(operatorId, { key_keyboard_type: null, key_position: null });
        }}
      />

      <Dialog
        open={showApplyDesignDialog}
        onClose={() => setShowApplyDesignDialog(false)}
        title={t("operators.applyDesign.title")}
      >
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">{t("operators.applyDesign.description")}</p>

          {compatibleDesigns.length === 0 ? (
            <div className="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              {t("operators.applyDesign.noDesigns")}
            </div>
          ) : (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  {t("operators.applyDesign.selectLabel")}
                </span>
                <select
                  value={selectedDesign?.id ?? ""}
                  onChange={(ev) => setSelectedDesignId(ev.target.value)}
                  className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground"
                >
                  {compatibleDesigns.map((d) => {
                    const kty =
                      d.keyboardType || getKeyboardCapabilityProfile(d.capabilityId).keyboardType;
                    return (
                      <option key={d.id} value={d.id}>
                        {d.name} (
                        {kty === KTY_XS_TK
                          ? t("operators.table.keyXsTk")
                          : t("operators.table.keyXs58")}
                        )
                      </option>
                    );
                  })}
                </select>
              </label>

              {selectedDesignKty !== null && (
                <p className="text-xs text-muted-foreground">
                  {t("operators.applyDesign.matchingSummary", {
                    matching: matchingKeysForSelectedDesign,
                    total: assignedKeyRows.length,
                    kty:
                      selectedDesignKty === KTY_XS_TK
                        ? t("operators.table.keyXsTk")
                        : t("operators.table.keyXs58"),
                  })}
                </p>
              )}
            </>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowApplyDesignDialog(false)}
              disabled={isApplyingDesign}
            >
              {t("operators.applyDesign.cancel")}
            </Button>
            <Button
              size="sm"
              onClick={() => void handleApplyToDesign()}
              disabled={isApplyingDesign || !selectedDesign || matchingKeysForSelectedDesign === 0}
            >
              <Keyboard className="h-3.5 w-3.5" />
              {t("operators.applyDesign.apply")}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
