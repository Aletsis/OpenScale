import {
  DEFAULT_STORE_ID,
  type Department,
  type DepartmentDependencies,
  type DepartmentSyncReport,
  type Scale,
  type ScaleMediaAssetDto,
} from "@openscale/client";
import { useTranslation } from "@openscale/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, Image as ImageIcon, Pencil, RefreshCw, Trash2, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { Button } from "../components/button.js";
import { DataTable } from "../components/data-table.js";
import { Dialog } from "../components/dialog.js";
import { useOpenScaleTransport } from "../providers/OpenScaleProvider.js";
import {
  XTI_DEPT_NAME_MAX_BYTES,
  didFitsFamily,
  getFleetFamilies,
  validateDepartmentInput,
} from "./department-validation.js";

export interface DepartmentsTabProps {
  scales: Scale[];
  onStatus: (msg: string) => void;
  onMoveDepartment?: (did: number) => void;
}

function makeMeta() {
  return {
    store_id: DEFAULT_STORE_ID,
    sync_version: 1,
    updated_at: new Date().toISOString(),
    deleted_at: null,
  };
}

export function DepartmentsTab({ scales, onStatus, onMoveDepartment }: DepartmentsTabProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();
  const queryClient = useQueryClient();

  const fleet = useMemo(() => getFleetFamilies(scales), [scales]);
  const showMediaColumn = fleet.hasXti || fleet.mode === "empty";
  const xtiScales = useMemo(() => scales.filter((s) => s.family === "avery_berkel_xti"), [scales]);

  // Form state (create or edit)
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [didInput, setDidInput] = useState("1");
  const [nameInput, setNameInput] = useState("");
  const [mediaIdInput, setMediaIdInput] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // Media picker dialog state
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);
  const [mediaScaleId, setMediaScaleId] = useState<string>(xtiScales[0]?.id ?? "");
  const [mediaSearch, setMediaSearch] = useState("");

  // Delete dialog state
  const [deletingDept, setDeletingDept] = useState<Department | null>(null);
  const [deleteDeps, setDeleteDeps] = useState<DepartmentDependencies | null>(null);
  const [deleteLoadingDeps, setDeleteLoadingDeps] = useState(false);
  const [deleteConfirmUnassign, setDeleteConfirmUnassign] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Dedicated sync dialog state
  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const [syncTargetScaleId, setSyncTargetScaleId] = useState<string>("all");
  const [syncIncludeDeletions, setSyncIncludeDeletions] = useState(false);
  const [syncReport, setSyncReport] = useState<DepartmentSyncReport | null>(null);

  const deptsQuery = useQuery({
    queryKey: ["departments"],
    queryFn: () => transport.listDepartments?.() ?? Promise.resolve([]),
  });

  const mediaQuery = useQuery({
    queryKey: ["scale_media_assets", mediaScaleId],
    enabled: mediaPickerOpen && Boolean(mediaScaleId) && Boolean(transport.listScaleMediaAssets),
    queryFn: () =>
      transport.listScaleMediaAssets
        ? transport.listScaleMediaAssets(mediaScaleId)
        : Promise.resolve([]),
  });

  const parsedDid = Number.parseInt(didInput, 10);
  const validation = useMemo(
    () => validateDepartmentInput(parsedDid, nameInput, mediaIdInput, scales),
    [parsedDid, nameInput, mediaIdInput, scales],
  );

  const resetForm = () => {
    setEditingDept(null);
    setDidInput(fleet.mode === "xs" ? "0" : "1");
    setNameInput("");
    setMediaIdInput("");
  };

  const startEdit = useCallback((dept: Department) => {
    setEditingDept(dept);
    setDidInput(String(dept.did));
    setNameInput(dept.name);
    setMediaIdInput(dept.media_id ?? "");
  }, []);

  const invalidateDepartmentQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["departments"] }),
      queryClient.invalidateQueries({ queryKey: ["department_notices"] }),
      queryClient.invalidateQueries({ queryKey: ["scales"] }),
    ]);
  };

  const handleSave = async () => {
    if (!Number.isInteger(parsedDid) || parsedDid < 0) {
      onStatus(t("masterTables.messages.invalidId"));
      return;
    }
    if (validation.errors.length > 0) {
      onStatus(t(`masterTables.departments.validation.${validation.errors[0]}`));
      return;
    }

    setIsSaving(true);
    try {
      const normalizedMediaId = mediaIdInput.trim() ? mediaIdInput.trim() : null;
      await transport.upsertDepartment?.({
        id: editingDept ? editingDept.id : crypto.randomUUID(),
        did: parsedDid,
        name: nameInput.trim(),
        media_id: showMediaColumn ? normalizedMediaId : (editingDept?.media_id ?? null),
        meta: editingDept
          ? {
              ...editingDept.meta,
              sync_version: editingDept.meta.sync_version + 1,
              updated_at: new Date().toISOString(),
            }
          : makeMeta(),
      });
      await invalidateDepartmentQueries();
      onStatus(
        t("masterTables.messages.saved", {
          tab: t("masterTables.tabs.departments"),
          id: parsedDid,
        }),
      );
      resetForm();
    } catch (err) {
      onStatus(String(err));
    } finally {
      setIsSaving(false);
    }
  };

  const openDeleteDialog = useCallback(
    async (dept: Department) => {
      setDeletingDept(dept);
      setDeleteDeps(null);
      setDeleteConfirmUnassign(false);
      setDeleteError(null);
      if (!transport.inspectDepartmentDependencies) {
        return;
      }
      setDeleteLoadingDeps(true);
      try {
        const deps = await transport.inspectDepartmentDependencies(dept.did);
        setDeleteDeps(deps);
      } catch (err) {
        setDeleteError(String(err));
      } finally {
        setDeleteLoadingDeps(false);
      }
    },
    [transport],
  );

  const deleteMutation = useMutation({
    mutationFn: async ({ did, confirmUnassign }: { did: number; confirmUnassign: boolean }) => {
      if (!transport.deleteDepartment) {
        throw new Error("deleteDepartment is not supported by this transport");
      }
      return transport.deleteDepartment(did, confirmUnassign);
    },
    onSuccess: async (res) => {
      await invalidateDepartmentQueries();
      onStatus(t("masterTables.departments.delete.success", { did: res.did }));
      setDeletingDept(null);
      setDeleteDeps(null);
    },
    onError: (err) => {
      setDeleteError(String(err));
    },
  });

  const syncDeptsMutation = useMutation({
    mutationFn: async () => {
      if (!transport.syncDepartmentsToScales) {
        throw new Error("syncDepartmentsToScales is not supported by this transport");
      }
      const targetIds = syncTargetScaleId === "all" ? scales.map((s) => s.id) : [syncTargetScaleId];
      return transport.syncDepartmentsToScales(targetIds, syncIncludeDeletions);
    },
    onSuccess: (report) => {
      setSyncReport(report);
      const totalSent = report.scale_results.reduce((acc, r) => acc + r.sent, 0);
      onStatus(
        t("masterTables.departments.sync.completed", {
          count: totalSent,
          scales: report.scale_results.length,
        }),
      );
    },
    onError: (err) => {
      onStatus(t("masterTables.messages.syncError", { error: String(err) }));
    },
  });

  const filteredMedia = useMemo(() => {
    const q = mediaSearch.trim().toLowerCase();
    const list = mediaQuery.data ?? [];
    if (!q) {
      return list;
    }
    return list.filter((m) => String(m.media_id).includes(q) || m.name.toLowerCase().includes(q));
  }, [mediaQuery.data, mediaSearch]);

  const deptCols = useMemo<ColumnDef<Department>[]>(() => {
    const cols: ColumnDef<Department>[] = [
      { accessorKey: "did", header: t("masterTables.columns.did") },
      { accessorKey: "name", header: t("masterTables.columns.name") },
      {
        id: "compatibility",
        header: t("masterTables.departments.compatibility"),
        cell: ({ row }) => {
          const did = row.original.did;
          const xsOk = didFitsFamily(did, "avery_berkel_xs");
          const xtiOk = didFitsFamily(did, "avery_berkel_xti");
          return (
            <div className="flex items-center gap-1">
              {xsOk && (
                <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-xs font-medium text-blue-700 dark:text-blue-300">
                  XS
                </span>
              )}
              {xtiOk && (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  XTi
                </span>
              )}
            </div>
          );
        },
      },
    ];

    if (showMediaColumn) {
      cols.push({
        id: "media_id",
        header: t("masterTables.departments.mediaId"),
        cell: ({ row }) => row.original.media_id || "—",
      });
    }

    cols.push({
      id: "actions",
      header: t("masterTables.departments.actions"),
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("masterTables.departments.editAction", { did: row.original.did })}
            onClick={() => startEdit(row.original)}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          {transport.deleteDepartment && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={t("masterTables.departments.deleteAction", { did: row.original.did })}
              onClick={() => void openDeleteDialog(row.original)}
            >
              <Trash2 className="h-3.5 w-3.5 text-destructive" />
            </Button>
          )}
        </div>
      ),
    });

    return cols;
  }, [openDeleteDialog, showMediaColumn, startEdit, t, transport.deleteDepartment]);

  const isDeleteBlocked = Boolean(
    deleteDeps && (deleteDeps.plu_count > 0 || deleteDeps.keyboard_key_count > 0),
  );
  const needsUnassignConfirm = Boolean(
    deleteDeps && (deleteDeps.assigned_scales.length > 0 || deleteDeps.config_profile_count > 0),
  );

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-md border border-border bg-card p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            {editingDept
              ? t("masterTables.departments.editingBanner", { did: editingDept.did })
              : t("masterTables.departments.createBanner")}
          </span>
          <div className="flex items-center gap-2">
            {editingDept && (
              <Button size="sm" variant="ghost" onClick={resetForm}>
                <X className="h-3.5 w-3.5" />
                {t("common.cancel")}
              </Button>
            )}
            {transport.syncDepartmentsToScales && scales.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setSyncReport(null);
                  setSyncDialogOpen(true);
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t("masterTables.departments.sync.button")}
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="number"
            value={didInput}
            disabled={editingDept !== null}
            onChange={(ev) => setDidInput(ev.target.value)}
            placeholder={t("masterTables.idPlaceholder")}
            className="w-24 rounded-md border border-border bg-background px-2 py-1 disabled:opacity-60"
          />
          <input
            type="text"
            value={nameInput}
            onChange={(ev) => setNameInput(ev.target.value)}
            placeholder={t("masterTables.namePlaceholder")}
            className="min-w-44 flex-1 rounded-md border border-border bg-background px-2 py-1"
          />
          {showMediaColumn && (
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={mediaIdInput}
                onChange={(ev) => setMediaIdInput(ev.target.value)}
                placeholder={t("masterTables.departments.mediaIdPlaceholder")}
                className="w-36 rounded-md border border-border bg-background px-2 py-1"
              />
              {mediaIdInput && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t("masterTables.departments.clearMedia")}
                  onClick={() => setMediaIdInput("")}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              )}
              {transport.listScaleMediaAssets && xtiScales.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (!mediaScaleId && xtiScales[0]) {
                      setMediaScaleId(xtiScales[0].id);
                    }
                    setMediaPickerOpen(true);
                  }}
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  {t("masterTables.departments.pickMedia")}
                </Button>
              )}
            </div>
          )}
          <Button size="sm" disabled={isSaving} onClick={() => void handleSave()}>
            {t("common.save")}
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {t("masterTables.departments.rangeHint", {
              range:
                fleet.mode === "xs"
                  ? "0–99 (XS)"
                  : fleet.mode === "xti"
                    ? "1–999999 (XTi)"
                    : "1–99 (XS + XTi)",
            })}
          </span>
          <span>
            {validation.nameAnalysis.utf8Bytes} / {XTI_DEPT_NAME_MAX_BYTES} B
          </span>
        </div>

        {validation.errors.length > 0 && nameInput.length > 0 && (
          <div className="rounded bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
            {validation.errors.map((code) => (
              <div key={code}>{t(`masterTables.departments.validation.${code}`)}</div>
            ))}
          </div>
        )}

        {validation.warnings.length > 0 && (
          <div className="space-y-1 rounded bg-amber-500/15 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-300">
            {validation.warnings.map((code) => (
              <div key={code} className="flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {t(`masterTables.departments.validation.${code}`, {
                    preview: validation.nameAnalysis.xsPreview,
                  })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <DataTable
        columns={deptCols}
        data={deptsQuery.data ?? []}
        emptyMessage={t("common.noData")}
      />

      {/* XTi Media Picker Dialog */}
      <Dialog
        open={mediaPickerOpen}
        onClose={() => setMediaPickerOpen(false)}
        title={t("masterTables.departments.mediaPicker.title")}
        description={t("masterTables.departments.mediaPicker.description")}
        size="lg"
        closeLabel={t("common.close")}
      >
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t("masterTables.selectScale")}
              value={mediaScaleId}
              onChange={(ev) => setMediaScaleId(ev.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1"
            >
              {xtiScales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.ip_address})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={mediaSearch}
              onChange={(ev) => setMediaSearch(ev.target.value)}
              placeholder={t("masterTables.departments.mediaPicker.search")}
              className="flex-1 rounded-md border border-border bg-background px-2 py-1"
            />
          </div>

          {mediaQuery.isLoading && (
            <p className="text-xs text-muted-foreground">{t("common.loading")}</p>
          )}
          {mediaQuery.error && (
            <p className="text-xs text-destructive">{String(mediaQuery.error)}</p>
          )}
          {!mediaQuery.isLoading && filteredMedia.length === 0 && (
            <p className="text-xs text-muted-foreground">{t("common.noData")}</p>
          )}

          <div className="grid max-h-80 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3 md:grid-cols-4">
            {filteredMedia.map((asset: ScaleMediaAssetDto) => (
              <button
                key={asset.media_id}
                type="button"
                onClick={() => {
                  setMediaIdInput(String(asset.media_id));
                  setMediaPickerOpen(false);
                }}
                className="flex flex-col items-center gap-1.5 rounded-md border border-border bg-background p-2 text-left transition-colors hover:border-primary"
              >
                {asset.data_base64 ? (
                  <img
                    src={`data:${asset.mime_type};base64,${asset.data_base64}`}
                    alt={asset.name}
                    className="h-14 w-14 object-contain"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded bg-muted text-muted-foreground">
                    <ImageIcon className="h-6 w-6" />
                  </div>
                )}
                <span className="w-full truncate text-center text-xs font-medium">
                  #{asset.media_id} {asset.name}
                </span>
              </button>
            ))}
          </div>
        </div>
      </Dialog>

      {/* Safe Delete Dialog */}
      <Dialog
        open={deletingDept !== null}
        onClose={() => setDeletingDept(null)}
        title={
          deletingDept
            ? t("masterTables.departments.delete.title", {
                did: deletingDept.did,
                name: deletingDept.name,
              })
            : ""
        }
        size="md"
        closeLabel={t("common.close")}
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setDeletingDept(null)}>
              {t("common.cancel")}
            </Button>
            {isDeleteBlocked && onMoveDepartment && deletingDept && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const did = deletingDept.did;
                  setDeletingDept(null);
                  onMoveDepartment(did);
                }}
              >
                {t("masterTables.departments.delete.moveInstead")}
              </Button>
            )}
            <Button
              size="sm"
              variant="destructive"
              disabled={
                deleteLoadingDeps ||
                isDeleteBlocked ||
                deleteMutation.isPending ||
                (needsUnassignConfirm && !deleteConfirmUnassign)
              }
              onClick={() => {
                if (deletingDept) {
                  deleteMutation.mutate({
                    did: deletingDept.did,
                    confirmUnassign: deleteConfirmUnassign,
                  });
                }
              }}
            >
              {t("masterTables.departments.delete.confirmButton")}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          {deleteLoadingDeps && (
            <p className="text-xs text-muted-foreground">{t("common.loading")}</p>
          )}
          {deleteError && (
            <div className="rounded bg-destructive/10 p-2 text-xs text-destructive">
              {deleteError}
            </div>
          )}
          {deleteDeps && isDeleteBlocked && (
            <div className="rounded bg-destructive/10 p-3 text-xs text-destructive">
              {t("masterTables.departments.delete.blocked", {
                plus: deleteDeps.plu_count,
                keys: deleteDeps.keyboard_key_count,
              })}
            </div>
          )}
          {deleteDeps && !isDeleteBlocked && needsUnassignConfirm && (
            <div className="space-y-2 rounded bg-amber-500/15 p-3 text-xs text-amber-900 dark:text-amber-200">
              <p>
                {t("masterTables.departments.delete.unassignWarning", {
                  scales: deleteDeps.assigned_scales.length,
                  profiles: deleteDeps.config_profile_count,
                })}
              </p>
              {deleteDeps.assigned_scales.length > 0 && (
                <ul className="list-disc pl-4">
                  {deleteDeps.assigned_scales.map((s) => (
                    <li key={s.id}>
                      {s.name} ({s.ip_address})
                    </li>
                  ))}
                </ul>
              )}
              <label className="flex items-center gap-2 pt-1 font-medium">
                <input
                  type="checkbox"
                  checked={deleteConfirmUnassign}
                  onChange={(ev) => setDeleteConfirmUnassign(ev.target.checked)}
                />
                <span>{t("masterTables.departments.delete.unassignCheckbox")}</span>
              </label>
            </div>
          )}
          {deleteDeps && !isDeleteBlocked && !needsUnassignConfirm && (
            <p className="text-xs text-muted-foreground">
              {t("masterTables.departments.delete.safeHint")}
            </p>
          )}
        </div>
      </Dialog>

      {/* Dedicated Department Sync Dialog */}
      <Dialog
        open={syncDialogOpen}
        onClose={() => setSyncDialogOpen(false)}
        title={t("masterTables.departments.sync.title")}
        description={t("masterTables.departments.sync.description")}
        size="md"
        closeLabel={t("common.close")}
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setSyncDialogOpen(false)}>
              {t("common.close")}
            </Button>
            <Button
              size="sm"
              disabled={syncDeptsMutation.isPending || scales.length === 0}
              onClick={() => syncDeptsMutation.mutate()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {t("masterTables.departments.sync.run")}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">
              {t("masterTables.departments.sync.targetLabel")}
            </span>
            <select
              value={syncTargetScaleId}
              onChange={(ev) => setSyncTargetScaleId(ev.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1.5"
            >
              <option value="all">
                {t("masterTables.departments.sync.allScales", { count: scales.length })}
              </option>
              {scales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.ip_address})
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={syncIncludeDeletions}
              onChange={(ev) => setSyncIncludeDeletions(ev.target.checked)}
            />
            <span>{t("masterTables.departments.sync.includeDeletions")}</span>
          </label>

          {syncReport && (
            <div className="space-y-2 rounded-md border border-border bg-muted/40 p-2.5 text-xs">
              {syncReport.scale_results.map((r) => (
                <div
                  key={r.scale_id}
                  className="space-y-0.5 border-b border-border pb-1.5 last:border-b-0 last:pb-0"
                >
                  <div className="font-medium">{r.scale_name}</div>
                  {r.error ? (
                    <div className="text-destructive">{r.error}</div>
                  ) : (
                    <div className="text-muted-foreground">
                      {t("masterTables.departments.sync.scaleSummary", {
                        sent: r.sent,
                        deleted: r.deleted,
                        skipped: r.skipped_out_of_range.length,
                        failed: r.failed,
                      })}
                    </div>
                  )}
                  {r.skipped_out_of_range.length > 0 && (
                    <div className="text-amber-700 dark:text-amber-300">
                      {t("masterTables.departments.sync.skippedList", {
                        dids: r.skipped_out_of_range.join(", "),
                      })}
                    </div>
                  )}
                  {r.warnings.map((w) => (
                    <div key={w} className="text-amber-700 dark:text-amber-300">
                      {w}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
