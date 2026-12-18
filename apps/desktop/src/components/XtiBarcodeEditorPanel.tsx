import {
  type BarcodeDeployReport,
  type BarcodeFormat,
  type Branch,
  DEFAULT_STORE_ID,
  DEFAULT_XTI_BARCODE_DEF,
  type Plu,
  type Scale,
  XTI_BARCODE_BLOCK_KINDS,
  XTI_BARCODE_CATEGORIES,
  XTI_BARCODE_PRESETS,
  XTI_BARCODE_SYMBOLOGIES,
  type XtiBarcodeBlock,
  type XtiBarcodeBlockKind,
  type XtiBarcodeFormatDef,
  type XtiBarcodePreset,
  encodeXtiBarcodeToBars,
  parseXtiBarcodeDefinition,
  parseXtiBfdToBlocks,
  resolveXtiBarcode,
  xtiBlockMeta,
  xtiBlocksToBfd,
} from "@openscale/client";
import { Badge, Button, useOpenScaleTransport } from "@openscale/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Barcode,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

const QUICK_ADD_XTI_BLOCKS: Array<{
  label: string;
  kind: XtiBarcodeBlockKind;
  value: string;
  length: number;
  extractStart?: number;
  priceVerifier?: boolean;
  color: string;
}> = [
  { label: "Prefijo", kind: "fixed", value: "02", length: 2, color: "#475569" },
  {
    label: "PLU/EAN",
    kind: "plu_ean",
    value: "",
    length: 5,
    extractStart: 2,
    color: "#2563eb",
  },
  {
    label: "Peso / Cant.",
    kind: "weight",
    value: "",
    length: 5,
    priceVerifier: false,
    color: "#059669",
  },
  {
    label: "Precio",
    kind: "total_price",
    value: "",
    length: 5,
    priceVerifier: true,
    color: "#d97706",
  },
  { label: "Nómina Op.", kind: "op_name", value: "%%+3.2%%", length: 4, color: "#9333ea" },
  { label: "ID Op.", kind: "op_id", value: "", length: 2, color: "#7c3aed" },
  { label: "Secuencia", kind: "trn_seq", value: "", length: 5, color: "#0284c7" },
  { label: "Checksum", kind: "checksum", value: "%%+!CHK1%%", length: 1, color: "#dc2626" },
];

function xtiTokenLabel(token: string): string {
  if (/^\d+$/.test(token)) {
    return "Prefijo";
  }
  switch (token) {
    case "PLU_EAN":
      return "Artículo / EAN";
    case "PLU_PLU":
      return "Número PLU";
    case "PESO":
      return "Peso / Cantidad";
    case "PRECIO":
      return "Precio Total";
    case "P.UNIT":
      return "Precio Unit.";
    case "PV":
      return "Verif. (!PV)";
    case "OP.NOM":
      return "Nómina Operador";
    case "OP.ID":
      return "ID Operador";
    case "TRN_TTA":
      return "Total Recibo";
    case "TRN_CN":
      return "Secuencia";
    case "MIDS":
      return "ID Báscula";
    case "DID":
      return "Depto.";
    case "CHK":
      return "Checksum EAN";
    default:
      return token;
  }
}

interface XtiBarcodeEditorPanelProps {
  branches: Branch[];
  scales: Scale[];
  plus: Plu[];
  onStatus: (msg: string) => void;
}

