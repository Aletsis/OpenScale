import type {
  CatalogMigrationApplyRequest,
  CatalogMigrationApplyResult,
  MigrationDiagnosticReport,
  MigrationDirection,
  PluKey,
} from "@openscale/client";
import { Badge, Button, Dialog, useOpenScaleTransport } from "@openscale/ui";
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck, Wrench } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

interface CatalogMigrationDialogProps {
  open: boolean;
  initialDirection?: MigrationDirection;
  onClose: () => void;
  onCompleted: (result: CatalogMigrationApplyResult) => void;
}

type Step = "diagnose" | "resolve" | "done";

interface EditableKeyRemap {
  from: PluKey;
  description: string;
  reason: string;
  toDid: string;
  toPlu: string;
  enabled: boolean;
}

interface EditableEanFix {
  key: PluKey;
  description: string;
  currentEan: string;
  newEan: string;
  enabled: boolean;
}

export function CatalogMigrationDialog({
  open,
  initialDirection = "mixed_audit",
  onClose,
  onCompleted,
}: CatalogMigrationDialogProps) {
  const transport = useOpenScaleTransport();
  const [direction, setDirection] = useState<MigrationDirection>(initialDirection);
  const [step, setStep] = useState<Step>("diagnose");
  const [isLoading, setIsLoading] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<MigrationDiagnosticReport | null>(null);
  const [result, setResult] = useState<CatalogMigrationApplyResult | null>(null);

  // User-editable resolution state
  const [keyRemaps, setKeyRemaps] = useState<EditableKeyRemap[]>([]);
  const [eanFixes, setEanFixes] = useState<EditableEanFix[]>([]);
  const [selectedTareCids, setSelectedTareCids] = useState<Set<number>>(new Set());
  const [normalizeDpc4, setNormalizeDpc4] = useState(true);
  const [clampPfid, setClampPfid] = useState(false);
  const [clampGroup, setClampGroup] = useState(false);
  const [clampNwv, setClampNwv] = useState(false);

  const runDiagnosis = useCallback(
    async (dir: MigrationDirection) => {
      if (!transport.diagnoseCatalogMigration) {
        return;
      }
      setIsLoading(true);
      setError(null);
      try {
        const rep = await transport.diagnoseCatalogMigration(dir);
        setReport(rep);

        const seenKeys = new Set<string>();
        const remaps: EditableKeyRemap[] = [];
        const eans: EditableEanFix[] = [];
        for (const issue of rep.issues) {
          if (
            issue.plu_key &&
            (issue.category === "did_zero" ||
              issue.category === "did_gt_99" ||
              issue.category === "plu_14_digits")
          ) {
            const k = `${issue.plu_key.did}:${issue.plu_key.plu}`;
            if (!seenKeys.has(k)) {
              seenKeys.add(k);
              const suggested = issue.suggested_target_key ?? {
                did: Math.min(99, Math.max(1, issue.plu_key.did || 1)),
                plu: Math.min(9_999_999_999_999, issue.plu_key.plu),
              };
              remaps.push({
                from: issue.plu_key,
                description: issue.description,
                reason: issue.current_value,
                toDid: String(suggested.did),
                toPlu: String(suggested.plu),
                enabled: true,
              });
            }
          } else if (issue.plu_key && issue.category === "ean_non_numeric") {
            const digitsOnly = issue.current_value.replace(/\D/g, "").slice(0, 14);
            eans.push({
              key: issue.plu_key,
              description: issue.description,
              currentEan: issue.current_value,
              newEan: digitsOnly,
              enabled: true,
            });
          }
        }
        setKeyRemaps(remaps);
        setEanFixes(eans);
        setSelectedTareCids(new Set(rep.proposed_tares.map((t) => t.cid)));
      } catch (err) {
        setError(String(err));
      } finally {
        setIsLoading(false);
      }
    },
    [transport],
  );

  useEffect(() => {
    if (open) {
      setDirection(initialDirection);
      setStep("diagnose");
      setResult(null);
      void runDiagnosis(initialDirection);
    }
  }, [open, initialDirection, runDiagnosis]);

  const handleApply = async () => {
    if (!transport.applyCatalogMigration || !report) {
      return;
    }
    setIsApplying(true);
    setError(null);
    try {
      const request: CatalogMigrationApplyRequest = {
        key_remaps: keyRemaps
          .filter((r) => r.enabled)
          .map((r) => ({
            from: r.from,
            to: {
              did: Number.parseInt(r.toDid, 10) || 1,
              plu: Number.parseInt(r.toPlu, 10) || 1,
            },
          })),
        ean_updates: eanFixes
          .filter((e) => e.enabled)
          .map((e) => ({
            key: e.key,
            new_ean: e.newEan.trim() || null,
          })),
        create_tares: report.proposed_tares.filter((t) => selectedTareCids.has(t.cid)),
        normalize_dpc_4_to_3: normalizeDpc4,
        clamp_xs_pfid_over_99: clampPfid,
        clamp_xs_group_over_99: clampGroup,
        clamp_xs_nwv_over_9999: clampNwv,
      };
      const res = await transport.applyCatalogMigration(request);
      setResult(res);
      setStep("done");
      onCompleted(res);
    } catch (err) {
      setError(String(err));
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Asistente de compatibilidad y migración XS / XTi"
      description="Analiza tu catálogo maestro, resuelve llaves y atributos incompatibles con respaldo automático previo de la base de datos."
      size="xl"
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={isApplying}>
            {step === "done" ? "Cerrar" : "Cancelar"}
          </Button>
          {step === "diagnose" &&
            report &&
            (report.blocking_count > 0 || report.adaptable_count > 0) && (
              <Button size="sm" onClick={() => setStep("resolve")}>
                Configurar correcciones
              </Button>
            )}
          {step === "resolve" && (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setStep("diagnose")}
                disabled={isApplying}
              >
                Atrás
              </Button>
              <Button size="sm" onClick={() => void handleApply()} disabled={isApplying}>
                {isApplying ? "Respaldando y aplicando..." : "Respaldar BD y aplicar migración"}
              </Button>
            </>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {step !== "done" && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">Escenario:</span>
            {(
              [
                ["xs_to_mixed", "XS → Mixto (añadir XTi)"],
                ["xti_to_mixed", "XTi → Mixto (añadir XS)"],
                ["mixed_audit", "Auditoría completa XS + XTi"],
              ] as Array<[MigrationDirection, string]>
            ).map(([dir, label]) => (
              <Button
                key={dir}
                size="sm"
                variant={direction === dir ? "default" : "outline"}
                disabled={isLoading || isApplying}
                onClick={() => {
                  setDirection(dir);
                  setStep("diagnose");
                  void runDiagnosis(dir);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        )}

        {isLoading && (
          <div className="flex items-center gap-2 py-8 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Analizando catálogo, taras y formatos...</span>
          </div>
        )}

        {!isLoading && report && step === "diagnose" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="rounded-md border border-border bg-card p-3">
                <div className="text-xs text-muted-foreground">PLUs analizados</div>
                <div className="mt-1 font-mono text-lg font-semibold">{report.total_plus}</div>
              </div>
              <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3">
                <div className="text-xs text-destructive">Bloqueantes</div>
                <div className="mt-1 font-mono text-lg font-semibold text-destructive">
                  {report.blocking_count}
                </div>
              </div>
              <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
                <div className="text-xs text-amber-700 dark:text-amber-300">Adaptables</div>
                <div className="mt-1 font-mono text-lg font-semibold text-amber-700 dark:text-amber-300">
                  {report.adaptable_count}
                </div>
              </div>
              <div className="rounded-md border border-border bg-muted/30 p-3">
                <div className="text-xs text-muted-foreground">Informativos</div>
                <div className="mt-1 font-mono text-lg font-semibold">{report.info_count}</div>
              </div>
            </div>

            {report.issues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  Tu catálogo es totalmente compatible para este escenario. No se requieren ajustes.
                </span>
              </div>
            ) : (
              <div className="max-h-72 space-y-1.5 overflow-y-auto rounded-md border border-border p-3">
                {report.issues.slice(0, 100).map((issue, idx) => (
                  <div
                    key={`${issue.category}-${issue.plu_key?.did ?? 0}-${issue.plu_key?.plu ?? 0}-${idx}`}
                    className="flex flex-wrap items-start justify-between gap-2 border-b border-border/50 pb-1.5 text-xs last:border-b-0 last:pb-0"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={
                            issue.severity === "blocking"
                              ? "danger"
                              : issue.severity === "adaptable"
                                ? "warning"
                                : "default"
                          }
                        >
                          {issue.severity === "blocking"
                            ? "Bloqueante"
                            : issue.severity === "adaptable"
                              ? "Adaptable"
                              : "Info"}
                        </Badge>
                        {issue.plu_key && (
                          <span className="font-mono font-semibold">
                            {issue.plu_key.did}:{issue.plu_key.plu}
                          </span>
                        )}
                        <span className="font-medium">{issue.description}</span>
                      </div>
                      <div className="text-muted-foreground">{issue.suggested_action}</div>
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {issue.current_value}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {(report.missing_xs_pfids.length > 0 ||
              report.missing_xti_pfids.length > 0 ||
              report.missing_xs_bids.length > 0 ||
              report.missing_xti_bids.length > 0) && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Formatos referenciados faltantes en la otra familia</span>
                </div>
                {report.missing_xs_pfids.length > 0 && (
                  <div>Etiquetas XS (PFID) faltantes: {report.missing_xs_pfids.join(", ")}</div>
                )}
                {report.missing_xti_pfids.length > 0 && (
                  <div>Etiquetas XTi (PFID) faltantes: {report.missing_xti_pfids.join(", ")}</div>
                )}
                {report.missing_xs_bids.length > 0 && (
                  <div>
                    Códigos de barras XS (BID) faltantes: {report.missing_xs_bids.join(", ")}
                  </div>
                )}
                {report.missing_xti_bids.length > 0 && (
                  <div>
                    Códigos de barras XTi (BID) faltantes: {report.missing_xti_bids.join(", ")}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {!isLoading && report && step === "resolve" && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-md border border-primary/30 bg-primary/5 p-3 text-xs">
              <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
              <span>
                Antes de aplicar cualquier cambio se creará un <strong>respaldo automático</strong>{" "}
                completo de la BD. Las llaves reasignadas se actualizarán en PLUs, sucursales,
                precios por sucursal, estados de sync y teclados.
              </span>
            </div>

            {keyRemaps.length > 0 && (
              <section className="space-y-2 rounded-md border border-border p-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Reasignación de llaves (DID : PLU)
                </h4>
                <div className="max-h-48 space-y-2 overflow-y-auto">
                  {keyRemaps.map((item, idx) => (
                    <div
                      key={`${item.from.did}:${item.from.plu}`}
                      className="grid grid-cols-12 items-center gap-2 text-xs"
                    >
                      <label className="col-span-5 flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          onChange={(ev) => {
                            const next = [...keyRemaps];
                            const cur = next[idx];
                            if (cur) {
                              next[idx] = { ...cur, enabled: ev.target.checked };
                              setKeyRemaps(next);
                            }
                          }}
                        />
                        <span className="font-mono font-semibold">
                          {item.from.did}:{item.from.plu}
                        </span>
                        <span className="truncate text-muted-foreground">{item.description}</span>
                      </label>
                      <span className="col-span-1 text-center text-muted-foreground">→</span>
                      <input
                        type="number"
                        min={1}
                        max={99}
                        value={item.toDid}
                        onChange={(ev) => {
                          const next = [...keyRemaps];
                          const cur = next[idx];
                          if (cur) {
                            next[idx] = { ...cur, toDid: ev.target.value };
                            setKeyRemaps(next);
                          }
                        }}
                        className="col-span-2 rounded border border-border bg-background px-2 py-1 font-mono"
                        aria-label="Nuevo DID"
                      />
                      <input
                        type="number"
                        min={1}
                        max={9999999999999}
                        value={item.toPlu}
                        onChange={(ev) => {
                          const next = [...keyRemaps];
                          const cur = next[idx];
                          if (cur) {
                            next[idx] = { ...cur, toPlu: ev.target.value };
                            setKeyRemaps(next);
                          }
                        }}
                        className="col-span-4 rounded border border-border bg-background px-2 py-1 font-mono"
                        aria-label="Nuevo PLU"
                      />
                    </div>
                  ))}
                </div>
              </section>
            )}

            {eanFixes.length > 0 && (
              <section className="space-y-2 rounded-md border border-border p-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Corrección de EAN no numérico para XS
                </h4>
                <div className="max-h-40 space-y-2 overflow-y-auto">
                  {eanFixes.map((item, idx) => (
                    <div
                      key={`${item.key.did}:${item.key.plu}`}
                      className="grid grid-cols-12 items-center gap-2 text-xs"
                    >
                      <label className="col-span-5 flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          onChange={(ev) => {
                            const next = [...eanFixes];
                            const cur = next[idx];
                            if (cur) {
                              next[idx] = { ...cur, enabled: ev.target.checked };
                              setEanFixes(next);
                            }
                          }}
                        />
                        <span className="font-mono">
                          {item.key.did}:{item.key.plu}
                        </span>
                        <span className="truncate text-muted-foreground">{item.currentEan}</span>
                      </label>
                      <input
                        type="text"
                        maxLength={14}
                        placeholder="Vacío para limpiar o solo dígitos"
                        value={item.newEan}
                        onChange={(ev) => {
                          const next = [...eanFixes];
                          const cur = next[idx];
                          if (cur) {
                            next[idx] = {
                              ...cur,
                              newEan: ev.target.value.replace(/\D/g, ""),
                            };
                            setEanFixes(next);
                          }
                        }}
                        className="col-span-7 rounded border border-border bg-background px-2 py-1 font-mono"
                      />
                    </div>
                  ))}
                </div>
              </section>
            )}

            {report.proposed_tares.length > 0 && (
              <section className="space-y-2 rounded-md border border-border p-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Taras propuestas para tabla CID (XS) desde gramos directos (XTi)
                </h4>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {report.proposed_tares.map((tare) => (
                    <label
                      key={tare.cid}
                      className="flex items-center gap-2 rounded border border-border/60 p-2 text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={selectedTareCids.has(tare.cid)}
                        onChange={(ev) => {
                          const next = new Set(selectedTareCids);
                          if (ev.target.checked) {
                            next.add(tare.cid);
                          } else {
                            next.delete(tare.cid);
                          }
                          setSelectedTareCids(next);
                        }}
                      />
                      <span className="font-mono font-semibold">CID {tare.cid}</span>
                      <span>
                        {tare.weight_grams} g ({tare.affected_plu_count} PLUs)
                      </span>
                    </label>
                  ))}
                </div>
              </section>
            )}

            <section className="space-y-2 rounded-md border border-border p-3 text-xs">
              <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-muted-foreground">
                <Wrench className="h-3.5 w-3.5" />
                <span>Normalizaciones opcionales en lote</span>
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={normalizeDpc4}
                  onChange={(ev) => setNormalizeDpc4(ev.target.checked)}
                />
                <span>
                  Normalizar control de fecha DPC = 4 → 3 (para compatibilidad exacta XTi)
                </span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={clampPfid}
                  onChange={(ev) => setClampPfid(ev.target.checked)}
                />
                <span>Ajustar formatos de etiqueta PFID &gt; 99 → 0 (predeterminado)</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={clampGroup}
                  onChange={(ev) => setClampGroup(ev.target.checked)}
                />
                <span>Ajustar grupos LGID &gt; 99 → 99</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={clampNwv}
                  onChange={(ev) => setClampNwv(ev.target.checked)}
                />
                <span>Ajustar peso nominal NWV &gt; 9,999 g → 9,999 g</span>
              </label>
            </section>
          </div>
        )}

        {step === "done" && result && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Migración aplicada correctamente.
                {result.backup_id ? ` Respaldo previo guardado (${result.backup_id}).` : ""}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
              <div className="rounded border border-border p-2.5">
                <div className="text-muted-foreground">Llaves reasignadas</div>
                <div className="font-mono text-base font-semibold">{result.remapped_keys}</div>
              </div>
              <div className="rounded border border-border p-2.5">
                <div className="text-muted-foreground">PLUs actualizados</div>
                <div className="font-mono text-base font-semibold">{result.updated_plus}</div>
              </div>
              <div className="rounded border border-border p-2.5">
                <div className="text-muted-foreground">Taras CID creadas</div>
                <div className="font-mono text-base font-semibold">{result.created_tares}</div>
              </div>
              <div className="rounded border border-border p-2.5">
                <div className="text-muted-foreground">Sucursales / precios</div>
                <div className="font-mono text-base font-semibold">
                  {result.updated_branch_plus} / {result.updated_branch_prices}
                </div>
              </div>
              <div className="rounded border border-border p-2.5">
                <div className="text-muted-foreground">Estados de sync</div>
                <div className="font-mono text-base font-semibold">
                  {result.updated_sync_checksums}
                </div>
              </div>
              <div className="rounded border border-border p-2.5">
                <div className="text-muted-foreground">Teclados actualizados</div>
                <div className="font-mono text-base font-semibold">{result.updated_keyboards}</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
