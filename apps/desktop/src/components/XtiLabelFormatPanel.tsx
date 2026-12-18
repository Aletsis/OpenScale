import {
  DEFAULT_STORE_ID,
  type LabelFormat,
  type Plu,
  type Scale,
  XTI_ALIGNMENTS,
  XTI_AWX_FIELD_CATALOG,
  XTI_DATA_TYPES,
  XTI_FIELD_CATEGORIES,
  XTI_LABEL_LIMITS,
  XTI_STATIONERY_PRESETS,
  XTI_TRUETYPE_FONTS,
  XTI_VARIABLE_LENGTH_MODES,
  type XtiAlignMode,
  type XtiDistributeAxis,
  type XtiFieldCategory,
  type XtiFieldTypeSpec,
  type XtiLabelDocument,
  type XtiLabelField,
  type XtiSizeMatchMode,
  alignXtiFields,
  cloneXtiLabelDocument,
  createBlankXtiLabel,
  createStandardXtiRetailLabel,
  createXtiFieldFromSpec,
  distributeXtiFields,
  findOverlappingXtiFieldIds,
  getXtiAlignmentMeta,
  getXtiFieldTypeSpec,
  isXtiFieldInverted,
  isXtiFieldOffLabel,
  matchXtiFieldSize,
  nextXtiFieldId,
  parseXtiAwxXml,
  parseXtiLabelEnvelope,
  resolveXtiFieldPreview,
  serializeXtiAwxXml,
  validateXtiLabel,
  xtiDocToLabelFormat,
  xtiFieldToScreenRectMm,
  xtiHundredthsToMm,
  xtiMmToHundredths,
} from "@openscale/client";
import { Badge, Button, useOpenScaleTransport } from "@openscale/ui";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowDown,
  ArrowUp,
  Bold,
  CheckCircle2,
  ClipboardPaste,
  Code2,
  Copy,
  Download,
  Eye,
  FileDown,
  FilePlus2,
  FileUp,
  Grid3X3,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  Layers,
  LayoutTemplate,
  Loader2,
  MoveHorizontal,
  MoveVertical,
  Redo2,
  Save,
  Search,
  Send,
  Trash2,
  Underline,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

const PX_PER_MM = 5;

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const RESIZE_HANDLES: readonly { handle: ResizeHandle; className: string }[] = [
  { handle: "nw", className: "-top-1 -left-1 cursor-nwse-resize" },
  { handle: "n", className: "-top-1 left-1/2 -translate-x-1/2 cursor-ns-resize" },
  { handle: "ne", className: "-top-1 -right-1 cursor-nesw-resize" },
  { handle: "e", className: "top-1/2 -right-1 -translate-y-1/2 cursor-ew-resize" },
  { handle: "se", className: "-bottom-1 -right-1 cursor-nwse-resize" },
  { handle: "s", className: "-bottom-1 left-1/2 -translate-x-1/2 cursor-ns-resize" },
  { handle: "sw", className: "-bottom-1 -left-1 cursor-nesw-resize" },
  { handle: "w", className: "top-1/2 -left-1 -translate-y-1/2 cursor-ew-resize" },
];

