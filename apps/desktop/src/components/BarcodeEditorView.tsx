import {
  BARCODE_CATEGORIES,
  BARCODE_PRESETS,
  BARCODE_SYMBOLOGIES,
  BARCODE_TEMPLATE_TOKENS,
  type BarcodeBlockKind,
  type BarcodeDeployReport,
  type BarcodeFormat,
  type BarcodePreset,
  type BarcodeTemplateBlock,
  type Branch,
  DEFAULT_STORE_ID,
  type Plu,
  type Scale,
  type ScaleFamily,
  type XsBarcodeFormatDef,
  blocksToTemplate,
  encodeBarcodeToBars,
  isMacroBarcodeTemplate,
  mxDefinitionToXsTemplate,
  parseBarcodeDefinition,
  parseTemplateToBlocks,
  resolveBarcodeTemplate,
  xsTemplateToMxDefinition,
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
import { useTranslation } from "react-i18next";

import { XtiBarcodeEditorPanel } from "./XtiBarcodeEditorPanel.js";

const DEFAULT_OPERATOR_DEF: XsBarcodeFormatDef = {
  bmc: 0,
  bt: 3,
  bpd: 1,
  subtype: 3,
  template: "2NNAAAAWWWWWC",
};

const BLOCK_KIND_OPTIONS: Array<{ value: BarcodeBlockKind; color: string }> = [
  { value: "fixed", color: "#475569" },
  { value: "op_name", color: "#9333ea" },
  ...BARCODE_TEMPLATE_TOKENS.map((tok) => ({
    value: tok.token as BarcodeBlockKind,
    color: tok.color,
  })),
  { value: "custom", color: "#64748b" },
];

const QUICK_ADD_BLOCKS: Array<{
  labelKey: "prefix" | "plu" | "weight" | "price" | "opPayroll" | "opId" | "checksum";
  kind: BarcodeBlockKind;
  token: string;
  length: number;
  color: string;
}> = [
  { labelKey: "prefix", kind: "fixed", token: "2", length: 1, color: "#475569" },
  { labelKey: "plu", kind: "A", token: "A", length: 6, color: "#2563eb" },
  { labelKey: "weight", kind: "W", token: "W", length: 5, color: "#059669" },
  { labelKey: "price", kind: "P", token: "P", length: 5, color: "#d97706" },
  { labelKey: "opPayroll", kind: "op_name", token: "%%+3.2%%", length: 4, color: "#9333ea" },
  { labelKey: "opId", kind: "N", token: "N", length: 2, color: "#7c3aed" },
  { labelKey: "checksum", kind: "C", token: "C", length: 1, color: "#dc2626" },
];

function blockColor(kind: BarcodeBlockKind): string {
  return BLOCK_KIND_OPTIONS.find((opt) => opt.value === kind)?.color ?? "#64748b";
}

interface BarcodeEditorViewProps {
  branches: Branch[];
  scales: Scale[];
  plus: Plu[];
  onStatus: (msg: string) => void;
}

export function BarcodeEditorView({ branches, scales, plus, onStatus }: BarcodeEditorViewProps) {
  const { t } = useTranslation();
  const [editorFamily, setEditorFamily] = useState<ScaleFamily>("avery_berkel_xs");
  const queryClient = useQueryClient();
  const xsScales = useMemo(() => scales.filter((s) => s.family === "avery_berkel_xs"), [scales]);

  const tokenLabel = (token: string): string => {
    if (/^\d+$/.test(token)) {
      return t("barcodes.tokenLabels.prefix");
    }
    if (token === "OP.NOM") {
      return t("barcodes.tokenLabels.opPayroll");
    }
    if (token === "OP.ID") {
      return t("barcodes.tokenLabels.opId");
    }
    if (token === "PLU") {
      return t("barcodes.tokenLabels.plu");
    }
    if (token === "PESO") {
      return t("barcodes.tokenLabels.weight");
    }
    if (token === "PRECIO") {
      return t("barcodes.tokenLabels.price");
    }
    if (token === "CHK") {
      return t("barcodes.tokenLabels.checksum");
    }
    const known = BARCODE_TEMPLATE_TOKENS.find((tok) => tok.token === token);
    if (known) {
      return t(`barcodes.blockKinds.${known.token}`);
    }
    return t("barcodes.tokenLabels.fallback", { token });
  };

  // Reference scale for reading existing BIDs
  const [readScaleId, setReadScaleId] = useState<string>(xsScales[0]?.id ?? "");
  const [scaleFormats, setScaleFormats] = useState<BarcodeFormat[] | null>(null);
  const [isLoadingScale, setIsLoadingScale] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeploying, setIsDeploying] = useState(false);

  // Editor state (defaults to 2NNAAAAWWWWWC in EAN-13)
  const [bid, setBid] = useState<number>(1);
  const transport = useOpenScaleTransport();
  const [name, setName] = useState<string>(() => t("barcodes.defaultFormatName"));
  const [def, setDef] = useState<XsBarcodeFormatDef>(DEFAULT_OPERATOR_DEF);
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
    if (!readScaleId && xsScales[0]) {
      setReadScaleId(xsScales[0].id);
    } else if (readScaleId && !xsScales.some((s) => s.id === readScaleId)) {
      setReadScaleId(xsScales[0]?.id ?? "");
    }
  }, [xsScales, readScaleId]);

  const branchScales = useMemo(() => {
    if (selectedBranchId === "all") {
      return xsScales;
    }
    return xsScales.filter((s) => s.branch_id === selectedBranchId);
  }, [xsScales, selectedBranchId]);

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
    queryKey: ["barcode_formats", "avery_berkel_xs"],
    queryFn: () => transport.listBarcodeFormats?.("avery_berkel_xs") ?? Promise.resolve([]),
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

  const blocks = useMemo(() => parseTemplateToBlocks(def.template), [def.template]);
  const mxDefinition = useMemo(
    () => def.mx_definition ?? xsTemplateToMxDefinition(def.template),
    [def.mx_definition, def.template],
  );

  const resolved = useMemo(
    () =>
      resolveBarcodeTemplate(def, previewPlu, sampleWeightKg, {
        operatorPayroll: selectedOperator ? selectedOperator.payroll_number : samplePayroll,
        operatorId: selectedOperator?.operator_id ?? 1,
      }),
    [def, previewPlu, sampleWeightKg, selectedOperator, samplePayroll],
  );

  const svgLayout = useMemo(
    () => encodeBarcodeToBars(resolved.code, def.bt),
    [resolved.code, def.bt],
  );

  const updateBlocks = (nextBlocks: BarcodeTemplateBlock[]) => {
    const nextSimple = blocksToTemplate(nextBlocks);
    setDef((prev) => ({
      ...prev,
      template: nextSimple,
      mx_definition: xsTemplateToMxDefinition(nextSimple),
    }));
  };

  const handleBlockKindChange = (index: number, nextKind: BarcodeBlockKind) => {
    const next = blocks.map((blk, i) => {
      if (i !== index) {
        return blk;
      }
      if (nextKind === "fixed") {
        return { ...blk, kind: nextKind, token: "2", length: 1 };
      }
      if (nextKind === "op_name") {
        return { ...blk, kind: nextKind, token: "%%+3.2%%", length: 4 };
      }
      if (nextKind === "custom") {
        return { ...blk, kind: nextKind, token: "S", length: Math.max(1, blk.length) };
      }
      const defaultLen =
        nextKind === "C" || nextKind === "V"
          ? 1
          : nextKind === "W" || nextKind === "P"
            ? 5
            : nextKind === "A"
              ? 4
              : 2;
      return { ...blk, kind: nextKind, token: nextKind, length: defaultLen };
    });
    updateBlocks(next);
  };

  const handleBlockTokenChange = (index: number, value: string) => {
    const next = blocks.map((blk, i) => {
      if (i !== index) {
        return blk;
      }
      if (blk.kind === "fixed") {
        const clean = value.toUpperCase().replace(/[^0-9A-Z]/g, "");
        return { ...blk, token: clean, length: clean.length };
      }
      if (blk.kind === "op_name") {
        return { ...blk, token: value };
      }
      if (blk.token.startsWith("%%")) {
        return { ...blk, token: value };
      }
      const letter =
        value
          .toUpperCase()
          .replace(/[^A-Z]/g, "")
          .slice(0, 1) || "X";
      return { ...blk, token: letter };
    });
    updateBlocks(next);
  };

  const handleBlockLengthChange = (index: number, nextLen: number) => {
    const clamped = Math.max(1, Math.min(24, Number.isFinite(nextLen) ? Math.round(nextLen) : 1));
    const next = blocks.map((blk, i) => (i === index ? { ...blk, length: clamped } : blk));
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

  const handleQuickAddBlock = (preset: (typeof QUICK_ADD_BLOCKS)[number]) => {
    updateBlocks([
      ...blocks,
      {
        id: `blk-${Date.now()}`,
        kind: preset.kind,
        token: preset.token,
        length: preset.length,
      },
    ]);
  };

  const applyPreset = (preset: BarcodePreset) => {
    const presetName = t(`barcodes.presets.${preset.id}.name`, { defaultValue: preset.name });
    setDef({
      ...preset.def,
      mx_definition: xsTemplateToMxDefinition(preset.def.template),
    });
    setName(presetName);
    onStatus(t("barcodes.messages.presetLoaded", { name: presetName }));
  };

  const selectFormat = (fmt: BarcodeFormat) => {
    setEditingId(fmt.id);
    setBid(fmt.bid);
    setName(fmt.name);
    setDef(parseBarcodeDefinition(fmt));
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
    setName(t("barcodes.newFormatName", { bid: nextBid }));
    setDef(DEFAULT_OPERATOR_DEF);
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
      onStatus(t("barcodes.messages.readSuccess", { count: items.length }));
    } catch (err) {
      onStatus(t("barcodes.messages.readError", { error: String(err) }));
    } finally {
      setIsLoadingScale(false);
    }
  };

  const buildPayload = (): BarcodeFormat => {
    const normalizedSimple = mxDefinitionToXsTemplate(def.template);
    const fullDef: XsBarcodeFormatDef = {
      ...def,
      template: normalizedSimple,
      mx_definition: def.mx_definition?.trim() || xsTemplateToMxDefinition(normalizedSimple),
    };
    return {
      id: editingId ?? crypto.randomUUID(),
      bid: Math.max(1, Math.min(32, bid)),
      name: name.trim() || t("barcodes.fallbackName", { bid }),
      definition_json: JSON.stringify(fullDef),
      meta: {
        store_id: DEFAULT_STORE_ID,
        sync_version: 1,
        updated_at: new Date().toISOString(),
        deleted_at: null,
      },
    };
  };

  const handleSaveLocal = async () => {
    setIsSaving(true);
    try {
      const payload = buildPayload();
      await transport.upsertBarcodeFormat?.(payload);
      await queryClient.invalidateQueries({ queryKey: ["barcode_formats"] });
      setEditingId(payload.id);
      onStatus(t("barcodes.messages.savedLocal", { bid: payload.bid }));
    } catch (err) {
      onStatus(t("barcodes.messages.saveError", { error: String(err) }));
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
      onStatus(t("barcodes.messages.selectScaleRequired"));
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
        t("barcodes.messages.deployResult", {
          bid: report.bid,
          succeeded: report.succeeded,
          total: report.total_scales,
          failedPart:
            report.failed > 0
              ? t("barcodes.messages.deployFailedPart", { failed: report.failed })
              : "",
        }),
      );
    } catch (err) {
      onStatus(t("barcodes.messages.deployError", { error: String(err) }));
    } finally {
      setIsDeploying(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Family selector bar (XS vs XTi) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-muted-foreground">Familia de báscula:</span>
          <Button
            size="sm"
            variant={editorFamily === "avery_berkel_xs" ? "default" : "outline"}
            onClick={() => setEditorFamily("avery_berkel_xs")}
          >
            XS / M-Series (Binario)
          </Button>
          <Button
            size="sm"
            variant={editorFamily === "avery_berkel_xti" ? "default" : "outline"}
            onClick={() => setEditorFamily("avery_berkel_xti")}
          >
            XTi / XTRA (Plantillas BFD)
          </Button>
        </div>
        <Badge variant="default">
          {editorFamily === "avery_berkel_xti"
            ? "XTi: Expresiones BFD (TCP 3002)"
            : "XS: Struct fijo (TCP 3001)"}
        </Badge>
      </div>

      {editorFamily === "avery_berkel_xti" ? (
        <XtiBarcodeEditorPanel
          branches={branches}
          scales={scales}
          plus={plus}
          onStatus={onStatus}
        />
      ) : (
        <>
          {/* Top Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Barcode className="h-4 w-4 text-primary" />
              <select
                value={readScaleId}
                onChange={(ev) => setReadScaleId(ev.target.value)}
                className="rounded border border-border bg-background px-2 py-1 text-sm"
                aria-label={t("barcodes.toolbar.readScaleAria")}
              >
                <option value="">{t("barcodes.toolbar.localOnly")}</option>
                {xsScales.map((s) => (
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
                {t("barcodes.toolbar.readFromScale")}
              </Button>
              <Button size="sm" variant="outline" onClick={handleNew}>
                <Plus className="h-3.5 w-3.5" /> {t("barcodes.toolbar.newBid")}
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={isSaving || isDeploying}
                onClick={() => void handleSaveLocal()}
              >
                <Save className="h-3.5 w-3.5" /> {t("barcodes.toolbar.saveLocal")}
              </Button>
            </div>
          </div>

          {/* Quick Presets */}
          <div className="space-y-2 rounded-md border border-border bg-card p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Sparkles className="h-3.5 w-3.5 text-primary" /> {t("barcodes.presetsSection")}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {BARCODE_PRESETS.map((preset) => {
                const isSelected = def.template === preset.def.template && def.bt === preset.def.bt;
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
                    <span className="text-xs font-semibold text-foreground">
                      {t(`barcodes.presets.${preset.id}.name`, { defaultValue: preset.name })}
                    </span>
                    <span className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                      {t(`barcodes.presets.${preset.id}.description`, {
                        defaultValue: preset.description,
                      })}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)]">
            {/* Left: List of BIDs */}
            <div className="space-y-2 rounded-md border border-border bg-card p-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("barcodes.list.title")}
                </h3>
                <Badge variant={scaleFormats !== null ? "success" : "default"}>
                  {scaleFormats !== null
                    ? t("barcodes.list.sourceScale")
                    : t("barcodes.list.sourceLocal")}
                </Badge>
              </div>
              <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1 lg:max-h-[calc(100vh-18rem)]">
                {displayedFormats.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">
                    {t("barcodes.list.empty")}
                  </p>
                ) : (
                  displayedFormats.map((fmt) => {
                    const parsed = parseBarcodeDefinition(fmt);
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
                            {BARCODE_SYMBOLOGIES.find((s) => s.value === parsed.bt)?.label ??
                              `BT ${parsed.bt}`}
                          </span>
                        </div>
                        <span className="mt-0.5 truncate text-xs font-medium">{fmt.name}</span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {parsed.template}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Center/Right: Editor + Visual Builder + Live SVG Viewer + Multi-Scale Deploy */}
            <div className="min-w-0 space-y-4">
              {/* Structured Parameters + Visual Builder */}
              <div className="space-y-4 rounded-md border border-border bg-card p-4 text-sm">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      {t("barcodes.fields.bid")}
                    </span>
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
                      {t("barcodes.fields.name")}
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
                      {t("barcodes.fields.symbology")}
                    </span>
                    <select
                      value={def.bt}
                      onChange={(ev) => setDef({ ...def, bt: Number(ev.target.value) })}
                      className="rounded border border-border bg-background px-2.5 py-1.5"
                    >
                      {BARCODE_SYMBOLOGIES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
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
                        {t("barcodes.builder.title")}
                      </span>
                      <Badge variant={resolved.warnings.length > 0 ? "warning" : "success"}>
                        {t("barcodes.builder.digitsBadge", { count: resolved.code.length })}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="mr-1 text-[11px] text-muted-foreground">
                        {t("barcodes.builder.addLabel")}
                      </span>
                      {QUICK_ADD_BLOCKS.map((item) => (
                        <button
                          key={item.labelKey}
                          type="button"
                          onClick={() => handleQuickAddBlock(item)}
                          className="flex cursor-pointer items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-medium transition-colors hover:border-primary hover:bg-primary/5"
                        >
                          <span
                            className="inline-block h-2 w-2 rounded-full"
                            style={{ backgroundColor: item.color }}
                          />
                          <span>+ {t(`barcodes.quickAdd.${item.labelKey}`)}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {blocks.length === 0 ? (
                    <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                      {t("barcodes.builder.empty")}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {blocks.map((blk, idx) => {
                        const color = blockColor(blk.kind);
                        const isRawMacro = blk.kind === "custom" && blk.token.startsWith("%%");
                        return (
                          <div
                            key={`${blk.id}-${idx}`}
                            className="flex flex-col gap-2 rounded-md border border-border bg-background p-2.5 shadow-xs"
                            style={{ borderTopWidth: 3, borderTopColor: color }}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <select
                                value={blk.kind}
                                onChange={(ev) =>
                                  handleBlockKindChange(idx, ev.target.value as BarcodeBlockKind)
                                }
                                className="rounded border border-border bg-card px-1.5 py-0.5 text-xs font-medium"
                              >
                                {BLOCK_KIND_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {t(`barcodes.blockKinds.${opt.value}`)}
                                  </option>
                                ))}
                              </select>
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => handleMoveBlock(idx, -1)}
                                  className="cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                                  title={t("barcodes.builder.moveLeft")}
                                  aria-label={t("barcodes.builder.moveLeft")}
                                >
                                  <ArrowLeft className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === blocks.length - 1}
                                  onClick={() => handleMoveBlock(idx, 1)}
                                  className="cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                                  title={t("barcodes.builder.moveRight")}
                                  aria-label={t("barcodes.builder.moveRight")}
                                >
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveBlock(idx)}
                                  className="cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                  title={t("barcodes.builder.removeBlock")}
                                  aria-label={t("barcodes.builder.removeBlock")}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 text-xs">
                              {blk.kind === "fixed" ? (
                                <label className="flex items-center gap-1">
                                  <span className="text-[11px] text-muted-foreground">
                                    {t("barcodes.builder.valueLabel")}
                                  </span>
                                  <input
                                    type="text"
                                    value={blk.token}
                                    onChange={(ev) => handleBlockTokenChange(idx, ev.target.value)}
                                    className="w-20 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-xs"
                                    placeholder="2"
                                  />
                                </label>
                              ) : blk.kind === "op_name" ? (
                                <label className="flex items-center gap-1.5">
                                  <span className="text-[11px] text-muted-foreground">
                                    {t("barcodes.builder.xsCodeLabel")}
                                  </span>
                                  <select
                                    value={blk.token}
                                    onChange={(ev) => handleBlockTokenChange(idx, ev.target.value)}
                                    className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[11px]"
                                  >
                                    <option value="%%+3.2%%">Dewey (%%+3.2%%)</option>
                                    <option value="%%V2%%">Legacy (%%V2%%)</option>
                                  </select>
                                </label>
                              ) : isRawMacro ? (
                                <span
                                  className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold"
                                  style={{ color }}
                                >
                                  {blk.token}
                                </span>
                              ) : (
                                <>
                                  {blk.kind === "custom" && (
                                    <label className="flex items-center gap-1">
                                      <span className="text-[11px] text-muted-foreground">
                                        {t("barcodes.builder.letterLabel")}
                                      </span>
                                      <input
                                        type="text"
                                        maxLength={1}
                                        value={blk.token}
                                        onChange={(ev) =>
                                          handleBlockTokenChange(idx, ev.target.value)
                                        }
                                        className="w-9 rounded border border-border bg-card px-1.5 py-0.5 text-center font-mono text-xs font-bold uppercase"
                                      />
                                    </label>
                                  )}
                                  <label className="flex items-center gap-1">
                                    <span className="text-[11px] text-muted-foreground">
                                      {t("barcodes.builder.digitsLabel")}
                                    </span>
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
                                  <span
                                    className="ml-auto rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-bold"
                                    style={{ color }}
                                  >
                                    {blk.token.repeat(blk.length)}
                                  </span>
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
                        {t("barcodes.builder.validPrefix")} <strong>{resolved.symbology}</strong>{" "}
                        {t("barcodes.builder.validSuffix", { count: resolved.code.length })}
                      </span>
                    </div>
                  )}

                  {/* Collapsible Advanced Protocol Settings (BFD / BMC / BPD) */}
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
                      <span>{t("barcodes.advanced.toggle")}</span>
                      <span className="ml-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                        {def.template}
                      </span>
                    </button>

                    {showAdvanced && (
                      <div className="mt-3 space-y-3 rounded-md border border-border bg-muted/30 p-3">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <label className="flex flex-col gap-1">
                            <span className="text-xs font-medium text-muted-foreground">
                              {t("barcodes.advanced.category")}
                            </span>
                            <select
                              value={def.bmc}
                              onChange={(ev) => setDef({ ...def, bmc: Number(ev.target.value) })}
                              className="rounded border border-border bg-background px-2.5 py-1.5 text-xs"
                            >
                              {BARCODE_CATEGORIES.map((c) => (
                                <option key={c.value} value={c.value}>
                                  {t(`barcodes.advanced.categories.${c.value}`, {
                                    defaultValue: c.label,
                                  })}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-xs font-medium text-muted-foreground">
                              {t("barcodes.advanced.priceDivisor")}
                            </span>
                            <select
                              value={def.bpd}
                              onChange={(ev) => setDef({ ...def, bpd: Number(ev.target.value) })}
                              className="rounded border border-border bg-background px-2.5 py-1.5 font-mono text-xs"
                            >
                              <option value={1}>{t("barcodes.advanced.bpd1")}</option>
                              <option value={10}>{t("barcodes.advanced.bpd10")}</option>
                              <option value={100}>{t("barcodes.advanced.bpd100")}</option>
                            </select>
                          </label>
                        </div>

                        <div className="space-y-3">
                          <label className="flex flex-col gap-1">
                            <span className="text-xs font-medium text-muted-foreground">
                              {t("barcodes.advanced.simpleFormat")}
                            </span>
                            <input
                              type="text"
                              value={def.template}
                              onChange={(ev) => {
                                const nextVal = ev.target.value;
                                const cleaned = isMacroBarcodeTemplate(nextVal)
                                  ? nextVal.trim()
                                  : nextVal.toUpperCase().replace(/\s+/g, "");
                                setDef({
                                  ...def,
                                  template: cleaned,
                                  mx_definition: xsTemplateToMxDefinition(cleaned),
                                });
                              }}
                              placeholder="2AAAAAAWWWWW%%+3.2%%"
                              className="w-full rounded border border-border bg-background px-3 py-1.5 font-mono text-sm tracking-wider"
                            />
                          </label>

                          <label className="flex flex-col gap-1">
                            <span className="text-xs font-medium text-muted-foreground">
                              {t("barcodes.advanced.mxDefinition")}
                            </span>
                            <input
                              type="text"
                              value={mxDefinition}
                              onChange={(ev) => {
                                const rawMx = ev.target.value.trim();
                                setDef({
                                  ...def,
                                  template: mxDefinitionToXsTemplate(rawMx),
                                  mx_definition: rawMx,
                                });
                              }}
                              placeholder="2%%+.'PLU_EAN'!X'1','6'!AR,'6','0'!T'6'%%%%+.'TRNLN_TQ'!AR,'5','0'!T'5'%%%%+3.2%%"
                              className="w-full rounded border border-border bg-background px-3 py-1.5 font-mono text-xs"
                            />
                          </label>

                          <div className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                            <span>
                              {t("barcodes.advanced.syncHintPrefix")}{" "}
                              <strong>{t("barcodes.advanced.syncHintStrong")}</strong>{" "}
                              {t("barcodes.advanced.syncHintSuffix")}
                            </span>
                          </div>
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
                    {t("barcodes.preview.title", { symbology: resolved.symbology })}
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
                          const found = configuredOperators.find(
                            (o) => String(o.operator_id) === val,
                          );
                          if (found) {
                            setSamplePayroll(found.payroll_number);
                          }
                        }}
                        className="max-w-[200px] rounded border border-border bg-background px-2 py-1 text-xs"
                        aria-label={t("barcodes.preview.operatorAria")}
                      >
                        <option value="">{t("barcodes.preview.manualPayroll")}</option>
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
                          aria-label={t("barcodes.preview.payrollAria")}
                        />
                      )}
                    </div>

                    {/* PLU Selector */}
                    <select
                      value={previewPlu?.id ?? ""}
                      onChange={(ev) => setPreviewPluId(ev.target.value)}
                      className="max-w-xs rounded border border-border bg-background px-2 py-1 text-xs"
                    >
                      {plus.length === 0 && (
                        <option value="">{t("barcodes.preview.samplePlu")}</option>
                      )}
                      {plus.slice(0, 100).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.key.did}:{p.key.plu} — {p.description} (${(p.price_1 / 100).toFixed(2)}
                          )
                        </option>
                      ))}
                    </select>

                    {/* Weight / Quantity Input */}
                    <label className="flex items-center gap-1">
                      <span className="text-muted-foreground">
                        {previewIsByCount
                          ? t("barcodes.preview.quantityLabel")
                          : t("barcodes.preview.weightLabel")}
                      </span>
                      <input
                        type="number"
                        step={previewIsByCount ? "1" : "0.05"}
                        min={previewIsByCount ? "1" : "0.05"}
                        value={
                          previewIsByCount
                            ? Math.max(1, Math.round(sampleWeightKg))
                            : sampleWeightKg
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
                    aria-label={t("barcodes.preview.svgAria", { code: resolved.code })}
                  >
                    {svgLayout.bars.map((bar) => (
                      <rect
                        key={bar.x}
                        x={bar.x}
                        y={0}
                        width={bar.width}
                        height={44}
                        fill="#0f172a"
                      />
                    ))}
                  </svg>
                  <div className="mt-2 flex flex-wrap justify-center gap-0.5 font-mono text-lg font-bold tracking-widest">
                    {resolved.segments.map((seg, i) => (
                      <span
                        key={`${seg.token}-${i}`}
                        style={{ color: seg.color }}
                        title={`${tokenLabel(seg.token)} (${seg.token})`}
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
                        <span className="font-medium">{tokenLabel(seg.token)}</span>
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
                      {t("barcodes.deploy.title")}
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedBranchId}
                      onChange={(ev) => setSelectedBranchId(ev.target.value)}
                      className="rounded border border-border bg-background px-2.5 py-1 text-xs"
                      aria-label={t("barcodes.deploy.branchFilterAria")}
                    >
                      <option value="all">
                        {t("barcodes.deploy.allXsScales", { count: xsScales.length })}
                      </option>
                      {branches.map((b) => {
                        const count = xsScales.filter((s) => s.branch_id === b.id).length;
                        return (
                          <option key={b.id} value={b.id}>
                            {t("barcodes.deploy.branchXsCount", { name: b.name, count })}
                          </option>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      onClick={() => setSelectedScaleIds(branchScales.map((s) => s.id))}
                      className="cursor-pointer text-xs text-primary hover:underline"
                    >
                      {t("barcodes.deploy.selectAll")}
                    </button>
                    <span className="text-xs text-muted-foreground">·</span>
                    <button
                      type="button"
                      onClick={() => setSelectedScaleIds([])}
                      className="cursor-pointer text-xs text-muted-foreground hover:underline"
                    >
                      {t("barcodes.deploy.selectNone")}
                    </button>
                  </div>
                </div>

                {branchScales.length === 0 ? (
                  <p className="rounded border border-dashed border-border py-3 text-center text-xs text-muted-foreground">
                    {t("barcodes.deploy.empty")}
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
                      {t("barcodes.deploy.setDefaultPrefix")}{" "}
                      <strong className="font-mono">BID {bid}</strong>{" "}
                      {t("barcodes.deploy.setDefaultSuffix")}
                    </span>
                  </label>

                  <Button
                    size="sm"
                    disabled={isDeploying || selectedScaleIds.length === 0 || !def.template.trim()}
                    onClick={() => void handleDeployToScales()}
                  >
                    {isDeploying ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    {t("barcodes.deploy.deployButton", { count: selectedScaleIds.length })}
                  </Button>
                </div>

                {deployReport && (
                  <div className="space-y-1.5 rounded-md border border-border bg-background p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">
                        {t("barcodes.deploy.reportTitle", { bid: deployReport.bid })}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Badge variant="success">
                          {t("barcodes.deploy.succeededBadge", { count: deployReport.succeeded })}
                        </Badge>
                        {deployReport.failed > 0 && (
                          <Badge variant="danger">
                            {t("barcodes.deploy.failedBadge", { count: deployReport.failed })}
                          </Badge>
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
                            {r.format_written && (
                              <Badge variant="success">{t("barcodes.deploy.bidWritten")}</Badge>
                            )}
                            {r.default_bid_updated && (
                              <Badge variant="default">BIDLD={deployReport.bid}</Badge>
                            )}
                            {r.error && (
                              <span className="text-[11px] text-destructive">{r.error}</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