export function XtiBarcodeEditorPanel({
  branches,
  scales,
  plus,
  onStatus,
}: XtiBarcodeEditorPanelProps) {
  const transport = useOpenScaleTransport();
  const queryClient = useQueryClient();
  const xtiScales = useMemo(() => scales.filter((s) => s.family === "avery_berkel_xti"), [scales]);

  // Reference scale for reading existing BIDs
  const [readScaleId, setReadScaleId] = useState<string>(xtiScales[0]?.id ?? "");
  const [scaleFormats, setScaleFormats] = useState<BarcodeFormat[] | null>(null);
  const [isLoadingScale, setIsLoadingScale] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeploying, setIsDeploying] = useState(false);

  // Editor state
  const [bid, setBid] = useState<number>(1);
  const [name, setName] = useState<string>("EAN-13: 4 Art + Verif + 5 Precio (MXBusiness #1)");
  const [def, setDef] = useState<XtiBarcodeFormatDef>(DEFAULT_XTI_BARCODE_DEF);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);

  // Branch + multi-scale deployment state
  const [selectedBranchId, setSelectedBranchId] = useState<string>(branches[0]?.id ?? "all");
  const [selectedScaleIds, setSelectedScaleIds] = useState<string[]>([]);
  const [setAsDefaultBid, setSetAsDefaultBid] = useState<boolean>(true);
  const [deployReport, setDeployReport] = useState<BarcodeDeployReport | null>(null);

  // Live preview controls
  const [previewPluId, setPreviewPluId] = useState<string>(plus[0]?.id ?? "");
  const [sampleWeightKg, setSampleWeightKg] = useState<number>(1.25);
  const [previewOperatorId, setPreviewOperatorId] = useState<string>("");
  const [samplePayroll, setSamplePayroll] = useState<string>("0847");

  useEffect(() => {
    if (!readScaleId && xtiScales[0]) {
      setReadScaleId(xtiScales[0].id);
    } else if (readScaleId && !xtiScales.some((s) => s.id === readScaleId)) {
      setReadScaleId(xtiScales[0]?.id ?? "");
    }
  }, [xtiScales, readScaleId]);

  const branchScales = useMemo(() => {
    if (selectedBranchId === "all") {
      return xtiScales;
    }
    return xtiScales.filter((s) => s.branch_id === selectedBranchId);
  }, [xtiScales, selectedBranchId]);

  useEffect(() => {
    setSelectedScaleIds(branchScales.map((s) => s.id));
    setDeployReport(null);
  }, [branchScales]);

  const activeOperatorBranchId = useMemo(() => {
    if (selectedBranchId !== "all" && branches.some((b) => b.id === selectedBranchId)) {
      return selectedBranchId;
    }
    return branches[0]?.id ?? "";
  }, [selectedBranchId, branches]);

  const localQuery = useQuery({
    queryKey: ["barcode_formats", "avery_berkel_xti"],
    queryFn: () => transport.listBarcodeFormats?.("avery_berkel_xti") ?? Promise.resolve([]),
  });

  const operatorsQuery = useQuery({
    queryKey: ["branch_operators", activeOperatorBranchId],
    queryFn: () => transport.listBranchOperators?.(activeOperatorBranchId) ?? Promise.resolve([]),
    enabled: Boolean(activeOperatorBranchId),
  });

  const configuredOperators = useMemo(
    () =>
      (operatorsQuery.data ?? [])
        .filter((op) => op.payroll_number.trim().length > 0)
        .sort((a, b) => a.operator_id - b.operator_id),
    [operatorsQuery.data],
  );

  const selectedOperator = useMemo(
    () => configuredOperators.find((op) => String(op.operator_id) === previewOperatorId) ?? null,
    [configuredOperators, previewOperatorId],
  );

  const displayedFormats = useMemo(() => {
    const list = scaleFormats !== null ? scaleFormats : (localQuery.data ?? []);
    return [...list].sort((a, b) => a.bid - b.bid);
  }, [scaleFormats, localQuery.data]);

  const previewPlu = useMemo(
    () => plus.find((p) => p.id === previewPluId) ?? plus[0] ?? null,
    [plus, previewPluId],
  );
  const previewIsByCount =
    previewPlu?.product_type === "by_count" || previewPlu?.product_type === "negative_by_count";

  const blocks = useMemo(() => parseXtiBfdToBlocks(def.bfd), [def.bfd]);

  const resolved = useMemo(
    () =>
      resolveXtiBarcode(def, previewPlu, sampleWeightKg, {
        operatorPayroll: selectedOperator ? selectedOperator.payroll_number : samplePayroll,
        operatorId: selectedOperator?.operator_id ?? 1,
      }),
    [def, previewPlu, sampleWeightKg, selectedOperator, samplePayroll],
  );

  const svgLayout = useMemo(
    () => encodeXtiBarcodeToBars(resolved.code, def.bt),
    [resolved.code, def.bt],
  );

  const updateBlocks = (nextBlocks: XtiBarcodeBlock[]) => {
    setDef((prev) => ({
      ...prev,
      bfd: xtiBlocksToBfd(nextBlocks),
    }));
  };

  const handleBlockKindChange = (index: number, nextKind: XtiBarcodeBlockKind) => {
    const meta = xtiBlockMeta(nextKind);
    const next = blocks.map((blk, i) => {
      if (i !== index) {
        return blk;
      }
      if (nextKind === "fixed") {
        return { ...blk, kind: nextKind, value: "02", length: 2, priceVerifier: false };
      }
      if (nextKind === "plu_ean") {
        return { ...blk, kind: nextKind, value: "", length: 5, extractStart: 2 };
      }
      if (nextKind === "op_name") {
        return { ...blk, kind: nextKind, value: "%%+3.2%%", length: 4 };
      }
      if (nextKind === "checksum") {
        return { ...blk, kind: nextKind, value: "%%+!CHK1%%", length: 1 };
      }
      if (nextKind === "raw_macro") {
        return { ...blk, kind: nextKind, value: "%%+.TRACE_OCRTEXT1%%", length: 4 };
      }
      return {
        ...blk,
        kind: nextKind,
        value: "",
        length: meta.defaultLength,
        priceVerifier: nextKind === "total_price",
      };
    });
    updateBlocks(next);
  };

  const handleBlockValueChange = (index: number, value: string) => {
    const next = blocks.map((blk, i) => {
      if (i !== index) {
        return blk;
      }
      if (blk.kind === "fixed") {
        const clean = value.replace(/\s+/g, "");
        return { ...blk, value: clean, length: clean.length };
      }
      return { ...blk, value };
    });
    updateBlocks(next);
  };

  const handleBlockLengthChange = (index: number, nextLen: number) => {
    const clamped = Math.max(1, Math.min(24, Number.isFinite(nextLen) ? Math.round(nextLen) : 1));
    const next = blocks.map((blk, i) => (i === index ? { ...blk, length: clamped } : blk));
    updateBlocks(next);
  };

  const handleBlockExtractStartChange = (index: number, nextStart: number) => {
    const clamped = Math.max(
      0,
      Math.min(24, Number.isFinite(nextStart) ? Math.round(nextStart) : 0),
    );
    const next = blocks.map((blk, i) => (i === index ? { ...blk, extractStart: clamped } : blk));
    updateBlocks(next);
  };

  const handleBlockPvToggle = (index: number, checked: boolean) => {
    const next = blocks.map((blk, i) => (i === index ? { ...blk, priceVerifier: checked } : blk));
    updateBlocks(next);
  };

  const handleMoveBlock = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= blocks.length) {
      return;
    }
    const next = [...blocks];
    const current = next[index];
    const swap = next[target];
    if (!current || !swap) {
      return;
    }
    next[index] = swap;
    next[target] = current;
    updateBlocks(next);
  };

  const handleRemoveBlock = (index: number) => {
    updateBlocks(blocks.filter((_, i) => i !== index));
  };

  const handleQuickAddBlock = (preset: (typeof QUICK_ADD_XTI_BLOCKS)[number]) => {
    updateBlocks([
      ...blocks,
      {
        id: `xti-blk-${Date.now()}`,
        kind: preset.kind,
        value: preset.value,
        length: preset.length,
        extractStart: preset.extractStart,
        priceVerifier: preset.priceVerifier,
      },
    ]);
  };

  const applyPreset = (preset: XtiBarcodePreset) => {
    setDef({ ...preset.def });
    setName(preset.name);
    onStatus(`Plantilla XTi cargada: ${preset.name}`);
  };

  const selectFormat = (fmt: BarcodeFormat) => {
    setEditingId(fmt.id);
    setBid(fmt.bid);
    setName(fmt.name);
    setDef(parseXtiBarcodeDefinition(fmt));
  };

  const handleNew = () => {
    const used = new Set(displayedFormats.map((f) => f.bid));
    let nextBid = 1;
    for (let i = 1; i <= 32; i++) {
      if (!used.has(i)) {
        nextBid = i;
        break;
      }
    }
    setEditingId(null);
    setBid(nextBid);
    setName(`Formato XTi #${nextBid}`);
    setDef({ ...DEFAULT_XTI_BARCODE_DEF });
  };

  const handleReadFromScale = async () => {
    if (!readScaleId) {
      return;
    }
    setIsLoadingScale(true);
    try {
      const items = (await transport.scaleListBarcodeFormats?.(readScaleId)) ?? [];
      setScaleFormats(items);
      if (items[0]) {
        selectFormat(items[0]);
      }
      onStatus(`${items.length} formato(s) BCODE leídos desde la báscula XTi.`);
    } catch (err) {
      onStatus(`Error leyendo BCODE desde báscula XTi: ${String(err)}`);
    } finally {
      setIsLoadingScale(false);
    }
  };

  const buildPayload = (): BarcodeFormat => ({
    id: editingId ?? crypto.randomUUID(),
    family: "avery_berkel_xti",
    bid: Math.max(1, Math.min(32, bid)),
    name: name.trim() || `XTi BCODE ${bid}`,
    definition_json: JSON.stringify({
      family: "avery_berkel_xti",
      bmc: def.bmc,
      bt: def.bt,
      bpd: def.bpd,
      bfd: def.bfd.trim(),
    } satisfies XtiBarcodeFormatDef),
    meta: {
      store_id: DEFAULT_STORE_ID,
      sync_version: 1,
      updated_at: new Date().toISOString(),
      deleted_at: null,
    },
  });

  const handleSaveLocal = async () => {
    setIsSaving(true);
    try {
      const payload = buildPayload();
      await transport.upsertBarcodeFormat?.(payload);
      await queryClient.invalidateQueries({ queryKey: ["barcode_formats"] });
      setEditingId(payload.id);
      onStatus(`Formato XTi BID #${payload.bid} guardado en catálogo local.`);
    } catch (err) {
      onStatus(`Error guardando formato XTi: ${String(err)}`);
    } finally {
      setIsSaving(false);
    }
  };

  const toggleScaleSelection = (scaleId: string) => {
    setSelectedScaleIds((prev) =>
      prev.includes(scaleId) ? prev.filter((id) => id !== scaleId) : [...prev, scaleId],
    );
  };

  const handleDeployToScales = async () => {
    if (selectedScaleIds.length === 0) {
      onStatus("Selecciona al menos una báscula XTi para configurar.");
      return;
    }
    setIsDeploying(true);
    setDeployReport(null);
    try {
      const payload = buildPayload();
      if (!transport.scaleDeployBarcodeFormat) {
        throw new Error("scaleDeployBarcodeFormat is not supported by this transport");
      }
      const report = await transport.scaleDeployBarcodeFormat(
        payload,
        selectedScaleIds,
        setAsDefaultBid,
      );
      setDeployReport(report);
      setEditingId(payload.id);
      await queryClient.invalidateQueries({ queryKey: ["barcode_formats"] });
      if (scaleFormats !== null && selectedScaleIds.includes(readScaleId)) {
        setScaleFormats((prev) => {
          if (!prev) {
            return null;
          }
          const exists = prev.some((f) => f.bid === payload.bid);
          return exists
            ? prev.map((f) => (f.bid === payload.bid ? payload : f))
            : [...prev, payload].sort((a, b) => a.bid - b.bid);
        });
      }
      onStatus(
        `BID ${report.bid} configurado en ${report.succeeded}/${report.total_scales} báscula(s) XTi${
          report.failed > 0 ? ` (${report.failed} con error)` : ""
        }.`,
      );
    } catch (err) {
      onStatus(`Error desplegando BCODE a básculas XTi: ${String(err)}`);
    } finally {
      setIsDeploying(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Barcode className="h-4 w-4 text-primary" />
          <select
            value={readScaleId}
            onChange={(ev) => setReadScaleId(ev.target.value)}
            className="rounded border border-border bg-background px-2 py-1 text-sm"
            aria-label="Báscula XTi de referencia para lectura"
          >
            <option value="">Solo catálogo local (XTi)</option>
            {xtiScales.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.ip_address})
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="secondary"
            disabled={!readScaleId || isLoadingScale}
            onClick={() => void handleReadFromScale()}
          >
            {isLoadingScale ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Leer de báscula
          </Button>
          <Button size="sm" variant="outline" onClick={handleNew}>
            <Plus className="h-3.5 w-3.5" /> Nuevo BID
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={isSaving || isDeploying}
            onClick={() => void handleSaveLocal()}
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Guardar local
          </Button>
        </div>
      </div>

      {/* Quick Presets */}
      <div className="space-y-2 rounded-md border border-border bg-card p-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Sparkles className="h-3.5 w-3.5 text-primary" /> Plantillas XTi listas para usar
          (MXBusiness)
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {XTI_BARCODE_PRESETS.map((preset) => {
            const isSelected = def.bfd === preset.def.bfd && def.bt === preset.def.bt;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                className={`flex cursor-pointer flex-col items-start rounded-md border p-2.5 text-left transition-colors ${
                  isSelected
                    ? "border-primary bg-primary/10 ring-1 ring-primary/30"
                    : "border-border bg-background hover:border-primary/50 hover:bg-muted/40"
                }`}
              >
                <span className="text-xs font-semibold text-foreground">{preset.name}</span>
                <span className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                  {preset.description}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)]">
        {/* Left: List of XTi BIDs */}
        <div className="space-y-2 rounded-md border border-border bg-card p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Formatos XTi (BID 1..32)
            </h3>
            <Badge variant={scaleFormats !== null ? "success" : "default"}>
              {scaleFormats !== null ? "Báscula" : "Local"}
            </Badge>
          </div>
          <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1 lg:max-h-[calc(100vh-18rem)]">
            {displayedFormats.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                Sin formatos XTi cargados. Lee de una báscula XTi o elige una plantilla.
              </p>
            ) : (
              displayedFormats.map((fmt) => {
                const parsed = parseXtiBarcodeDefinition(fmt);
                const isCurrent = fmt.bid === bid;
                return (
                  <button
                    key={`${fmt.id}-${fmt.bid}`}
                    type="button"
                    onClick={() => selectFormat(fmt)}
                    className={`flex w-full cursor-pointer flex-col items-start rounded-md border p-2 text-left transition-colors ${
                      isCurrent
                        ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                        : "border-border bg-background hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-primary">
                        BID {fmt.bid}
                      </span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {XTI_BARCODE_SYMBOLOGIES.find((s) => s.value === parsed.bt)?.label ??
                          `BT ${parsed.bt}`}
                      </span>
                    </div>
                    <span className="mt-0.5 truncate text-xs font-medium">{fmt.name}</span>
                    <span className="w-full truncate font-mono text-[10px] text-muted-foreground">
                      {parsed.bfd}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Center/Right: Visual Builder + Live SVG Viewer + Multi-Scale Deploy */}
        <div className="min-w-0 space-y-4">
          {/* Structured Parameters + Visual Builder */}
          <div className="space-y-4 rounded-md border border-border bg-card p-4 text-sm">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-muted-foreground">Formato (BID)</span>
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={bid}
                  onChange={(ev) =>
                    setBid(Math.max(1, Math.min(32, Number.parseInt(ev.target.value, 10) || 1)))
                  }
                  className="rounded border border-border bg-background px-2.5 py-1.5 font-mono"
                />
              </label>
              <label className="flex flex-col gap-1 sm:col-span-3">
                <span className="text-xs font-medium text-muted-foreground">
                  Nombre descriptivo (`DESC`)
                </span>
                <input
                  type="text"
                  value={name}
                  onChange={(ev) => setName(ev.target.value)}
                  className="rounded border border-border bg-background px-2.5 py-1.5"
                />
              </label>
              <label className="flex flex-col gap-1 sm:col-span-2">
                <span className="text-xs font-medium text-muted-foreground">
                  Tipo de código (`BT`)
                </span>
                <select
                  value={def.bt}
                  onChange={(ev) => setDef({ ...def, bt: Number(ev.target.value) })}
                  className="rounded border border-border bg-background px-2.5 py-1.5"
                >
                  {XTI_BARCODE_SYMBOLOGIES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.value} — {s.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Visual Segment Builder */}
            <div className="space-y-3 border-t border-border pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Estructura visual del código XTi
                  </span>
                  <Badge variant={resolved.warnings.length > 0 ? "warning" : "success"}>
                    {resolved.code.length} dígitos
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 text-[11px] text-muted-foreground">Agregar:</span>
                  {QUICK_ADD_XTI_BLOCKS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => handleQuickAddBlock(item)}
                      className="flex cursor-pointer items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-medium transition-colors hover:border-primary hover:bg-primary/5"
                    >
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      <span>+ {item.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {blocks.length === 0 ? (
                <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                  Agrega bloques arriba o elige una plantilla MXBusiness para comenzar.
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {blocks.map((blk, idx) => {
                    const meta = xtiBlockMeta(blk.kind);
                    const supportsPv =
                      blk.kind === "total_price" ||
                      blk.kind === "weight" ||
                      blk.kind === "trn_total";
                    return (
                      <div
                        key={`${blk.id}-${idx}`}
                        className="flex flex-col gap-2 rounded-md border border-border bg-background p-2.5 shadow-xs"
                        style={{ borderTopWidth: 3, borderTopColor: meta.color }}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <select
                            value={blk.kind}
                            onChange={(ev) =>
                              handleBlockKindChange(idx, ev.target.value as XtiBarcodeBlockKind)
                            }
                            className="rounded border border-border bg-card px-1.5 py-0.5 text-xs font-medium"
                          >
                            {XTI_BARCODE_BLOCK_KINDS.map((opt) => (
                              <option key={opt.kind} value={opt.kind}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveBlock(idx, -1)}
                              className="cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                              title="Mover a la izquierda"
                              aria-label="Mover a la izquierda"
                            >
                              <ArrowLeft className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === blocks.length - 1}
                              onClick={() => handleMoveBlock(idx, 1)}
                              className="cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                              title="Mover a la derecha"
                              aria-label="Mover a la derecha"
                            >
                              <ArrowRight className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveBlock(idx)}
                              className="cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              title="Eliminar bloque"
                              aria-label="Eliminar bloque"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {blk.kind === "fixed" ? (
                            <label className="flex items-center gap-1">
                              <span className="text-[11px] text-muted-foreground">Valor:</span>
                              <input
                                type="text"
                                value={blk.value}
                                onChange={(ev) => handleBlockValueChange(idx, ev.target.value)}
                                className="w-20 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-xs"
                                placeholder="02"
                              />
                            </label>
                          ) : blk.kind === "checksum" ? (
                            <span
                              className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold"
                              style={{ color: meta.color }}
                            >
                              %%+!CHK1%%
                            </span>
                          ) : blk.kind === "raw_macro" ? (
                            <input
                              type="text"
                              value={blk.value}
                              onChange={(ev) => handleBlockValueChange(idx, ev.target.value)}
                              className="w-48 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[11px]"
                              placeholder="%%+.TRACE_OCRTEXT1%%"
                            />
                          ) : blk.kind === "op_name" ? (
                            <div className="flex items-center gap-2">
                              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-purple-600 dark:text-purple-400">
                                %%+3.2%%
                              </span>
                            </div>
                          ) : (
                            <>
                              {blk.kind === "plu_ean" && (
                                <label className="flex items-center gap-1">
                                  <span className="text-[11px] text-muted-foreground">
                                    Inicio (!X):
                                  </span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={24}
                                    value={blk.extractStart ?? 2}
                                    onChange={(ev) =>
                                      handleBlockExtractStartChange(
                                        idx,
                                        Number.parseInt(ev.target.value, 10),
                                      )
                                    }
                                    className="w-12 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-xs"
                                  />
                                </label>
                              )}
                              <label className="flex items-center gap-1">
                                <span className="text-[11px] text-muted-foreground">Dígitos:</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={24}
                                  value={blk.length}
                                  onChange={(ev) =>
                                    handleBlockLengthChange(
                                      idx,
                                      Number.parseInt(ev.target.value, 10),
                                    )
                                  }
                                  className="w-14 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-xs"
                                />
                              </label>
                              {supportsPv && (
                                <label className="flex cursor-pointer items-center gap-1 text-[11px]">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(blk.priceVerifier)}
                                    onChange={(ev) => handleBlockPvToggle(idx, ev.target.checked)}
                                    className="h-3 w-3 accent-primary"
                                  />
                                  <span className="font-mono font-medium text-pink-600 dark:text-pink-400">
                                    !PV
                                  </span>
                                </label>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Validation status */}
              {resolved.warnings.length > 0 ? (
                <div className="flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{resolved.warnings.join(" · ")}</span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Formato válido para <strong>{resolved.symbology}</strong> (
                    {resolved.code.length} dígitos).
                  </span>
                </div>
              )}

              {/* Collapsible Advanced Protocol Settings (BMC / BPD / raw BFD) */}
              <div className="border-t border-border pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {showAdvanced ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Opciones avanzadas (BFD directo, categoría BMC y divisor BPD)</span>
                </button>

                {showAdvanced && (
                  <div className="mt-3 space-y-3 rounded-md border border-border bg-muted/30 p-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-muted-foreground">
                          Categoría de impresión (`BMC`)
                        </span>
                        <select
                          value={def.bmc}
                          onChange={(ev) => setDef({ ...def, bmc: Number(ev.target.value) })}
                          className="rounded border border-border bg-background px-2.5 py-1.5 text-xs"
                        >
                          {XTI_BARCODE_CATEGORIES.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.value} — {c.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-muted-foreground">
                          Divisor de precio (`BPD`)
                        </span>
                        <select
                          value={def.bpd}
                          onChange={(ev) => setDef({ ...def, bpd: Number(ev.target.value) })}
                          className="rounded border border-border bg-background px-2.5 py-1.5 font-mono text-xs"
                        >
                          <option value={1}>1 (centavos)</option>
                          <option value={10}>10 (décimas)</option>
                          <option value={100}>100 (enteros)</option>
                        </select>
                      </label>
                    </div>

                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-muted-foreground">
                        Expresión de formato (`BFD` enviada a la báscula XTi)
                      </span>
                      <textarea
                        rows={3}
                        value={def.bfd}
                        onChange={(ev) => setDef({ ...def, bfd: ev.target.value })}
                        placeholder="02%%+.PLU_EAN!X2,4!T4!AR,4,0%%%%+.TRNLN_TP!T5!AR,5,0!FB!PV%%"
                        className="w-full rounded border border-border bg-background p-2.5 font-mono text-xs"
                      />
                    </label>

                    <div className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                      <span>
                        Al editar los bloques visuales o la expresión <strong>BFD</strong> se
                        sincronizan automáticamente. En EAN-13 (<code>BT=0</code>) la báscula XTi
                        agrega el dígito verificador final de forma automática sobre los 12 dígitos
                        de datos.
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Live SVG Barcode Viewer */}
          <div className="space-y-3 rounded-md border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold uppercase tracking-wide text-muted-foreground">
                Visor en Vivo ({resolved.symbology})
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {/* Operator Preview Selector */}
                <div className="flex items-center gap-1">
                  <User className="h-3.5 w-3.5 text-purple-600" />
                  <select
                    value={previewOperatorId}
                    onChange={(ev) => {
                      const val = ev.target.value;
                      setPreviewOperatorId(val);
                      const found = configuredOperators.find((o) => String(o.operator_id) === val);
                      if (found) {
                        setSamplePayroll(found.payroll_number);
                      }
                    }}
                    className="max-w-[200px] rounded border border-border bg-background px-2 py-1 text-xs"
                    aria-label="Operador de prueba"
                  >
                    <option value="">Nómina manual…</option>
                    {configuredOperators.map((op) => (
                      <option key={op.id} value={String(op.operator_id)}>
                        Op #{op.operator_id} · {op.payroll_number}
                        {op.name ? ` (${op.name})` : ""}
                      </option>
                    ))}
                  </select>
                  {!selectedOperator && (
                    <input
                      type="text"
                      value={samplePayroll}
                      onChange={(ev) => setSamplePayroll(ev.target.value)}
                      placeholder="0847"
                      className="w-20 rounded border border-border bg-background px-2 py-1 font-mono text-xs"
                      aria-label="Número de nómina de prueba"
                    />
                  )}
                </div>

                {/* PLU Selector */}
                <select
                  value={previewPlu?.id ?? ""}
                  onChange={(ev) => setPreviewPluId(ev.target.value)}
                  className="max-w-xs rounded border border-border bg-background px-2 py-1 text-xs"
                >
                  {plus.length === 0 && <option value="">PLU ejemplo ($70.00/kg)</option>}
                  {plus.slice(0, 100).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.key.did}:{p.key.plu} — {p.description} (${(p.price_1 / 100).toFixed(2)})
                    </option>
                  ))}
                </select>

                {/* Weight / Quantity Input */}
                <label className="flex items-center gap-1">
                  <span className="text-muted-foreground">
                    {previewIsByCount ? "Cantidad (pz):" : "Peso (kg):"}
                  </span>
                  <input
                    type="number"
                    step={previewIsByCount ? "1" : "0.05"}
                    min={previewIsByCount ? "1" : "0.05"}
                    value={
                      previewIsByCount ? Math.max(1, Math.round(sampleWeightKg)) : sampleWeightKg
                    }
                    onChange={(ev) =>
                      setSampleWeightKg(
                        previewIsByCount
                          ? Math.max(1, Math.round(Number(ev.target.value) || 1))
                          : Math.max(0.01, Number(ev.target.value) || 0.5),
                      )
                    }
                    className="w-20 rounded border border-border bg-background px-2 py-1 font-mono"
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-col items-center justify-center rounded-md border border-slate-300 bg-white p-6 text-slate-900">
              <svg
                viewBox={`-6 0 ${svgLayout.totalModules + 12} 44`}
                className="h-28 w-full max-w-lg"
                preserveAspectRatio="none"
                role="img"
                aria-label={`Código de barras XTi ${resolved.code}`}
              >
                {svgLayout.bars.map((bar) => (
                  <rect key={bar.x} x={bar.x} y={0} width={bar.width} height={44} fill="#0f172a" />
                ))}
              </svg>
              <div className="mt-2 flex flex-wrap justify-center gap-0.5 font-mono text-lg font-bold tracking-widest">
                {resolved.segments.map((seg, i) => (
                  <span
                    key={`${seg.token}-${i}`}
                    style={{ color: seg.color }}
                    title={`${xtiTokenLabel(seg.token)} (${seg.token})`}
                    className="rounded px-0.5"
                  >
                    {seg.value}
                  </span>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap justify-center gap-2.5 text-[11px] text-slate-600">
                {resolved.segments.map((seg, i) => (
                  <span key={`legend-${seg.token}-${i}`} className="flex items-center gap-1">
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: seg.color }}
                    />
                    <span className="font-medium">{xtiTokenLabel(seg.token)}</span>
                    <span className="font-mono font-semibold">({seg.token})</span>=
                    <span className="font-mono font-bold text-slate-900">{seg.value}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Multi-Scale / Branch Deployment Panel */}
          <div className="space-y-3 rounded-md border border-border bg-card p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-primary" />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Configurar en Básculas XTi
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedBranchId}
                  onChange={(ev) => setSelectedBranchId(ev.target.value)}
                  className="rounded border border-border bg-background px-2.5 py-1 text-xs"
                  aria-label="Filtrar básculas XTi por sucursal"
                >
                  <option value="all">Todas las básculas XTi ({xtiScales.length})</option>
                  {branches.map((b) => {
                    const count = xtiScales.filter((s) => s.branch_id === b.id).length;
                    return (
                      <option key={b.id} value={b.id}>
                        {b.name} ({count} XTi)
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={() => setSelectedScaleIds(branchScales.map((s) => s.id))}
                  className="cursor-pointer text-xs text-primary hover:underline"
                >
                  Todas
                </button>
                <span className="text-xs text-muted-foreground">·</span>
                <button
                  type="button"
                  onClick={() => setSelectedScaleIds([])}
                  className="cursor-pointer text-xs text-muted-foreground hover:underline"
                >
                  Ninguna
                </button>
              </div>
            </div>

            {branchScales.length === 0 ? (
              <p className="rounded border border-dashed border-border py-3 text-center text-xs text-muted-foreground">
                No hay básculas serie XTi registradas en esta selección.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {branchScales.map((scale) => {
                  const checked = selectedScaleIds.includes(scale.id);
                  return (
                    <label
                      key={scale.id}
                      className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors ${
                        checked
                          ? "border-primary bg-primary/5"
                          : "border-border bg-background hover:bg-muted/40"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleScaleSelection(scale.id)}
                        className="h-3.5 w-3.5 accent-primary"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{scale.name}</div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {scale.ip_address}:{scale.data_port}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={setAsDefaultBid}
                  onChange={(ev) => setSetAsDefaultBid(ev.target.checked)}
                  className="h-3.5 w-3.5 accent-primary"
                />
                <span>
                  Usar <strong className="font-mono">BID {bid}</strong> como código de barras
                  predeterminado en etiquetas (<code>BIDLD</code>)
                </span>
              </label>

              <Button
                size="sm"
                disabled={isDeploying || selectedScaleIds.length === 0 || !def.bfd.trim()}
                onClick={() => void handleDeployToScales()}
              >
                {isDeploying ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                Configurar en {selectedScaleIds.length} báscula(s)
              </Button>
            </div>

            {deployReport && (
              <div className="space-y-1.5 rounded-md border border-border bg-background p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">
                    Resultado de despliegue (BID {deployReport.bid})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="success">{deployReport.succeeded} exitosas</Badge>
                    {deployReport.failed > 0 && (
                      <Badge variant="danger">{deployReport.failed} con error</Badge>
                    )}
                  </div>
                </div>
                <div className="divide-y divide-border">
                  {deployReport.results.map((r) => (
                    <div
                      key={r.scale_id}
                      className="flex flex-wrap items-center justify-between gap-2 py-1.5"
                    >
                      <span className="font-medium">{r.scale_name}</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {r.format_written && <Badge variant="success">BCODE escrito</Badge>}
                        {r.default_bid_updated && (
                          <Badge variant="default">BIDLD={deployReport.bid}</Badge>
                        )}
                        {r.error && <span className="text-[11px] text-destructive">{r.error}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