interface DragOrigField {
  id: string;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

interface DragState {
  mode: "move" | ResizeHandle;
  startClientX: number;
  startClientY: number;
  origFields: DragOrigField[];
}

interface XtiLabelFormatPanelProps {
  scales: Scale[];
  plus: Plu[];
  onStatus: (msg: string) => void;
}

function snapHundredths(val: number, snapMm: number): number {
  if (snapMm <= 0) return Math.round(val);
  const step = Math.round(snapMm * 100);
  return Math.round(val / step) * step;
}

export function XtiLabelFormatPanel({ scales, plus, onStatus }: XtiLabelFormatPanelProps) {
  const transport = useOpenScaleTransport();
  const xtiScales = useMemo(() => scales.filter((s) => s.family === "avery_berkel_xti"), [scales]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tracingInputRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const [formats, setFormats] = useState<LabelFormat[]>([]);
  const [formatSearch, setFormatSearch] = useState("");
  const [selectedFormatId, setSelectedFormatId] = useState<string | null>(null);
  const [targetScaleId, setTargetScaleId] = useState<string>(xtiScales[0]?.id ?? "");
  const [isBusy, setIsBusy] = useState(false);

  // Document state
  const [doc, setDoc] = useState<XtiLabelDocument>(() => createStandardXtiRetailLabel(1));
  const [ft2, setFt2] = useState<number>(0);
  const [clobfile, setClobfile] = useState<string>("label_1.awx");
  const [isDirty, setIsDirty] = useState(false);

  // Editor mode: Visual WYSIWYG vs Raw XML (.awx)
  const [viewMode, setViewMode] = useState<"visual" | "xml">("visual");
  const [xmlDraft, setXmlDraft] = useState<string>("");

  // Selection, clipboard, undo/redo
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<XtiLabelField[]>([]);
  const [undoStack, setUndoStack] = useState<XtiLabelDocument[]>([]);
  const [redoStack, setRedoStack] = useState<XtiLabelDocument[]>([]);

  // Canvas settings
  const [zoom, setZoom] = useState<number>(1.2);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [snapMm, setSnapMm] = useState<number>(0.5);
  const [cursorMm, setCursorMm] = useState<{ x: number; y: number } | null>(null);
  const [tracingImageUrl, setTracingImageUrl] = useState<string | null>(null);
  const [tracingOpacity, setTracingOpacity] = useState<number>(0.35);

  // Palette & Live Preview
  const [fieldSearch, setFieldSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<XtiFieldCategory | "all">("all");
  const [previewPluId, setPreviewPluId] = useState<string>(plus[0]?.id ?? "");
  const [sampleWeightKg, setSampleWeightKg] = useState<number>(0.5);

  const selectedId = selectedIds[selectedIds.length - 1] ?? null;
  const selectedField = useMemo(
    () => doc.fields.find((f) => f.id === selectedId) ?? null,
    [doc.fields, selectedId],
  );

  const widthMm = xtiHundredthsToMm(doc.rollWidth);
  const heightMm = xtiHundredthsToMm(doc.labelHeight);
  const pxPerMm = PX_PER_MM * zoom;

  const { data: storedTexts = [] } = useQuery({
    queryKey: ["stored_texts"],
    queryFn: () => transport.listStoredTexts?.() ?? Promise.resolve([]),
  });

  const { data: xtiBarcodeFormats = [] } = useQuery({
    queryKey: ["barcode_formats", "avery_berkel_xti"],
    queryFn: () => transport.listBarcodeFormats?.("avery_berkel_xti") ?? Promise.resolve([]),
  });

  useEffect(() => {
    return () => {
      if (tracingImageUrl) URL.revokeObjectURL(tracingImageUrl);
    };
  }, [tracingImageUrl]);

  useEffect(() => {
    if (!targetScaleId && xtiScales[0]) {
      setTargetScaleId(xtiScales[0].id);
    }
  }, [xtiScales, targetScaleId]);

  useEffect(() => {
    if (!previewPluId && plus[0]) {
      setPreviewPluId(plus[0].id);
    }
  }, [plus, previewPluId]);

  const loadFormats = useCallback(async () => {
    try {
      const list = (await transport.listLabelFormats?.("avery_berkel_xti")) ?? [];
      setFormats(list);
    } catch (err) {
      onStatus(`Error cargando etiquetas XTi: ${String(err)}`);
    }
  }, [onStatus, transport]);

  useEffect(() => {
    void loadFormats();
  }, [loadFormats]);

  const commitDocChange = useCallback((updater: (prev: XtiLabelDocument) => XtiLabelDocument) => {
    setDoc((prev) => {
      setUndoStack((stack) => [...stack.slice(-39), cloneXtiLabelDocument(prev)]);
      setRedoStack([]);
      setIsDirty(true);
      return updater(prev);
    });
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      const previous = stack[stack.length - 1];
      if (!previous) return stack;
      setRedoStack((r) => [...r, cloneXtiLabelDocument(doc)]);
      setDoc(previous);
      setIsDirty(true);
      return stack.slice(0, -1);
    });
  }, [doc]);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      const next = stack[stack.length - 1];
      if (!next) return stack;
      setUndoStack((u) => [...u, cloneXtiLabelDocument(doc)]);
      setDoc(next);
      setIsDirty(true);
      return stack.slice(0, -1);
    });
  }, [doc]);

  const selectFormat = useCallback((fmt: LabelFormat) => {
    const env = parseXtiLabelEnvelope(fmt);
    const parsed = env.xml.trim()
      ? parseXtiAwxXml(env.xml, fmt.pfid)
      : createBlankXtiLabel(
          fmt.pfid,
          fmt.width_tenths_mm / 10 || 58,
          fmt.height_tenths_mm / 10 || 40,
          fmt.name,
        );
    parsed.pfid = fmt.pfid;
    if (!parsed.name) parsed.name = fmt.name;
    setSelectedFormatId(fmt.id);
    setFt2(env.ft2);
    setClobfile(env.clobfile);
    setDoc(parsed);
    setXmlDraft(serializeXtiAwxXml(parsed));
    setSelectedIds([]);
    setUndoStack([]);
    setRedoStack([]);
    setIsDirty(false);
  }, []);

  const handleSwitchViewMode = (nextMode: "visual" | "xml") => {
    if (nextMode === viewMode) return;
    if (nextMode === "xml") {
      setXmlDraft(serializeXtiAwxXml(doc));
      setViewMode("xml");
    } else {
      try {
        const parsed = parseXtiAwxXml(xmlDraft, doc.pfid);
        setDoc(parsed);
        setSelectedIds([]);
        setViewMode("visual");
      } catch (err) {
        onStatus(`Error al interpretar XML .awx: ${String(err)}`);
      }
    }
  };

  const getEffectiveDoc = useCallback((): XtiLabelDocument => {
    if (viewMode === "xml") {
      return parseXtiAwxXml(xmlDraft, doc.pfid);
    }
    return doc;
  }, [doc, viewMode, xmlDraft]);

  const handleImportAwx = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const parsed = parseXtiAwxXml(content, doc.pfid);
      setDoc(parsed);
      setXmlDraft(content);
      setClobfile(file.name);
      setSelectedIds([]);
      setUndoStack([]);
      setRedoStack([]);
      setIsDirty(true);
      onStatus(
        `Archivo .awx cargado: ${file.name} (${parsed.fields.length} campos, ${xtiHundredthsToMm(parsed.rollWidth)}×${xtiHundredthsToMm(parsed.labelHeight)} mm).`,
      );
    } catch (err) {
      onStatus(`Error importando .awx: ${String(err)}`);
    } finally {
      ev.target.value = "";
    }
  };

  const handleExportAwx = () => {
    const current = getEffectiveDoc();
    const xml = serializeXtiAwxXml(current);
    const blob = new Blob([xml], { type: "application/xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = clobfile.trim() || `label_${current.pfid}.awx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSave = async () => {
    setIsBusy(true);
    try {
      if (!transport.upsertLabelFormat) {
        throw new Error("upsertLabelFormat is not supported by this transport");
      }
      const current = getEffectiveDoc();
      const existing = formats.find((f) => f.id === selectedFormatId) ?? null;
      const rec = xtiDocToLabelFormat(current, {
        id: selectedFormatId,
        storeId: DEFAULT_STORE_ID,
        ft2,
        clobfile,
        existing,
      });
      const saved = await transport.upsertLabelFormat(rec);
      setSelectedFormatId(saved.id);
      setDoc(current);
      setIsDirty(false);
      await loadFormats();
      onStatus(`Etiqueta XTi PFID #${saved.pfid} guardada en catálogo local.`);
    } catch (err) {
      onStatus(`Error guardando etiqueta XTi: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleReadFromScale = async () => {
    if (!targetScaleId) return;
    setIsBusy(true);
    try {
      const remote = (await transport.scaleListLabelFormats?.(targetScaleId)) ?? [];
      for (const fmt of remote) {
        await transport.upsertLabelFormat?.(fmt);
      }
      await loadFormats();
      if (remote[0]) selectFormat(remote[0]);
      onStatus(`${remote.length} etiqueta(s) LFMT importadas desde la báscula XTi.`);
    } catch (err) {
      onStatus(`Error leyendo LFMT desde XTi: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSendToScale = async () => {
    if (!targetScaleId) return;
    setIsBusy(true);
    try {
      const current = getEffectiveDoc();
      const existing = formats.find((f) => f.id === selectedFormatId) ?? null;
      const rec = xtiDocToLabelFormat(current, {
        id: selectedFormatId,
        storeId: DEFAULT_STORE_ID,
        ft2,
        clobfile,
        existing,
      });
      await transport.upsertLabelFormat?.(rec);
      await transport.scaleWriteLabelFormat?.(targetScaleId, rec);
      setSelectedFormatId(rec.id);
      setIsDirty(false);
      await loadFormats();
      onStatus(`Etiqueta XTi LFMT #${rec.pfid} enviada correctamente a la báscula.`);
    } catch (err) {
      onStatus(`Error enviando LFMT a XTi: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleNewBlank = () => {
    const nextPfid = Math.min(
      XTI_LABEL_LIMITS.maxPfid,
      formats.reduce((max, f) => Math.max(max, f.pfid), 0) + 1,
    );
    const blank = createBlankXtiLabel(nextPfid, 58, 40, `Etiqueta XTi #${nextPfid}`);
    setSelectedFormatId(null);
    setFt2(0);
    setClobfile(`label_${nextPfid}.awx`);
    setDoc(blank);
    setXmlDraft(serializeXtiAwxXml(blank));
    setSelectedIds([]);
    setUndoStack([]);
    setRedoStack([]);
    setIsDirty(true);
  };

  const handleDuplicate = () => {
    const current = getEffectiveDoc();
    const usedPfids = new Set(formats.map((f) => f.pfid));
    usedPfids.add(current.pfid);
    let nextPfid = Math.min(XTI_LABEL_LIMITS.maxPfid, current.pfid + 1);
    while (usedPfids.has(nextPfid) && nextPfid < XTI_LABEL_LIMITS.maxPfid) {
      nextPfid += 1;
    }
    if (usedPfids.has(nextPfid)) {
      for (let candidate = 1; candidate <= XTI_LABEL_LIMITS.maxPfid; candidate += 1) {
        if (!usedPfids.has(candidate)) {
          nextPfid = candidate;
          break;
        }
      }
    }
    const copyName = `${current.name.trim() || `Etiqueta XTi #${current.pfid}`} (copia)`;
    const cloned: XtiLabelDocument = {
      ...current,
      pfid: nextPfid,
      name: copyName,
      description: copyName,
      fields: current.fields.map((f) => ({ ...f })),
    };
    setSelectedFormatId(null);
    setClobfile(`label_${nextPfid}.awx`);
    setDoc(cloned);
    setXmlDraft(serializeXtiAwxXml(cloned));
    setSelectedIds([]);
    setUndoStack([]);
    setRedoStack([]);
    setIsDirty(true);
    onStatus(
      `Etiqueta XTi duplicada en PFID #${nextPfid}. Haz clic en «Guardar» para almacenarla.`,
    );
  };

  const handleDeleteFormat = async (fmt: LabelFormat) => {
    if (!transport.deleteLabelFormat) {
      onStatus("Error eliminando etiqueta XTi: deleteLabelFormat no está soportado.");
      return;
    }
    if (
      !window.confirm(
        `¿Eliminar la etiqueta XTi PFID #${fmt.pfid} («${fmt.name}») del catálogo local?`,
      )
    ) {
      return;
    }
    setIsBusy(true);
    try {
      await transport.deleteLabelFormat(fmt.id);
      if (selectedFormatId === fmt.id) {
        setSelectedFormatId(null);
      }
      await loadFormats();
      onStatus(`Etiqueta XTi PFID #${fmt.pfid} eliminada del catálogo local.`);
    } catch (err) {
      onStatus(`Error eliminando etiqueta XTi: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleLoadStandardTemplate = () => {
    const tpl = createStandardXtiRetailLabel(doc.pfid, doc.name || `Etiqueta XTi #${doc.pfid}`);
    commitDocChange(() => tpl);
    setSelectedIds([]);
    onStatus("Plantilla estándar XTi 58×40 mm cargada.");
  };

  const handleAddField = (spec: XtiFieldTypeSpec) => {
    if (doc.fields.length >= XTI_LABEL_LIMITS.maxFields) {
      onStatus(`Límite alcanzado: máximo ${XTI_LABEL_LIMITS.maxFields} campos por etiqueta XTi.`);
      return;
    }
    const created = createXtiFieldFromSpec(spec, doc, doc.fields.length);
    commitDocChange((prev) => ({ ...prev, fields: [...prev.fields, created] }));
    setSelectedIds([created.id]);
  };

  const updateField = useCallback(
    (id: string, patch: Partial<XtiLabelField>) => {
      commitDocChange((prev) => ({
        ...prev,
        fields: prev.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)),
      }));
    },
    [commitDocChange],
  );

  const handleDeleteSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    const toRemove = new Set(selectedIds);
    commitDocChange((prev) => ({
      ...prev,
      fields: prev.fields.filter((f) => !toRemove.has(f.id)),
    }));
    setSelectedIds([]);
  }, [commitDocChange, selectedIds]);

  const handleDuplicateSelected = useCallback(() => {
    if (selectedIds.length === 0) return;
    const copies: XtiLabelField[] = [];
    for (const f of doc.fields) {
      if (!selectedIds.includes(f.id)) continue;
      if (doc.fields.length + copies.length >= XTI_LABEL_LIMITS.maxFields) break;
      copies.push({
        ...f,
        id: nextXtiFieldId(),
        x1: Math.min(doc.rollWidth - 200, f.x1 + 200),
        x2: Math.min(doc.rollWidth, f.x2 + 200),
        y1: Math.max(200, f.y1 - 200),
        y2: Math.max(0, f.y2 - 200),
      });
    }
    if (copies.length === 0) return;
    commitDocChange((prev) => ({ ...prev, fields: [...prev.fields, ...copies] }));
    setSelectedIds(copies.map((c) => c.id));
  }, [commitDocChange, doc.fields, doc.rollWidth, selectedIds]);

  const handleCopy = useCallback(() => {
    const sel = doc.fields.filter((f) => selectedIds.includes(f.id));
    if (sel.length > 0) {
      setClipboard(sel.map((f) => ({ ...f })));
    }
  }, [doc.fields, selectedIds]);

  const handlePaste = useCallback(() => {
    if (clipboard.length === 0) return;
    const pasted: XtiLabelField[] = [];
    for (const f of clipboard) {
      if (doc.fields.length + pasted.length >= XTI_LABEL_LIMITS.maxFields) break;
      pasted.push({
        ...f,
        id: nextXtiFieldId(),
        x1: Math.min(doc.rollWidth - 200, f.x1 + 150),
        x2: Math.min(doc.rollWidth, f.x2 + 150),
        y1: Math.max(200, f.y1 - 150),
        y2: Math.max(0, f.y2 - 150),
      });
    }
    if (pasted.length === 0) return;
    commitDocChange((prev) => ({ ...prev, fields: [...prev.fields, ...pasted] }));
    setSelectedIds(pasted.map((p) => p.id));
  }, [clipboard, commitDocChange, doc.fields.length, doc.rollWidth]);

  const handleAlign = (mode: XtiAlignMode) => {
    if (selectedIds.length === 0) return;
    commitDocChange((prev) => ({
      ...prev,
      fields: alignXtiFields(prev.fields, selectedIds, mode, prev.rollWidth, prev.labelHeight),
    }));
  };

  const handleDistribute = (axis: XtiDistributeAxis) => {
    if (selectedIds.length < 3) return;
    commitDocChange((prev) => ({
      ...prev,
      fields: distributeXtiFields(prev.fields, selectedIds, axis),
    }));
  };

  const handleMatchSize = (mode: XtiSizeMatchMode) => {
    if (!selectedId || selectedIds.length < 2) return;
    commitDocChange((prev) => ({
      ...prev,
      fields: matchXtiFieldSize(prev.fields, selectedIds, selectedId, mode),
    }));
  };

  const handleMoveLayer = (id: string, delta: -1 | 1) => {
    commitDocChange((prev) => {
      const idx = prev.fields.findIndex((f) => f.id === id);
      if (idx < 0) return prev;
      const target = idx + delta;
      if (target < 0 || target >= prev.fields.length) return prev;
      const next = [...prev.fields];
      const [item] = next.splice(idx, 1);
      if (item) next.splice(target, 0, item);
      return { ...prev, fields: next };
    });
  };

  // Keyboard shortcuts for visual canvas
  useEffect(() => {
    if (viewMode !== "visual") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        e.preventDefault();
        handleCopy();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
        e.preventDefault();
        handlePaste();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedIds.length > 0) {
          e.preventDefault();
          handleDeleteSelected();
        }
        return;
      }
      if (
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key) &&
        selectedIds.length > 0
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 100 : Math.max(10, Math.round((snapMm || 0.5) * 100));
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? step : e.key === "ArrowDown" ? -step : 0;
        commitDocChange((prev) => ({
          ...prev,
          fields: prev.fields.map((f) => {
            if (!selectedIds.includes(f.id)) return f;
            const nx1 = Math.max(0, f.x1 + dx);
            const nx2 = Math.max(nx1 + 50, f.x2 + dx);
            const ny2 = Math.max(0, f.y2 + dy);
            const ny1 = Math.max(ny2 + 50, f.y1 + dy);
            return { ...f, x1: nx1, x2: nx2, y1: ny1, y2: ny2 };
          }),
        }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    commitDocChange,
    handleCopy,
    handleDeleteSelected,
    handleDuplicateSelected,
    handlePaste,
    handleRedo,
    handleUndo,
    selectedIds,
    snapMm,
    viewMode,
  ]);

  // Pointer drag / resize handling
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dxMm = (e.clientX - drag.startClientX) / pxPerMm;
      const dyMm = (e.clientY - drag.startClientY) / pxPerMm;
      const dxH = Math.round(dxMm * 100);
      // Screen Y goes down, XTi Y goes up
      const dyH = Math.round(-dyMm * 100);

      setDoc((prev) => ({
        ...prev,
        fields: prev.fields.map((f) => {
          const orig = drag.origFields.find((o) => o.id === f.id);
          if (!orig) return f;

          if (drag.mode === "move") {
            const w = orig.x2 - orig.x1;
            const h = orig.y1 - orig.y2;
            const nx1 = Math.max(0, snapHundredths(orig.x1 + dxH, snapMm));
            const ny2 = Math.max(0, snapHundredths(orig.y2 + dyH, snapMm));
            return { ...f, x1: nx1, x2: nx1 + w, y2: ny2, y1: ny2 + h };
          }

          let { x1, x2, y1, y2 } = orig;
          if (drag.mode.includes("w")) {
            x1 = Math.min(x2 - 100, Math.max(0, snapHundredths(orig.x1 + dxH, snapMm)));
          }
          if (drag.mode.includes("e")) {
            x2 = Math.max(x1 + 100, snapHundredths(orig.x2 + dxH, snapMm));
          }
          if (drag.mode.includes("n")) {
            y1 = Math.max(y2 + 50, snapHundredths(orig.y1 + dyH, snapMm));
          }
          if (drag.mode.includes("s")) {
            y2 = Math.min(y1 - 50, Math.max(0, snapHundredths(orig.y2 + dyH, snapMm)));
          }
          return { ...f, x1, x2, y1, y2 };
        }),
      }));
    };

    const onPointerUp = () => {
      if (dragRef.current) {
        dragRef.current = null;
        setIsDirty(true);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [pxPerMm, snapMm]);

  const startFieldDrag = (
    e: React.PointerEvent,
    field: XtiLabelField,
    mode: "move" | ResizeHandle,
  ) => {
    e.stopPropagation();
    const activeIds = mode === "move" && selectedIds.includes(field.id) ? selectedIds : [field.id];
    if (!selectedIds.includes(field.id)) {
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        setSelectedIds((prev) => [...prev, field.id]);
      } else {
        setSelectedIds([field.id]);
      }
    }
    setUndoStack((stack) => [...stack.slice(-39), cloneXtiLabelDocument(doc)]);
    setRedoStack([]);
    const origFields = doc.fields
      .filter((f) => activeIds.includes(f.id))
      .map((f) => ({ id: f.id, x1: f.x1, x2: f.x2, y1: f.y1, y2: f.y2 }));
    dragRef.current = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origFields,
    };
  };

  const previewPlu = useMemo(
    () => plus.find((p) => p.id === previewPluId) ?? plus[0] ?? null,
    [plus, previewPluId],
  );

  const filteredFormats = useMemo(() => {
    const q = formatSearch.trim().toLowerCase();
    if (!q) return formats;
    return formats.filter((f) => f.name.toLowerCase().includes(q) || String(f.pfid).includes(q));
  }, [formatSearch, formats]);

  const filteredCatalog = useMemo(() => {
    const q = fieldSearch.trim().toLowerCase();
    return XTI_AWX_FIELD_CATALOG.filter((item) => {
      if (selectedCategory !== "all" && item.category !== selectedCategory) return false;
      if (!q) return true;
      return item.label.toLowerCase().includes(q) || String(item.fieldType).includes(q);
    });
  }, [fieldSearch, selectedCategory]);

  const validation = useMemo(() => validateXtiLabel(doc), [doc]);
  const overlappingIds = useMemo(() => findOverlappingXtiFieldIds(doc.fields), [doc.fields]);

  const horizontalTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let mm = 0; mm <= Math.ceil(widthMm); mm += 5) ticks.push(mm);
    return ticks;
  }, [widthMm]);

  const verticalTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let mm = 0; mm <= Math.ceil(heightMm); mm += 5) ticks.push(mm);
    return ticks;
  }, [heightMm]);

  const selectedSpec = selectedField ? getXtiFieldTypeSpec(selectedField.fieldType) : undefined;

  return (
    <div className="space-y-3">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".awx,.xml"
            className="hidden"
            onChange={(ev) => void handleImportAwx(ev)}
          />
          <input
            ref={tracingInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(ev) => {
              const file = ev.target.files?.[0];
              if (!file) return;
              if (tracingImageUrl) URL.revokeObjectURL(tracingImageUrl);
              setTracingImageUrl(URL.createObjectURL(file));
              ev.target.value = "";
            }}
          />

          {xtiScales.length > 0 && (
            <>
              <select
                value={targetScaleId}
                onChange={(ev) => setTargetScaleId(ev.target.value)}
                className="rounded-md border border-border bg-background px-2 py-1 text-xs"
              >
                {xtiScales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.ip_address})
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                disabled={isBusy}
                onClick={() => void handleReadFromScale()}
              >
                <Download className="h-3.5 w-3.5" /> Leer de XTi
              </Button>
              <Button
                size="sm"
                disabled={isBusy || !validation.valid}
                onClick={() => void handleSendToScale()}
              >
                <Send className="h-3.5 w-3.5" /> Enviar a XTi
              </Button>
            </>
          )}

          <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void handleSave()}>
            {isBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Guardar{isDirty ? " *" : ""}
          </Button>
          <Button size="sm" variant="outline" onClick={handleNewBlank}>
            <FilePlus2 className="h-3.5 w-3.5" /> Nueva
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={handleDuplicate}
            title="Duplicar etiqueta actual en el siguiente PFID disponible"
          >
            <Copy className="h-3.5 w-3.5" /> Duplicar
          </Button>
          <Button size="sm" variant="outline" onClick={handleLoadStandardTemplate}>
            <LayoutTemplate className="h-3.5 w-3.5" /> Plantilla 58×40
          </Button>
          <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
            <FileUp className="h-3.5 w-3.5" /> Importar .awx
          </Button>
          <Button size="sm" variant="outline" onClick={handleExportAwx}>
            <FileDown className="h-3.5 w-3.5" /> Exportar .awx
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={viewMode === "visual" ? "default" : "outline"}
            onClick={() => handleSwitchViewMode("visual")}
          >
            <Eye className="h-3.5 w-3.5" /> Visual
          </Button>
          <Button
            size="sm"
            variant={viewMode === "xml" ? "default" : "outline"}
            onClick={() => handleSwitchViewMode("xml")}
          >
            <Code2 className="h-3.5 w-3.5" /> XML (.awx)
          </Button>

          {viewMode === "visual" && (
            <>
              <div className="mx-1 h-4 w-px bg-border" />
              <Button
                size="sm"
                variant="outline"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                title="Deshacer (Ctrl+Z)"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                title="Rehacer (Ctrl+Y)"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(1))))}
                title="Alejar"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <span className="min-w-[42px] text-center font-mono text-[11px]">
                {Math.round(zoom * 100)}%
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.2).toFixed(1))))}
                title="Acercar"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                variant={showGrid ? "default" : "outline"}
                onClick={() => setShowGrid((g) => !g)}
                title="Mostrar cuadrícula"
              >
                <Grid3X3 className="h-3.5 w-3.5" />
              </Button>
              <select
                value={snapMm}
                onChange={(e) => setSnapMm(Number(e.target.value))}
                title="Ajuste a cuadrícula (Snap)"
                className="rounded border border-border bg-background px-1.5 py-1 text-[11px]"
              >
                <option value={0}>Libre</option>
                <option value={0.5}>0.5 mm</option>
                <option value={1}>1.0 mm</option>
                <option value={2}>2.0 mm</option>
              </select>
              <Button
                size="sm"
                variant={tracingImageUrl ? "default" : "outline"}
                onClick={() => tracingInputRef.current?.click()}
                title="Imagen de fondo para calcar etiqueta preimpresa"
              >
                <ImagePlus className="h-3.5 w-3.5" />
              </Button>
              {tracingImageUrl && (
                <>
                  <input
                    type="range"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    value={tracingOpacity}
                    onChange={(e) => setTracingOpacity(Number(e.target.value))}
                    className="w-16"
                    title="Opacidad de imagen de calco"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setTracingImageUrl(null)}
                    title="Quitar imagen de calco"
                  >
                    <X className="h-3 w-3" />
                  </Button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Saved XTi Formats Strip */}
      <div className="rounded-md border border-border bg-card p-3 text-xs">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold">Etiquetas XTi guardadas ({formats.length})</span>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1.5 left-2 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                value={formatSearch}
                onChange={(e) => setFormatSearch(e.target.value)}
                placeholder="Buscar PFID o nombre..."
                className="rounded border border-border bg-background py-1 pr-2 pl-7 text-xs"
              />
            </div>
          </div>

          {/* Label Metadata Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">
              <span className="text-muted-foreground">PFID:</span>
              <input
                type="number"
                min={1}
                max={99}
                value={doc.pfid}
                onChange={(e) => {
                  const next = Math.max(1, Math.min(99, Number(e.target.value) || 1));
                  commitDocChange((prev) => ({ ...prev, pfid: next }));
                }}
                className="w-14 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="text-muted-foreground">Nombre:</span>
              <input
                type="text"
                value={doc.name}
                onChange={(e) =>
                  commitDocChange((prev) => ({
                    ...prev,
                    name: e.target.value,
                    description: e.target.value,
                  }))
                }
                className="w-40 rounded border border-border bg-background px-2 py-0.5 text-xs"
              />
            </label>
            <select
              value=""
              onChange={(e) => {
                const preset = XTI_STATIONERY_PRESETS.find((p) => p.id === e.target.value);
                if (!preset) return;
                commitDocChange((prev) => ({
                  ...prev,
                  rollWidth: xtiMmToHundredths(preset.widthMm),
                  labelHeight: xtiMmToHundredths(preset.heightMm),
                  gap: xtiMmToHundredths(preset.gapMm),
                  continuous: preset.continuous,
                }));
              }}
              className="rounded border border-border bg-background px-2 py-0.5 text-xs"
            >
              <option value="">Papel predefinido...</option>
              {XTI_STATIONERY_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1">
              <span className="text-muted-foreground">Ancho:</span>
              <input
                type="number"
                min={10}
                max={71}
                step={0.5}
                value={widthMm}
                onChange={(e) =>
                  commitDocChange((prev) => ({
                    ...prev,
                    rollWidth: xtiMmToHundredths(Number(e.target.value) || 58),
                  }))
                }
                className="w-16 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs"
              />
              <span className="text-muted-foreground">mm</span>
            </label>
            <label className="flex items-center gap-1">
              <span className="text-muted-foreground">Alto:</span>
              <input
                type="number"
                min={20}
                max={150}
                step={0.5}
                value={heightMm}
                onChange={(e) =>
                  commitDocChange((prev) => ({
                    ...prev,
                    labelHeight: xtiMmToHundredths(Number(e.target.value) || 40),
                  }))
                }
                className="w-16 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs"
              />
              <span className="text-muted-foreground">mm</span>
            </label>
            <label className="flex items-center gap-1">
              <span className="text-muted-foreground">Gap:</span>
              <input
                type="number"
                min={0}
                max={20}
                step={0.5}
                value={xtiHundredthsToMm(doc.gap)}
                onChange={(e) =>
                  commitDocChange((prev) => ({
                    ...prev,
                    gap: xtiMmToHundredths(Number(e.target.value) || 0),
                  }))
                }
                className="w-14 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs"
              />
              <span className="text-muted-foreground">mm</span>
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={doc.continuous}
                onChange={(e) =>
                  commitDocChange((prev) => ({ ...prev, continuous: e.target.checked }))
                }
              />
              <span>Continua</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {filteredFormats.length === 0 ? (
            <span className="text-muted-foreground">
              Sin etiquetas XTi guardadas aún. Diseña aquí, importa un <code>.awx</code> o lee desde
              tu báscula XTi.
            </span>
          ) : (
            filteredFormats.map((f) => (
              <div
                key={f.id}
                className={`flex items-center rounded border text-xs transition ${
                  selectedFormatId === f.id
                    ? "border-primary bg-primary/10 font-semibold text-primary"
                    : "border-border bg-background hover:bg-muted/60"
                }`}
              >
                <button
                  type="button"
                  onClick={() => selectFormat(f)}
                  className="flex cursor-pointer items-center gap-1.5 px-2.5 py-1"
                >
                  <span className="font-mono">#{f.pfid}</span>
                  <span>{f.name}</span>
                  <span className="text-[10px] text-muted-foreground">
                    {(f.width_tenths_mm / 10).toFixed(0)}×{(f.height_tenths_mm / 10).toFixed(0)}mm
                  </span>
                </button>
                {transport.deleteLabelFormat && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleDeleteFormat(f)}
                    title="Eliminar del catálogo local"
                    aria-label={`Eliminar etiqueta XTi #${f.pfid}`}
                    className="cursor-pointer border-l border-border/60 px-1.5 py-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {viewMode === "xml" ? (
        /* Raw XML (.awx) Editor View */
        <div className="space-y-3 rounded-md border border-border bg-card p-4 text-xs">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className="block space-y-1">
              <span className="font-medium">Nombre de archivo (`CLOBFILE`)</span>
              <input
                type="text"
                value={clobfile}
                onChange={(e) => setClobfile(e.target.value)}
                className="w-full rounded border border-border bg-background px-2.5 py-1.5 font-mono text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">FT2 (Mx100 compat)</span>
              <input
                type="number"
                min={0}
                max={999}
                value={ft2}
                onChange={(e) => setFt2(Number(e.target.value) || 0)}
                className="w-full rounded border border-border bg-background px-2.5 py-1.5 font-mono text-xs"
              />
            </label>
            <div className="flex items-end">
              <Button size="sm" onClick={() => handleSwitchViewMode("visual")}>
                <Eye className="h-3.5 w-3.5" /> Aplicar XML y volver al Diseñador Visual
              </Button>
            </div>
          </div>

          <textarea
            rows={22}
            value={xmlDraft}
            onChange={(e) => {
              setXmlDraft(e.target.value);
              setIsDirty(true);
            }}
            className="w-full rounded-md border border-border bg-background p-3 font-mono text-[11px] leading-relaxed"
          />
        </div>
      ) : (
        <>
          {/* Live PLU Preview Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-muted-foreground">Vista previa con PLU:</span>
              <select
                value={previewPluId}
                onChange={(e) => setPreviewPluId(e.target.value)}
                className="max-w-xs rounded border border-border bg-background px-2 py-1 text-xs"
              >
                {plus.length === 0 ? (
                  <option value="">PLU de ejemplo (Alita de Pollo)</option>
                ) : (
                  plus.slice(0, 200).map((p) => (
                    <option key={p.id} value={p.id}>
                      #{p.key.plu} — {p.description} (${(p.price_1 / 100).toFixed(2)})
                    </option>
                  ))
                )}
              </select>
              <label className="flex items-center gap-1.5">
                <span className="text-muted-foreground">Peso muestra (kg):</span>
                <input
                  type="number"
                  min={0.005}
                  max={30}
                  step={0.05}
                  value={sampleWeightKg}
                  onChange={(e) =>
                    setSampleWeightKg(Math.max(0.005, Number(e.target.value) || 0.5))
                  }
                  className="w-20 rounded border border-border bg-background px-2 py-1 font-mono text-xs"
                />
              </label>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span>
                Campos: <strong className="text-foreground">{doc.fields.length}</strong> /{" "}
                {XTI_LABEL_LIMITS.maxFields}
              </span>
              <span>•</span>
              <span>Archivo: {clobfile}</span>
            </div>
          </div>

          {/* Main 3-Column WYSIWYG Workspace */}
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
            {/* Left Column: Field Palette & Active Layers */}
            <div className="space-y-3 xl:col-span-3">
              {/* Field Palette */}
              <div className="rounded-md border border-border bg-card p-3">
                <div className="mb-2 flex items-center justify-between">
                  <h4 className="text-xs font-semibold">Paleta de Campos XTi</h4>
                  <Badge variant="default">{filteredCatalog.length}</Badge>
                </div>
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute top-2 left-2 h-3.5 w-3.5 text-muted-foreground" />
                  <input
                    type="text"
                    value={fieldSearch}
                    onChange={(e) => setFieldSearch(e.target.value)}
                    placeholder="Filtrar campo..."
                    className="w-full rounded border border-border bg-background py-1 pr-2 pl-7 text-xs"
                  />
                </div>
                <div className="mb-2 flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory("all")}
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      selectedCategory === "all"
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Todos
                  </button>
                  {XTI_FIELD_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(cat.id)}
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        selectedCategory === cat.id
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
                <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                  {filteredCatalog.map((spec) => (
                    <button
                      key={spec.key}
                      type="button"
                      onClick={() => handleAddField(spec)}
                      className="flex w-full items-center justify-between rounded border border-border bg-background px-2 py-1.5 text-left text-[11px] hover:border-primary hover:bg-primary/5"
                    >
                      <span className="truncate font-medium">{spec.label}</span>
                      <span className="ml-1 shrink-0 font-mono text-[10px] text-muted-foreground">
                        FT {spec.fieldType}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Active Layers */}
              <div className="rounded-md border border-border bg-card p-3">
                <div className="mb-2 flex items-center justify-between">
                  <h4 className="flex items-center gap-1.5 text-xs font-semibold">
                    <Layers className="h-3.5 w-3.5" /> Capas ({doc.fields.length})
                  </h4>
                </div>
                <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                  {doc.fields.length === 0 ? (
                    <p className="py-2 text-center text-[11px] text-muted-foreground">
                      Haz clic en un campo de la paleta para agregarlo a la etiqueta.
                    </p>
                  ) : (
                    doc.fields.map((f, idx) => {
                      const spec = getXtiFieldTypeSpec(f.fieldType);
                      const isSel = selectedIds.includes(f.id);
                      return (
                        <div
                          key={f.id}
                          className={`flex items-center justify-between rounded border px-2 py-1 text-[11px] ${
                            isSel
                              ? "border-primary bg-primary/10 font-medium"
                              : "border-border bg-background hover:bg-muted/50"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              if (e.shiftKey || e.ctrlKey || e.metaKey) {
                                setSelectedIds((prev) =>
                                  prev.includes(f.id)
                                    ? prev.filter((id) => id !== f.id)
                                    : [...prev, f.id],
                                );
                              } else {
                                setSelectedIds([f.id]);
                              }
                            }}
                            className="min-w-0 flex-1 truncate text-left"
                          >
                            <span className="mr-1 font-mono text-[10px] text-muted-foreground">
                              #{idx + 1}
                            </span>
                            <span>
                              {f.fieldType === 251 && f.dsr && !f.dsr.includes("%%")
                                ? `"${f.dsr}"`
                                : (spec?.label ?? `Campo ${f.fieldType}`)}
                            </span>
                          </button>
                          <div className="ml-1 flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleMoveLayer(f.id, -1);
                              }}
                              className="rounded p-0.5 hover:bg-muted"
                              title="Subir capa"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleMoveLayer(f.id, 1);
                              }}
                              className="rounded p-0.5 hover:bg-muted"
                              title="Bajar capa"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                commitDocChange((prev) => ({
                                  ...prev,
                                  fields: prev.fields.filter((x) => x.id !== f.id),
                                }));
                                setSelectedIds((prev) => prev.filter((id) => id !== f.id));
                              }}
                              className="rounded p-0.5 text-destructive hover:bg-destructive/10"
                              title="Eliminar campo"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Center Column: CAD Bar + Rulers + Interactive Paper Canvas */}
            <div className="space-y-2 xl:col-span-6">
              {/* CAD Alignment & Clipboard Bar */}
              <div className="flex flex-wrap items-center gap-1 rounded-md border border-border bg-card px-2 py-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length === 0}
                  onClick={() => handleAlign("left")}
                  title="Alinear a la izquierda"
                >
                  <AlignStartVertical className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length === 0}
                  onClick={() => handleAlign("center-h")}
                  title="Centrar horizontalmente"
                >
                  <AlignCenterVertical className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length === 0}
                  onClick={() => handleAlign("right")}
                  title="Alinear a la derecha"
                >
                  <AlignEndVertical className="h-3.5 w-3.5" />
                </Button>
                <div className="mx-0.5 h-4 w-px bg-border" />
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length === 0}
                  onClick={() => handleAlign("top")}
                  title="Alinear arriba"
                >
                  <AlignStartHorizontal className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length === 0}
                  onClick={() => handleAlign("center-v")}
                  title="Centrar verticalmente"
                >
                  <AlignCenterHorizontal className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length === 0}
                  onClick={() => handleAlign("bottom")}
                  title="Alinear abajo"
                >
                  <AlignEndHorizontal className="h-3.5 w-3.5" />
                </Button>
                <div className="mx-0.5 h-4 w-px bg-border" />
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length < 3}
                  onClick={() => handleDistribute("horizontal")}
                  title="Distribuir horizontalmente (3+ campos)"
                >
                  <AlignHorizontalSpaceAround className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length < 3}
                  onClick={() => handleDistribute("vertical")}
                  title="Distribuir verticalmente (3+ campos)"
                >
                  <AlignVerticalSpaceAround className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length < 2}
                  onClick={() => handleMatchSize("width")}
                  title="Igualar ancho al último seleccionado"
                >
                  <MoveHorizontal className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length < 2}
                  onClick={() => handleMatchSize("height")}
                  title="Igualar alto al último seleccionado"
                >
                  <MoveVertical className="h-3.5 w-3.5" />
                </Button>
                <div className="mx-0.5 h-4 w-px bg-border" />
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length === 0}
                  onClick={handleCopy}
                  title="Copiar (Ctrl+C)"
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={clipboard.length === 0}
                  onClick={handlePaste}
                  title="Pegar (Ctrl+V)"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={selectedIds.length === 0}
                  onClick={handleDeleteSelected}
                  title="Eliminar selección (Supr)"
                >
                  <Trash2 className="h-3.5 w-3.5 text-destructive" />
                </Button>
              </div>

              {/* Canvas Container with Rulers */}
              <div className="flex min-h-[460px] flex-col items-center justify-center overflow-auto rounded-md border border-border bg-muted/40 p-6">
                <div className="inline-block select-none">
                  {/* Top Horizontal Ruler */}
                  <div className="flex">
                    <div className="h-5 w-6 shrink-0 border-r border-b border-border bg-card text-center text-[9px] leading-5 text-muted-foreground">
                      mm
                    </div>
                    <div
                      className="relative h-5 border-b border-border bg-card"
                      style={{ width: widthMm * pxPerMm }}
                    >
                      {horizontalTicks.map((mm) => (
                        <div
                          key={mm}
                          className="absolute bottom-0 border-l border-muted-foreground/50 text-[9px] text-muted-foreground"
                          style={{
                            left: mm * pxPerMm,
                            height: mm % 10 === 0 ? 12 : 6,
                          }}
                        >
                          {mm % 10 === 0 && <span className="pl-0.5">{mm}</span>}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Left Ruler + Paper Surface */}
                  <div className="flex">
                    <div
                      className="relative w-6 shrink-0 border-r border-border bg-card"
                      style={{ height: heightMm * pxPerMm }}
                    >
                      {verticalTicks.map((mm) => (
                        <div
                          key={mm}
                          className="absolute right-0 border-t border-muted-foreground/50 text-[9px] text-muted-foreground"
                          style={{
                            top: (heightMm - mm) * pxPerMm,
                            width: mm % 10 === 0 ? 14 : 6,
                          }}
                        >
                          {mm % 10 === 0 && (
                            <span className="absolute -top-2 right-1 text-[8px]">{mm}</span>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Thermal Paper Surface */}
                    <div
                      onPointerDown={() => setSelectedIds([])}
                      onPointerMove={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const xMm = Number(((e.clientX - rect.left) / pxPerMm).toFixed(1));
                        const yFromBottomMm = Number(
                          (heightMm - (e.clientY - rect.top) / pxPerMm).toFixed(1),
                        );
                        setCursorMm({ x: xMm, y: yFromBottomMm });
                      }}
                      onPointerLeave={() => setCursorMm(null)}
                      className="relative overflow-hidden bg-white shadow-md ring-1 ring-slate-300"
                      style={{
                        width: widthMm * pxPerMm,
                        height: heightMm * pxPerMm,
                        backgroundImage: showGrid
                          ? "linear-gradient(to right, rgba(148,163,184,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.22) 1px, transparent 1px)"
                          : undefined,
                        backgroundSize: showGrid ? `${5 * pxPerMm}px ${5 * pxPerMm}px` : undefined,
                      }}
                    >
                      {/* Tracing Image Overlay */}
                      {tracingImageUrl && (
                        <img
                          src={tracingImageUrl}
                          alt="Calco de etiqueta"
                          className="pointer-events-none absolute inset-0 h-full w-full object-fill"
                          style={{ opacity: tracingOpacity }}
                        />
                      )}

                      {/* Fields */}
                      {doc.fields.map((field) => {
                        const rect = xtiFieldToScreenRectMm(field, heightMm);
                        const isSel = selectedIds.includes(field.id);
                        const offLabel = isXtiFieldOffLabel(field, doc.rollWidth, doc.labelHeight);
                        const overlaps = overlappingIds.has(field.id);
                        const preview = resolveXtiFieldPreview(
                          field,
                          previewPlu,
                          sampleWeightKg,
                          storedTexts,
                          xtiBarcodeFormats,
                        );
                        const inverted = isXtiFieldInverted(field);
                        const align = getXtiAlignmentMeta(field.fal);
                        const justifyMap = {
                          left: "flex-start",
                          center: "center",
                          right: "flex-end",
                        } as const;
                        const itemsMap = {
                          top: "flex-start",
                          middle: "center",
                          bottom: "flex-end",
                        } as const;
                        const fontSizePx = Math.max(
                          7,
                          xtiHundredthsToMm(field.fnh) * pxPerMm * 0.85,
                        );
                        const borderPx =
                          field.fb === 1 || preview.isBox
                            ? Math.max(1, Math.round(xtiHundredthsToMm(field.fbt || 25) * pxPerMm))
                            : 0;

                        return (
                          <div
                            key={field.id}
                            onPointerDown={(e) => startFieldDrag(e, field, "move")}
                            style={{
                              left: rect.leftMm * pxPerMm,
                              top: rect.topMm * pxPerMm,
                              width: rect.widthMm * pxPerMm,
                              height: rect.heightMm * pxPerMm,
                              transform: field.fdo ? `rotate(${field.fdo}deg)` : undefined,
                              backgroundColor: inverted
                                ? "#0f172a"
                                : preview.isLogo
                                  ? "rgba(241,245,249,0.85)"
                                  : "transparent",
                              color: inverted ? "#ffffff" : "#0f172a",
                              border: borderPx > 0 ? `${borderPx}px solid #0f172a` : undefined,
                            }}
                            className={`absolute box-border flex cursor-move select-none ${
                              isSel
                                ? "z-20 ring-2 ring-blue-500"
                                : offLabel
                                  ? "z-10 ring-1 ring-red-500"
                                  : overlaps
                                    ? "z-10 ring-1 ring-amber-500/80"
                                    : "hover:ring-1 hover:ring-blue-400/70"
                            }`}
                          >
                            {preview.isLine ? (
                              <div className="my-auto h-[2px] w-full bg-slate-900" />
                            ) : preview.isBox ? (
                              <div className="h-full w-full" />
                            ) : preview.isBarcode && preview.barcodeBars ? (
                              <div className="flex h-full w-full flex-col items-center justify-center overflow-hidden px-1 py-0.5">
                                <svg
                                  role="img"
                                  aria-label={`Código de barras ${preview.text}`}
                                  viewBox={`0 0 ${preview.barcodeBars.totalModules} 40`}
                                  preserveAspectRatio="none"
                                  className="h-full w-full"
                                >
                                  {preview.barcodeBars.bars.map((bar) => (
                                    <rect
                                      key={`${bar.x}-${bar.width}`}
                                      x={bar.x}
                                      y={0}
                                      width={bar.width}
                                      height={40}
                                      fill="#0f172a"
                                    />
                                  ))}
                                </svg>
                                <span className="font-mono text-[9px] leading-none tracking-widest text-slate-900">
                                  {preview.text}
                                </span>
                              </div>
                            ) : preview.isLogo ? (
                              <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 border border-dashed border-slate-400 text-[10px] text-slate-600">
                                <ImageIcon className="h-3.5 w-3.5" />
                                <span className="truncate px-1">{preview.text}</span>
                              </div>
                            ) : (
                              <div
                                className="flex h-full w-full overflow-hidden px-0.5"
                                style={{
                                  justifyContent: justifyMap[align.h],
                                  alignItems: itemsMap[align.v],
                                  textAlign: align.h,
                                  fontFamily: `"${field.fnt}", sans-serif`,
                                  fontSize: `${fontSizePx}px`,
                                  fontWeight: field.fwg >= 700 ? 700 : 400,
                                  fontStyle: field.fi ? "italic" : "normal",
                                  textDecoration: field.fu ? "underline" : "none",
                                  lineHeight: 1.1,
                                  whiteSpace: field.wr ? "pre-wrap" : "nowrap",
                                }}
                              >
                                <span className={field.wr ? "break-words" : "truncate"}>
                                  {preview.text}
                                </span>
                              </div>
                            )}

                            {/* 8 Resize Handles */}
                            {isSel &&
                              selectedIds.length === 1 &&
                              RESIZE_HANDLES.map(({ handle, className }) => (
                                <div
                                  key={handle}
                                  onPointerDown={(e) => startFieldDrag(e, field, handle)}
                                  className={`absolute h-2 w-2 rounded-xs border border-blue-600 bg-white ${className}`}
                                />
                              ))}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Status & Validation Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-[11px]">
                <div className="flex items-center gap-3 font-mono text-muted-foreground">
                  <span>
                    {widthMm.toFixed(1)} × {heightMm.toFixed(1)} mm
                  </span>
                  <span>
                    Cursor:{" "}
                    {cursorMm
                      ? `X ${cursorMm.x.toFixed(1)} mm, Y ${cursorMm.y.toFixed(1)} mm`
                      : "—"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {validation.errors.length > 0 ? (
                    <span className="flex items-center gap-1 font-medium text-destructive">
                      <AlertCircle className="h-3.5 w-3.5" /> {validation.errors[0]}
                    </span>
                  ) : validation.warnings.length > 0 ? (
                    <span className="flex items-center gap-1 font-medium text-amber-600">
                      <AlertTriangle className="h-3.5 w-3.5" /> {validation.warnings.join(" • ")}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 font-medium text-emerald-600">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Etiqueta XTi válida (`.awx`)
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Right Column: Property Inspector */}
            <div className="rounded-md border border-border bg-card p-3 text-xs xl:col-span-3">
              <h4 className="mb-2.5 text-xs font-semibold">Inspector de Propiedades XTi</h4>

              {!selectedField ? (
                <div className="space-y-3 text-muted-foreground">
                  <p>
                    Selecciona un campo en el lienzo o en la lista de capas para editar su posición,
                    tipografía TrueType, alineación, borde y origen de datos (`DSR`).
                  </p>
                  <div className="space-y-2 border-t border-border pt-3">
                    <div className="font-semibold text-foreground">Atributos de Etiqueta</div>
                    <label className="block space-y-1">
                      <span>Orientación fija (`FO`)</span>
                      <select
                        value={doc.fixedOrientation}
                        onChange={(e) =>
                          commitDocChange((prev) => ({
                            ...prev,
                            fixedOrientation: Number(e.target.value),
                          }))
                        }
                        className="w-full rounded border border-border bg-background px-2 py-1 text-xs text-foreground"
                      >
                        <option value={0}>0°</option>
                        <option value={90}>90°</option>
                        <option value={180}>180°</option>
                        <option value={270}>270°</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span>Archivo CLOB (`CLOBFILE`)</span>
                      <input
                        type="text"
                        value={clobfile}
                        onChange={(e) => setClobfile(e.target.value)}
                        className="w-full rounded border border-border bg-background px-2 py-1 font-mono text-xs text-foreground"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span>Margen izquierdo (mm)</span>
                      <input
                        type="number"
                        min={0}
                        max={20}
                        step={0.5}
                        value={xtiHundredthsToMm(doc.marginLeft)}
                        onChange={(e) =>
                          commitDocChange((prev) => ({
                            ...prev,
                            marginLeft: xtiMmToHundredths(Number(e.target.value) || 0),
                          }))
                        }
                        className="w-full rounded border border-border bg-background px-2 py-1 font-mono text-xs text-foreground"
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Field Header */}
                  <div className="flex items-center justify-between gap-2 rounded bg-muted/50 px-2 py-1.5">
                    <div className="min-w-0">
                      <div className="truncate font-semibold">
                        {selectedSpec?.label ?? "Campo personalizado"}
                      </div>
                      <div className="font-mono text-[10px] text-muted-foreground">
                        field_type={selectedField.fieldType} • FT={selectedField.ft}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleDuplicateSelected}
                        title="Duplicar (Ctrl+D)"
                      >
                        <Copy className="h-3 w-3" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleDeleteSelected}
                        title="Eliminar"
                      >
                        <Trash2 className="h-3 w-3 text-destructive" />
                      </Button>
                    </div>
                  </div>

                  {/* Geometry (mm) */}
                  <div className="space-y-1.5">
                    <div className="font-semibold text-[11px] text-muted-foreground">
                      Posición y Tamaño (mm, origen inferior izquierdo)
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-muted-foreground">X (mm)</span>
                        <input
                          type="number"
                          step={0.5}
                          value={xtiHundredthsToMm(selectedField.x1)}
                          onChange={(e) => {
                            const nx1 = xtiMmToHundredths(Number(e.target.value) || 0);
                            const w = Math.max(100, selectedField.x2 - selectedField.x1);
                            updateField(selectedField.id, { x1: nx1, x2: nx1 + w });
                          }}
                          className="w-full rounded border border-border bg-background px-2 py-1 font-mono text-xs"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-muted-foreground">Y base (mm)</span>
                        <input
                          type="number"
                          step={0.5}
                          value={xtiHundredthsToMm(selectedField.y2)}
                          onChange={(e) => {
                            const ny2 = xtiMmToHundredths(Number(e.target.value) || 0);
                            const h = Math.max(50, selectedField.y1 - selectedField.y2);
                            updateField(selectedField.id, { y2: ny2, y1: ny2 + h });
                          }}
                          className="w-full rounded border border-border bg-background px-2 py-1 font-mono text-xs"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-muted-foreground">Ancho (mm)</span>
                        <input
                          type="number"
                          min={0.5}
                          step={0.5}
                          value={xtiHundredthsToMm(selectedField.x2 - selectedField.x1)}
                          onChange={(e) => {
                            const w = Math.max(50, xtiMmToHundredths(Number(e.target.value) || 1));
                            updateField(selectedField.id, { x2: selectedField.x1 + w });
                          }}
                          className="w-full rounded border border-border bg-background px-2 py-1 font-mono text-xs"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-muted-foreground">Alto (mm)</span>
                        <input
                          type="number"
                          min={0.5}
                          step={0.5}
                          value={xtiHundredthsToMm(selectedField.y1 - selectedField.y2)}
                          onChange={(e) => {
                            const h = Math.max(50, xtiMmToHundredths(Number(e.target.value) || 1));
                            updateField(selectedField.id, { y1: selectedField.y2 + h });
                          }}
                          className="w-full rounded border border-border bg-background px-2 py-1 font-mono text-xs"
                        />
                      </label>
                    </div>
                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-muted-foreground">Rotación (`FDO`)</span>
                      <select
                        value={selectedField.fdo}
                        onChange={(e) =>
                          updateField(selectedField.id, { fdo: Number(e.target.value) })
                        }
                        className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
                      >
                        <option value={0}>0°</option>
                        <option value={90}>90°</option>
                        <option value={180}>180°</option>
                        <option value={270}>270°</option>
                      </select>
                    </label>
                  </div>

                  {/* TrueType Typography */}
                  <div className="space-y-1.5 border-t border-border pt-2.5">
                    <div className="font-semibold text-[11px] text-muted-foreground">
                      Tipografía TrueType (`FNT` / `FNH`)
                    </div>
                    <select
                      value={selectedField.fnt}
                      onChange={(e) => updateField(selectedField.id, { fnt: e.target.value })}
                      className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
                    >
                      {XTI_TRUETYPE_FONTS.map((font) => (
                        <option key={font} value={font}>
                          {font}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-1.5">
                      <label className="flex flex-1 items-center gap-1">
                        <span className="text-[10px] text-muted-foreground">Alto:</span>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          step={0.2}
                          value={xtiHundredthsToMm(selectedField.fnh)}
                          onChange={(e) =>
                            updateField(selectedField.id, {
                              fnh: xtiMmToHundredths(Number(e.target.value) || 3),
                            })
                          }
                          className="w-full rounded border border-border bg-background px-1.5 py-1 font-mono text-xs"
                        />
                        <span className="text-[10px] text-muted-foreground">mm</span>
                      </label>
                      <Button
                        size="sm"
                        variant={selectedField.fwg >= 700 ? "default" : "outline"}
                        onClick={() =>
                          updateField(selectedField.id, {
                            fwg: selectedField.fwg >= 700 ? 400 : 701,
                          })
                        }
                        title="Negrita (FWG=701)"
                      >
                        <Bold className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant={selectedField.fi === 1 ? "default" : "outline"}
                        onClick={() =>
                          updateField(selectedField.id, { fi: selectedField.fi ? 0 : 1 })
                        }
                        title="Cursiva (FI)"
                      >
                        <Italic className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant={selectedField.fu === 1 ? "default" : "outline"}
                        onClick={() =>
                          updateField(selectedField.id, { fu: selectedField.fu ? 0 : 1 })
                        }
                        title="Subrayado (FU)"
                      >
                        <Underline className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  {/* 9-Point Alignment (FAL) + Wrap + Variable Length */}
                  <div className="space-y-1.5 border-t border-border pt-2.5">
                    <div className="font-semibold text-[11px] text-muted-foreground">
                      Alineación 9 puntos (`FAL`) y Ajuste
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {XTI_ALIGNMENTS.map((a) => (
                        <button
                          key={a.code}
                          type="button"
                          onClick={() => updateField(selectedField.id, { fal: a.code })}
                          title={a.label}
                          className={`rounded border px-1.5 py-1 text-[10px] ${
                            selectedField.fal === a.code
                              ? "border-primary bg-primary text-primary-foreground font-semibold"
                              : "border-border bg-background hover:bg-muted"
                          }`}
                        >
                          {a.v === "top" ? "↑" : a.v === "middle" ? "•" : "↓"}{" "}
                          {a.h === "left" ? "Izq" : a.h === "center" ? "Cen" : "Der"}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={selectedField.wr === 1}
                          onChange={(e) =>
                            updateField(selectedField.id, { wr: e.target.checked ? 1 : 0 })
                          }
                        />
                        <span>Ajuste de línea (`WR`)</span>
                      </label>
                    </div>
                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-muted-foreground">
                        Longitud variable (`FVL`)
                      </span>
                      <select
                        value={selectedField.fvl}
                        onChange={(e) =>
                          updateField(selectedField.id, { fvl: Number(e.target.value) })
                        }
                        className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
                      >
                        {XTI_VARIABLE_LENGTH_MODES.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Border & Inverted Thermal Colors */}
                  <div className="space-y-1.5 border-t border-border pt-2.5">
                    <div className="font-semibold text-[11px] text-muted-foreground">
                      Borde y Colores Térmicos (`FB` / `BC` / `FC`)
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={selectedField.fb === 1}
                          onChange={(e) =>
                            updateField(selectedField.id, { fb: e.target.checked ? 1 : 0 })
                          }
                        />
                        <span>Mostrar borde</span>
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={isXtiFieldInverted(selectedField)}
                          onChange={(e) =>
                            updateField(
                              selectedField.id,
                              e.target.checked
                                ? { bc: -16777216, fc: -1 }
                                : { bc: -1, fc: -16777216 },
                            )
                          }
                        />
                        <span>Invertido (negro)</span>
                      </label>
                    </div>
                    {selectedField.fb === 1 && (
                      <label className="flex items-center gap-2">
                        <span className="text-[10px] text-muted-foreground">
                          Grosor borde (mm):
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={3}
                          step={0.1}
                          value={xtiHundredthsToMm(selectedField.fbt)}
                          onChange={(e) =>
                            updateField(selectedField.id, {
                              fbt: xtiMmToHundredths(Number(e.target.value) || 0),
                            })
                          }
                          className="w-20 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs"
                        />
                      </label>
                    )}
                  </div>

                  {/* Data Source (DSR) & Data Type (FT) */}
                  <div className="space-y-1.5 border-t border-border pt-2.5">
                    <div className="font-semibold text-[11px] text-muted-foreground">
                      Origen de Datos (`DSR` / `FT`)
                    </div>

                    {selectedSpec?.dsrOptions && (
                      <label className="block space-y-0.5">
                        <span className="text-[10px] text-muted-foreground">Formato rápido</span>
                        <select
                          value={selectedField.dsr}
                          onChange={(e) => updateField(selectedField.id, { dsr: e.target.value })}
                          className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
                        >
                          {selectedSpec.dsrOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    {selectedSpec?.dsrTable === "bcode" && xtiBarcodeFormats.length > 0 && (
                      <label className="block space-y-0.5">
                        <span className="text-[10px] text-muted-foreground">
                          Formato de código de barras XTi (`BID`)
                        </span>
                        <select
                          value={selectedField.dsr}
                          onChange={(e) => updateField(selectedField.id, { dsr: e.target.value })}
                          className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
                        >
                          {xtiBarcodeFormats.map((b) => (
                            <option key={b.id} value={String(b.bid)}>
                              BID #{b.bid} — {b.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    {selectedSpec?.dsrTable === "msg" && storedTexts.length > 0 && (
                      <label className="block space-y-0.5">
                        <span className="text-[10px] text-muted-foreground">
                          Texto almacenado (`STRID`)
                        </span>
                        <select
                          value={selectedField.dsr}
                          onChange={(e) => updateField(selectedField.id, { dsr: e.target.value })}
                          className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
                        >
                          {storedTexts.map((st) => (
                            <option key={st.id} value={String(st.text_id)}>
                              #{st.text_id} — {st.content.slice(0, 40)}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-muted-foreground">
                        Texto fijo / Expresión `DSR`
                      </span>
                      <input
                        type="text"
                        value={selectedField.dsr}
                        onChange={(e) => updateField(selectedField.id, { dsr: e.target.value })}
                        className="w-full rounded border border-border bg-background px-2 py-1 font-mono text-[11px]"
                      />
                    </label>

                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-muted-foreground">Tipo de dato (`FT`)</span>
                      <select
                        value={selectedField.ft}
                        onChange={(e) =>
                          updateField(selectedField.id, { ft: Number(e.target.value) })
                        }
                        className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
                      >
                        {XTI_DATA_TYPES.map((dt) => (
                          <option key={dt.value} value={dt.value}>
                            {dt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
