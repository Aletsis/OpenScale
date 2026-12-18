import {
  ABML_FONTS,
  DEFAULT_STORE_ID,
  type FieldAlignMode,
  type FieldDistributeAxis,
  type FieldSizeMatchMode,
  type LABEL_FIELD_TYPES,
  LABEL_MAX_SLOTS,
  type LabelConversionResult,
  type LabelFieldCategory,
  type LabelFieldModel,
  type LabelFormat,
  type LabelFormatModel,
  type Plu,
  SCALE_CAPABILITY_PROFILES,
  STATIONERY_PRESETS,
  type Scale,
  type ScaleCapabilityId,
  type ScaleFamily,
  alignFields,
  convertLabelFormatProfile,
  createBlankLabelFormat,
  distributeFields,
  encodeBarcodeToBars,
  estimateLabelHeightMm,
  fieldStyleAlignment,
  fieldToScreenRectMm,
  findNextFreePfid,
  findNextFreeSlot,
  findOverlappingSlots,
  getAbmlFontSpec,
  getFieldTypeMeta,
  getPrintableAreaMm,
  getScaleCapabilityProfile,
  hundredthsToMm,
  isFieldInDeadspace,
  isFieldOffLabel,
  labelFormatToModel,
  matchFieldSize,
  mmToHundredths,
  mmToTenths,
  modelToLabelFormat,
  parseBarcodeDefinition,
  renderConversionReportHtml,
  reorderFieldLayer,
  resolveBarcodeTemplate,
  resolveFieldPreviewText,
  rotationDegrees,
  tenthsToMm,
  validateLabelFormat,
} from "@openscale/client";
import { Badge, Button, useOpenScaleTransport } from "@openscale/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUpToLine,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Database,
  Download,
  FilePlus2,
  FileUp,
  Grid3X3,
  ImagePlus,
  Layers,
  Loader2,
  Maximize2,
  MoveHorizontal,
  MoveVertical,
  Printer,
  Redo2,
  RefreshCw,
  RotateCw,
  Save,
  Scissors,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  Undo2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { XtiLabelFormatPanel } from "./XtiLabelFormatPanel.js";

const PX_PER_MM = 5;
const MANUAL_SCALE_ID = "__manual__";

