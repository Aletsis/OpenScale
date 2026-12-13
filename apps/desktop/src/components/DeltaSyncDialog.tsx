import type {
  Branch,
  DeltaSyncPreview,
  Department,
  Scale,
  SyncReport,
  ZeroDeptPolicy,
} from "@openscale/client";
import { Badge, Button, Dialog, useOpenScaleTransport } from "@openscale/ui";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

const ZERO_DEPT_CHOICE_STORAGE_KEY = "openscale.sync.zeroDept.v1";

interface ZeroDeptChoice {
  mode: ZeroDeptPolicy["mode"];
  targetDid: number;
}

function loadZeroDeptChoice(): ZeroDeptChoice {
  try {
    const raw = window.localStorage.getItem(ZERO_DEPT_CHOICE_STORAGE_KEY);
    const saved = raw ? (JSON.parse(raw) as Partial<ZeroDeptChoice> | null) : null;
    const did = saved?.targetDid;
    return {
      mode: saved?.mode === "remap" ? "remap" : "skip",
      targetDid: typeof did === "number" && Number.isInteger(did) && did >= 1 ? did : 1,
    };
  } catch {
    return { mode: "skip", targetDid: 1 };
  }
}

function saveZeroDeptChoice(choice: ZeroDeptChoice) {
  try {
    window.localStorage.setItem(ZERO_DEPT_CHOICE_STORAGE_KEY, JSON.stringify(choice));
  } catch {
    // The choice still applies until the app closes.
  }
}

interface DeltaSyncDialogProps {
  open: boolean;
  scales: Scale[];
  branches: Branch[];
  initialScaleId?: string | null;
  onClose: () => void;
  onCompleted: (reports: Array<{ scale: Scale; report: SyncReport }>) => void;
}

