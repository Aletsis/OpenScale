import {
  NETWORK_DEFAULT_FIELDS,
  NETWORK_DEFAULT_TABS,
  type NetworkDefaultFieldSpec,
  type NetworkDefaultKey,
  type NetworkDefaultTab,
  type NetworkDefaultsConfig,
  clampNetworkDefaultNumber,
  diffNetworkDefaults,
} from "@openscale/client";
import { Badge, Button } from "@openscale/ui";
import { Download, RotateCcw, Search } from "lucide-react";
import { useMemo, useState } from "react";

interface ScaleNetworkDefaultsEditorProps {
  value: NetworkDefaultsConfig;
  baseline?: NetworkDefaultsConfig | null;
  onChange: <K extends NetworkDefaultKey>(key: K, nextVal: NetworkDefaultsConfig[K]) => void;
  /** Optional per-scale override keys (for ScaleIndividualConfigDialog, prefixed with `net:` or raw keys). */
  overrides?: ReadonlySet<string>;
  overridePrefix?: string;
  onResetOverride?: (key: NetworkDefaultKey) => void;
  readOnly?: boolean;
  compact?: boolean;
}

export function ScaleNetworkDefaultsEditor({
  value,
  baseline,
  onChange,
  overrides,
  overridePrefix = "",
  onResetOverride,
  readOnly = false,
  compact = false,
}: ScaleNetworkDefaultsEditorProps) {
  const [activeTab, setActiveTab] = useState<NetworkDefaultTab>("general");
  const [search, setSearch] = useState("");

  const diffs = useMemo(
    () => (baseline ? diffNetworkDefaults(baseline, value) : []),
    [baseline, value],
  );
  const diffSet = useMemo(() => new Set(diffs.map((d) => d.field.key)), [diffs]);

  const query = search.trim().toLowerCase();

  const tabCounts = useMemo(() => {
    const counts: Record<NetworkDefaultTab, { total: number; changed: number }> = {
      general: { total: 0, changed: 0 },
      receipt: { total: 0, changed: 0 },
      reporting: { total: 0, changed: 0 },
      advanced: { total: 0, changed: 0 },
    };
    for (const f of NETWORK_DEFAULT_FIELDS) {
      counts[f.tab].total += 1;
      if (diffSet.has(f.key) || overrides?.has(`${overridePrefix}${f.key}`)) {
        counts[f.tab].changed += 1;
      }
    }
    return counts;
  }, [diffSet, overrides, overridePrefix]);

  const visibleSections = useMemo(() => {
    const tabsToInspect = query
      ? NETWORK_DEFAULT_TABS
      : NETWORK_DEFAULT_TABS.filter((t) => t.id === activeTab);

    return tabsToInspect
      .map((tab) => {
        const groups = tab.groups
          .map((grp) => {
            const fields = NETWORK_DEFAULT_FIELDS.filter((f) => {
              if (f.tab !== tab.id || f.group !== grp.id) return false;
              if (!query) return true;
              return (
                f.label.toLowerCase().includes(query) ||
                f.code.toLowerCase().includes(query) ||
                f.description.toLowerCase().includes(query) ||
                grp.label.toLowerCase().includes(query) ||
                tab.label.toLowerCase().includes(query)
              );
            });
            return { ...grp, fields };
          })
          .filter((g) => g.fields.length > 0);
        return { ...tab, groups };
      })
      .filter((t) => t.groups.length > 0);
  }, [activeTab, query]);

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `scale-network-defaults-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getDependencyNote = (field: NetworkDefaultFieldSpec): string | null => {
    if (field.key === "promo_label_format_id" && value.promo_print_format_control === 0) {
      return "Usando formato del ART (PPFC=0). Cambia PPFC a 1 para aplicar este ID promocional.";
    }
    if (field.key === "promo_barcode_format_id" && value.promo_barcode_control === 0) {
      return "Usando código de barras del ART (PBC=0). Cambia PBC a 1 para aplicar este ID promocional.";
    }
    return null;
  };

  const renderField = (field: NetworkDefaultFieldSpec) => {
    const currentVal = value[field.key];
    const isChanged = diffSet.has(field.key);
    const isOverridden = overrides?.has(`${overridePrefix}${field.key}`) ?? false;
    const depNote = getDependencyNote(field);

    return (
      <div
        key={field.key}
        className={`flex flex-col justify-between gap-2 rounded-md border p-3 text-xs transition-colors ${
          field.kind === "text" ? "sm:col-span-2 lg:col-span-3" : ""
        } ${
          isOverridden
            ? "border-amber-500/60 bg-amber-500/5"
            : isChanged
              ? "border-primary/60 bg-primary/5"
              : "border-border bg-background"
        } ${depNote ? "opacity-75" : ""}`}
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-start justify-between gap-1.5">
            <span className="font-medium text-foreground leading-snug">{field.label}</span>
            <div className="flex flex-wrap items-center gap-1">
              <span
                className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                title={field.wireRef}
              >
                {field.code}
              </span>
              {overrides !== undefined &&
                (isOverridden ? (
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={() => onResetOverride?.(field.key)}
                    title="Restaurar al valor Global"
                    className="inline-flex cursor-pointer items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                  >
                    Personalizado <RotateCcw className="h-2.5 w-2.5" />
                  </button>
                ) : (
                  <Badge variant="default" className="px-1.5 py-0 text-[10px]">
                    Global
                  </Badge>
                ))}
            </div>
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">{field.description}</p>
          {depNote && <p className="text-[10px] text-amber-600 dark:text-amber-400">{depNote}</p>}
        </div>

        <div className="pt-1">
          {field.kind === "bool" && (
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                disabled={readOnly}
                checked={Boolean(currentVal)}
                onChange={(ev) =>
                  onChange(field.key, ev.target.checked as NetworkDefaultsConfig[typeof field.key])
                }
                className="h-4 w-4 accent-primary"
              />
              <span className="font-medium text-foreground">
                {currentVal ? "Activado (Sí)" : "Desactivado (No)"}
              </span>
            </label>
          )}

          {field.kind === "enum" && field.options && (
            <select
              disabled={readOnly}
              value={Number(currentVal)}
              onChange={(ev) =>
                onChange(
                  field.key,
                  Number(ev.target.value) as NetworkDefaultsConfig[typeof field.key],
                )
              }
              className="w-full rounded border border-border bg-card px-2 py-1.5 text-xs text-foreground"
            >
              {field.options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
              {!field.options.some((opt) => opt.value === Number(currentVal)) && (
                <option value={Number(currentVal)}>{String(currentVal)} — Valor actual</option>
              )}
            </select>
          )}

          {field.kind === "number" && (
            <div className="flex items-center gap-2">
              <input
                type="number"
                disabled={readOnly}
                min={field.min}
                max={field.max}
                value={Number(currentVal)}
                onChange={(ev) => {
                  const parsed =
                    ev.target.value === "" ? (field.min ?? 0) : Number(ev.target.value);
                  onChange(
                    field.key,
                    clampNetworkDefaultNumber(
                      field,
                      parsed,
                    ) as NetworkDefaultsConfig[typeof field.key],
                  );
                }}
                className="w-full rounded border border-border bg-card px-2 py-1.5 font-mono text-xs text-foreground"
              />
              {field.unit && (
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                  {field.unit}
                </span>
              )}
              {field.min !== undefined && field.max !== undefined && (
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                  [{field.min}–{field.max}]
                </span>
              )}
            </div>
          )}

          {field.kind === "text" && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                disabled={readOnly}
                maxLength={field.maxLength ?? 200}
                value={String(currentVal ?? "")}
                onChange={(ev) =>
                  onChange(field.key, ev.target.value as NetworkDefaultsConfig[typeof field.key])
                }
                placeholder="Texto de encabezado para informes de totales..."
                className="w-full rounded border border-border bg-card px-2.5 py-1.5 text-xs text-foreground"
              />
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                {String(currentVal ?? "").length}/{field.maxLength ?? 200}
              </span>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Category tabs + Search + Backup */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {NETWORK_DEFAULT_TABS.map((tab) => {
            const meta = tabCounts[tab.id];
            const isActive = !query && activeTab === tab.id;
            return (
              <Button
                key={tab.id}
                size="sm"
                variant={isActive ? "default" : "outline"}
                onClick={() => {
                  setSearch("");
                  setActiveTab(tab.id);
                }}
              >
                {tab.label}
                <span className="ml-1 rounded bg-black/10 px-1.5 py-0 text-[10px] dark:bg-white/15">
                  {meta.total}
                </span>
                {meta.changed > 0 && (
                  <span className="ml-0.5 rounded bg-amber-500/25 px-1 text-[10px] text-amber-800 dark:text-amber-200">
                    {meta.changed}
                  </span>
                )}
              </Button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(ev) => setSearch(ev.target.value)}
              placeholder="Buscar parámetro o código (ej. MMT, TFL, SRH)..."
              className="w-64 rounded border border-border bg-background py-1.5 pr-2.5 pl-8 text-xs"
            />
          </div>
          <Button size="sm" variant="outline" onClick={handleExportJson}>
            <Download className="h-3.5 w-3.5" /> Respaldo JSON
          </Button>
        </div>
      </div>

      {/* Sections */}
      {visibleSections.length === 0 ? (
        <div className="rounded-md border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
          No se encontraron parámetros que coincidan con “{search}”.
        </div>
      ) : (
        <div className="space-y-4">
          {visibleSections.map((section) => (
            <div key={section.id} className="space-y-3">
              {query && (
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {section.label}
                </div>
              )}
              {section.groups.map((grp) => (
                <div
                  key={grp.id}
                  className="space-y-3 rounded-md border border-border bg-muted/20 p-3"
                >
                  <div className="flex items-center justify-between border-b border-border/60 pb-1.5">
                    <h4 className="text-xs font-semibold text-foreground">{grp.label}</h4>
                    <span className="text-[11px] text-muted-foreground">
                      {grp.fields.length} parámetro{grp.fields.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div
                    className={
                      compact
                        ? "grid grid-cols-1 gap-2.5 sm:grid-cols-2"
                        : "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
                    }
                  >
                    {grp.fields.map(renderField)}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