interface LabelDesignerViewProps {
  scales: Scale[];
  plus: Plu[];
  onStatus: (msg: string) => void;
}

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const RESIZE_HANDLES: readonly {
  handle: ResizeHandle;
  className: string;
}[] = [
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
  slot: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface DragState {
  mode: "move" | ResizeHandle;
  startClientX: number;
  startClientY: number;
  origFields: DragOrigField[];
}

function cloneFormatModel(fmt: LabelFormatModel): LabelFormatModel {
  return {
    ...fmt,
    fields: fmt.fields.map((f) => ({ ...f })),
    raw: [...fmt.raw],
  };
}

export function LabelDesignerView({ scales, plus, onStatus }: LabelDesignerViewProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [editorFamily, setEditorFamily] = useState<ScaleFamily>("avery_berkel_xs");

  const xsScales = useMemo(() => scales.filter((s) => s.family === "avery_berkel_xs"), [scales]);
  const defaultScaleId = useMemo(() => {
    const online = xsScales.find((s) => s.status === "online");
    return online?.id ?? xsScales[0]?.id ?? MANUAL_SCALE_ID;
  }, [xsScales]);

  const [selectedScaleId, setSelectedScaleId] = useState<string>(defaultScaleId);
  const [userChoseManual, setUserChoseManual] = useState(false);
  const [manualHost, setManualHost] = useState<string>(xsScales[0]?.ip_address ?? "192.168.9.113");

  const [scaleFormats, setScaleFormats] = useState<LabelFormatModel[] | null>(null);
  const [formatSource, setFormatSource] = useState<"local" | "scale">("local");
  const [domainFormatsByPfid, setDomainFormatsByPfid] = useState<Record<number, LabelFormat>>({});
  const [isLoadingFormats, setIsLoadingFormats] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formatSearch, setFormatSearch] = useState("");

  const transport = useOpenScaleTransport();
  const [label, setLabel] = useState<LabelFormatModel>(() => createBlankLabelFormat(98, 59));
  const [heightMm, setHeightMm] = useState<number>(40);
  const [profileId, setProfileId] = useState<ScaleCapabilityId>("avery_berkel_xs");
  const [pendingConversion, setPendingConversion] = useState<LabelConversionResult | null>(null);
  const [selectedSlots, setSelectedSlots] = useState<number[]>([]);
  const [clipboardFields, setClipboardFields] = useState<LabelFieldModel[]>([]);
  const [cursorMm, setCursorMm] = useState<{ x: number; y: number } | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSavingLocal, setIsSavingLocal] = useState(false);
  const [isSavingAllLocal, setIsSavingAllLocal] = useState(false);
  const [deletingPfid, setDeletingPfid] = useState<number | null>(null);
  const [previewPluId, setPreviewPluId] = useState<string>(plus[0]?.id ?? "");
  const [sampleWeightKg, setSampleWeightKg] = useState<number>(0.5);
  const [zoom, setZoom] = useState<number>(1.2);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showDeadspace, setShowDeadspace] = useState<boolean>(true);
  const [snapMm, setSnapMm] = useState<number>(0.5);
  const [invertYAxis, setInvertYAxis] = useState<boolean>(true);
  const [tracingImageUrl, setTracingImageUrl] = useState<string | null>(null);
  const [tracingOpacity, setTracingOpacity] = useState<number>(0.35);
  const [fieldSearch, setFieldSearch] = useState<string>("");
  const [selectedCategory, setSelectedCategory] = useState<LabelFieldCategory | "all">("all");
  const [undoStack, setUndoStack] = useState<LabelFormatModel[]>([]);
  const [redoStack, setRedoStack] = useState<LabelFormatModel[]>([]);
  const dragRef = useRef<DragState | null>(null);
  const tracingInputRef = useRef<HTMLInputElement | null>(null);
  const jsonImportInputRef = useRef<HTMLInputElement | null>(null);
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  const isDirtyRef = useRef(false);
  const activeRequestRef = useRef(0);

  const selectedSlot = selectedSlots[selectedSlots.length - 1] ?? null;
  const setSelectedSlot = useCallback((slot: number | null) => {
    setSelectedSlots(slot === null ? [] : [slot]);
  }, []);
  const toggleSlotSelection = useCallback((slot: number) => {
    setSelectedSlots((prev) =>
      prev.includes(slot) ? prev.filter((s) => s !== slot) : [...prev, slot],
    );
  }, []);

  // Revoke object URL when tracing image changes or component unmounts
  useEffect(() => {
    return () => {
      if (tracingImageUrl) {
        URL.revokeObjectURL(tracingImageUrl);
      }
    };
  }, [tracingImageUrl]);

  const pxPerMm = PX_PER_MM * zoom;

  isDirtyRef.current = isDirty;

  // Keep selectedScaleId synced if scales finish loading after mount
  useEffect(() => {
    const firstScale = xsScales[0];
    if (!firstScale) {
      return;
    }
    if (!userChoseManual && selectedScaleId === MANUAL_SCALE_ID) {
      const online = xsScales.find((s) => s.status === "online");
      setSelectedScaleId(online?.id ?? firstScale.id);
    } else if (
      selectedScaleId !== MANUAL_SCALE_ID &&
      !xsScales.some((s) => s.id === selectedScaleId)
    ) {
      setSelectedScaleId(firstScale.id);
    }
  }, [selectedScaleId, userChoseManual, xsScales]);

  const selectedScale = useMemo(
    () =>
      selectedScaleId === MANUAL_SCALE_ID
        ? null
        : (xsScales.find((s) => s.id === selectedScaleId) ?? null),
    [selectedScaleId, xsScales],
  );

  const activeHost = selectedScale?.ip_address ?? manualHost;
  const activeTargetLabel = selectedScale
    ? `${selectedScale.name} (${selectedScale.ip_address})`
    : manualHost;

  const localFormatsQuery = useQuery({
    queryKey: ["label_formats", "avery_berkel_xs"],
    queryFn: () => transport.listLabelFormats?.("avery_berkel_xs") ?? Promise.resolve([]),
  });

  const barcodeFormatsQuery = useQuery({
    queryKey: ["barcode_formats", "avery_berkel_xs"],
    queryFn: () => transport.listBarcodeFormats?.("avery_berkel_xs") ?? Promise.resolve([]),
  });

  const storedTextsQuery = useQuery({
    queryKey: ["stored_texts"],
    queryFn: () => transport.listStoredTexts?.() ?? Promise.resolve([]),
  });

  const barcodeFormats = barcodeFormatsQuery.data ?? [];
  const storedTexts = storedTextsQuery.data ?? [];

  const localModels = useMemo(() => {
    const items = localFormatsQuery.data ?? [];
    return items.map(labelFormatToModel).sort((a, b) => a.pfid - b.pfid);
  }, [localFormatsQuery.data]);

  const localDomainByPfid = useMemo(() => {
    const map: Record<number, LabelFormat> = {};
    for (const item of localFormatsQuery.data ?? []) {
      map[item.pfid] = item;
    }
    return map;
  }, [localFormatsQuery.data]);

  const displayedFormats = formatSource === "scale" ? (scaleFormats ?? []) : localModels;

  const filteredFormats = useMemo(() => {
    const q = formatSearch.trim().toLowerCase();
    if (!q) {
      return displayedFormats;
    }
    return displayedFormats.filter(
      (f) => String(f.pfid).includes(q) || f.name.toLowerCase().includes(q),
    );
  }, [displayedFormats, formatSearch]);

  const selectFormatIntoEditor = useCallback(
    (fmt: LabelFormatModel) => {
      const cloned = cloneFormatModel(fmt);
      setLabel(cloned);
      setHeightMm(
        cloned.height_tenths_mm && cloned.height_tenths_mm > 0
          ? tenthsToMm(cloned.height_tenths_mm)
          : estimateLabelHeightMm(cloned.fields),
      );
      setSelectedSlot(cloned.fields[0]?.slot ?? null);
      setUndoStack([]);
      setRedoStack([]);
      setIsDirty(false);
    },
    [setSelectedSlot],
  );

  const fetchScaleFormats = useCallback(
    async (notify = true) => {
      const requestId = ++activeRequestRef.current;
      setIsLoadingFormats(true);
      setLoadError(null);

      try {
        let models: LabelFormatModel[];
        const nextDomainMap: Record<number, LabelFormat> = {};

        if (selectedScale) {
          const domainFormats = (await transport.scaleListLabelFormats?.(selectedScale.id)) ?? [];
          for (const df of domainFormats) {
            nextDomainMap[df.pfid] = df;
          }
          models = domainFormats.map(labelFormatToModel).sort((a, b) => a.pfid - b.pfid);
        } else {
          const records = (await transport.xsListLabelFormats?.(manualHost, null)) ?? [];
          models = [...records].sort((a, b) => a.pfid - b.pfid);
        }

        if (requestId !== activeRequestRef.current) {
          return;
        }

        setDomainFormatsByPfid(nextDomainMap);
        setScaleFormats(models);
        setFormatSource("scale");

        const firstModel = models[0];
        if (firstModel && !isDirtyRef.current) {
          selectFormatIntoEditor(firstModel);
        }

        if (notify) {
          onStatus(
            models.length > 0
              ? t("labels.readSuccess", { count: models.length, target: activeTargetLabel })
              : t("labels.readEmpty", { target: activeTargetLabel }),
          );
        }
      } catch (err) {
        if (requestId !== activeRequestRef.current) {
          return;
        }
        const msg = String(err);
        setLoadError(msg);
        if (notify) {
          onStatus(t("labels.readError", { error: msg }));
        }
      } finally {
        if (requestId === activeRequestRef.current) {
          setIsLoadingFormats(false);
        }
      }
    },
    [activeTargetLabel, manualHost, onStatus, selectFormatIntoEditor, selectedScale, t, transport],
  );

  // Automatically read existing formats from the selected registered scale on mount / scale switch
  useEffect(() => {
    if (!selectedScale) {
      return;
    }
    setScaleFormats(null);
    void fetchScaleFormats(false);
  }, [selectedScale, fetchScaleFormats]);

  const activeProfile = useMemo(() => getScaleCapabilityProfile(profileId), [profileId]);
  const widthMm = Math.max(10, hundredthsToMm(label.width_hundredths_mm));
  const validation = useMemo(
    () => validateLabelFormat(label, heightMm, profileId),
    [label, heightMm, profileId],
  );
  const printableArea = useMemo(
    () => getPrintableAreaMm(widthMm, heightMm, profileId),
    [widthMm, heightMm, profileId],
  );
  const overlappingSlots = useMemo(() => findOverlappingSlots(label.fields), [label.fields]);
  const previewPlu = useMemo(
    () => plus.find((p) => p.id === previewPluId) ?? plus[0] ?? null,
    [plus, previewPluId],
  );
  const selectedField = useMemo(
    () => label.fields.find((f) => f.slot === selectedSlot) ?? null,
    [label.fields, selectedSlot],
  );
  const selectedFieldMeta = useMemo(
    () =>
      selectedField
        ? (getFieldTypeMeta(selectedField.field_type, profileId, selectedField.dsr) ??
          getFieldTypeMeta(selectedField.field_type, undefined, selectedField.dsr))
        : undefined,
    [selectedField, profileId],
  );

  const selectedFieldTypeLabel = useMemo(() => {
    if (!selectedField) {
      return "";
    }
    return selectedFieldMeta
      ? `${selectedFieldMeta.label} (FT ${selectedField.field_type})`
      : `FT ${selectedField.field_type}`;
  }, [selectedField, selectedFieldMeta]);

  const filteredFieldTypes = useMemo(() => {
    const q = fieldSearch.trim().toLowerCase();
    return activeProfile.fieldTypes.filter((item) => {
      if (selectedCategory !== "all" && item.category !== selectedCategory) {
        return false;
      }
      if (!q) {
        return true;
      }
      return item.label.toLowerCase().includes(q) || String(item.ft).includes(q);
    });
  }, [activeProfile.fieldTypes, fieldSearch, selectedCategory]);

  const handleOpenConvertModal = () => {
    const targetId: ScaleCapabilityId =
      profileId === "avery_berkel_xs" ? "avery_berkel_xti" : "avery_berkel_xs";
    const result = convertLabelFormatProfile(label, profileId, targetId, heightMm);
    setPendingConversion(result);
  };

  const handleApplyConversion = () => {
    if (!pendingConversion) {
      return;
    }
    updateLabel(() => cloneFormatModel(pendingConversion.converted));
    setHeightMm(pendingConversion.convertedHeightMm);
    setProfileId(pendingConversion.report.toProfile);
    setSelectedCategory("all");
    setSelectedSlots([]);
    const targetName = SCALE_CAPABILITY_PROFILES[pendingConversion.report.toProfile].shortName;
    onStatus(
      t("labels.messages.converted", {
        target: targetName,
        preserved: pendingConversion.report.preservedCount,
        mapped: pendingConversion.report.mappedCount,
        dropped: pendingConversion.report.droppedCount,
      }),
    );
    setPendingConversion(null);
  };

  const handleDownloadConversionReport = () => {
    if (!pendingConversion) {
      return;
    }
    const html = renderConversionReportHtml(
      pendingConversion.report,
      label.name || `PFID ${label.pfid}`,
    );
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `conversion-report-pfid-${label.pfid}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleTracingImageUpload = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) {
      return;
    }
    const nextUrl = URL.createObjectURL(file);
    setTracingImageUrl(nextUrl);
    onStatus(t("labels.messages.tracingLoaded", { name: file.name }));
    ev.target.value = "";
  };

  const updateLabel = useCallback(
    (updater: (prev: LabelFormatModel) => LabelFormatModel, recordHistory = true) => {
      setLabel((prev) => {
        if (recordHistory) {
          setUndoStack((stack) => [...stack.slice(-29), cloneFormatModel(prev)]);
          setRedoStack([]);
        }
        return updater(prev);
      });
      setIsDirty(true);
    },
    [],
  );

  const handleUndo = () => {
    setUndoStack((stack) => {
      const previous = stack[stack.length - 1];
      if (!previous) {
        return stack;
      }
      setRedoStack((r) => [...r, cloneFormatModel(label)]);
      setLabel(previous);
      setIsDirty(true);
      return stack.slice(0, -1);
    });
  };

  const handleRedo = () => {
    setRedoStack((stack) => {
      const next = stack[stack.length - 1];
      if (!next) {
        return stack;
      }
      setUndoStack((u) => [...u, cloneFormatModel(label)]);
      setLabel(next);
      setIsDirty(true);
      return stack.slice(0, -1);
    });
  };

  const updateField = useCallback(
    (slot: number, patch: Partial<LabelFieldModel>, recordHistory = true) => {
      updateLabel(
        (prev) => ({
          ...prev,
          fields: prev.fields.map((f) => (f.slot === slot ? { ...f, ...patch } : f)),
        }),
        recordHistory,
      );
    },
    [updateLabel],
  );

  const handleDuplicateField = (field: LabelFieldModel) => {
    const nextSlot = findNextFreeSlot(label.fields);
    if (nextSlot === null) {
      onStatus(t("labels.messages.maxSlots", { max: LABEL_MAX_SLOTS }));
      return;
    }
    const maxX = mmToTenths(widthMm);
    const maxY = mmToTenths(heightMm);
    const xMin = Math.min(field.x1, field.x2);
    const boxW = Math.abs(field.x2 - field.x1);
    const yMin = Math.min(field.y1, field.y2);
    const yMax = Math.max(field.y1, field.y2);
    const boxH = yMax - yMin;
    const yInverted = field.y1 > field.y2;

    const nextXMin = Math.max(0, Math.min(maxX - boxW, xMin + 20));
    const nextYMin = Math.max(0, Math.min(maxY - boxH, yMin + (invertYAxis ? -20 : 20)));
    const nextYMax = nextYMin + boxH;

    const copy: LabelFieldModel = {
      ...field,
      slot: nextSlot,
      x1: nextXMin,
      x2: nextXMin + boxW,
      y1: yInverted ? nextYMax : nextYMin,
      y2: yInverted ? nextYMin : nextYMax,
    };
    updateLabel((prev) => ({ ...prev, fields: [...prev.fields, copy] }));
    setSelectedSlot(nextSlot);
  };

  const handleAddField = (meta: (typeof LABEL_FIELD_TYPES)[number]) => {
    const nextSlot = findNextFreeSlot(label.fields);
    if (nextSlot === null) {
      onStatus(t("labels.messages.maxSlots", { max: LABEL_MAX_SLOTS }));
      return;
    }
    const wMm = Math.min(meta.defaultWidthMm ?? 24, widthMm - 4);
    const hMm = Math.min(meta.defaultHeightMm ?? 6, heightMm - 4);
    const offsetMm = (label.fields.length % 5) * 3 + 2;

    const y1Mm = invertYAxis ? Math.max(hMm, heightMm - offsetMm) : offsetMm;
    const y2Mm = invertYAxis ? Math.max(0, y1Mm - hMm) : Math.min(heightMm, offsetMm + hMm);

    const newField: LabelFieldModel = {
      slot: nextSlot,
      field_type: meta.ft,
      orientation: 0,
      style: meta.defaultStyle ?? 49,
      x1: mmToTenths(offsetMm),
      y1: mmToTenths(y1Mm),
      x2: mmToTenths(Math.min(widthMm, offsetMm + wMm)),
      y2: mmToTenths(y2Mm),
      font: meta.defaultFont ?? "2",
      dsr: meta.defaultDsr ?? 0,
    };
    updateLabel((prev) => ({ ...prev, active: true, fields: [...prev.fields, newField] }));
    setSelectedSlot(nextSlot);
  };

  const handleDeleteField = (slot: number) => {
    updateLabel((prev) => ({
      ...prev,
      fields: prev.fields.filter((f) => f.slot !== slot),
    }));
    setSelectedSlots((prev) => prev.filter((s) => s !== slot));
  };

  const handleDeleteSelected = () => {
    if (selectedSlots.length === 0) {
      return;
    }
    const delSet = new Set(selectedSlots);
    updateLabel((prev) => ({
      ...prev,
      fields: prev.fields.filter((f) => !delSet.has(f.slot)),
    }));
    setSelectedSlots([]);
  };

  const handleCopySelected = () => {
    if (selectedSlots.length === 0) {
      return;
    }
    const selSet = new Set(selectedSlots);
    const copied = label.fields.filter((f) => selSet.has(f.slot)).map((f) => ({ ...f }));
    if (copied.length > 0) {
      setClipboardFields(copied);
      onStatus(t("labels.messages.copiedFields", { count: copied.length }));
    }
  };

  const handleCutSelected = () => {
    if (selectedSlots.length === 0) {
      return;
    }
    handleCopySelected();
    handleDeleteSelected();
  };

  const handlePasteFields = () => {
    if (clipboardFields.length === 0) {
      return;
    }
    const maxX = mmToTenths(widthMm);
    const maxY = mmToTenths(heightMm);
    const nextFields = [...label.fields];
    const pastedSlots: number[] = [];

    for (const src of clipboardFields) {
      const nextSlot = findNextFreeSlot(nextFields);
      if (nextSlot === null) {
        onStatus(t("labels.messages.maxSlots", { max: LABEL_MAX_SLOTS }));
        break;
      }
      const xMin = Math.min(src.x1, src.x2);
      const boxW = Math.abs(src.x2 - src.x1);
      const yMin = Math.min(src.y1, src.y2);
      const yMax = Math.max(src.y1, src.y2);
      const boxH = yMax - yMin;
      const yInverted = src.y1 > src.y2;

      const nextXMin = Math.max(0, Math.min(maxX - boxW, xMin + 20));
      const nextYMin = Math.max(0, Math.min(maxY - boxH, yMin + (invertYAxis ? -20 : 20)));
      const nextYMax = nextYMin + boxH;

      nextFields.push({
        ...src,
        slot: nextSlot,
        x1: nextXMin,
        x2: nextXMin + boxW,
        y1: yInverted ? nextYMax : nextYMin,
        y2: yInverted ? nextYMin : nextYMax,
      });
      pastedSlots.push(nextSlot);
    }

    if (pastedSlots.length > 0) {
      updateLabel((prev) => ({ ...prev, active: true, fields: nextFields }));
      setSelectedSlots(pastedSlots);
      onStatus(t("labels.messages.pastedFields", { count: pastedSlots.length }));
    }
  };

  const handleAlign = (mode: FieldAlignMode) => {
    if (selectedSlots.length < 2) {
      return;
    }
    updateLabel((prev) => ({
      ...prev,
      fields: alignFields(prev.fields, selectedSlots, mode, invertYAxis),
    }));
  };

  const handleMatchSize = (mode: FieldSizeMatchMode) => {
    if (selectedSlots.length < 2) {
      return;
    }
    updateLabel((prev) => ({
      ...prev,
      fields: matchFieldSize(prev.fields, selectedSlots, mode),
    }));
  };

  const handleDistribute = (axis: FieldDistributeAxis) => {
    if (selectedSlots.length < 3) {
      return;
    }
    updateLabel((prev) => ({
      ...prev,
      fields: distributeFields(prev.fields, selectedSlots, axis),
    }));
  };

  const handleReorderLayer = (slot: number, direction: "front" | "back") => {
    updateLabel((prev) => ({
      ...prev,
      fields: reorderFieldLayer(prev.fields, slot, direction),
    }));
  };

  const handleZoomFit = () => {
    const container = canvasContainerRef.current;
    if (!container) {
      setZoom(1.2);
      return;
    }
    const availW = Math.max(180, container.clientWidth - 90);
    const availH = Math.max(180, container.clientHeight - 100);
    const fitZoom = Math.min(availW / (widthMm * PX_PER_MM), availH / (heightMm * PX_PER_MM));
    setZoom(Math.max(0.6, Math.min(2.4, Number(fitZoom.toFixed(2)))));
  };

  const handleNewBlankFormat = () => {
    const nextPfid = findNextFreePfid(
      displayedFormats.map((f) => f.pfid),
      98,
    );
    setLabel(createBlankLabelFormat(nextPfid, 59));
    setHeightMm(40);
    setSelectedSlot(null);
    setIsDirty(true);
  };

  const handleDuplicateFormat = () => {
    const usedPfids = new Set<number>([
      ...localModels.map((f) => f.pfid),
      ...(scaleFormats ?? []).map((f) => f.pfid),
      label.pfid,
    ]);
    const nextPfid = findNextFreePfid([...usedPfids], Math.min(99, label.pfid + 1));
    const baseName = label.name.trim() || `Formato ${label.pfid}`;
    const copyName = `${baseName} (copia)`.slice(0, 27);
    const cloned = cloneFormatModel({
      ...label,
      pfid: nextPfid,
      name: copyName,
    });
    setLabel(cloned);
    setUndoStack([]);
    setRedoStack([]);
    setIsDirty(true);
    onStatus(t("labels.duplicatedSuccess", { pfid: nextPfid }));
  };

  const handleSaveToLocal = async () => {
    if (!validation.valid) {
      onStatus(t("labels.messages.cannotSend", { error: validation.errors[0] }));
      return;
    }
    if (!transport.upsertLabelFormat) {
      onStatus(
        t("labels.savedLocalError", {
          pfid: label.pfid,
          error: "upsertLabelFormat is not supported by this transport",
        }),
      );
      return;
    }
    setIsSavingLocal(true);
    try {
      const existingDomain = localDomainByPfid[label.pfid] ?? null;
      const domainPayload = modelToLabelFormat(
        { ...label, height_tenths_mm: mmToTenths(heightMm) },
        DEFAULT_STORE_ID,
        existingDomain,
      );
      const saved = await transport.upsertLabelFormat(domainPayload);
      setDomainFormatsByPfid((prev) => ({ ...prev, [saved.pfid]: saved }));
      await queryClient.invalidateQueries({ queryKey: ["label_formats"] });
      setIsDirty(false);
      onStatus(t("labels.savedLocalSuccess", { pfid: saved.pfid }));
    } catch (err) {
      onStatus(t("labels.savedLocalError", { pfid: label.pfid, error: String(err) }));
    } finally {
      setIsSavingLocal(false);
    }
  };

  const handleSaveScaleFormatsToLocal = async () => {
    if (!scaleFormats || scaleFormats.length === 0) {
      return;
    }
    if (!transport.upsertLabelFormat) {
      onStatus(
        t("labels.savedAllLocalError", {
          error: "upsertLabelFormat is not supported by this transport",
        }),
      );
      return;
    }
    setIsSavingAllLocal(true);
    try {
      let savedCount = 0;
      for (const fmt of scaleFormats) {
        const existingDomain =
          localDomainByPfid[fmt.pfid] ?? domainFormatsByPfid[fmt.pfid] ?? null;
        const payload = modelToLabelFormat(
          {
            ...fmt,
            height_tenths_mm:
              fmt.height_tenths_mm && fmt.height_tenths_mm > 0
                ? fmt.height_tenths_mm
                : mmToTenths(estimateLabelHeightMm(fmt.fields)),
          },
          DEFAULT_STORE_ID,
          existingDomain,
        );
        await transport.upsertLabelFormat(payload);
        savedCount += 1;
      }
      await queryClient.invalidateQueries({ queryKey: ["label_formats"] });
      setFormatSource("local");
      onStatus(t("labels.savedAllLocalSuccess", { count: savedCount }));
    } catch (err) {
      onStatus(t("labels.savedAllLocalError", { error: String(err) }));
    } finally {
      setIsSavingAllLocal(false);
    }
  };

  const handleDeleteLocalFormat = async (fmt: LabelFormatModel) => {
    const existingDomain = localDomainByPfid[fmt.pfid];
    if (!existingDomain || !transport.deleteLabelFormat) {
      return;
    }
    const labelName = fmt.name.trim() || t("labels.unnamedFormat", { pfid: fmt.pfid });
    if (!window.confirm(t("labels.deleteConfirm", { pfid: fmt.pfid, name: labelName }))) {
      return;
    }
    setDeletingPfid(fmt.pfid);
    try {
      await transport.deleteLabelFormat(existingDomain.id);
      await queryClient.invalidateQueries({ queryKey: ["label_formats"] });
      onStatus(t("labels.deletedLocalSuccess", { pfid: fmt.pfid }));
    } catch (err) {
      onStatus(t("labels.deletedLocalError", { pfid: fmt.pfid, error: String(err) }));
    } finally {
      setDeletingPfid(null);
    }
  };

  const handleLoadSinglePfid = async () => {
    try {
      if (!transport.xsReadLabelFormat) {
        throw new Error("xsReadLabelFormat is not supported by this transport");
      }
      const rec = await transport.xsReadLabelFormat(
        activeHost,
        label.pfid,
        selectedScale?.data_port ?? null,
      );
      selectFormatIntoEditor(rec);
      onStatus(
        t("labels.messages.loadedSinglePfid", {
          pfid: rec.pfid,
          target: activeTargetLabel,
          count: rec.fields.length,
        }),
      );
    } catch (err) {
      onStatus(t("labels.messages.loadPfidError", { error: String(err) }));
    }
  };

  const handleSendToScale = async () => {
    if (!validation.valid) {
      onStatus(t("labels.messages.cannotSend", { error: validation.errors[0] }));
      return;
    }
    setIsSaving(true);
    try {
      if (selectedScale) {
        const existingDomain =
          domainFormatsByPfid[label.pfid] ??
          localFormatsQuery.data?.find((f) => f.pfid === label.pfid) ??
          null;
        const domainPayload = modelToLabelFormat(
          { ...label, height_tenths_mm: mmToTenths(heightMm) },
          DEFAULT_STORE_ID,
          existingDomain,
        );
        if (!transport.scaleWriteLabelFormat) {
          throw new Error("scaleWriteLabelFormat is not supported by this transport");
        }
        const saved = await transport.scaleWriteLabelFormat(selectedScale.id, domainPayload);
        setDomainFormatsByPfid((prev) => ({ ...prev, [saved.pfid]: saved }));
        void queryClient.invalidateQueries({ queryKey: ["label_formats"] });
      } else {
        await transport.xsWriteLabelFormat?.(manualHost, label, null);
      }

      const savedSnapshot = cloneFormatModel(label);
      setScaleFormats((prev) => {
        if (prev === null) {
          return [savedSnapshot];
        }
        const exists = prev.some((f) => f.pfid === savedSnapshot.pfid);
        const next = exists
          ? prev.map((f) => (f.pfid === savedSnapshot.pfid ? savedSnapshot : f))
          : [...prev, savedSnapshot];
        return next.sort((a, b) => a.pfid - b.pfid);
      });
      setIsDirty(false);
      onStatus(
        t("labels.savedSuccess", {
          pfid: label.pfid,
          target: activeTargetLabel,
        }),
      );
    } catch (err) {
      onStatus(
        t("labels.savedError", {
          pfid: label.pfid,
          error: String(err),
        }),
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestPrint = async () => {
    try {
      if (!transport.xsServiceAction) {
        throw new Error("xsServiceAction is not supported by this transport");
      }
      const res = await transport.xsServiceAction(
        activeHost,
        "print_test",
        selectedScale?.service_port ?? null,
      );
      onStatus(
        res
          ? t("labels.messages.testPrintSentWithResult", { host: activeHost, result: res })
          : t("labels.messages.testPrintSent", { host: activeHost }),
      );
    } catch (err) {
      onStatus(t("labels.messages.testPrintError", { error: String(err) }));
    }
  };

  const handleExportJson = () => {
    const json = JSON.stringify(label, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `label-pfid-${label.pfid}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onStatus(t("labels.messages.exportedJson", { pfid: label.pfid }));
  };

  const handleImportJson = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) {
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<LabelFormatModel>;
      if (typeof parsed.pfid !== "number" || !Array.isArray(parsed.fields)) {
        throw new Error(t("labels.messages.invalidJsonStructure"));
      }
      const imported: LabelFormatModel = {
        pfid: Math.max(0, Math.min(99, Math.round(parsed.pfid))),
        orientation: typeof parsed.orientation === "number" ? parsed.orientation : 0,
        active: typeof parsed.active === "boolean" ? parsed.active : true,
        width_hundredths_mm:
          typeof parsed.width_hundredths_mm === "number" ? parsed.width_hundredths_mm : 5900,
        height_tenths_mm:
          typeof parsed.height_tenths_mm === "number" ? parsed.height_tenths_mm : undefined,
        name: typeof parsed.name === "string" ? parsed.name.slice(0, 27) : `PFID ${parsed.pfid}`,
        fields: parsed.fields,
        raw: Array.isArray(parsed.raw) ? parsed.raw : createBlankLabelFormat(parsed.pfid).raw,
      };
      selectFormatIntoEditor(imported);
      setIsDirty(true);
      onStatus(
        t("labels.messages.importedJson", {
          name: file.name,
          pfid: imported.pfid,
          count: imported.fields.length,
        }),
      );
    } catch (err) {
      onStatus(t("labels.messages.importJsonError", { error: String(err) }));
    }
  };

  const onCanvasPointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const curXMm = Math.max(0, Math.min(widthMm, (ev.clientX - rect.left) / pxPerMm));
    const rawCurYMm = Math.max(0, Math.min(heightMm, (ev.clientY - rect.top) / pxPerMm));
    const curYMm = invertYAxis ? heightMm - rawCurYMm : rawCurYMm;
    setCursorMm({ x: curXMm, y: curYMm });

    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    const rawDxMm = (ev.clientX - drag.startClientX) / pxPerMm;
    const rawDyMm = ((ev.clientY - drag.startClientY) / pxPerMm) * (invertYAxis ? -1 : 1);
    const dxMm = snapMm > 0 ? Math.round(rawDxMm / snapMm) * snapMm : rawDxMm;
    const dyMm = snapMm > 0 ? Math.round(rawDyMm / snapMm) * snapMm : rawDyMm;
    const dxTenths = Math.round(dxMm * 10);
    const dyTenths = Math.round(dyMm * 10);
    const maxXTenths = mmToTenths(widthMm);
    const maxYTenths = mmToTenths(heightMm);

    if (drag.mode === "move") {
      const patches = new Map<number, Partial<LabelFieldModel>>();
      for (const orig of drag.origFields) {
        const origXMin = Math.min(orig.x1, orig.x2);
        const origXMax = Math.max(orig.x1, orig.x2);
        const origYMin = Math.min(orig.y1, orig.y2);
        const origYMax = Math.max(orig.y1, orig.y2);
        const yInverted = orig.y1 > orig.y2 || (orig.y1 === orig.y2 && invertYAxis);
        const boxW = origXMax - origXMin;
        const boxH = origYMax - origYMin;
        const nextXMin = Math.max(0, Math.min(maxXTenths - boxW, origXMin + dxTenths));
        const nextYMin = Math.max(0, Math.min(maxYTenths - boxH, origYMin + dyTenths));
        const nextYMax = nextYMin + boxH;
        patches.set(orig.slot, {
          x1: nextXMin,
          x2: nextXMin + boxW,
          y1: yInverted ? nextYMax : nextYMin,
          y2: yInverted ? nextYMin : nextYMax,
        });
      }
      updateLabel(
        (prev) => ({
          ...prev,
          fields: prev.fields.map((f) => {
            const p = patches.get(f.slot);
            return p ? { ...f, ...p } : f;
          }),
        }),
        false,
      );
      return;
    }

    // 8-handle resize (single field)
    const orig = drag.origFields[0];
    if (!orig) {
      return;
    }
    const origXMin = Math.min(orig.x1, orig.x2);
    const origXMax = Math.max(orig.x1, orig.x2);
    const origYMin = Math.min(orig.y1, orig.y2);
    const origYMax = Math.max(orig.y1, orig.y2);
    const yInverted = orig.y1 > orig.y2 || (orig.y1 === orig.y2 && invertYAxis);
    const minW = 15; // 1.5 mm
    const minH = 10; // 1.0 mm

    let nextXMin = origXMin;
    let nextXMax = origXMax;
    let nextYMin = origYMin;
    let nextYMax = origYMax;

    const handle = drag.mode;
    if (handle.includes("w")) {
      nextXMin = Math.max(0, Math.min(origXMax - minW, origXMin + dxTenths));
    }
    if (handle.includes("e")) {
      nextXMax = Math.max(origXMin + minW, Math.min(maxXTenths, origXMax + dxTenths));
    }
    if (handle.includes("n")) {
      if (invertYAxis) {
        nextYMax = Math.max(origYMin + minH, Math.min(maxYTenths, origYMax + dyTenths));
      } else {
        nextYMin = Math.max(0, Math.min(origYMax - minH, origYMin + dyTenths));
      }
    }
    if (handle.includes("s")) {
      if (invertYAxis) {
        nextYMin = Math.max(0, Math.min(origYMax - minH, origYMin + dyTenths));
      } else {
        nextYMax = Math.max(origYMin + minH, Math.min(maxYTenths, origYMax + dyTenths));
      }
    }

    updateField(
      orig.slot,
      {
        x1: nextXMin,
        x2: nextXMax,
        y1: yInverted ? nextYMax : nextYMin,
        y2: yInverted ? nextYMin : nextYMax,
      },
      false,
    );
  };

  const stopDrag = (ev?: React.PointerEvent<HTMLDivElement>) => {
    if (ev && dragRef.current) {
      try {
        ev.currentTarget.releasePointerCapture(ev.pointerId);
      } catch {
        // Ignore if not captured
      }
    }
    dragRef.current = null;
  };

  const onCanvasKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod) {
      const lower = ev.key.toLowerCase();
      if (lower === "a") {
        ev.preventDefault();
        setSelectedSlots(label.fields.map((f) => f.slot));
        return;
      }
      if (lower === "c") {
        ev.preventDefault();
        handleCopySelected();
        return;
      }
      if (lower === "x") {
        ev.preventDefault();
        handleCutSelected();
        return;
      }
      if (lower === "v") {
        ev.preventDefault();
        handlePasteFields();
        return;
      }
      if (lower === "d" && selectedField) {
        ev.preventDefault();
        handleDuplicateField(selectedField);
        return;
      }
      if (lower === "z") {
        ev.preventDefault();
        if (ev.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if (lower === "y") {
        ev.preventDefault();
        handleRedo();
        return;
      }
    }

    if (selectedSlots.length === 0) {
      return;
    }

    if (ev.key === "Delete" || ev.key === "Backspace") {
      ev.preventDefault();
      handleDeleteSelected();
      return;
    }

    if (
      ev.key !== "ArrowLeft" &&
      ev.key !== "ArrowRight" &&
      ev.key !== "ArrowUp" &&
      ev.key !== "ArrowDown"
    ) {
      return;
    }

    ev.preventDefault();
    const stepTenths = ev.shiftKey ? 20 : 5; // 2.0mm or 0.5mm
    const maxX = mmToTenths(widthMm);
    const maxY = mmToTenths(heightMm);
    const ySign = invertYAxis ? -1 : 1;
    const selSet = new Set(selectedSlots);

    updateLabel((prev) => ({
      ...prev,
      fields: prev.fields.map((field) => {
        if (!selSet.has(field.slot)) {
          return field;
        }
        const xMin = Math.min(field.x1, field.x2);
        const w = Math.abs(field.x2 - field.x1);
        const yMin = Math.min(field.y1, field.y2);
        const yMax = Math.max(field.y1, field.y2);
        const h = yMax - yMin;
        const yInverted = field.y1 > field.y2 || (field.y1 === field.y2 && invertYAxis);

        if (ev.key === "ArrowLeft") {
          const nextX1 = Math.max(0, xMin - stepTenths);
          return { ...field, x1: nextX1, x2: nextX1 + w };
        }
        if (ev.key === "ArrowRight") {
          const nextX1 = Math.min(maxX - w, xMin + stepTenths);
          return { ...field, x1: nextX1, x2: nextX1 + w };
        }
        if (ev.key === "ArrowUp") {
          const nextYMin = Math.max(0, Math.min(maxY - h, yMin - stepTenths * ySign));
          const nextYMax = nextYMin + h;
          return {
            ...field,
            y1: yInverted ? nextYMax : nextYMin,
            y2: yInverted ? nextYMin : nextYMax,
          };
        }
        const nextYMin = Math.max(0, Math.min(maxY - h, yMin + stepTenths * ySign));
        const nextYMax = nextYMin + h;
        return {
          ...field,
          y1: yInverted ? nextYMax : nextYMin,
          y2: yInverted ? nextYMin : nextYMax,
        };
      }),
    }));
  };

  const hTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let mm = 0; mm <= widthMm; mm += 5) {
      ticks.push(mm);
    }
    return ticks;
  }, [widthMm]);

  const vTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let mm = 0; mm <= heightMm; mm += 5) {
      ticks.push(mm);
    }
    return ticks;
  }, [heightMm]);

  const hasCustomFont =
    selectedField !== null && !ABML_FONTS.some((f) => f.code === selectedField.font);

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
            XTi / XTRA (XML .awx / LFMT)
          </Button>
        </div>
        <Badge variant="default">
          {editorFamily === "avery_berkel_xti"
            ? "XTi: Etiquetas XML .awx (TCP 3002)"
            : "XS: Etiquetas binarias (TCP 3001)"}
        </Badge>
      </div>

      {editorFamily === "avery_berkel_xti" ? (
        <XtiLabelFormatPanel scales={scales} plus={plus} onStatus={onStatus} />
      ) : (
        <>
          {/* Top Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t("labels.scaleSelector")}
                value={selectedScaleId}
                onChange={(ev) => {
                  const val = ev.target.value;
                  setSelectedScaleId(val);
                  setUserChoseManual(val === MANUAL_SCALE_ID);
                }}
                className="rounded border border-border bg-background px-2 py-1 text-sm"
              >
                {xsScales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.ip_address})
                  </option>
                ))}
                <option value={MANUAL_SCALE_ID}>{t("labels.manualIpOption")}</option>
              </select>

              {selectedScaleId === MANUAL_SCALE_ID && (
                <input
                  type="text"
                  value={manualHost}
                  onChange={(ev) => setManualHost(ev.target.value)}
                  placeholder="192.168.x.x"
                  className="w-36 rounded border border-border bg-background px-2 py-1"
                />
              )}

              <Button
                size="sm"
                variant="secondary"
                disabled={isLoadingFormats}
                onClick={() => void fetchScaleFormats(true)}
              >
                {isLoadingFormats ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                {isLoadingFormats ? t("labels.readingFromScale") : t("labels.readFromScale")}
              </Button>

              <div className="h-5 w-px bg-border" />

              <label className="flex items-center gap-1">
                <span className="text-xs text-muted-foreground">PFID</span>
                <input
                  type="number"
                  min={0}
                  max={99}
                  value={label.pfid}
                  onChange={(ev) =>
                    updateLabel((prev) => ({
                      ...prev,
                      pfid: Math.max(0, Math.min(99, Number.parseInt(ev.target.value, 10) || 0)),
                    }))
                  }
                  className="w-16 rounded border border-border bg-background px-2 py-1"
                />
              </label>
              <Button size="sm" variant="outline" onClick={() => void handleLoadSinglePfid()}>
                <Upload className="h-3.5 w-3.5" /> {t("labels.loadPfid")}
              </Button>
              <Button size="sm" variant="outline" onClick={handleNewBlankFormat}>
                <FilePlus2 className="h-3.5 w-3.5" /> {t("labels.newFormat")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleDuplicateFormat}
                title={t("labels.duplicateFormatTitle")}
              >
                <Copy className="h-3.5 w-3.5" /> {t("labels.duplicateFormat")}
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="icon"
                variant="outline"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                title={t("labels.toolbar.undo")}
              >
                <Undo2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon"
                variant="outline"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                title={t("labels.toolbar.redo")}
              >
                <Redo2 className="h-3.5 w-3.5" />
              </Button>
              <div className="h-5 w-px bg-border" />
              <Button
                size="icon"
                variant="outline"
                onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.2).toFixed(1))))}
                title={t("labels.toolbar.zoomOut")}
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <button
                type="button"
                onClick={() => setZoom(1.0)}
                title={t("labels.toolbar.zoomReset")}
                className="w-11 cursor-pointer rounded px-1 py-0.5 text-center font-mono text-xs tabular-nums hover:bg-muted"
              >
                {Math.round(zoom * 100)}%
              </button>
              <Button
                size="icon"
                variant="outline"
                onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.2).toFixed(1))))}
                title={t("labels.toolbar.zoomIn")}
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon"
                variant="outline"
                onClick={handleZoomFit}
                title={t("labels.toolbar.zoomFit")}
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon"
                variant={showGrid ? "secondary" : "outline"}
                onClick={() => setShowGrid((g) => !g)}
                title={t("labels.toolbar.toggleGrid")}
              >
                <Grid3X3 className="h-3.5 w-3.5" />
              </Button>
              <select
                aria-label={t("labels.toolbar.profileAria")}
                value={profileId}
                onChange={(ev) => {
                  const nextId = ev.target.value as ScaleCapabilityId;
                  if (nextId === profileId) {
                    return;
                  }
                  if (label.fields.length > 0) {
                    setPendingConversion(
                      convertLabelFormatProfile(label, profileId, nextId, heightMm),
                    );
                  } else {
                    setProfileId(nextId);
                    setSelectedCategory("all");
                  }
                }}
                title={t("labels.toolbar.profileTitle")}
                className="rounded border border-border bg-background px-2 py-1 text-xs font-medium"
              >
                <option value="avery_berkel_xs">{t("labels.toolbar.profileXs")}</option>
                <option value="avery_berkel_xti">{t("labels.toolbar.profileXti")}</option>
              </select>
              <Button
                size="sm"
                variant="outline"
                onClick={handleOpenConvertModal}
                title={t("labels.toolbar.convertTitle")}
              >
                <ArrowRightLeft className="h-3.5 w-3.5" /> {t("labels.toolbar.convert")}
              </Button>

              <Button
                size="sm"
                variant={showDeadspace ? "secondary" : "outline"}
                onClick={() => setShowDeadspace((d) => !d)}
                title={t("labels.toolbar.marginsTitle", {
                  profile: activeProfile.shortName,
                  width: activeProfile.printer.printheadWidthMm,
                })}
              >
                <ShieldAlert className="h-3.5 w-3.5" />{" "}
                {t("labels.toolbar.margins", { profile: activeProfile.shortName })}
              </Button>
              <input
                ref={tracingInputRef}
                type="file"
                accept="image/*"
                onChange={handleTracingImageUpload}
                className="hidden"
              />
              <Button
                size="sm"
                variant={tracingImageUrl ? "secondary" : "outline"}
                onClick={() => tracingInputRef.current?.click()}
                title={t("labels.toolbar.tracingTitle")}
              >
                <ImagePlus className="h-3.5 w-3.5" /> {t("labels.toolbar.tracing")}
              </Button>
              {tracingImageUrl && (
                <div className="flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 text-[11px]">
                  <input
                    type="range"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    value={tracingOpacity}
                    onChange={(ev) => setTracingOpacity(Number(ev.target.value))}
                    title={t("labels.toolbar.tracingOpacityTitle")}
                    className="w-14 accent-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setTracingImageUrl(null)}
                    title={t("labels.toolbar.tracingRemoveTitle")}
                    className="cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
              <select
                value={snapMm}
                onChange={(ev) => setSnapMm(Number(ev.target.value))}
                title={t("labels.toolbar.snapTitle")}
                className="rounded border border-border bg-background px-1.5 py-1 text-xs"
              >
                <option value={0}>{t("labels.toolbar.snapFree")}</option>
                <option value={0.5}>{t("labels.toolbar.snap05")}</option>
                <option value={1}>{t("labels.toolbar.snap1")}</option>
              </select>
              <label
                className="flex cursor-pointer items-center gap-1 rounded border border-border bg-background px-2 py-1 text-xs"
                title={t("labels.toolbar.originYTitle")}
              >
                <input
                  type="checkbox"
                  checked={invertYAxis}
                  onChange={(ev) => setInvertYAxis(ev.target.checked)}
                  className="h-3 w-3 accent-primary"
                />
                <span>{t("labels.toolbar.originY")}</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isDirty && <Badge variant="warning">{t("labels.unsavedChanges")}</Badge>}
              <Badge variant={validation.valid ? "success" : "danger"}>
                <CheckCircle2 className="mr-1 h-3 w-3" />
                {validation.byteSize} B • {label.fields.length}/{LABEL_MAX_SLOTS}
              </Badge>
              <input
                ref={jsonImportInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(ev) => void handleImportJson(ev)}
                className="hidden"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => jsonImportInputRef.current?.click()}
                title={t("labels.toolbar.importJsonTitle")}
              >
                <FileUp className="h-3.5 w-3.5" /> {t("labels.toolbar.import")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleExportJson}
                title={t("labels.toolbar.exportJsonTitle")}
              >
                <Download className="h-3.5 w-3.5" /> JSON
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!validation.valid || isSavingLocal}
                onClick={() => void handleSaveToLocal()}
                title={t("labels.saveLocalTitle")}
              >
                {isSavingLocal ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                {isSavingLocal ? t("labels.savingLocal") : t("labels.saveLocal")}
              </Button>
              <Button
                size="sm"
                disabled={!validation.valid || isSaving}
                onClick={() => void handleSendToScale()}
              >
                {isSaving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {isSaving ? t("labels.sendingToScale") : t("labels.sendToScale")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                title={t("labels.toolbar.testPrintTitle")}
                onClick={() => void handleTestPrint()}
              >
                <Printer className="h-3.5 w-3.5" /> {t("labels.testPrint")}
              </Button>
            </div>
          </div>

          {/* Existing Formats on Scale */}
          <div className="rounded-md border border-border bg-card p-3">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Layers className="h-4 w-4 text-primary" />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("labels.scaleFormatsTitle")}
                </h3>
                <div className="inline-flex rounded-md border border-border bg-background p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setFormatSource("local")}
                    className={`cursor-pointer rounded px-2 py-0.5 transition-colors ${
                      formatSource === "local"
                        ? "bg-primary font-medium text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t("labels.sourceLocal")} ({localModels.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormatSource("scale")}
                    className={`cursor-pointer rounded px-2 py-0.5 transition-colors ${
                      formatSource === "scale"
                        ? "bg-primary font-medium text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t("labels.sourceScale")} ({scaleFormats?.length ?? 0})
                  </button>
                </div>
                {formatSource === "scale" && scaleFormats && scaleFormats.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isSavingAllLocal}
                    onClick={() => void handleSaveScaleFormatsToLocal()}
                    className="h-6 px-2 text-xs"
                  >
                    {isSavingAllLocal ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Database className="h-3 w-3" />
                    )}
                    {isSavingAllLocal
                      ? t("labels.savingAllToLocal")
                      : t("labels.saveAllToLocal")}
                  </Button>
                )}
                <span className="text-xs text-muted-foreground">
                  {t("labels.formatsCount", { count: displayedFormats.length })}
                </span>
              </div>

              <div className="relative w-full max-w-xs">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={formatSearch}
                  onChange={(ev) => setFormatSearch(ev.target.value)}
                  placeholder={t("labels.searchPlaceholder")}
                  className="w-full rounded border border-border bg-background py-1 pr-2 pl-8 text-xs"
                />
              </div>
            </div>

            {loadError && (
              <div className="mb-2.5 flex items-center gap-2 rounded border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{loadError}</span>
              </div>
            )}

            {isLoadingFormats && displayedFormats.length === 0 ? (
              <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{t("labels.readingFromScale")}</span>
              </div>
            ) : filteredFormats.length === 0 ? (
              <div className="rounded border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                <p className="font-medium">{t("labels.noFormatsFound")}</p>
                <p className="mt-0.5">{t("labels.noFormatsHint")}</p>
              </div>
            ) : (
              <div className="grid max-h-44 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:max-h-56 xl:grid-cols-5 2xl:grid-cols-6">
                {filteredFormats.map((fmt) => {
                  const isCurrent = fmt.pfid === label.pfid;
                  const fmtWidthMm = hundredthsToMm(fmt.width_hundredths_mm).toFixed(1);
                  const canDeleteLocal =
                    formatSource === "local" &&
                    Boolean(localDomainByPfid[fmt.pfid]) &&
                    Boolean(transport.deleteLabelFormat);
                  return (
                    <div
                      key={fmt.pfid}
                      className={`group relative flex flex-col items-start rounded-md border p-2 text-left transition-colors ${
                        isCurrent
                          ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                          : "border-border bg-background hover:border-primary/50 hover:bg-muted/50"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectFormatIntoEditor(fmt)}
                        className="flex w-full cursor-pointer flex-col items-start text-left"
                      >
                        <div className="flex w-full items-center justify-between gap-1">
                          <span className="font-mono text-xs font-semibold text-primary">
                            PFID {fmt.pfid}
                          </span>
                          <div className="flex items-center gap-1">
                            {isCurrent && (
                              <Badge variant="default" className="px-1.5 py-0 text-[10px]">
                                {t("labels.editingBadge")}
                              </Badge>
                            )}
                            <Badge
                              variant={fmt.active ? "success" : "default"}
                              className="px-1.5 py-0 text-[10px]"
                            >
                              {fmt.active ? t("labels.active") : t("labels.inactive")}
                            </Badge>
                          </div>
                        </div>
                        <span className="mt-1 w-full truncate text-xs font-medium text-foreground">
                          {fmt.name.trim() || t("labels.unnamedFormat", { pfid: fmt.pfid })}
                        </span>
                        <span className="mt-0.5 text-[11px] text-muted-foreground">
                          {fmtWidthMm} mm • {t("labels.fieldsCount", { count: fmt.fields.length })}
                        </span>
                      </button>
                      {canDeleteLocal && (
                        <button
                          type="button"
                          disabled={deletingPfid === fmt.pfid}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            void handleDeleteLocalFormat(fmt);
                          }}
                          title={t("labels.deleteLocalTitle")}
                          aria-label={t("labels.deleteLocalTitle")}
                          className="absolute right-1.5 bottom-1.5 cursor-pointer rounded p-1 text-muted-foreground opacity-70 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
                        >
                          {deletingPfid === fmt.pfid ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Trash2 className="h-3 w-3" />
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Live PLU Preview Selector */}
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-card px-3 py-2 text-xs">
            <span className="font-medium text-muted-foreground">{t("labels.livePreview")}</span>
            <select
              value={previewPlu?.id ?? ""}
              onChange={(ev) => setPreviewPluId(ev.target.value)}
              className="max-w-xs rounded border border-border bg-background px-2 py-1 text-xs"
            >
              {plus.length === 0 && <option value="">{t("labels.samplePlu")}</option>}
              {plus.slice(0, 100).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.key.did}:{p.key.plu} — {p.description} (${(p.price_1 / 100).toFixed(2)})
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5">
              <span className="text-muted-foreground">{t("labels.weightKg")}</span>
              <input
                type="number"
                step="0.05"
                min="0.05"
                value={sampleWeightKg}
                onChange={(ev) => setSampleWeightKg(Math.max(0.01, Number(ev.target.value) || 0.5))}
                className="w-20 rounded border border-border bg-background px-2 py-1"
              />
            </label>
            {!validation.valid && (
              <span className="flex items-center gap-1 text-destructive">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                {validation.errors.join(" • ")}
              </span>
            )}
            {validation.warnings.length > 0 && (
              <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {validation.warnings.join(" • ")}
              </span>
            )}
          </div>

          {/* Main 3-Column WYSIWYG Workspace */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[230px_minmax(0,1fr)_270px] xl:grid-cols-[260px_minmax(0,1fr)_310px] 2xl:grid-cols-[280px_minmax(0,1fr)_340px]">
            {/* Left Palette + Active Layers */}
            <div className="space-y-4 rounded-md border border-border bg-card p-3">
              <div>
                <div className="mb-2 flex items-center justify-between gap-1">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {t("labels.addField")}
                  </h3>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {filteredFieldTypes.length}/{activeProfile.fieldTypes.length}
                  </span>
                </div>
                <div className="mb-2 space-y-1.5">
                  <select
                    aria-label={t("labels.palette.categoryAria")}
                    value={selectedCategory}
                    onChange={(ev) =>
                      setSelectedCategory(ev.target.value as LabelFieldCategory | "all")
                    }
                    className="w-full rounded border border-border bg-background px-2 py-1 text-xs"
                  >
                    <option value="all">
                      {t("labels.palette.allCategories", {
                        count: activeProfile.fieldTypes.length,
                      })}
                    </option>
                    {activeProfile.categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.label}
                      </option>
                    ))}
                  </select>
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={fieldSearch}
                      onChange={(ev) => setFieldSearch(ev.target.value)}
                      placeholder={t("labels.palette.filterPlaceholder")}
                      className="w-full rounded border border-border bg-background py-1 pr-2 pl-6 text-xs"
                    />
                  </div>
                </div>
                <div className="grid max-h-64 grid-cols-2 gap-1.5 overflow-y-auto pr-1 lg:grid-cols-1 xl:max-h-[34vh]">
                  {filteredFieldTypes.map((item) => (
                    <Button
                      key={item.key ?? `${item.ft}-${item.label}`}
                      size="sm"
                      variant="outline"
                      className="justify-start text-xs"
                      onClick={() => handleAddField(item)}
                    >
                      <span className="mr-1.5 w-6 shrink-0 text-right font-mono text-[10px] text-muted-foreground">
                        {item.ft}
                      </span>
                      <span className="truncate">{item.label}</span>
                    </Button>
                  ))}
                </div>
              </div>

              <div className="border-t border-border pt-3">
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("labels.palette.layersTitle", { count: label.fields.length })}
                </h3>
                <div className="max-h-56 space-y-1 overflow-y-auto pr-1 text-xs xl:max-h-[28vh]">
                  {label.fields.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground">
                      {t("labels.palette.noFields")}
                    </p>
                  ) : (
                    label.fields.map((f) => {
                      const meta =
                        getFieldTypeMeta(f.field_type, profileId, f.dsr) ??
                        getFieldTypeMeta(f.field_type, undefined, f.dsr);
                      const active = selectedSlots.includes(f.slot);
                      const offLabel = isFieldOffLabel(f, widthMm, heightMm);
                      const inDeadspace = isFieldInDeadspace(f, widthMm, heightMm, profileId);
                      const overlapping = overlappingSlots.has(f.slot);
                      return (
                        <button
                          key={`layer-${f.slot}`}
                          type="button"
                          onClick={(ev) => {
                            if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
                              toggleSlotSelection(f.slot);
                            } else {
                              setSelectedSlot(f.slot);
                            }
                          }}
                          className={`flex w-full cursor-pointer items-center justify-between gap-1 rounded border px-2 py-1 text-left ${
                            active
                              ? "border-primary bg-primary/10 font-medium text-primary"
                              : "border-border bg-background hover:bg-muted/50"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-1 truncate">
                            {offLabel && (
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-destructive"
                                title={t("labels.palette.offLabel")}
                              />
                            )}
                            {!offLabel && (inDeadspace || overlapping) && (
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                                title={
                                  overlapping
                                    ? t("labels.palette.overlapping")
                                    : t("labels.palette.inDeadspace")
                                }
                              />
                            )}
                            <span className="truncate">
                              #{f.slot} {meta?.label ?? `FT ${f.field_type}`}
                            </span>
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                            {tenthsToMm(f.x1).toFixed(0)},{tenthsToMm(f.y1).toFixed(0)}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Center Canvas with Alignment Bar, mm Rulers & Status Bar */}
            <div
              ref={canvasContainerRef}
              role="application"
              aria-label={t("labels.canvas.aria")}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: Interactive canvas handles keyboard shortcuts and arrow-key positioning
              tabIndex={0}
              onKeyDown={onCanvasKeyDown}
              className="flex min-w-0 flex-col items-center justify-between gap-3 overflow-auto rounded-md border border-border bg-muted/40 p-4 outline-none focus:ring-1 focus:ring-primary/30"
            >
              {/* CAD Alignment, Sizing, Distribution & Clipboard Bar */}
              <div className="flex w-full flex-wrap items-center justify-between gap-1.5 rounded border border-border bg-card/90 px-2 py-1 text-[11px]">
                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length === 0}
                    onClick={handleCutSelected}
                    title={t("labels.canvas.cut")}
                  >
                    <Scissors className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length === 0}
                    onClick={handleCopySelected}
                    title={t("labels.canvas.copy")}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={clipboardFields.length === 0}
                    onClick={handlePasteFields}
                    title={t("labels.canvas.paste")}
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                  </Button>

                  <div className="mx-0.5 h-4 w-px bg-border" />

                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length < 2}
                    onClick={() => handleAlign("left")}
                    title={t("labels.canvas.alignLeft")}
                  >
                    <AlignStartVertical className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length < 2}
                    onClick={() => handleAlign("center-h")}
                    title={t("labels.canvas.alignCenterH")}
                  >
                    <AlignCenterVertical className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length < 2}
                    onClick={() => handleAlign("right")}
                    title={t("labels.canvas.alignRight")}
                  >
                    <AlignEndVertical className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length < 2}
                    onClick={() => handleAlign("top")}
                    title={t("labels.canvas.alignTop")}
                  >
                    <AlignStartHorizontal className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length < 2}
                    onClick={() => handleAlign("center-v")}
                    title={t("labels.canvas.alignCenterV")}
                  >
                    <AlignCenterHorizontal className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length < 2}
                    onClick={() => handleAlign("bottom")}
                    title={t("labels.canvas.alignBottom")}
                  >
                    <AlignEndHorizontal className="h-3.5 w-3.5" />
                  </Button>

                  <div className="mx-0.5 h-4 w-px bg-border" />

                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length < 2}
                    onClick={() => handleMatchSize("width")}
                    title={t("labels.canvas.matchWidth")}
                  >
                    <MoveHorizontal className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length < 2}
                    onClick={() => handleMatchSize("height")}
                    title={t("labels.canvas.matchHeight")}
                  >
                    <MoveVertical className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length < 3}
                    onClick={() => handleDistribute("horizontal")}
                    title={t("labels.canvas.distributeH")}
                  >
                    <AlignHorizontalSpaceAround className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-6 w-6"
                    disabled={selectedSlots.length < 3}
                    onClick={() => handleDistribute("vertical")}
                    title={t("labels.canvas.distributeV")}
                  >
                    <AlignVerticalSpaceAround className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <span className="text-[10px] text-muted-foreground">
                  {t("labels.canvas.shortcutsHint")}
                </span>
              </div>

              <div className="inline-block select-none">
                {/* Top Horizontal Ruler (mm) */}
                <div
                  className="ml-7 flex items-end"
                  style={{ width: widthMm * pxPerMm, height: 22 }}
                >
                  <div className="relative h-full w-full border-b border-border text-[9px] text-muted-foreground">
                    {hTicks.map((mm) => (
                      <div
                        key={mm}
                        className="absolute bottom-0 border-l border-border"
                        style={{
                          left: mm * pxPerMm,
                          height: mm % 10 === 0 ? 12 : 6,
                        }}
                      >
                        {mm % 10 === 0 && <span className="ml-0.5">{mm}</span>}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex">
                  {/* Left Vertical Ruler (mm) */}
                  <div
                    className="relative w-7 border-r border-border text-[9px] text-muted-foreground"
                    style={{ height: heightMm * pxPerMm }}
                  >
                    {vTicks.map((mm) => (
                      <div
                        key={mm}
                        className="absolute right-0 border-t border-border"
                        style={{
                          top: (invertYAxis ? heightMm - mm : mm) * pxPerMm,
                          width: mm % 10 === 0 ? 12 : 6,
                        }}
                      >
                        {mm % 10 === 0 && (
                          <span className="absolute -left-5 -top-1.5 text-[9px]">{mm}</span>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Label Paper Surface */}
                  <div
                    className="relative overflow-hidden rounded-xs border border-slate-400 bg-white text-slate-900 shadow-md"
                    style={{
                      width: widthMm * pxPerMm,
                      height: heightMm * pxPerMm,
                      backgroundImage: showGrid
                        ? "linear-gradient(to right, rgba(148,163,184,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.18) 1px, transparent 1px)"
                        : undefined,
                      backgroundSize: showGrid ? `${5 * pxPerMm}px ${5 * pxPerMm}px` : undefined,
                    }}
                    onPointerMove={onCanvasPointerMove}
                    onPointerUp={stopDrag}
                    onPointerCancel={stopDrag}
                    onPointerLeave={() => setCursorMm(null)}
                    onPointerDown={() => setSelectedSlot(null)}
                  >
                    {/* Pre-printed label tracing image */}
                    {tracingImageUrl && (
                      <img
                        src={tracingImageUrl}
                        alt={t("labels.canvas.tracingAlt")}
                        className="pointer-events-none absolute inset-0 h-full w-full object-fill select-none"
                        style={{ opacity: tracingOpacity }}
                      />
                    )}

                    {/* XS printer non-printable deadspace overlay (56 mm printhead + 2 mm PSNPA) */}
                    {showDeadspace && (
                      <div className="pointer-events-none absolute inset-0 z-0">
                        {printableArea.leftMm > 0 && (
                          <div
                            className="absolute top-0 bottom-0 left-0 bg-rose-500/10"
                            style={{ width: printableArea.leftMm * pxPerMm }}
                          />
                        )}
                        {widthMm - printableArea.rightMm > 0 && (
                          <div
                            className="absolute top-0 right-0 bottom-0 bg-rose-500/10"
                            style={{ width: (widthMm - printableArea.rightMm) * pxPerMm }}
                          />
                        )}
                        {printableArea.bottomMm > 0 && (
                          <div
                            className={`absolute right-0 left-0 bg-rose-500/10 ${
                              invertYAxis ? "bottom-0" : "top-0"
                            }`}
                            style={{ height: printableArea.bottomMm * pxPerMm }}
                          />
                        )}
                        <div
                          className="absolute border border-dashed border-rose-400/50"
                          style={{
                            left: printableArea.leftMm * pxPerMm,
                            width: printableArea.printableWidthMm * pxPerMm,
                            top:
                              (invertYAxis
                                ? heightMm - printableArea.topMm
                                : printableArea.bottomMm) * pxPerMm,
                            height: printableArea.printableHeightMm * pxPerMm,
                          }}
                        />
                      </div>
                    )}

                    {label.fields.map((field) => {
                      const rect = fieldToScreenRectMm(field, heightMm, invertYAxis);
                      const left = rect.leftMm * pxPerMm;
                      const top = rect.topMm * pxPerMm;
                      const w = Math.max(8, rect.widthMm * pxPerMm);
                      const h = Math.max(4, rect.heightMm * pxPerMm);
                      const fontSpec = getAbmlFontSpec(field.font);
                      const scaledFontPx = Math.max(7, fontSpec.heightMm * pxPerMm);
                      const alignment = fieldStyleAlignment(field.style);
                      const isMultiline =
                        field.field_type === 1 ||
                        field.field_type === 2 ||
                        field.field_type === 3 ||
                        field.field_type === 11 ||
                        field.field_type === 12 ||
                        field.field_type === 13 ||
                        field.field_type === 14 ||
                        field.field_type === 15 ||
                        field.field_type === 73 ||
                        field.field_type === 74 ||
                        field.field_type === 142 ||
                        field.field_type === 143;
                      const isLine = field.field_type === 26 || field.field_type === 57;
                      const isBox = field.field_type === 27 || field.field_type === 58;
                      const isSelected = selectedSlots.includes(field.slot);
                      const isPrimarySelected = field.slot === selectedSlot;
                      const offLabel = isFieldOffLabel(field, widthMm, heightMm);
                      const inDeadspace =
                        showDeadspace && isFieldInDeadspace(field, widthMm, heightMm, profileId);
                      const overlapping = overlappingSlots.has(field.slot);
                      const fieldWarningTitle = offLabel
                        ? t("labels.canvas.warnOffLabel")
                        : overlapping
                          ? t("labels.canvas.warnOverlapping")
                          : inDeadspace
                            ? t("labels.canvas.warnDeadspace")
                            : undefined;
                      const text = resolveFieldPreviewText(
                        field,
                        previewPlu,
                        sampleWeightKg,
                        storedTexts,
                        barcodeFormats,
                      );

                      const barcodeFmt =
                        field.field_type === 10
                          ? barcodeFormats.find(
                              (b) => b.bid === (field.dsr || previewPlu?.barcode_format_id || 1),
                            )
                          : null;
                      const barcodeDef =
                        field.field_type === 10 ? parseBarcodeDefinition(barcodeFmt) : null;
                      const barcodeSvg =
                        field.field_type === 10 && barcodeDef
                          ? encodeBarcodeToBars(
                              resolveBarcodeTemplate(barcodeDef, previewPlu, sampleWeightKg).code,
                              barcodeDef.bt,
                            )
                          : null;

                      const justifyClass =
                        alignment === "center"
                          ? "justify-center text-center"
                          : alignment === "right"
                            ? "justify-end text-right"
                            : "justify-start text-left";

                      const ringClass = isSelected
                        ? isPrimarySelected
                          ? "z-20 ring-2 ring-primary ring-offset-1"
                          : "z-20 ring-2 ring-primary/65"
                        : offLabel
                          ? "z-10 ring-2 ring-destructive"
                          : overlapping || inDeadspace
                            ? "z-10 ring-1 ring-amber-500/80 hover:ring-amber-500"
                            : "z-10 hover:ring-1 hover:ring-slate-400";

                      return (
                        <div
                          key={field.slot}
                          title={fieldWarningTitle}
                          onPointerDown={(ev) => {
                            ev.stopPropagation();
                            let activeSlots: number[];
                            if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
                              activeSlots = selectedSlots.includes(field.slot)
                                ? selectedSlots.filter((s) => s !== field.slot)
                                : [...selectedSlots, field.slot];
                              setSelectedSlots(activeSlots);
                              if (!activeSlots.includes(field.slot)) {
                                return;
                              }
                            } else if (
                              selectedSlots.includes(field.slot) &&
                              selectedSlots.length > 1
                            ) {
                              activeSlots = selectedSlots;
                            } else {
                              activeSlots = [field.slot];
                              setSelectedSlots(activeSlots);
                            }

                            const activeSet = new Set(activeSlots);
                            const origFields: DragOrigField[] = label.fields
                              .filter((f) => activeSet.has(f.slot))
                              .map((f) => ({
                                slot: f.slot,
                                x1: f.x1,
                                y1: f.y1,
                                x2: f.x2,
                                y2: f.y2,
                              }));

                            setUndoStack((stack) => [...stack.slice(-29), cloneFormatModel(label)]);
                            setRedoStack([]);
                            ev.currentTarget.parentElement?.setPointerCapture(ev.pointerId);
                            dragRef.current = {
                              mode: "move",
                              startClientX: ev.clientX,
                              startClientY: ev.clientY,
                              origFields,
                            };
                          }}
                          className={`absolute cursor-move ${isPrimarySelected && selectedSlots.length === 1 ? "overflow-visible" : "overflow-hidden"} ${ringClass} ${
                            isBox ? "border-2 border-slate-900" : ""
                          } ${isLine ? "bg-slate-900" : ""}`}
                          style={{
                            left,
                            top,
                            width: w,
                            height: h,
                            transform: `rotate(${rotationDegrees(field.orientation)}deg)`,
                            transformOrigin: "center center",
                          }}
                        >
                          {field.field_type === 10 && barcodeSvg ? (
                            <div className="flex h-full w-full flex-col items-center justify-between overflow-hidden px-0.5 py-0.5">
                              <svg
                                role="img"
                                aria-label={t("labels.canvas.barcodePreviewAria")}
                                viewBox={`0 0 ${barcodeSvg.totalModules} 30`}
                                className="h-3/4 w-full"
                                preserveAspectRatio="none"
                              >
                                {barcodeSvg.bars.map((bar) => (
                                  <rect
                                    key={bar.x}
                                    x={bar.x}
                                    y={0}
                                    width={bar.width}
                                    height={30}
                                    fill="#0f172a"
                                  />
                                ))}
                              </svg>
                              <span
                                className="font-mono leading-none tracking-tight"
                                style={{ fontSize: Math.max(7, Math.min(11, h * 0.22)) }}
                              >
                                {text}
                              </span>
                            </div>
                          ) : isLine || isBox ? null : (
                            <div
                              className={`flex h-full w-full overflow-hidden px-0.5 leading-[1.08] ${justifyClass} ${
                                isMultiline
                                  ? "items-start whitespace-pre-wrap break-words"
                                  : "items-end whitespace-nowrap"
                              }`}
                              style={{
                                fontSize: scaledFontPx,
                                fontWeight: fontSpec.bold ? 700 : 400,
                                fontFamily:
                                  "'Arial Narrow', 'Liberation Sans Narrow', Arial, Helvetica, sans-serif",
                              }}
                            >
                              {text}
                            </div>
                          )}

                          {isPrimarySelected &&
                            selectedSlots.length === 1 &&
                            RESIZE_HANDLES.map(({ handle, className }) => (
                              <div
                                key={handle}
                                onPointerDown={(ev) => {
                                  ev.stopPropagation();
                                  setUndoStack((stack) => [
                                    ...stack.slice(-29),
                                    cloneFormatModel(label),
                                  ]);
                                  setRedoStack([]);
                                  ev.currentTarget.parentElement?.parentElement?.setPointerCapture(
                                    ev.pointerId,
                                  );
                                  dragRef.current = {
                                    mode: handle,
                                    startClientX: ev.clientX,
                                    startClientY: ev.clientY,
                                    origFields: [
                                      {
                                        slot: field.slot,
                                        x1: field.x1,
                                        y1: field.y1,
                                        x2: field.x2,
                                        y2: field.y2,
                                      },
                                    ],
                                  };
                                }}
                                className={`absolute h-2 w-2 rounded-[1px] border border-white bg-primary shadow-xs ${className}`}
                              />
                            ))}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Live Status Bar */}
              <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded border border-border bg-card/90 px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    {t("labels.canvas.statusLabel", {
                      w: widthMm.toFixed(1),
                      h: heightMm.toFixed(1),
                    })}
                  </span>
                  <span>
                    {t("labels.canvas.statusCursor", {
                      pos: cursorMm ? `${cursorMm.x.toFixed(1)}, ${cursorMm.y.toFixed(1)} mm` : "—",
                    })}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    {selectedSlots.length === 0
                      ? t("labels.canvas.statusNoSelection")
                      : selectedSlots.length === 1
                        ? `#${selectedSlot} ${selectedFieldMeta?.label ?? ""}`
                        : t("labels.canvas.statusMultiSelected", { count: selectedSlots.length })}
                  </span>
                  <span>{t("labels.canvas.statusZoom", { pct: Math.round(zoom * 100) })}</span>
                </div>
              </div>
            </div>

            {/* Right Property Inspector */}
            <div className="space-y-4 rounded-md border border-border bg-card p-3 text-xs">
              <div className="space-y-2 border-b border-border pb-3">
                <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("labels.labelFormatSection")}
                </h3>
                <label className="flex flex-col gap-1">
                  <span>{t("labels.formatName")}</span>
                  <input
                    type="text"
                    maxLength={27}
                    value={label.name}
                    onChange={(ev) => updateLabel((prev) => ({ ...prev, name: ev.target.value }))}
                    className="rounded border border-border bg-background px-2 py-1"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span>{t("labels.inspector.stationery")}</span>
                  <select
                    value={
                      STATIONERY_PRESETS.find(
                        (p) =>
                          Math.abs(p.widthMm - widthMm) < 0.1 &&
                          Math.abs(p.heightMm - heightMm) < 0.1,
                      )?.id ?? ""
                    }
                    onChange={(ev) => {
                      const preset = STATIONERY_PRESETS.find((p) => p.id === ev.target.value);
                      if (!preset) {
                        return;
                      }
                      updateLabel((prev) => ({
                        ...prev,
                        width_hundredths_mm: mmToHundredths(preset.widthMm),
                        height_tenths_mm: mmToTenths(preset.heightMm),
                      }));
                      setHeightMm(preset.heightMm);
                    }}
                    className="rounded border border-border bg-background px-2 py-1"
                  >
                    <option value="">
                      {t("labels.inspector.stationeryCustom", {
                        w: widthMm.toFixed(0),
                        h: heightMm.toFixed(0),
                      })}
                    </option>
                    {STATIONERY_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1">
                    <span>{t("labels.widthMm")}</span>
                    <input
                      type="number"
                      min={activeProfile.printer.minWidthMm}
                      max={activeProfile.printer.maxWidthMm}
                      value={widthMm}
                      onChange={(ev) =>
                        updateLabel((prev) => ({
                          ...prev,
                          width_hundredths_mm: mmToHundredths(Number(ev.target.value) || 59),
                        }))
                      }
                      className="rounded border border-border bg-background px-2 py-1"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span>{t("labels.heightMm")}</span>
                    <input
                      type="number"
                      min={activeProfile.printer.minHeightMm}
                      max={activeProfile.printer.maxHeightMm}
                      value={heightMm}
                      onChange={(ev) =>
                        setHeightMm(
                          Math.max(
                            activeProfile.printer.minHeightMm,
                            Math.min(
                              activeProfile.printer.maxHeightMm,
                              Number(ev.target.value) || 40,
                            ),
                          ),
                        )
                      }
                      className="rounded border border-border bg-background px-2 py-1"
                    />
                  </label>
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span>{t("labels.orientation")}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      updateLabel((prev) => {
                        const allowed = activeProfile.allowedOrientations;
                        const idx = allowed.indexOf(prev.orientation);
                        const nextOrientation = allowed[(idx + 1) % allowed.length] ?? 0;
                        return { ...prev, orientation: nextOrientation };
                      })
                    }
                  >
                    <RotateCw className="h-3 w-3" /> {rotationDegrees(label.orientation)}°
                  </Button>
                </div>
              </div>

              {selectedField ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-1">
                    <div className="min-w-0">
                      <h3 className="truncate font-semibold uppercase tracking-wide text-muted-foreground">
                        Slot #{selectedField.slot}
                      </h3>
                      <p className="truncate text-[11px] text-foreground">
                        {selectedFieldTypeLabel}
                      </p>
                    </div>
                    <div className="flex items-center gap-0.5">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        title={t("labels.inspector.bringToFront")}
                        onClick={() => handleReorderLayer(selectedField.slot, "front")}
                      >
                        <ArrowUpToLine className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        title={t("labels.inspector.sendToBack")}
                        onClick={() => handleReorderLayer(selectedField.slot, "back")}
                      >
                        <ArrowDownToLine className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        title={t("labels.inspector.duplicateField")}
                        onClick={() => handleDuplicateField(selectedField)}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        title={t("labels.inspector.deleteField")}
                        onClick={() => handleDeleteField(selectedField.slot)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-destructive" />
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-1">
                      <span>X1 (mm)</span>
                      <input
                        type="number"
                        step="0.5"
                        value={tenthsToMm(selectedField.x1)}
                        onChange={(ev) =>
                          updateField(selectedField.slot, {
                            x1: mmToTenths(Number(ev.target.value)),
                          })
                        }
                        className="rounded border border-border bg-background px-2 py-1"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span>Y1 (mm)</span>
                      <input
                        type="number"
                        step="0.5"
                        value={tenthsToMm(selectedField.y1)}
                        onChange={(ev) =>
                          updateField(selectedField.slot, {
                            y1: mmToTenths(Number(ev.target.value)),
                          })
                        }
                        className="rounded border border-border bg-background px-2 py-1"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span>X2 (mm)</span>
                      <input
                        type="number"
                        step="0.5"
                        value={tenthsToMm(selectedField.x2)}
                        onChange={(ev) =>
                          updateField(selectedField.slot, {
                            x2: mmToTenths(Number(ev.target.value)),
                          })
                        }
                        className="rounded border border-border bg-background px-2 py-1"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span>Y2 (mm)</span>
                      <input
                        type="number"
                        step="0.5"
                        value={tenthsToMm(selectedField.y2)}
                        onChange={(ev) =>
                          updateField(selectedField.slot, {
                            y2: mmToTenths(Number(ev.target.value)),
                          })
                        }
                        className="rounded border border-border bg-background px-2 py-1"
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-1">
                    <span>{t("labels.inspector.abmlFont")}</span>
                    <select
                      value={selectedField.font}
                      onChange={(ev) => updateField(selectedField.slot, { font: ev.target.value })}
                      className="rounded border border-border bg-background px-2 py-1"
                    >
                      {hasCustomFont && (
                        <option value={selectedField.font}>
                          {t("labels.inspector.customFont", { font: selectedField.font })}
                        </option>
                      )}
                      {ABML_FONTS.map((f) => (
                        <option key={f.code} value={f.code}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span>{t("labels.inspector.alignment")}</span>
                    <select
                      value={selectedField.style}
                      onChange={(ev) =>
                        updateField(selectedField.slot, { style: Number(ev.target.value) })
                      }
                      className="rounded border border-border bg-background px-2 py-1"
                    >
                      <option value={48}>{t("labels.inspector.alignLeftOpt")}</option>
                      <option value={49}>{t("labels.inspector.alignCenterOpt")}</option>
                      <option value={50}>{t("labels.inspector.alignRightOpt")}</option>
                      <option value={51}>{t("labels.inspector.alignJustifyOpt")}</option>
                    </select>
                  </label>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span>{t("labels.inspector.fieldRotation")}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          updateField(selectedField.slot, {
                            orientation: (selectedField.orientation + 1) % 4,
                          })
                        }
                      >
                        <RotateCw className="h-3 w-3" />{" "}
                        {rotationDegrees(selectedField.orientation)}°
                      </Button>
                    </div>

                    {selectedFieldMeta?.dsrTable === "bcode" ? (
                      <label className="flex flex-col gap-1">
                        <span>{t("labels.inspector.barcodeFormatLabel")}</span>
                        <select
                          value={selectedField.dsr}
                          onChange={(ev) =>
                            updateField(selectedField.slot, {
                              dsr: Math.max(
                                0,
                                Math.min(32, Number.parseInt(ev.target.value, 10) || 0),
                              ),
                            })
                          }
                          className="rounded border border-border bg-background px-2 py-1"
                        >
                          <option value={0}>{t("labels.inspector.barcodeDefault")}</option>
                          {selectedField.dsr > 0 &&
                            !barcodeFormats.some((b) => b.bid === selectedField.dsr) && (
                              <option value={selectedField.dsr}>
                                {t("labels.inspector.barcodeOnScale", { bid: selectedField.dsr })}
                              </option>
                            )}
                          {barcodeFormats.map((b) => (
                            <option key={b.id} value={b.bid}>
                              BID #{b.bid} —{" "}
                              {b.name || t("labels.inspector.barcodeFallback", { bid: b.bid })}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : selectedFieldMeta?.dsrTable === "msg" ? (
                      <label className="flex flex-col gap-1">
                        <span>{t("labels.inspector.storedTextLabel")}</span>
                        <select
                          value={selectedField.dsr}
                          onChange={(ev) =>
                            updateField(selectedField.slot, {
                              dsr: Math.max(
                                0,
                                Math.min(99, Number.parseInt(ev.target.value, 10) || 0),
                              ),
                            })
                          }
                          className="rounded border border-border bg-background px-2 py-1"
                        >
                          <option value={0}>{t("labels.inspector.storedTextDefault")}</option>
                          {selectedField.dsr > 0 &&
                            !storedTexts.some((st) => st.text_id === selectedField.dsr) && (
                              <option value={selectedField.dsr}>
                                {t("labels.inspector.storedTextOnScale", { id: selectedField.dsr })}
                              </option>
                            )}
                          {storedTexts.map((st) => (
                            <option key={st.id} value={st.text_id}>
                              #{st.text_id} — {st.content.slice(0, 40)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : selectedFieldMeta?.dsrTable === "media" ? (
                      <label className="flex flex-col gap-1">
                        <span>{t("labels.inspector.logoIdLabel")}</span>
                        <input
                          type="number"
                          min={0}
                          max={255}
                          value={selectedField.dsr}
                          onChange={(ev) =>
                            updateField(selectedField.slot, {
                              dsr: Math.max(
                                0,
                                Math.min(255, Number.parseInt(ev.target.value, 10) || 0),
                              ),
                            })
                          }
                          className="rounded border border-border bg-background px-2 py-1"
                        />
                      </label>
                    ) : selectedFieldMeta?.dsrTable === "nutr" ? (
                      <label className="flex flex-col gap-1">
                        <span>{t("labels.inspector.nutritionIdLabel")}</span>
                        <input
                          type="number"
                          min={0}
                          max={99}
                          value={selectedField.dsr}
                          onChange={(ev) =>
                            updateField(selectedField.slot, {
                              dsr: Math.max(
                                0,
                                Math.min(99, Number.parseInt(ev.target.value, 10) || 0),
                              ),
                            })
                          }
                          className="rounded border border-border bg-background px-2 py-1"
                        />
                      </label>
                    ) : (
                      <label className="flex flex-col gap-1 text-muted-foreground">
                        <span>{t("labels.inspector.dsrOptionalLabel")}</span>
                        <input
                          type="number"
                          min={0}
                          max={99}
                          value={selectedField.dsr}
                          onChange={(ev) =>
                            updateField(selectedField.slot, {
                              dsr: Math.max(
                                0,
                                Math.min(99, Number.parseInt(ev.target.value, 10) || 0),
                              ),
                            })
                          }
                          className="rounded border border-border bg-background px-2 py-1 text-foreground"
                        />
                      </label>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-muted-foreground">{t("labels.clickFieldHint")}</p>
              )}
            </div>
          </div>

          {/* Convert Design Compatibility Report Modal */}
          {pendingConversion && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
              <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-lg border border-border bg-card shadow-xl">
                <div className="flex items-center justify-between border-b border-border px-4 py-3">
                  <div>
                    <h3 className="text-sm font-semibold">
                      {t("labels.convertModal.title", {
                        from: SCALE_CAPABILITY_PROFILES[pendingConversion.report.fromProfile]
                          .shortName,
                        to: SCALE_CAPABILITY_PROFILES[pendingConversion.report.toProfile].shortName,
                      })}
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      {t("labels.convertModal.subtitle")}
                    </p>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => setPendingConversion(null)}
                    title={t("common.close")}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/30 px-4 py-2 text-xs">
                  <Badge variant="success">
                    {t("labels.convertModal.preserved", {
                      count: pendingConversion.report.preservedCount,
                    })}
                  </Badge>
                  <Badge variant="default">
                    {t("labels.convertModal.mapped", {
                      count: pendingConversion.report.mappedCount,
                    })}
                  </Badge>
                  <Badge variant="warning">
                    {t("labels.convertModal.adjusted", {
                      count: pendingConversion.report.adjustedCount,
                    })}
                  </Badge>
                  <Badge variant={pendingConversion.report.droppedCount > 0 ? "danger" : "default"}>
                    {t("labels.convertModal.dropped", {
                      count: pendingConversion.report.droppedCount,
                    })}
                  </Badge>
                </div>

                <div className="flex-1 overflow-auto p-4">
                  {pendingConversion.report.entries.length === 0 ? (
                    <p className="rounded border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                      {t("labels.convertModal.fullyCompatible")}
                    </p>
                  ) : (
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-border text-left text-muted-foreground">
                          <th className="py-1.5 pr-2">{t("labels.convertModal.colElement")}</th>
                          <th className="py-1.5 pr-2">{t("labels.convertModal.colProperty")}</th>
                          <th className="py-1.5 pr-2">{t("labels.convertModal.colOriginal")}</th>
                          <th className="py-1.5">{t("labels.convertModal.colNew")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pendingConversion.report.entries.map((entry, idx) => (
                          <tr
                            key={`${entry.fieldName}-${entry.property}-${idx}`}
                            className="border-b border-border/50"
                          >
                            <td className="py-1.5 pr-2 font-medium">{entry.fieldName}</td>
                            <td className="py-1.5 pr-2 text-muted-foreground">{entry.property}</td>
                            <td className="py-1.5 pr-2">{entry.originalValue}</td>
                            <td
                              className={`py-1.5 ${
                                entry.severity === "dropped"
                                  ? "text-destructive"
                                  : entry.severity === "mapped"
                                    ? "text-primary"
                                    : "text-amber-600 dark:text-amber-400"
                              }`}
                            >
                              {entry.newValue}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-border px-4 py-3">
                  <Button size="sm" variant="outline" onClick={handleDownloadConversionReport}>
                    <Download className="h-3.5 w-3.5" /> {t("labels.convertModal.downloadReport")}
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setPendingConversion(null)}>
                      {t("common.cancel")}
                    </Button>
                    <Button size="sm" onClick={handleApplyConversion}>
                      <ArrowRightLeft className="h-3.5 w-3.5" />{" "}
                      {t("labels.convertModal.applyConversion")}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
