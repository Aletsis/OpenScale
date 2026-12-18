import {
  type Branch,
  type Department,
  type KeyboardDesignModel,
  type Plu,
  type Scale,
  type ScaleKeyboardSnapshot,
  buildKeyboardDesignFromScaleSnapshot,
  keyboardDesignFamily,
} from "@openscale/client";
import { Badge, Button, Dialog, useOpenScaleTransport } from "@openscale/ui";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  DownloadCloud,
  Loader2,
  Monitor,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

interface ImportKeyboardDialogProps {
  open: boolean;
  scales: Scale[];
  branches: Branch[];
  plus: Plu[];
  departments: Department[];
  existingDesigns: KeyboardDesignModel[];
  onImported: (designs: KeyboardDesignModel[]) => Promise<void>;
  onClose: () => void;
  onStatus: (msg: string) => void;
}

const INPUT_CLS =
  "w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/30";

type ConflictMode = "copy" | "overwrite";

export function ImportKeyboardDialog({
  open,
  scales,
  branches,
  plus,
  departments,
  existingDesigns,
  onImported,
  onClose,
  onStatus,
}: ImportKeyboardDialogProps) {
  const { t, i18n } = useTranslation();
  const isEs = i18n.language.startsWith("es");
  const transport = useOpenScaleTransport();

  const [selectedScaleId, setSelectedScaleId] = useState<string>("");
  const [targetBranchId, setTargetBranchId] = useState<string>("");
  const [isReading, setIsReading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<ScaleKeyboardSnapshot[]>([]);
  const [selectedMenuIds, setSelectedMenuIds] = useState<Set<number>>(new Set());
  const [nameOverrides, setNameOverrides] = useState<Record<number, string>>({});
  const [conflictMode, setConflictMode] = useState<ConflictMode>("copy");

  const branchById = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);
  const selectedScale = useMemo(
    () => scales.find((s) => s.id === selectedScaleId) ?? null,
    [scales, selectedScaleId],
  );

  useEffect(() => {
    if (!open) return;
    setErrorMessage(null);
    setSnapshots([]);
    setSelectedMenuIds(new Set());
    setNameOverrides({});
    setConflictMode("copy");
    if (!selectedScaleId && scales.length > 0) {
      const online = scales.find((s) => s.status === "online") ?? scales[0];
      if (online) {
        setSelectedScaleId(online.id);
        setTargetBranchId(online.branch_id ?? "");
      }
    }
  }, [open, scales, selectedScaleId]);

  const handleScaleChange = (scaleId: string) => {
    setSelectedScaleId(scaleId);
    const sc = scales.find((s) => s.id === scaleId);
    setTargetBranchId(sc?.branch_id ?? "");
    setSnapshots([]);
    setSelectedMenuIds(new Set());
    setErrorMessage(null);
  };

  const handleReadFromScale = async () => {
    if (!selectedScaleId || !transport.readKeyboardsFromScale) {
      setErrorMessage(
        isEs
          ? "Este transporte no soporta la lectura de teclados desde báscula."
          : "This transport does not support reading keyboards from scales.",
      );
      return;
    }
    setIsReading(true);
    setErrorMessage(null);
    try {
      const found = await transport.readKeyboardsFromScale(selectedScaleId);
      setSnapshots(found);
      setSelectedMenuIds(new Set(found.map((s) => s.menu_id)));
      const names: Record<number, string> = {};
      for (const snap of found) {
        names[snap.menu_id] = snap.name;
      }
      setNameOverrides(names);
      if (found.length === 0) {
        setErrorMessage(
          isEs
            ? "La báscula no devolvió ningún diseño de teclado configurado."
            : "The scale did not return any configured keyboard designs.",
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setIsReading(false);
    }
  };

  const normalizedBranchId = targetBranchId || null;

  const findMatchingExisting = useCallback(
    (snap: ScaleKeyboardSnapshot): KeyboardDesignModel | undefined =>
      existingDesigns.find(
        (d) =>
          keyboardDesignFamily(d) === snap.family &&
          (d.branchId ?? null) === normalizedBranchId &&
          d.menuId === snap.menu_id,
      ),
    [existingDesigns, normalizedBranchId],
  );

  const conflictCount = useMemo(
    () =>
      snapshots.filter((s) => selectedMenuIds.has(s.menu_id) && Boolean(findMatchingExisting(s)))
        .length,
    [snapshots, selectedMenuIds, findMatchingExisting],
  );

  const handleConfirmImport = async () => {
    if (!selectedScale) return;
    const chosen = snapshots.filter((s) => selectedMenuIds.has(s.menu_id));
    if (chosen.length === 0) return;

    setIsSaving(true);
    setErrorMessage(null);
    try {
      const rebuilt = chosen.map((snap) => {
        const existing = findMatchingExisting(snap);
        const idOverride = conflictMode === "overwrite" && existing ? existing.id : undefined;
        return buildKeyboardDesignFromScaleSnapshot(snap, {
          plus,
          departments,
          branchId: normalizedBranchId,
          sourceScaleId: selectedScale.id,
          nameOverride: nameOverrides[snap.menu_id] ?? snap.name,
          idOverride,
        });
      });

      await onImported(rebuilt);
      onStatus(
        isEs
          ? `Se importaron ${rebuilt.length} diseño(s) de teclado desde "${selectedScale.name}".`
          : `Imported ${rebuilt.length} keyboard design(s) from "${selectedScale.name}".`,
      );
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={t("keyboards.importFromScaleTitle")}>
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="import-kb-source-scale"
              className="mb-1 flex items-center gap-1 text-xs font-medium text-muted-foreground"
            >
              <Monitor className="h-3.5 w-3.5" />
              {t("keyboards.sourceScale")}
            </label>
            <select
              id="import-kb-source-scale"
              className={INPUT_CLS}
              value={selectedScaleId}
              onChange={(e) => handleScaleChange(e.target.value)}
              disabled={isReading || isSaving}
            >
              {scales.length === 0 && (
                <option value="">
                  {isEs ? "No hay básculas registradas" : "No scales registered"}
                </option>
              )}
              {scales.map((s) => {
                const fam = s.family === "avery_berkel_xti" ? "XTi" : "XS";
                const br = s.branch_id ? branchById.get(s.branch_id)?.name : null;
                return (
                  <option key={s.id} value={s.id}>
                    [{fam}] {s.name} ({s.ip_address}){br ? ` · ${br}` : ""}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label
              htmlFor="import-kb-target-branch"
              className="mb-1 flex items-center gap-1 text-xs font-medium text-muted-foreground"
            >
              <Building2 className="h-3.5 w-3.5" />
              {t("keyboards.targetBranch")}
            </label>
            <select
              id="import-kb-target-branch"
              className={INPUT_CLS}
              value={targetBranchId}
              onChange={(e) => setTargetBranchId(e.target.value)}
              disabled={isSaving}
            >
              <option value="">
                {isEs ? "Global (todas las sucursales)" : "Global (all branches)"}
              </option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2">
          <div className="text-xs text-muted-foreground">
            {selectedScale
              ? selectedScale.family === "avery_berkel_xti"
                ? isEs
                  ? "Protocolo XTi: leerá los menús táctiles XML vía DKYB:READ."
                  : "XTi protocol: reads touchscreen XML menus via DKYB:READ."
                : isEs
                  ? "Protocolo XS: leerá las 58 teclas físicas vía CMD 119 (KEY:READONE)."
                  : "XS protocol: reads 58 physical keys via CMD 119 (KEY:READONE)."
              : isEs
                ? "Selecciona una báscula para comenzar."
                : "Select a scale to begin."}
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={!selectedScaleId || isReading || isSaving}
            onClick={() => void handleReadFromScale()}
          >
            {isReading ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            )}
            {isReading ? t("keyboards.readingScale") : t("keyboards.readFromScale")}
          </Button>
        </div>

        {errorMessage && (
          <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {snapshots.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">
                {isEs
                  ? `Diseños encontrados (${snapshots.length})`
                  : `Found designs (${snapshots.length})`}
              </span>
              {conflictCount > 0 && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-amber-600 dark:text-amber-400">
                    {isEs ? "Si ya existe (misma familia/sucursal/KID):" : "If already exists:"}
                  </span>
                  <select
                    className="rounded border border-border bg-background px-2 py-0.5 text-xs"
                    value={conflictMode}
                    onChange={(e) => setConflictMode(e.target.value as ConflictMode)}
                  >
                    <option value="copy">
                      {isEs ? "Guardar como copia nueva" : "Save as new copy"}
                    </option>
                    <option value="overwrite">
                      {isEs ? "Sobrescribir existente" : "Overwrite existing"}
                    </option>
                  </select>
                </div>
              )}
            </div>

            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {snapshots.map((snap) => {
                const checked = selectedMenuIds.has(snap.menu_id);
                const existing = findMatchingExisting(snap);
                const famLabel = snap.family === "avery_berkel_xti" ? "XTi" : "XS";
                return (
                  <div
                    key={snap.menu_id}
                    className={`rounded-md border p-2.5 transition-colors ${
                      checked ? "border-primary/50 bg-primary/5" : "border-border bg-card"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSelectedMenuIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(snap.menu_id);
                            else next.delete(snap.menu_id);
                            return next;
                          });
                        }}
                      />
                      <Badge variant="default" className="text-[10px]">
                        {famLabel}
                      </Badge>
                      <Badge variant="default" className="text-[10px]">
                        KID #{snap.menu_id}
                      </Badge>
                      <input
                        type="text"
                        className="flex-1 rounded border border-border bg-background px-2 py-0.5 text-xs"
                        value={nameOverrides[snap.menu_id] ?? snap.name}
                        onChange={(e) =>
                          setNameOverrides((prev) => ({
                            ...prev,
                            [snap.menu_id]: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-6 text-[11px] text-muted-foreground">
                      <span>
                        {snap.raw_xml
                          ? `XML (${snap.raw_xml.length.toLocaleString()} bytes)`
                          : isEs
                            ? `${snap.keys.length} teclas activas`
                            : `${snap.keys.length} active keys`}
                      </span>
                      {existing && (
                        <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                          <CheckCircle2 className="h-3 w-3" />
                          {isEs
                            ? `Ya existe: "${existing.name}"`
                            : `Already exists: "${existing.name}"`}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button variant="outline" size="sm" onClick={onClose} disabled={isSaving}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="default"
            size="sm"
            disabled={selectedMenuIds.size === 0 || isSaving || isReading}
            onClick={() => void handleConfirmImport()}
          >
            {isSaving ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <DownloadCloud className="mr-1.5 h-3.5 w-3.5" />
            )}
            {t("keyboards.importAndSave")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