export function DeltaSyncDialog({
  open,
  scales,
  branches,
  initialScaleId,
  onClose,
  onCompleted,
}: DeltaSyncDialogProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();
  const [branchFilter, setBranchFilter] = useState<string>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [includeDeletes, setIncludeDeletes] = useState(false);
  const [previews, setPreviews] = useState<Record<string, DeltaSyncPreview>>({});
  const [departments, setDepartments] = useState<Department[]>([]);
  // Remembered across restarts: going back to "skip" unnoticed would turn the PLUs remapped
  // earlier into pending deletions.
  const [zeroDeptChoice, setZeroDeptChoice] = useState(loadZeroDeptChoice);
  const { mode: zeroDeptMode, targetDid: remapTargetDid } = zeroDeptChoice;
  const chooseZeroDept = (change: Partial<ZeroDeptChoice>) => {
    const next = { ...zeroDeptChoice, ...change };
    setZeroDeptChoice(next);
    saveZeroDeptChoice(next);
  };
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [isSending, setIsSending] = useState(false);

  const validXtiDepartments = useMemo(
    () => departments.filter((d) => d.did >= 1).sort((a, b) => a.did - b.did),
    [departments],
  );

  useEffect(() => {
    if (!open || !transport.listDepartments) {
      return;
    }
    void transport
      .listDepartments()
      .then((list) => {
        setDepartments(list);
        const firstValid = list.filter((d) => d.did >= 1).sort((a, b) => a.did - b.did)[0];
        setZeroDeptChoice((prev) =>
          list.some((d) => d.did === prev.targetDid)
            ? prev
            : { ...prev, targetDid: firstValid?.did ?? 1 },
        );
      })
      .catch(() => {
        // Keep the current target department
      });
  }, [open, transport]);

  const visibleScales = useMemo(() => {
    if (branchFilter === "all") {
      return scales;
    }
    return scales.filter((s) => s.branch_id === branchFilter);
  }, [scales, branchFilter]);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (initialScaleId) {
      setSelectedIds(new Set([initialScaleId]));
    } else {
      setSelectedIds(new Set(scales.filter((s) => s.status === "online").map((s) => s.id)));
    }
  }, [open, initialScaleId, scales]);

  const remapDid = zeroDeptMode === "remap" ? Math.max(1, remapTargetDid) : null;
  const activeZeroDeptPolicy = useMemo<ZeroDeptPolicy>(
    () => (remapDid === null ? { mode: "skip" } : { mode: "remap", target_did: remapDid }),
    [remapDid],
  );

  // Only the latest request may update the counts: an older one may be for another policy.
  const previewRequest = useRef(0);
  const loadPreviews = useCallback(async () => {
    const request = ++previewRequest.current;
    if (!transport.previewDeltaSync || visibleScales.length === 0) {
      setIsLoadingPreview(false);
      return;
    }
    setIsLoadingPreview(true);
    try {
      const next: Record<string, DeltaSyncPreview> = {};
      await Promise.all(
        visibleScales.map(async (scale) => {
          try {
            const preview = await transport.previewDeltaSync?.(scale.id, activeZeroDeptPolicy);
            if (preview) {
              next[scale.id] = preview;
            }
          } catch {
            // Skip failed preview
          }
        }),
      );
      if (request === previewRequest.current) {
        setPreviews(next);
      }
    } finally {
      if (request === previewRequest.current) {
        setIsLoadingPreview(false);
      }
    }
  }, [transport, visibleScales, activeZeroDeptPolicy]);

  useEffect(() => {
    if (open) {
      void loadPreviews();
    }
  }, [open, loadPreviews]);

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

  const selectedList = useMemo(
    () => visibleScales.filter((s) => selectedIds.has(s.id)),
    [visibleScales, selectedIds],
  );

  const selectedZeroDeptPlus = useMemo(() => {
    const seen = new Map<number, { plu: number; description: string }>();
    for (const s of selectedList) {
      const list = previews[s.id]?.zero_dept_plus ?? [];
      for (const p of list) {
        seen.set(p.key.plu, { plu: p.key.plu, description: p.description });
      }
    }
    return Array.from(seen.values());
  }, [selectedList, previews]);

  const totalPendingToSend = useMemo(() => {
    return selectedList.reduce((acc, s) => {
      const p = previews[s.id];
      if (!p) {
        return acc;
      }
      return (
        acc +
        p.new_plus.length +
        p.modified_plus.length +
        (includeDeletes ? p.deleted_keys.length : 0)
      );
    }, 0);
  }, [selectedList, previews, includeDeletes]);

  const handleSend = async () => {
    if (selectedList.length === 0) {
      return;
    }
    setIsSending(true);
    try {
      let reports: Array<{ scale: Scale; report: SyncReport }>;
      if (transport.syncScalesBatch) {
        const batch = await transport.syncScalesBatch(
          selectedList.map((s) => s.id),
          "delta",
          includeDeletes,
          activeZeroDeptPolicy,
        );
        const byId = new Map(batch.map((r) => [r.scale_id, r]));
        reports = selectedList.map((scale) => ({
          scale,
          report: byId.get(scale.id) ?? {
            scale_id: scale.id,
            mode: "delta",
            total_catalog_plus: 0,
            sent_plus: 0,
            skipped_unchanged: 0,
            failed_plus: 1,
            deleted_plus: 0,
            aborted_offline: true,
            failures: [
              {
                entity_type: "scale",
                entity_key: scale.id,
                action: "sync",
                error: t("scales.deltaSyncDialog.noReportError"),
                error_kind: "other",
                retryable: false,
              },
            ],
          },
        }));
      } else {
        reports = await Promise.all(
          selectedList.map(async (scale): Promise<{ scale: Scale; report: SyncReport }> => {
            try {
              const report = transport.syncScaleWithOptions
                ? await transport.syncScaleWithOptions(
                    scale.id,
                    "delta",
                    includeDeletes,
                    activeZeroDeptPolicy,
                  )
                : await transport.syncScale(scale.id, "delta");
              return { scale, report };
            } catch (err) {
              return {
                scale,
                report: {
                  scale_id: scale.id,
                  mode: "delta",
                  total_catalog_plus: 0,
                  sent_plus: 0,
                  skipped_unchanged: 0,
                  failed_plus: 1,
                  deleted_plus: 0,
                  aborted_offline: true,
                  failures: [
                    {
                      entity_type: "scale",
                      entity_key: scale.id,
                      action: "sync",
                      error: String(err),
                      error_kind: "network",
                      retryable: true,
                    },
                  ],
                },
              };
            }
          }),
        );
      }
      onCompleted(reports);
      onClose();
    } finally {
      setIsSending(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("scales.deltaSyncDialog.title")}
      description={t("scales.deltaSyncDialog.description")}
      size="lg"
      closeLabel={t("common.close")}
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={isSending}>
            {t("common.cancel")}
          </Button>
          <Button
            size="sm"
            disabled={isSending || isLoadingPreview || selectedList.length === 0}
            onClick={() => void handleSend()}
          >
            {isSending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            {isSending
              ? t("scales.deltaSyncDialog.sending")
              : t("scales.deltaSyncDialog.sendButton", {
                  ops: totalPendingToSend,
                  scales: selectedList.length,
                })}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t("scales.filters.branchAria")}
              value={branchFilter}
              onChange={(ev) => setBranchFilter(ev.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1 text-xs"
            >
              <option value="all">{t("scales.deltaSyncDialog.allBranches")}</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  [{b.code}] {b.name}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setSelectedIds(new Set(visibleScales.map((s) => s.id)))}
            >
              {t("scales.deltaSyncDialog.selectAll")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void loadPreviews()}>
              <RefreshCw
                className={isLoadingPreview ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"}
              />
              {t("scales.deltaSyncDialog.recalculate")}
            </Button>
          </div>

          <label className="flex cursor-pointer items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              checked={includeDeletes}
              onChange={(ev) => setIncludeDeletes(ev.target.checked)}
              className="h-3.5 w-3.5 accent-primary"
            />
            <Trash2 className="h-3.5 w-3.5 text-destructive" />
            <span>{t("scales.deltaSyncDialog.includeDeletes")}</span>
          </label>
        </div>

        {selectedZeroDeptPlus.length > 0 && (
          <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-100">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1">
                <p className="font-semibold">
                  {selectedZeroDeptPlus.length} PLU(s) tienen Departamento 0 (no soportado en XTi;
                  requiere DID &ge; 1)
                </p>
                <p className="text-[11px] opacity-90">
                  Ejemplos:{" "}
                  {selectedZeroDeptPlus
                    .slice(0, 3)
                    .map((p) => `0:${p.plu} ${p.description}`)
                    .join(" · ")}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-4 pl-6">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="radio"
                  name="xti-zero-dept-policy"
                  checked={zeroDeptMode === "skip"}
                  onChange={() => chooseZeroDept({ mode: "skip" })}
                  className="accent-primary"
                />
                <span>Omitir PLUs con DID = 0 (recomendado)</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="radio"
                  name="xti-zero-dept-policy"
                  checked={zeroDeptMode === "remap"}
                  onChange={() => chooseZeroDept({ mode: "remap" })}
                  className="accent-primary"
                />
                <span>Remapear en vuelo a:</span>
                <select
                  disabled={zeroDeptMode !== "remap"}
                  value={remapTargetDid}
                  onChange={(ev) => chooseZeroDept({ targetDid: Number(ev.target.value) || 1 })}
                  className="rounded border border-amber-400/70 bg-white px-2 py-0.5 text-xs text-slate-900 disabled:opacity-50 dark:bg-slate-900 dark:text-slate-100"
                >
                  {validXtiDepartments.length > 0 ? (
                    validXtiDepartments.map((d) => (
                      <option key={d.id} value={d.did}>
                        Depto {d.did} — {d.name}
                      </option>
                    ))
                  ) : (
                    <option value={remapTargetDid}>
                      Depto {remapTargetDid}
                      {remapTargetDid === 1 ? " (predeterminado)" : ""}
                    </option>
                  )}
                </select>
              </label>
            </div>
          </div>
        )}

        <div className="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border">
          {visibleScales.length === 0 ? (
            <div className="p-4 text-center text-xs text-muted-foreground">
              {t("scales.deltaSyncDialog.emptyBranch")}
            </div>
          ) : (
            visibleScales.map((scale) => {
              const preview = previews[scale.id];
              const checked = selectedIds.has(scale.id);
              const pending =
                (preview?.new_plus.length ?? 0) + (preview?.modified_plus.length ?? 0);
              return (
                <label
                  key={scale.id}
                  className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2.5 hover:bg-muted/40"
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleScale(scale.id)}
                      className="h-4 w-4 accent-primary"
                    />
                    <div>
                      <div className="font-medium">
                        {scale.name}{" "}
                        <span className="font-mono text-xs text-muted-foreground">
                          ({scale.ip_address})
                        </span>
                      </div>
                      {preview && preview.new_plus.length + preview.modified_plus.length > 0 && (
                        <p className="text-[11px] text-muted-foreground">
                          {t("scales.deltaSyncDialog.examples")}{" "}
                          {[...preview.new_plus, ...preview.modified_plus]
                            .slice(0, 3)
                            .map((p) => `${p.key.plu} ${p.description}`)
                            .join(" · ")}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {isLoadingPreview && !preview ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                    ) : preview ? (
                      <>
                        {pending === 0 && preview.deleted_keys.length === 0 ? (
                          <Badge variant="success" className="gap-1">
                            <CheckCircle2 className="h-3 w-3" />{" "}
                            {t("scales.deltaSyncDialog.upToDate", {
                              count: preview.unchanged_count,
                            })}
                          </Badge>
                        ) : (
                          <>
                            <Badge variant="default">
                              {t("scales.deltaSyncDialog.newCount", {
                                count: preview.new_plus.length,
                              })}
                            </Badge>
                            <Badge variant="warning">
                              {t("scales.deltaSyncDialog.modifiedCount", {
                                count: preview.modified_plus.length,
                              })}
                            </Badge>
                            {preview.deleted_keys.length > 0 && (
                              <Badge variant="danger">
                                {t("scales.deltaSyncDialog.deletedCount", {
                                  count: preview.deleted_keys.length,
                                })}
                              </Badge>
                            )}
                            {(preview.zero_dept_plus?.length ?? 0) > 0 && (
                              <Badge variant="warning">
                                DID=0: {preview.zero_dept_plus?.length}
                              </Badge>
                            )}
                            <span className="text-[11px] text-muted-foreground">
                              {t("scales.deltaSyncDialog.unchangedCount", {
                                count: preview.unchanged_count,
                              })}
                            </span>
                          </>
                        )}
                      </>
                    ) : null}
                  </div>
                </label>
              );
            })
          )}
        </div>
      </div>
    </Dialog>
  );
}
