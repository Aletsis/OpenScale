import {
  type Branch,
  type Department,
  KEYBOARD_CAPABILITY_PROFILES,
  KEYBOARD_OPERATIONS,
  KEYBOARD_OPERATION_CATEGORIES,
  type KeyBorderStyle,
  type KeyGradientStyle,
  type KeyImageLayout,
  type KeyTextAlignment,
  type KeyboardCapabilityProfile,
  type KeyboardDesignModel,
  type KeyboardKeyModel,
  type KeyboardPageModel,
  type KeyboardValidationIssue,
  type PasteSpecialMode,
  type Plu,
  type Scale,
  addKeyboardColumn,
  addKeyboardRow,
  applyStylePreset,
  assignSubMenuToKey,
  autoFitKeyFontSize,
  canGroupKeys,
  clearKeyOperation,
  clearKeyStyle,
  computeKeyRects,
  convertKeyboardDesign,
  createKeyboardDesign,
  createSubMenuInDesign,
  deleteSubMenuFromDesign,
  getKeyboardCapabilityProfile,
  getKeyboardOperation,
  getNaturalOverlayWidthMm,
  getOverlayCanvasBounds,
  groupKeys,
  keyAlignmentFlexCss,
  keyBackgroundCss,
  keyBorderStyleCss,
  keyboardDesignFamily,
  keyboardDesignFromRecord,
  keyboardDesignToRecord,
  parseKeyboardDesignFromXml,
  pasteKeyProperties,
  removeKeyboardColumn,
  removeKeyboardRow,
  renderKeyboardPrintHtml,
  serializeKeyboardDesignToXml,
  ungroupKey,
  validateKeyboardDesign,
} from "@openscale/client";
import { Badge, Button, Dialog, useOpenScaleTransport } from "@openscale/ui";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  Bold,
  CheckCircle2,
  ClipboardPaste,
  Columns3,
  Copy,
  Download,
  DownloadCloud,
  Eraser,
  Eye,
  EyeOff,
  FilePlus2,
  FileUp,
  FolderTree,
  Grid3X3,
  Group,
  ImagePlus,
  Italic,
  Keyboard,
  Layers,
  Maximize2,
  Minus,
  Plus,
  Printer,
  Redo2,
  Rows3,
  Save,
  Scissors,
  Search,
  Send,
  Sparkles,
  Strikethrough,
  Trash2,
  Underline,
  Undo2,
  Ungroup,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type DragEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { ImportKeyboardDialog } from "./ImportKeyboardDialog.js";
import { SendKeyboardDialog } from "./SendKeyboardDialog.js";

const STORAGE_KEY = "openscale.keyboardDesigns";
const APP_SETTING_KEY = "keyboard_designs";
const MAX_HISTORY = 40;

const FONT_FAMILIES = [
  "Arial",
  "DejaVu Sans",
  "Verdana",
  "Tahoma",
  "Segoe UI",
  "Courier New",
  "Georgia",
  "Impact",
] as const;

const INPUT_CLS =
  "w-full rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/30";

interface KeyboardDesignerViewProps {
  scales: Scale[];
  branches: Branch[];
  plus: Plu[];
  departments: Department[];
  onStatus: (msg: string) => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  keyId: number;
}

interface DragPayload {
  kind: "plu" | "operation" | "department" | "submenu";
  operationId: number;
  reference1: number;
  reference2: number;
  mainText: string;
  pluNumber?: string;
}

function triggerDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function loadLocalDesigns(): KeyboardDesignModel[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as KeyboardDesignModel[]) : [];
  } catch {
    return [];
  }
}

function saveLocalDesigns(designs: KeyboardDesignModel[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(designs));
  } catch {
    // Ignore storage quota errors
  }
}

export function KeyboardDesignerView({
  scales,
  branches,
  plus,
  departments,
  onStatus,
}: KeyboardDesignerViewProps) {
  const { t, i18n } = useTranslation();
  const isEs = i18n.language.startsWith("es");
  const transport = useOpenScaleTransport();

  const [savedDesigns, setSavedDesigns] = useState<KeyboardDesignModel[]>(() => {
    const local = loadLocalDesigns();
    return local.length > 0 ? local : [createKeyboardDesign("xs_9100_58key", "XS 58 Teclas", 1)];
  });

  const [design, setDesign] = useState<KeyboardDesignModel>(
    () => savedDesigns[0] ?? createKeyboardDesign("xs_9100_58key", "XS 58 Teclas", 1),
  );
  const [activeKeyboardRef, setActiveKeyboardRef] = useState<number>(
    () => savedDesigns[0]?.keyboards[0]?.reference ?? 1,
  );
  const [isDirty, setIsDirty] = useState(false);

  // Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<KeyboardDesignModel[]>([]);
  const [redoStack, setRedoStack] = useState<KeyboardDesignModel[]>([]);

  // Selection, Clipboard & Inline Editing
  const [selectedKeyIds, setSelectedKeyIds] = useState<number[]>([]);
  const [clipboardKey, setClipboardKey] = useState<KeyboardKeyModel | null>(null);
  const [inlineEditKeyId, setInlineEditKeyId] = useState<number | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [flashingKeyId, setFlashingKeyId] = useState<number | null>(null);

  // View state
  const [zoom, setZoom] = useState(1);
  const [showGrid, setShowGrid] = useState(true);
  const [showDecorations, setShowDecorations] = useState(true);
  const [leftTab, setLeftTab] = useState<"plus" | "functions" | "tables" | "menus">("plus");
  const [rightTab, setRightTab] = useState<"key" | "keyboard">("key");
  const [pasteMenuOpen, setPasteMenuOpen] = useState(false);

  // Left dock filters
  const [pluSearch, setPluSearch] = useState("");
  const [pluDeptFilter, setPluDeptFilter] = useState<string>("all");
  const [fnSearch, setFnSearch] = useState("");
  const [fnCategoryFilter, setFnCategoryFilter] = useState<string>("all");

  // Dialogs
  const [showNewDialog, setShowNewDialog] = useState(false);
  const [newScaleFamily, setNewScaleFamily] = useState<"XS" | "M" | "XM" | "IM">("XS");
  const [newCapabilityId, setNewCapabilityId] = useState("xs_9100_58key");
  const [newDesignName, setNewDesignName] = useState("Nuevo Teclado");
  const [newMenuId, setNewMenuId] = useState(1);

  const [showConvertDialog, setShowConvertDialog] = useState(false);
  const [convertTargetCapId, setConvertTargetCapId] = useState("xs_9100_tk");

  const [showPrintDialog, setShowPrintDialog] = useState(false);
  const [printOrientation, setPrintOrientation] = useState<"portrait" | "landscape">("landscape");
  const [printUnits, setPrintUnits] = useState<"mm" | "in">("mm");
  const [printWidthMm, setPrintWidthMm] = useState(254);
  const [printCuttingGuides, setPrintCuttingGuides] = useState(true);

  const [showValidationPanel, setShowValidationPanel] = useState(false);
  const [validationIssues, setValidationIssues] = useState<KeyboardValidationIssue[]>([]);

  const [showSubMenuDialog, setShowSubMenuDialog] = useState(false);
  const [newSubMenuName, setNewSubMenuName] = useState("");
  const [showSendDialog, setShowSendDialog] = useState(false);
  const [showImportScaleDialog, setShowImportScaleDialog] = useState(false);
  const [familyFilter, setFamilyFilter] = useState<"all" | "avery_berkel_xs" | "avery_berkel_xti">(
    "all",
  );

  // Marquee selection
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const keyImgInputRef = useRef<HTMLInputElement | null>(null);
  const overlayImgInputRef = useRef<HTMLInputElement | null>(null);
  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);

  // Load saved designs from SQLite `keyboard_designs` table on mount (with one-time migration from app_settings/localStorage)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (transport.listKeyboardDesigns) {
          const records = await transport.listKeyboardDesigns();
          if (!cancelled && records.length > 0) {
            const list = records.map(keyboardDesignFromRecord);
            const first = list[0];
            if (first) {
              setSavedDesigns(list);
              setDesign(first);
              setActiveKeyboardRef(first.keyboards[0]?.reference ?? 1);
              saveLocalDesigns(list);
            }
            return;
          }

          // One-time migration from legacy app_settings or localStorage into SQLite
          let legacy: KeyboardDesignModel[] = [];
          try {
            const raw = transport.getAppSetting
              ? await transport.getAppSetting(APP_SETTING_KEY)
              : null;
            if (raw) {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed)) legacy = parsed as KeyboardDesignModel[];
            }
          } catch {
            // Ignore legacy parse errors
          }
          if (legacy.length === 0) {
            legacy = loadLocalDesigns();
          }
          if (!cancelled && legacy.length > 0 && transport.saveKeyboardDesign) {
            const migrated: KeyboardDesignModel[] = [];
            for (const item of legacy) {
              const savedRec = await transport.saveKeyboardDesign(keyboardDesignToRecord(item));
              migrated.push(keyboardDesignFromRecord(savedRec));
            }
            if (!cancelled && migrated.length > 0) {
              const first = migrated[0];
              if (first) {
                setSavedDesigns(migrated);
                setDesign(first);
                setActiveKeyboardRef(first.keyboards[0]?.reference ?? 1);
                saveLocalDesigns(migrated);
              }
            }
            return;
          }
        }

        // Fallback for non-SQLite browser preview
        const raw = transport.getAppSetting ? await transport.getAppSetting(APP_SETTING_KEY) : null;
        if (!cancelled && raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const list = parsed as KeyboardDesignModel[];
            const first = list[0];
            if (first) {
              setSavedDesigns(list);
              setDesign(first);
              setActiveKeyboardRef(first.keyboards[0]?.reference ?? 1);
              saveLocalDesigns(list);
            }
          }
        }
      } catch {
        // Fallback to localStorage already loaded
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [transport]);

  const capability: KeyboardCapabilityProfile = useMemo(
    () => getKeyboardCapabilityProfile(design.capabilityId),
    [design.capabilityId],
  );

  const activeKeyboard: KeyboardPageModel = useMemo(() => {
    const found = design.keyboards.find((kb) => kb.reference === activeKeyboardRef);
    if (found) return found;
    return (
      design.keyboards[0] ??
      (createKeyboardDesign(design.capabilityId, design.name).keyboards[0] as KeyboardPageModel)
    );
  }, [design.keyboards, activeKeyboardRef, design.capabilityId, design.name]);

  const canvasBounds = useMemo(
    () => getOverlayCanvasBounds(activeKeyboard, capability),
    [activeKeyboard, capability],
  );

  const keyRects = useMemo(
    () => computeKeyRects(activeKeyboard, capability),
    [activeKeyboard, capability],
  );

  const keyMap = useMemo(
    () => new Map(activeKeyboard.keys.map((k) => [k.id, k])),
    [activeKeyboard.keys],
  );

  // Scale factor from native units (hundredths of mm or pixels) to base screen px
  const basePxPerUnit = capability.pixels ? 0.85 : 0.035;
  const pxScale = basePxPerUnit * zoom;

  const selectedKeys = useMemo(
    () => activeKeyboard.keys.filter((k) => selectedKeyIds.includes(k.id)),
    [activeKeyboard.keys, selectedKeyIds],
  );

  const primarySelectedKey = selectedKeys[0] ?? null;

  const groupCheck = useMemo(
    () => canGroupKeys(activeKeyboard, selectedKeyIds, capability),
    [activeKeyboard, selectedKeyIds, capability],
  );

  // Commit a design mutation with undo history
  const commitDesign = useCallback(
    (updater: (prev: KeyboardDesignModel) => KeyboardDesignModel) => {
      setDesign((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        setUndoStack((stack) => [...stack.slice(-(MAX_HISTORY - 1)), prev]);
        setRedoStack([]);
        setIsDirty(true);
        return { ...next, updatedAt: new Date().toISOString() };
      });
    },
    [],
  );

  const updateActiveKeyboard = useCallback(
    (updater: (kb: KeyboardPageModel) => KeyboardPageModel) => {
      commitDesign((prev) => ({
        ...prev,
        keyboards: prev.keyboards.map((kb) =>
          kb.reference === activeKeyboard.reference ? updater(kb) : kb,
        ),
      }));
    },
    [commitDesign, activeKeyboard.reference],
  );

  const updateSelectedKeys = useCallback(
    (updater: (k: KeyboardKeyModel) => KeyboardKeyModel) => {
      if (selectedKeyIds.length === 0) return;
      const selSet = new Set(selectedKeyIds);
      updateActiveKeyboard((kb) => ({
        ...kb,
        keys: kb.keys.map((k) => (selSet.has(k.id) ? updater(k) : k)),
      }));
    },
    [selectedKeyIds, updateActiveKeyboard],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      const previous = stack[stack.length - 1];
      if (!previous) return stack;
      setRedoStack((r) => [...r, design]);
      setDesign(previous);
      setIsDirty(true);
      return stack.slice(0, -1);
    });
  }, [design]);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      const next = stack[stack.length - 1];
      if (!next) return stack;
      setUndoStack((u) => [...u, design]);
      setDesign(next);
      setIsDirty(true);
      return stack.slice(0, -1);
    });
  }, [design]);

  const persistAllDesigns = useCallback(
    async (
      nextList: KeyboardDesignModel[],
      statusMessage: string,
      changedDesigns?: KeyboardDesignModel[],
      deletedId?: string,
    ) => {
      let resolvedList = nextList;
      try {
        if (deletedId && transport.deleteKeyboardDesign) {
          await transport.deleteKeyboardDesign(deletedId);
        }
        if (transport.saveKeyboardDesign && changedDesigns && changedDesigns.length > 0) {
          const updatedByOldId = new Map<string, KeyboardDesignModel>();
          for (const item of changedDesigns) {
            const savedRec = await transport.saveKeyboardDesign(keyboardDesignToRecord(item));
            updatedByOldId.set(item.id, keyboardDesignFromRecord(savedRec));
          }
          resolvedList = nextList.map((d) => updatedByOldId.get(d.id) ?? d);
          if (updatedByOldId.has(design.id)) {
            const updatedCurrent = updatedByOldId.get(design.id);
            if (updatedCurrent) setDesign(updatedCurrent);
          }
        } else if (!transport.saveKeyboardDesign) {
          await transport.setAppSetting?.(APP_SETTING_KEY, JSON.stringify(nextList));
        }
      } catch {
        // Non-Tauri browser preview: localStorage already updated
      }
      setSavedDesigns(resolvedList);
      saveLocalDesigns(resolvedList);
      setIsDirty(false);
      onStatus(statusMessage);
    },
    [design.id, onStatus, transport],
  );

  const handleSave = useCallback(async () => {
    const issues = validateKeyboardDesign(design, { plus, departments });
    const errors = issues.filter((i) => i.severity === "error");
    if (errors.length > 0) {
      setValidationIssues(issues);
      setShowValidationPanel(true);
      const firstErr = errors[0];
      if (firstErr && firstErr.keyId !== undefined) {
        setActiveKeyboardRef(firstErr.keyboardReference);
        setFlashingKeyId(firstErr.keyId);
        setTimeout(() => setFlashingKeyId(null), 2400);
      }
      onStatus(
        isEs
          ? `Hay ${errors.length} error(es) de validación. Corrige la tecla resaltada antes de guardar.`
          : `${errors.length} validation error(s) found. Fix the highlighted key before saving.`,
      );
      return;
    }

    const exists = savedDesigns.some((d) => d.id === design.id);
    const nextList = exists
      ? savedDesigns.map((d) => (d.id === design.id ? design : d))
      : [...savedDesigns, design];
    await persistAllDesigns(
      nextList,
      isEs ? `Diseño "${design.name}" guardado.` : `Design "${design.name}" saved.`,
      [design],
    );
  }, [design, plus, departments, savedDesigns, persistAllDesigns, onStatus, isEs]);

  const handleDuplicateDesign = useCallback(async () => {
    const copy: KeyboardDesignModel = {
      ...JSON.parse(JSON.stringify(design)),
      id:
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `kbd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name: `${design.name} (Copia)`,
      updatedAt: new Date().toISOString(),
    };
    const nextList = [...savedDesigns, copy];
    setDesign(copy);
    setActiveKeyboardRef(copy.keyboards[0]?.reference ?? 1);
    setSelectedKeyIds([]);
    await persistAllDesigns(
      nextList,
      isEs ? `Diseño duplicado como "${copy.name}".` : `Duplicated as "${copy.name}".`,
      [copy],
    );
  }, [design, savedDesigns, persistAllDesigns, isEs]);

  const handleDeleteDesign = useCallback(async () => {
    if (savedDesigns.length <= 1) {
      onStatus(
        isEs
          ? "Debe existir al menos un diseño de teclado."
          : "At least one keyboard design must remain.",
      );
      return;
    }
    const deletedId = design.id;
    const nextList = savedDesigns.filter((d) => d.id !== deletedId);
    const nextFirst = nextList[0];
    if (!nextFirst) return;
    setDesign(nextFirst);
    setActiveKeyboardRef(nextFirst.keyboards[0]?.reference ?? 1);
    setSelectedKeyIds([]);
    await persistAllDesigns(
      nextList,
      isEs ? `Diseño "${design.name}" eliminado.` : `Design "${design.name}" deleted.`,
      undefined,
      deletedId,
    );
  }, [savedDesigns, design, persistAllDesigns, onStatus, isEs]);

  const handleImportedFromScale = useCallback(
    async (importedDesigns: KeyboardDesignModel[]) => {
      if (importedDesigns.length === 0) return;
      const byId = new Map(savedDesigns.map((d) => [d.id, d]));
      for (const imp of importedDesigns) {
        byId.set(imp.id, imp);
      }
      const nextList = Array.from(byId.values());
      const first = importedDesigns[0];
      if (first) {
        setDesign(first);
        setActiveKeyboardRef(first.keyboards[0]?.reference ?? 1);
        setSelectedKeyIds([]);
        setUndoStack([]);
        setRedoStack([]);
      }
      await persistAllDesigns(
        nextList,
        isEs
          ? `Se guardaron ${importedDesigns.length} diseño(s) importado(s).`
          : `Saved ${importedDesigns.length} imported keyboard design(s).`,
        importedDesigns,
      );
    },
    [savedDesigns, persistAllDesigns, isEs],
  );

  const handleCreateNewDesign = useCallback(() => {
    const created = createKeyboardDesign(newCapabilityId, newDesignName, newMenuId);
    const nextList = [...savedDesigns, created];
    setDesign(created);
    setActiveKeyboardRef(created.keyboards[0]?.reference ?? 1);
    setSelectedKeyIds([]);
    setUndoStack([]);
    setRedoStack([]);
    setShowNewDialog(false);
    void persistAllDesigns(
      nextList,
      isEs ? `Nuevo diseño "${created.name}" creado.` : `Created "${created.name}".`,
      [created],
    );
  }, [newCapabilityId, newDesignName, newMenuId, savedDesigns, persistAllDesigns, isEs]);

  const handleCopy = useCallback(() => {
    if (!primarySelectedKey) return;
    setClipboardKey(JSON.parse(JSON.stringify(primarySelectedKey)));
    onStatus(
      isEs ? `Tecla #${primarySelectedKey.id} copiada.` : `Copied key #${primarySelectedKey.id}.`,
    );
  }, [primarySelectedKey, onStatus, isEs]);

  const handleCut = useCallback(() => {
    if (!primarySelectedKey) return;
    setClipboardKey(JSON.parse(JSON.stringify(primarySelectedKey)));
    updateSelectedKeys((k) => ({
      ...clearKeyOperation(clearKeyStyle(k, capability)),
      mainText: "",
    }));
    onStatus(isEs ? "Tecla(s) cortada(s)." : "Cut key(s).");
  }, [primarySelectedKey, updateSelectedKeys, capability, onStatus, isEs]);

  const handlePaste = useCallback(
    (mode: PasteSpecialMode = "all") => {
      if (!clipboardKey || selectedKeyIds.length === 0) return;
      updateSelectedKeys((k) => pasteKeyProperties(k, clipboardKey, mode));
      setPasteMenuOpen(false);
      onStatus(
        isEs
          ? `Pegado (${mode}) en ${selectedKeyIds.length} tecla(s).`
          : `Pasted (${mode}) to ${selectedKeyIds.length} key(s).`,
      );
    },
    [clipboardKey, selectedKeyIds, updateSelectedKeys, onStatus, isEs],
  );

  const handleGroupSelected = useCallback(() => {
    const res = groupKeys(activeKeyboard, selectedKeyIds, capability);
    if (!res) {
      onStatus(groupCheck.reason ?? "Cannot group selected keys.");
      return;
    }
    updateActiveKeyboard(() => res.keyboard);
    setSelectedKeyIds([res.mergedKeyId]);
    onStatus(
      isEs ? `Teclas agrupadas en #${res.mergedKeyId}.` : `Grouped into key #${res.mergedKeyId}.`,
    );
  }, [
    activeKeyboard,
    selectedKeyIds,
    capability,
    groupCheck.reason,
    updateActiveKeyboard,
    onStatus,
    isEs,
  ]);

  const handleUngroupSelected = useCallback(() => {
    if (!primarySelectedKey || primarySelectedKey.contains.length === 0) return;
    const restoredIds = [primarySelectedKey.id, ...primarySelectedKey.contains];
    updateActiveKeyboard((kb) => ungroupKey(kb, primarySelectedKey.id, capability));
    setSelectedKeyIds(restoredIds);
    onStatus(
      isEs
        ? `Tecla #${primarySelectedKey.id} desagrupada.`
        : `Ungrouped key #${primarySelectedKey.id}.`,
    );
  }, [primarySelectedKey, updateActiveKeyboard, capability, onStatus, isEs]);

  const handleAutoFitSelected = useCallback(() => {
    if (selectedKeyIds.length === 0) return;
    const rectMap = new Map(keyRects.map((r) => [r.keyId, r]));
    updateSelectedKeys((k) => {
      const r = rectMap.get(k.id);
      if (!r) return k;
      const size = autoFitKeyFontSize(k.mainText, r.width, r.height, capability.pixels);
      return { ...k, font: { ...k.font, size } };
    });
  }, [selectedKeyIds, keyRects, updateSelectedKeys, capability.pixels]);

  const handleValidate = useCallback(() => {
    const issues = validateKeyboardDesign(design, { plus, departments });
    setValidationIssues(issues);
    setShowValidationPanel(true);
    if (issues.length === 0) {
      onStatus(isEs ? "Diseño válido sin errores." : "Design is valid with no errors.");
    } else {
      const firstIssue = issues[0];
      if (firstIssue && firstIssue.keyId !== undefined) {
        setActiveKeyboardRef(firstIssue.keyboardReference);
        setFlashingKeyId(firstIssue.keyId);
        setTimeout(() => setFlashingKeyId(null), 2400);
      }
    }
  }, [design, plus, departments, onStatus, isEs]);

  const handleAssignPayloadToKeys = useCallback(
    (payload: DragPayload, targetKeyIds: number[]) => {
      if (targetKeyIds.length === 0) return;
      const targetSet = new Set(targetKeyIds);
      updateActiveKeyboard((kb) => ({
        ...kb,
        keys: kb.keys.map((k) =>
          targetSet.has(k.id)
            ? {
                ...k,
                operationId: payload.operationId,
                reference1: payload.reference1,
                reference2: payload.reference2,
                mainText: payload.mainText,
                pluNumber: payload.pluNumber ?? k.pluNumber,
              }
            : k,
        ),
      }));
      setSelectedKeyIds(targetKeyIds);
    },
    [updateActiveKeyboard],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      } else if (mod && e.key.toLowerCase() === "c") {
        e.preventDefault();
        handleCopy();
      } else if (mod && e.key.toLowerCase() === "x") {
        e.preventDefault();
        handleCut();
      } else if (mod && e.key.toLowerCase() === "v") {
        e.preventDefault();
        handlePaste("all");
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedKeyIds(activeKeyboard.keys.map((k) => k.id));
      } else if (e.key === "Delete" && selectedKeyIds.length > 0) {
        e.preventDefault();
        updateSelectedKeys((k) => ({ ...clearKeyOperation(k), mainText: "" }));
      } else if (e.key === "Escape") {
        setSelectedKeyIds([]);
        setContextMenu(null);
        setPasteMenuOpen(false);
        setInlineEditKeyId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleUndo,
    handleRedo,
    handleCopy,
    handleCut,
    handlePaste,
    activeKeyboard.keys,
    selectedKeyIds,
    updateSelectedKeys,
  ]);

  // Import XML (.kdd/.xml) or JSON
  const handleImportFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        let imported: KeyboardDesignModel;
        if (text.trim().startsWith("<")) {
          imported = parseKeyboardDesignFromXml(text);
        } else {
          const parsed = JSON.parse(text) as KeyboardDesignModel;
          if (!parsed || !Array.isArray(parsed.keyboards)) {
            throw new Error("Invalid keyboard JSON file.");
          }
          imported = {
            ...parsed,
            id: `kbd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            updatedAt: new Date().toISOString(),
          };
        }
        const nextList = [...savedDesigns, imported];
        setDesign(imported);
        setActiveKeyboardRef(imported.keyboards[0]?.reference ?? 1);
        setSelectedKeyIds([]);
        await persistAllDesigns(
          nextList,
          isEs ? `Diseño "${imported.name}" importado.` : `Imported "${imported.name}".`,
          [imported],
        );
      } catch (err) {
        onStatus(
          `${isEs ? "Error al importar diseño" : "Import failed"}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [savedDesigns, persistAllDesigns, onStatus, isEs],
  );

  // Image file upload helper (stores base64 in design.images)
  const handleUploadImage = useCallback(
    (file: File, target: "key" | "overlay") => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result ?? "");
        if (!dataUrl) return;
        const filename = file.name;
        commitDesign((prev) => ({
          ...prev,
          images: { ...prev.images, [filename]: dataUrl },
          keyboards: prev.keyboards.map((kb) => {
            if (kb.reference !== activeKeyboard.reference) return kb;
            if (target === "overlay") {
              return {
                ...kb,
                overlay: { ...kb.overlay, backgroundImage: filename },
              };
            }
            const selSet = new Set(selectedKeyIds);
            return {
              ...kb,
              keys: kb.keys.map((k) =>
                selSet.has(k.id)
                  ? { ...k, appearance: { ...k.appearance, backgroundImage: filename } }
                  : k,
              ),
            };
          }),
        }));
      };
      reader.readAsDataURL(file);
    },
    [commitDesign, activeKeyboard.reference, selectedKeyIds],
  );

  // Filtered PLUs and Operations for Left Dock
  const filteredPlus = useMemo(() => {
    const q = pluSearch.trim().toLowerCase();
    return plus.filter((p) => {
      if (pluDeptFilter !== "all" && String(p.key.did) !== pluDeptFilter) return false;
      if (!q) return true;
      return (
        p.description.toLowerCase().includes(q) ||
        (p.button_text ?? "").toLowerCase().includes(q) ||
        String(p.key.plu).includes(q) ||
        `${p.key.did}-${p.key.plu}`.includes(q)
      );
    });
  }, [plus, pluSearch, pluDeptFilter]);

  const allowedOps = useMemo(() => {
    const allowedSet = new Set(capability.allowedOperations);
    const q = fnSearch.trim().toLowerCase();
    return KEYBOARD_OPERATIONS.filter((op) => {
      if (!allowedSet.has(op.id)) return false;
      if (fnCategoryFilter !== "all" && String(op.categoryId) !== fnCategoryFilter) return false;
      if (!q) return true;
      return (
        op.name.toLowerCase().includes(q) ||
        op.nameEs.toLowerCase().includes(q) ||
        String(op.id).includes(q)
      );
    });
  }, [capability.allowedOperations, fnSearch, fnCategoryFilter]);

  // Print preview HTML
  const printPreviewHtml = useMemo(() => {
    if (!showPrintDialog) return "";
    return renderKeyboardPrintHtml(design, activeKeyboard, {
      orientation: printOrientation,
      widthMm: printWidthMm,
      printCuttingGuides,
      showDecorations,
    });
  }, [
    showPrintDialog,
    design,
    activeKeyboard,
    printOrientation,
    printWidthMm,
    printCuttingGuides,
    showDecorations,
  ]);

  const handleOpenPrint = useCallback(() => {
    setPrintWidthMm(getNaturalOverlayWidthMm(activeKeyboard, capability));
    setShowPrintDialog(true);
  }, [activeKeyboard, capability]);

  const handleExecutePrint = useCallback(() => {
    const w = window.open("", "_blank", "width=1024,height=768");
    if (!w) {
      onStatus(isEs ? "Permite ventanas emergentes para imprimir." : "Allow popups to print.");
      return;
    }
    w.document.open();
    w.document.write(printPreviewHtml);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 250);
  }, [printPreviewHtml, onStatus, isEs]);

  // Marquee selection handlers
  const handleCanvasMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    setContextMenu(null);
    setPasteMenuOpen(false);
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-key-id]")) return;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setSelectedKeyIds([]);
    setMarquee({ startX: x, startY: y, curX: x, curY: y });
  };

  const handleCanvasMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (!marquee || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    setMarquee((prev) =>
      prev ? { ...prev, curX: e.clientX - rect.left, curY: e.clientY - rect.top } : null,
    );
  };

  const handleCanvasMouseUp = () => {
    if (!marquee) return;
    const minX = Math.min(marquee.startX, marquee.curX);
    const maxX = Math.max(marquee.startX, marquee.curX);
    const minY = Math.min(marquee.startY, marquee.curY);
    const maxY = Math.max(marquee.startY, marquee.curY);
    if (maxX - minX > 5 || maxY - minY > 5) {
      const hitIds = keyRects
        .filter((r) => {
          const rx1 = r.x * pxScale;
          const ry1 = r.y * pxScale;
          const rx2 = (r.x + r.width) * pxScale;
          const ry2 = (r.y + r.height) * pxScale;
          return rx1 <= maxX && rx2 >= minX && ry1 <= maxY && ry2 >= minY;
        })
        .map((r) => r.keyId);
      setSelectedKeyIds(hitIds);
    }
    setMarquee(null);
  };

  const handleKeyClick = (e: MouseEvent, keyId: number) => {
    e.stopPropagation();
    setContextMenu(null);
    if (e.ctrlKey || e.metaKey) {
      setSelectedKeyIds((prev) =>
        prev.includes(keyId) ? prev.filter((id) => id !== keyId) : [...prev, keyId],
      );
    } else if (e.shiftKey && selectedKeyIds.length > 0) {
      const lastId = selectedKeyIds[selectedKeyIds.length - 1] ?? keyId;
      const lo = Math.min(lastId, keyId);
      const hi = Math.max(lastId, keyId);
      const range = activeKeyboard.keys.filter((k) => k.id >= lo && k.id <= hi).map((k) => k.id);
      setSelectedKeyIds(Array.from(new Set([...selectedKeyIds, ...range])));
    } else {
      setSelectedKeyIds([keyId]);
    }
    setRightTab("key");
  };

  const handleKeyDrop = (e: DragEvent, keyId: number) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData("application/x-openscale-key-op");
    if (!raw) return;
    try {
      const payload = JSON.parse(raw) as DragPayload;
      handleAssignPayloadToKeys(payload, [keyId]);
    } catch {
      // ignore invalid drag data
    }
  };

  const overlayImageUrl = activeKeyboard.overlay.backgroundImage
    ? (design.images[activeKeyboard.overlay.backgroundImage] ??
      activeKeyboard.overlay.backgroundImage)
    : "";

  const assignedCount = useMemo(
    () => activeKeyboard.keys.filter((k) => k.operationId !== 0).length,
    [activeKeyboard.keys],
  );

  const familyProfiles = useMemo(
    () => KEYBOARD_CAPABILITY_PROFILES.filter((p) => p.scaleFamily === newScaleFamily),
    [newScaleFamily],
  );

  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden">
      {/* Hidden file inputs */}
      <input
        ref={importInputRef}
        type="file"
        accept=".xml,.kdd,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportFile(f);
          e.target.value = "";
        }}
      />
      <input
        ref={keyImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadImage(f, "key");
          e.target.value = "";
        }}
      />
      <input
        ref={overlayImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadImage(f, "overlay");
          e.target.value = "";
        }}
      />

      {/* Top Design Management Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Keyboard className="h-4 w-4 text-primary" />
          <span className="text-sm font-semibold">{t("keyboards.title")}</span>
          <select
            className="rounded-md border border-border bg-background px-2 py-1 text-xs"
            value={familyFilter}
            onChange={(e) =>
              setFamilyFilter(e.target.value as "all" | "avery_berkel_xs" | "avery_berkel_xti")
            }
            title={isEs ? "Filtrar por familia de báscula" : "Filter by scale family"}
          >
            <option value="all">{isEs ? "Todas las familias" : "All families"}</option>
            <option value="avery_berkel_xs">XS / M-Series</option>
            <option value="avery_berkel_xti">XTi / XTRA</option>
          </select>
          <select
            className="rounded-md border border-border bg-background px-2 py-1 text-xs font-medium"
            value={design.id}
            onChange={(e) => {
              const found = savedDesigns.find((d) => d.id === e.target.value);
              if (found) {
                setDesign(found);
                setActiveKeyboardRef(found.keyboards[0]?.reference ?? 1);
                setSelectedKeyIds([]);
                setUndoStack([]);
                setRedoStack([]);
                setIsDirty(false);
              }
            }}
          >
            {savedDesigns
              .filter((d) => familyFilter === "all" || keyboardDesignFamily(d) === familyFilter)
              .map((d) => {
                const famTag = keyboardDesignFamily(d) === "avery_berkel_xti" ? "XTi" : "XS";
                const brName = d.branchId
                  ? branches.find((b) => b.id === d.branchId)?.name
                  : null;
                return (
                  <option key={d.id} value={d.id}>
                    [{famTag}] {d.name} (#{d.menuId}){brName ? ` · ${brName}` : ""}
                  </option>
                );
              })}
          </select>
          <select
            className="rounded-md border border-border bg-background px-2 py-1 text-xs"
            value={design.branchId ?? ""}
            onChange={(e) => {
              const nextBranch = e.target.value || null;
              setDesign((prev) => ({
                ...prev,
                branchId: nextBranch,
                updatedAt: new Date().toISOString(),
              }));
              setIsDirty(true);
            }}
            title={isEs ? "Sucursal asignada al diseño" : "Branch assigned to design"}
          >
            <option value="">{isEs ? "Global (tienda)" : "Global (store)"}</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <Badge variant="default" className="text-[11px]">
            {capability.scaleName} · {isEs ? capability.variantNameEs : capability.variantName}
          </Badge>
          {isDirty && (
            <Badge variant="warning" className="text-[10px]">
              {isEs ? "Sin guardar" : "Unsaved"}
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setNewScaleFamily("XS");
              setNewCapabilityId("xs_9100_58key");
              setNewDesignName(isEs ? "Nuevo Teclado" : "New Keyboard");
              setNewMenuId(savedDesigns.length + 1);
              setShowNewDialog(true);
            }}
          >
            <FilePlus2 className="mr-1 h-3.5 w-3.5" />
            {t("keyboards.newDesign")}
          </Button>
          <Button size="sm" variant="default" onClick={() => void handleSave()}>
            <Save className="mr-1 h-3.5 w-3.5" />
            {t("common.save")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={scales.length === 0}
            onClick={() => setShowSendDialog(true)}
          >
            <Send className="mr-1 h-3.5 w-3.5" />
            {t("keyboards.sendToScales")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={scales.length === 0}
            onClick={() => setShowImportScaleDialog(true)}
          >
            <DownloadCloud className="mr-1 h-3.5 w-3.5" />
            {t("keyboards.importFromScale")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void handleDuplicateDesign()}>
            <Copy className="mr-1 h-3.5 w-3.5" />
            {t("keyboards.duplicate")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => importInputRef.current?.click()}>
            <FileUp className="mr-1 h-3.5 w-3.5" />
            {t("keyboards.import")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              const xml = serializeKeyboardDesignToXml(design);
              triggerDownload(
                xml,
                `${design.name.replace(/\s+/g, "_")}.kdd.xml`,
                "application/xml",
              );
              onStatus(isEs ? "XML MXBusiness exportado." : "Exported MXBusiness XML.");
            }}
          >
            <Download className="mr-1 h-3.5 w-3.5" />
            XML
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              triggerDownload(
                JSON.stringify(design, null, 2),
                `${design.name.replace(/\s+/g, "_")}.keyboard.json`,
                "application/json",
              );
              onStatus(isEs ? "JSON exportado." : "Exported JSON.");
            }}
          >
            <Download className="mr-1 h-3.5 w-3.5" />
            JSON
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setConvertTargetCapId(
                KEYBOARD_CAPABILITY_PROFILES.find((p) => p.id !== capability.id)?.id ??
                  "xs_9100_tk",
              );
              setShowConvertDialog(true);
            }}
          >
            <ArrowRightLeft className="mr-1 h-3.5 w-3.5" />
            {t("keyboards.convert")}
          </Button>
          <Button size="sm" variant="outline" onClick={handleOpenPrint}>
            <Printer className="mr-1 h-3.5 w-3.5" />
            {t("keyboards.print")}
          </Button>
          <Button size="sm" variant="outline" onClick={handleValidate}>
            <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
            {t("keyboards.validate")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            onClick={() => void handleDeleteDesign()}
            title={t("common.delete")}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Action & Formatting Toolbar */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-card px-2 py-1.5 text-xs">
        <Button
          size="sm"
          variant="ghost"
          disabled={undoStack.length === 0}
          onClick={handleUndo}
          title={isEs ? "Deshacer (Ctrl+Z)" : "Undo (Ctrl+Z)"}
        >
          <Undo2 className="h-3.5 w-3.5" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={redoStack.length === 0}
          onClick={handleRedo}
          title={isEs ? "Rehacer (Ctrl+Y)" : "Redo (Ctrl+Y)"}
        >
          <Redo2 className="h-3.5 w-3.5" />
        </Button>

        <div className="mx-1 h-4 w-px bg-border" />

        <Button
          size="sm"
          variant="ghost"
          disabled={selectedKeyIds.length === 0}
          onClick={handleCut}
          title={isEs ? "Cortar (Ctrl+X)" : "Cut (Ctrl+X)"}
        >
          <Scissors className="h-3.5 w-3.5" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={selectedKeyIds.length === 0}
          onClick={handleCopy}
          title={isEs ? "Copiar (Ctrl+C)" : "Copy (Ctrl+C)"}
        >
          <Copy className="h-3.5 w-3.5" />
        </Button>
        <div className="relative">
          <Button
            size="sm"
            variant="ghost"
            disabled={!clipboardKey || selectedKeyIds.length === 0}
            onClick={() => setPasteMenuOpen((v) => !v)}
            title={isEs ? "Pegar / Pegado especial" : "Paste / Paste Special"}
          >
            <ClipboardPaste className="mr-1 h-3.5 w-3.5" />
            {isEs ? "Pegar ▾" : "Paste ▾"}
          </Button>
          {pasteMenuOpen && clipboardKey && (
            <div className="absolute left-0 top-full z-40 mt-1 w-40 rounded-md border border-border bg-card p-1 shadow-lg">
              {(
                [
                  ["all", isEs ? "Pegar todo" : "Paste All"],
                  ["style", isEs ? "Solo estilo" : "Style Only"],
                  ["font", isEs ? "Solo fuente" : "Font Only"],
                  ["border", isEs ? "Solo borde" : "Border Only"],
                  ["operation", isEs ? "Solo operación" : "Operation Only"],
                  ["text", isEs ? "Solo texto" : "Text Only"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className="w-full rounded px-2 py-1 text-left text-xs hover:bg-muted"
                  onClick={() => handlePaste(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mx-1 h-4 w-px bg-border" />

        <Button
          size="sm"
          variant="ghost"
          disabled={!groupCheck.allowed}
          onClick={handleGroupSelected}
          title={groupCheck.reason ?? (isEs ? "Agrupar teclas" : "Group Keys")}
        >
          <Group className="mr-1 h-3.5 w-3.5" />
          {isEs ? "Agrupar" : "Group"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!primarySelectedKey || primarySelectedKey.contains.length === 0}
          onClick={handleUngroupSelected}
          title={isEs ? "Desagrupar tecla" : "Ungroup Key"}
        >
          <Ungroup className="mr-1 h-3.5 w-3.5" />
          {isEs ? "Desagrupar" : "Ungroup"}
        </Button>

        {capability.autoLayout === 2 && (
          <>
            <div className="mx-1 h-4 w-px bg-border" />
            <Button
              size="sm"
              variant="ghost"
              disabled={activeKeyboard.overlay.rows >= capability.maxRows}
              onClick={() => updateActiveKeyboard((kb) => addKeyboardRow(kb, capability))}
              title={isEs ? "Añadir fila" : "Add Row"}
            >
              <Rows3 className="mr-1 h-3.5 w-3.5" />+
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={activeKeyboard.overlay.rows <= 1}
              onClick={() => {
                const res = removeKeyboardRow(activeKeyboard, capability);
                if (res.error) onStatus(res.error);
                else updateActiveKeyboard(() => res.keyboard);
              }}
              title={isEs ? "Quitar fila" : "Remove Row"}
            >
              <Rows3 className="mr-1 h-3.5 w-3.5" />-
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={activeKeyboard.overlay.columns >= capability.maxColumns}
              onClick={() => {
                const res = addKeyboardColumn(activeKeyboard, capability);
                if (res.error) onStatus(res.error);
                else updateActiveKeyboard(() => res.keyboard);
              }}
              title={isEs ? "Añadir columna" : "Add Column"}
            >
              <Columns3 className="mr-1 h-3.5 w-3.5" />+
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={activeKeyboard.overlay.columns <= 1}
              onClick={() => {
                const res = removeKeyboardColumn(activeKeyboard, capability);
                if (res.error) onStatus(res.error);
                else updateActiveKeyboard(() => res.keyboard);
              }}
              title={isEs ? "Quitar columna" : "Remove Column"}
            >
              <Columns3 className="mr-1 h-3.5 w-3.5" />-
            </Button>
          </>
        )}

        <div className="mx-1 h-4 w-px bg-border" />

        <Button
          size="sm"
          variant="ghost"
          disabled={selectedKeyIds.length === 0}
          onClick={() => updateSelectedKeys((k) => clearKeyStyle(k, capability))}
          title={isEs ? "Limpiar estilo" : "Clear Style"}
        >
          <Eraser className="mr-1 h-3.5 w-3.5" />
          {isEs ? "Estilo" : "Style"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={selectedKeyIds.length === 0}
          onClick={() => updateSelectedKeys(clearKeyOperation)}
          title={isEs ? "Limpiar operación" : "Clear Operation"}
        >
          <X className="mr-1 h-3.5 w-3.5" />
          {isEs ? "Operación" : "Op"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={selectedKeyIds.length === 0}
          onClick={handleAutoFitSelected}
          title={isEs ? "Auto-ajustar texto" : "Auto Fit Text"}
        >
          <Sparkles className="mr-1 h-3.5 w-3.5" />
          {isEs ? "Auto-ajustar" : "Auto Fit"}
        </Button>

        <div className="ml-auto flex items-center gap-1">
          <Button
            size="sm"
            variant={showGrid ? "secondary" : "ghost"}
            onClick={() => setShowGrid((v) => !v)}
            title={isEs ? "Mostrar/Ocultar cuadrícula" : "Show/Hide Grid"}
          >
            <Grid3X3 className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant={showDecorations ? "secondary" : "ghost"}
            onClick={() => setShowDecorations((v) => !v)}
            title={isEs ? "Mostrar/Ocultar decoraciones de tecla" : "Show/Hide Key Decorations"}
          >
            {showDecorations ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.15) * 100) / 100))}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </Button>
          <span className="w-11 text-center font-mono text-[11px]">{Math.round(zoom * 100)}%</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setZoom((z) => Math.min(2.5, Math.round((z + 0.15) * 100) / 100))}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setZoom(1)}
            title={isEs ? "Tamaño real (100%)" : "Actual Size (100%)"}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Validation Banner (collapsible) */}
      {showValidationPanel && (
        <div className="rounded-lg border border-border bg-card p-2 text-xs">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-semibold">
              {isEs ? "Validación del diseño" : "Design Validation"} ({validationIssues.length})
            </span>
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground"
              onClick={() => setShowValidationPanel(false)}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {validationIssues.length === 0 ? (
            <div className="flex items-center gap-1.5 text-emerald-600">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {isEs
                ? "Todas las teclas y referencias son válidas."
                : "All keys and references are valid."}
            </div>
          ) : (
            <div className="max-h-24 space-y-1 overflow-y-auto">
              {validationIssues.map((issue, idx) => (
                <button
                  key={`${issue.code}-${idx}`}
                  type="button"
                  className="flex w-full items-center gap-1.5 rounded px-1.5 py-0.5 text-left hover:bg-muted"
                  onClick={() => {
                    setActiveKeyboardRef(issue.keyboardReference);
                    if (issue.keyId !== undefined) {
                      setSelectedKeyIds([issue.keyId]);
                      setFlashingKeyId(issue.keyId);
                      setTimeout(() => setFlashingKeyId(null), 2400);
                    }
                  }}
                >
                  {issue.severity === "error" ? (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  )}
                  <span>{issue.message}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main 3-Pane Workspace */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 lg:grid-cols-[230px_minmax(0,1fr)_270px] xl:grid-cols-[260px_minmax(0,1fr)_310px] 2xl:grid-cols-[300px_minmax(0,1fr)_350px]">
        {/* LEFT DOCK: Assignment Data & Menu System */}
        <div className="flex min-h-0 flex-col rounded-lg border border-border bg-card">
          <div className="grid grid-cols-4 border-b border-border text-[11px] font-medium">
            {(
              [
                ["plus", "PLUs"],
                ["functions", isEs ? "Func." : "Funcs"],
                ["tables", isEs ? "Tablas" : "Tables"],
                ["menus", isEs ? "Menú" : "Menu"],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                className={`py-2 text-center transition-colors ${
                  leftTab === tabId
                    ? "border-b-2 border-primary bg-primary/5 text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => setLeftTab(tabId)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 text-xs">
            {leftTab === "plus" && (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-muted-foreground" />
                  <input
                    type="text"
                    className={`${INPUT_CLS} pl-7`}
                    placeholder={
                      isEs ? "Buscar PLU por ID o nombre..." : "Search PLU by ID or name..."
                    }
                    value={pluSearch}
                    onChange={(e) => setPluSearch(e.target.value)}
                  />
                </div>
                <select
                  className={INPUT_CLS}
                  value={pluDeptFilter}
                  onChange={(e) => setPluDeptFilter(e.target.value)}
                >
                  <option value="all">
                    {isEs ? "Todos los departamentos" : "All departments"}
                  </option>
                  {departments.map((d) => (
                    <option key={d.id} value={String(d.did)}>
                      {d.did} - {d.name}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-muted-foreground">
                  {isEs
                    ? "Arrastra un PLU a una tecla o haz clic para asignar a la selección."
                    : "Drag a PLU onto a key or click to assign to selected key(s)."}
                </p>
                <div className="space-y-1">
                  {filteredPlus.slice(0, 120).map((plu) => {
                    const label = plu.button_text?.trim() || plu.description;
                    const payload: DragPayload = {
                      kind: "plu",
                      operationId: 300,
                      reference1: plu.key.did,
                      reference2: plu.key.plu,
                      mainText: label,
                      pluNumber: String(plu.key.plu),
                    };
                    return (
                      <button
                        type="button"
                        key={`${plu.key.did}-${plu.key.plu}`}
                        draggable
                        onDragStart={(e) =>
                          e.dataTransfer.setData(
                            "application/x-openscale-key-op",
                            JSON.stringify(payload),
                          )
                        }
                        onClick={() => handleAssignPayloadToKeys(payload, selectedKeyIds)}
                        className="flex w-full cursor-grab items-center justify-between rounded border border-border/70 bg-background px-2 py-1 text-left hover:border-primary hover:bg-primary/5"
                      >
                        <span className="truncate font-medium">{label}</span>
                        <span className="ml-2 shrink-0 font-mono text-[10px] text-muted-foreground">
                          D{plu.key.did}·#{plu.key.plu}
                        </span>
                      </button>
                    );
                  })}
                  {filteredPlus.length === 0 && (
                    <p className="py-4 text-center text-muted-foreground">
                      {isEs ? "Sin PLUs coincidentes." : "No matching PLUs."}
                    </p>
                  )}
                </div>
              </>
            )}

            {leftTab === "functions" && (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1.5 h-3.5 w-3.5 text-muted-foreground" />
                  <input
                    type="text"
                    className={`${INPUT_CLS} pl-7`}
                    placeholder={isEs ? "Buscar función..." : "Search function..."}
                    value={fnSearch}
                    onChange={(e) => setFnSearch(e.target.value)}
                  />
                </div>
                <select
                  className={INPUT_CLS}
                  value={fnCategoryFilter}
                  onChange={(e) => setFnCategoryFilter(e.target.value)}
                >
                  <option value="all">{isEs ? "Todas las categorías" : "All categories"}</option>
                  {KEYBOARD_OPERATION_CATEGORIES.map((cat) => (
                    <option key={cat.id} value={String(cat.id)}>
                      {isEs ? cat.nameEs : cat.name}
                    </option>
                  ))}
                </select>
                <div className="space-y-1">
                  {allowedOps.map((op) => {
                    const label = isEs ? op.nameEs : op.name;
                    const payload: DragPayload = {
                      kind: "operation",
                      operationId: op.id,
                      reference1: op.default1 ?? 0,
                      reference2: op.default2 ?? 0,
                      mainText: label,
                    };
                    return (
                      <button
                        type="button"
                        key={op.id}
                        draggable
                        onDragStart={(e) =>
                          e.dataTransfer.setData(
                            "application/x-openscale-key-op",
                            JSON.stringify(payload),
                          )
                        }
                        onClick={() => handleAssignPayloadToKeys(payload, selectedKeyIds)}
                        className="flex w-full cursor-grab items-center justify-between rounded border border-border/70 bg-background px-2 py-1 text-left hover:border-primary hover:bg-primary/5"
                      >
                        <span className="truncate">{label}</span>
                        <span className="ml-2 shrink-0 font-mono text-[10px] text-muted-foreground">
                          #{op.id}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {leftTab === "tables" && (
              <div className="space-y-3">
                <div>
                  <div className="mb-1 font-semibold text-muted-foreground">
                    {isEs ? "Departamentos (Op 301)" : "Departments (Op 301)"}
                  </div>
                  <div className="space-y-1">
                    {departments.map((d) => {
                      const payload: DragPayload = {
                        kind: "department",
                        operationId: 301,
                        reference1: d.did,
                        reference2: 0,
                        mainText: d.name,
                      };
                      return (
                        <button
                          type="button"
                          key={d.id}
                          draggable
                          onDragStart={(e) =>
                            e.dataTransfer.setData(
                              "application/x-openscale-key-op",
                              JSON.stringify(payload),
                            )
                          }
                          onClick={() => handleAssignPayloadToKeys(payload, selectedKeyIds)}
                          className="flex w-full cursor-grab items-center justify-between rounded border border-border/70 bg-background px-2 py-1 text-left hover:border-primary"
                        >
                          <span className="truncate">{d.name}</span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            #{d.did}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-1 font-semibold text-muted-foreground">
                    {isEs ? "Operadores rápidos (Op 302)" : "Quick Operators (Op 302)"}
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((opNum) => {
                      const payload: DragPayload = {
                        kind: "operation",
                        operationId: 302,
                        reference1: opNum,
                        reference2: 0,
                        mainText: `${isEs ? "Op." : "Op"} ${opNum}`,
                      };
                      return (
                        <button
                          key={opNum}
                          type="button"
                          draggable
                          onDragStart={(e) =>
                            e.dataTransfer.setData(
                              "application/x-openscale-key-op",
                              JSON.stringify(payload),
                            )
                          }
                          onClick={() => handleAssignPayloadToKeys(payload, selectedKeyIds)}
                          className="rounded border border-border/70 bg-background px-2 py-1 text-left hover:border-primary"
                        >
                          {isEs ? `Operador ${opNum}` : `Operator ${opNum}`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {leftTab === "menus" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 font-semibold">
                    <FolderTree className="h-3.5 w-3.5 text-primary" />
                    {isEs ? "Sistema de menús" : "Menu System"}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => {
                      setNewSubMenuName(
                        `${isEs ? "Submenú" : "Submenu"} ${design.keyboards.length}`,
                      );
                      setShowSubMenuDialog(true);
                    }}
                  >
                    <Plus className="mr-0.5 h-3 w-3" />
                    {isEs ? "Submenú" : "Submenu"}
                  </Button>
                </div>

                <div className="space-y-1">
                  {design.keyboards.map((kb, idx) => (
                    <div
                      key={kb.reference}
                      className={`flex items-center justify-between rounded border px-2 py-1.5 ${
                        kb.reference === activeKeyboard.reference
                          ? "border-primary bg-primary/10"
                          : "border-border/70 bg-background hover:bg-muted/50"
                      }`}
                    >
                      <button
                        type="button"
                        className="flex flex-1 flex-col text-left"
                        onClick={() => {
                          setActiveKeyboardRef(kb.reference);
                          setSelectedKeyIds([]);
                        }}
                      >
                        <span className="font-medium">
                          {idx === 0 ? "★ " : "↳ "}
                          {kb.name}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          Ref #{kb.reference} · {kb.overlay.columns}×{kb.overlay.rows}
                          {kb.unassigned ? (isEs ? " · Sin asignar" : " · Unassigned") : ""}
                        </span>
                      </button>
                      {idx > 0 && (
                        <div className="flex items-center gap-1">
                          {selectedKeyIds.length === 1 && selectedKeyIds[0] !== undefined && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 px-1.5 text-[10px]"
                              title={
                                isEs
                                  ? "Asignar submenú a tecla seleccionada"
                                  : "Assign submenu to selected key"
                              }
                              onClick={() => {
                                const targetKeyId = selectedKeyIds[0];
                                if (targetKeyId === undefined) return;
                                commitDesign((prev) =>
                                  assignSubMenuToKey(
                                    prev,
                                    activeKeyboard.reference,
                                    targetKeyId,
                                    kb.reference,
                                  ),
                                );
                              }}
                            >
                              <Layers className="h-3 w-3" />
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-1 text-destructive"
                            onClick={() => {
                              if (
                                activeKeyboard.reference === kb.reference &&
                                design.keyboards[0]
                              ) {
                                setActiveKeyboardRef(design.keyboards[0].reference);
                              }
                              commitDesign((prev) => deleteSubMenuFromDesign(prev, kb.reference));
                            }}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* CENTER CANVAS: Physical Keyboard Overlay */}
        <div className="flex min-h-0 flex-col rounded-lg border border-border bg-muted/30">
          <div
            className="relative flex flex-1 items-center justify-center overflow-auto p-6 select-none"
            onMouseDown={handleCanvasMouseDown}
            onMouseMove={handleCanvasMouseMove}
            onMouseUp={handleCanvasMouseUp}
          >
            <div
              ref={canvasRef}
              className="relative bg-white shadow-md"
              style={{
                width: `${Math.round(canvasBounds.width * pxScale)}px`,
                height: `${Math.round(canvasBounds.height * pxScale)}px`,
                backgroundImage: overlayImageUrl ? `url('${overlayImageUrl}')` : undefined,
                backgroundSize:
                  activeKeyboard.overlay.backgroundImageLayout === 3
                    ? "100% 100%"
                    : activeKeyboard.overlay.backgroundImageLayout === 4
                      ? "contain"
                      : "auto",
                backgroundRepeat:
                  activeKeyboard.overlay.backgroundImageLayout === 1 ? "repeat" : "no-repeat",
                backgroundPosition: "center",
              }}
            >
              {/* Physical Overlay Outline SVG */}
              <svg
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full"
                viewBox={`0 0 ${canvasBounds.width} ${canvasBounds.height}`}
              >
                <polygon
                  points={capability.outlinePoints.map((p) => `${p.x},${p.y}`).join(" ")}
                  fill="none"
                  stroke="#334155"
                  strokeWidth={Math.max(1, capability.outlineThickness)}
                />
              </svg>

              {/* Optional Grid Guide Overlay */}
              {showGrid && (
                <div
                  className="pointer-events-none absolute inset-0 opacity-20"
                  style={{
                    backgroundImage:
                      "linear-gradient(to right, #94a3b8 1px, transparent 1px), linear-gradient(to bottom, #94a3b8 1px, transparent 1px)",
                    backgroundSize: `${Math.max(8, Math.round(activeKeyboard.overlay.keyWidth * pxScale))}px ${Math.max(8, Math.round(activeKeyboard.overlay.keyHeight * pxScale))}px`,
                  }}
                />
              )}

              {/* Keys */}
              {keyRects.map((rect) => {
                const key = keyMap.get(rect.keyId);
                if (!key) return null;
                const isSelected = selectedKeyIds.includes(key.id);
                const isFlashing = flashingKeyId === key.id;
                const align = keyAlignmentFlexCss(key.alignment);
                const bgCss = keyBackgroundCss(key.appearance);
                const borderStyle = keyBorderStyleCss(key.border.style);
                const borderWidthPx = Math.max(1, Math.round(key.border.thickness * pxScale));
                const radiusPx = Math.round(key.border.radius * pxScale);
                const op =
                  key.operationId !== 0 ? getKeyboardOperation(key.operationId) : undefined;
                const imgUrl = key.appearance.backgroundImage
                  ? (design.images[key.appearance.backgroundImage] ??
                    key.appearance.backgroundImage)
                  : "";
                const textDecoration = [
                  key.font.underline ? "underline" : "",
                  key.font.strikeout ? "line-through" : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                return (
                  <div
                    key={key.id}
                    data-key-id={key.id}
                    onClick={(e) => handleKeyClick(e, key.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedKeyIds([key.id]);
                      }
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (key.operationId === 304 && key.reference1 > 0) {
                        const sub = design.keyboards.find((kb) => kb.reference === key.reference1);
                        if (sub) {
                          setActiveKeyboardRef(sub.reference);
                          setSelectedKeyIds([]);
                          return;
                        }
                      }
                      setInlineEditKeyId(key.id);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!selectedKeyIds.includes(key.id)) {
                        setSelectedKeyIds([key.id]);
                      }
                      setContextMenu({ x: e.clientX, y: e.clientY, keyId: key.id });
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => handleKeyDrop(e, key.id)}
                    className={`group absolute box-border flex cursor-pointer overflow-hidden transition-shadow ${
                      isFlashing
                        ? "z-30 animate-pulse ring-4 ring-red-600"
                        : isSelected
                          ? "z-20 ring-2 ring-primary ring-offset-1"
                          : "hover:z-10 hover:ring-1 hover:ring-primary/60"
                    }`}
                    style={{
                      left: `${rect.x * pxScale}px`,
                      top: `${rect.y * pxScale}px`,
                      width: `${rect.width * pxScale}px`,
                      height: `${rect.height * pxScale}px`,
                      background: bgCss,
                      backgroundImage: imgUrl ? `url('${imgUrl}')` : undefined,
                      backgroundSize:
                        key.appearance.layout === 3
                          ? "100% 100%"
                          : key.appearance.layout === 4
                            ? "contain"
                            : "auto",
                      backgroundRepeat: key.appearance.layout === 1 ? "repeat" : "no-repeat",
                      backgroundPosition: "center",
                      border: `${borderWidthPx}px ${borderStyle} ${key.border.colour}`,
                      borderRadius: `${radiusPx}px`,
                      alignItems: align.alignItems,
                      justifyContent: align.justifyContent,
                      textAlign: align.textAlign,
                      padding: `${key.padding.top}px ${key.padding.right}px ${key.padding.bottom}px ${key.padding.left}px`,
                      opacity: key.enabled ? 1 : 0.55,
                    }}
                  >
                    {/* Key Decorations (Letter 1, Letter 2, Key ID, PLU badge, Operation badge) */}
                    {showDecorations && (
                      <>
                        {key.letter1 && (
                          <span className="pointer-events-none absolute left-0.5 top-0 text-[9px] font-bold leading-tight text-slate-700">
                            {key.letter1}
                          </span>
                        )}
                        {key.letter2 && (
                          <span className="pointer-events-none absolute right-0.5 top-0 text-[9px] font-bold leading-tight text-slate-700">
                            {key.letter2}
                          </span>
                        )}
                        {!key.letter1 && (
                          <span className="pointer-events-none absolute left-0.5 top-0 font-mono text-[8px] leading-tight text-slate-400">
                            {key.id}
                          </span>
                        )}
                        {key.pluNumber && (
                          <span className="pointer-events-none absolute bottom-0 right-0.5 font-mono text-[8px] font-semibold leading-tight text-slate-700">
                            {key.pluNumber}
                          </span>
                        )}
                        {op && !key.pluNumber && (
                          <span className="pointer-events-none absolute bottom-0 left-0.5 rounded bg-black/10 px-0.5 font-mono text-[7px] leading-tight text-slate-700">
                            {op.id === 304 ? `M#${key.reference1}` : `#${op.id}`}
                          </span>
                        )}
                      </>
                    )}

                    {/* Main Text or Inline Editor */}
                    {inlineEditKeyId === key.id ? (
                      <input
                        type="text"
                        className="w-full rounded border border-primary bg-white/95 px-1 text-center text-xs text-black focus:outline-none"
                        value={key.mainText}
                        onChange={(e) =>
                          updateActiveKeyboard((kb) => ({
                            ...kb,
                            keys: kb.keys.map((k) =>
                              k.id === key.id ? { ...k, mainText: e.target.value } : k,
                            ),
                          }))
                        }
                        onBlur={() => setInlineEditKeyId(null)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === "Escape") {
                            setInlineEditKeyId(null);
                          }
                        }}
                      />
                    ) : (
                      <span
                        className="pointer-events-none leading-tight break-words"
                        style={{
                          fontFamily: key.font.name,
                          fontSize: `${Math.max(7, Math.round(key.font.size * zoom))}px`,
                          fontWeight: key.font.bold ? 700 : 400,
                          fontStyle: key.font.italic ? "italic" : "normal",
                          textDecoration: textDecoration || "none",
                          color: key.font.colour,
                        }}
                      >
                        {key.mainText}
                      </span>
                    )}
                  </div>
                );
              })}

              {/* Marquee Selection Rectangle */}
              {marquee && (
                <div
                  className="pointer-events-none absolute z-40 border border-primary bg-primary/15"
                  style={{
                    left: `${Math.min(marquee.startX, marquee.curX)}px`,
                    top: `${Math.min(marquee.startY, marquee.curY)}px`,
                    width: `${Math.abs(marquee.curX - marquee.startX)}px`,
                    height: `${Math.abs(marquee.curY - marquee.startY)}px`,
                  }}
                />
              )}
            </div>
          </div>

          {/* Status Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-3 py-1 text-[11px] text-muted-foreground">
            <span>
              {activeKeyboard.name} (Ref #{activeKeyboard.reference}) ·{" "}
              {activeKeyboard.overlay.columns}×{activeKeyboard.overlay.rows} ·{" "}
              {capability.pixels
                ? `${canvasBounds.width} × ${canvasBounds.height} px`
                : `${(canvasBounds.width / 100).toFixed(1)} × ${(canvasBounds.height / 100).toFixed(1)} mm`}
            </span>
            <span>
              {isEs ? "Asignadas" : "Assigned"}: {assignedCount}/{activeKeyboard.keys.length} ·{" "}
              {selectedKeyIds.length > 0
                ? `${isEs ? "Selección" : "Selected"}: #${selectedKeyIds.slice(0, 5).join(", #")}${selectedKeyIds.length > 5 ? "…" : ""}`
                : isEs
                  ? "Sin selección"
                  : "No selection"}
            </span>
          </div>
        </div>

        {/* RIGHT INSPECTOR: Key Properties & Keyboard Properties */}
        <div className="flex min-h-0 flex-col rounded-lg border border-border bg-card">
          <div className="grid grid-cols-2 border-b border-border text-xs font-medium">
            <button
              type="button"
              className={`py-2 text-center ${
                rightTab === "key"
                  ? "border-b-2 border-primary bg-primary/5 text-primary"
                  : "text-muted-foreground"
              }`}
              onClick={() => setRightTab("key")}
            >
              {isEs ? "Propiedades de Tecla" : "Key Properties"}
              {selectedKeyIds.length > 1 ? ` (${selectedKeyIds.length})` : ""}
            </button>
            <button
              type="button"
              className={`py-2 text-center ${
                rightTab === "keyboard"
                  ? "border-b-2 border-primary bg-primary/5 text-primary"
                  : "text-muted-foreground"
              }`}
              onClick={() => setRightTab("keyboard")}
            >
              {isEs ? "Teclado / Plantilla" : "Keyboard / Overlay"}
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
            {rightTab === "key" && !primarySelectedKey && (
              <p className="py-8 text-center text-muted-foreground">
                {isEs
                  ? "Selecciona una o más teclas en el teclado para editar sus propiedades."
                  : "Select one or more keys on the canvas to edit properties."}
              </p>
            )}

            {rightTab === "key" && primarySelectedKey && (
              <>
                {/* Quick Style Presets */}
                <div>
                  <div className="mb-1 font-semibold text-muted-foreground">
                    {isEs ? "Estilos rápidos" : "Style Presets"}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {capability.styles.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        className="rounded border border-border px-2 py-0.5 text-[11px] hover:border-primary"
                        style={{
                          backgroundColor: st.colour1,
                          color: st.fontColour ?? "#000",
                        }}
                        onClick={() => updateSelectedKeys((k) => applyStylePreset(k, st))}
                      >
                        {isEs ? st.descriptionEs : st.description}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Behaviour */}
                <div className="space-y-1.5 border-t border-border pt-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-muted-foreground">
                      {isEs ? "Comportamiento" : "Behaviour"}
                    </span>
                    <label className="flex items-center gap-1.5 text-[11px]">
                      <input
                        type="checkbox"
                        checked={primarySelectedKey.enabled}
                        onChange={(e) =>
                          updateSelectedKeys((k) => ({ ...k, enabled: e.target.checked }))
                        }
                      />
                      {isEs ? "Habilitada" : "Enabled"}
                    </label>
                  </div>

                  <div>
                    <div className="mb-0.5 block text-[11px] text-muted-foreground">
                      {isEs ? "Operación" : "Operation"}
                    </div>
                    <select
                      className={INPUT_CLS}
                      value={primarySelectedKey.operationId}
                      onChange={(e) => {
                        const opId = Number.parseInt(e.target.value, 10);
                        const op = getKeyboardOperation(opId);
                        updateSelectedKeys((k) => ({
                          ...k,
                          operationId: opId,
                          reference1: op?.default1 ?? 0,
                          reference2: op?.default2 ?? 0,
                          mainText: k.mainText || (op ? (isEs ? op.nameEs : op.name) : ""),
                        }));
                      }}
                    >
                      <option value={0}>— {isEs ? "Sin asignar" : "Unassigned"} —</option>
                      {KEYBOARD_OPERATION_CATEGORIES.map((cat) => {
                        const ops = KEYBOARD_OPERATIONS.filter(
                          (o) =>
                            o.categoryId === cat.id && capability.allowedOperations.includes(o.id),
                        );
                        if (ops.length === 0) return null;
                        return (
                          <optgroup key={cat.id} label={isEs ? cat.nameEs : cat.name}>
                            {ops.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.id} - {isEs ? o.nameEs : o.name}
                              </option>
                            ))}
                          </optgroup>
                        );
                      })}
                    </select>
                  </div>

                  {(() => {
                    const op = getKeyboardOperation(primarySelectedKey.operationId);
                    if (!op || (!op.reference1 && !op.reference2)) return null;
                    return (
                      <div className="grid grid-cols-2 gap-2">
                        {op.reference1 && (
                          <div>
                            <div className="mb-0.5 block text-[10px] text-muted-foreground">
                              {op.reference1} ({op.minRange1}..{op.maxRange1})
                            </div>
                            <input
                              type="number"
                              className={INPUT_CLS}
                              value={primarySelectedKey.reference1}
                              min={op.minRange1}
                              max={op.maxRange1}
                              onChange={(e) =>
                                updateSelectedKeys((k) => ({
                                  ...k,
                                  reference1: Number.parseInt(e.target.value, 10) || 0,
                                }))
                              }
                            />
                          </div>
                        )}
                        {op.reference2 && (
                          <div>
                            <div className="mb-0.5 block text-[10px] text-muted-foreground">
                              {op.reference2} ({op.minRange2}..{op.maxRange2})
                            </div>
                            <input
                              type="number"
                              className={INPUT_CLS}
                              value={primarySelectedKey.reference2}
                              min={op.minRange2}
                              max={op.maxRange2}
                              onChange={(e) => {
                                const val = Number.parseInt(e.target.value, 10) || 0;
                                updateSelectedKeys((k) => ({
                                  ...k,
                                  reference2: val,
                                  pluNumber: op.id === 300 ? String(val) : k.pluNumber,
                                }));
                              }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Text & 9-point Alignment */}
                <div className="space-y-1.5 border-t border-border pt-2">
                  <div className="font-semibold text-muted-foreground">
                    {isEs ? "Texto y alineación" : "Text & Alignment"}
                  </div>
                  <textarea
                    rows={2}
                    className={INPUT_CLS}
                    placeholder={isEs ? "Texto de la tecla..." : "Key text..."}
                    value={primarySelectedKey.mainText}
                    onChange={(e) =>
                      updateSelectedKeys((k) => ({ ...k, mainText: e.target.value }))
                    }
                  />
                  <div className="grid grid-cols-3 gap-1">
                    {([0, 1, 2, 3, 4, 5, 6, 7, 8] as KeyTextAlignment[]).map((al) => (
                      <button
                        key={al}
                        type="button"
                        className={`rounded border py-0.5 text-[10px] ${
                          primarySelectedKey.alignment === al
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border hover:bg-muted"
                        }`}
                        onClick={() => updateSelectedKeys((k) => ({ ...k, alignment: al }))}
                      >
                        {["↖", "↑", "↗", "←", "•", "→", "↙", "↓", "↘"][al]}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {isEs ? "Letra 1" : "Letter 1"}
                      </div>
                      <input
                        type="text"
                        className={INPUT_CLS}
                        value={primarySelectedKey.letter1}
                        onChange={(e) =>
                          updateSelectedKeys((k) => ({ ...k, letter1: e.target.value }))
                        }
                      />
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {isEs ? "Letra 2" : "Letter 2"}
                      </div>
                      <input
                        type="text"
                        className={INPUT_CLS}
                        value={primarySelectedKey.letter2}
                        onChange={(e) =>
                          updateSelectedKeys((k) => ({ ...k, letter2: e.target.value }))
                        }
                      />
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">PLU #</div>
                      <input
                        type="text"
                        className={INPUT_CLS}
                        value={primarySelectedKey.pluNumber}
                        onChange={(e) =>
                          updateSelectedKeys((k) => ({ ...k, pluNumber: e.target.value }))
                        }
                      />
                    </div>
                  </div>
                </div>

                {/* Font */}
                <div className="space-y-1.5 border-t border-border pt-2">
                  <div className="font-semibold text-muted-foreground">
                    {isEs ? "Fuente" : "Font"}
                  </div>
                  <div className="grid grid-cols-[1fr_70px] gap-1.5">
                    <select
                      className={INPUT_CLS}
                      value={primarySelectedKey.font.name}
                      onChange={(e) =>
                        updateSelectedKeys((k) => ({
                          ...k,
                          font: { ...k.font, name: e.target.value },
                        }))
                      }
                    >
                      {FONT_FAMILIES.map((ff) => (
                        <option key={ff} value={ff}>
                          {ff}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={6}
                      max={48}
                      className={INPUT_CLS}
                      value={primarySelectedKey.font.size}
                      onChange={(e) =>
                        updateSelectedKeys((k) => ({
                          ...k,
                          font: {
                            ...k.font,
                            size: Math.max(6, Number.parseInt(e.target.value, 10) || 10),
                          },
                        }))
                      }
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant={primarySelectedKey.font.bold ? "default" : "outline"}
                      className="h-7 w-7 p-0"
                      onClick={() =>
                        updateSelectedKeys((k) => ({
                          ...k,
                          font: { ...k.font, bold: !k.font.bold },
                        }))
                      }
                    >
                      <Bold className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant={primarySelectedKey.font.italic ? "default" : "outline"}
                      className="h-7 w-7 p-0"
                      onClick={() =>
                        updateSelectedKeys((k) => ({
                          ...k,
                          font: { ...k.font, italic: !k.font.italic },
                        }))
                      }
                    >
                      <Italic className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant={primarySelectedKey.font.underline ? "default" : "outline"}
                      className="h-7 w-7 p-0"
                      onClick={() =>
                        updateSelectedKeys((k) => ({
                          ...k,
                          font: { ...k.font, underline: !k.font.underline },
                        }))
                      }
                    >
                      <Underline className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant={primarySelectedKey.font.strikeout ? "default" : "outline"}
                      className="h-7 w-7 p-0"
                      onClick={() =>
                        updateSelectedKeys((k) => ({
                          ...k,
                          font: { ...k.font, strikeout: !k.font.strikeout },
                        }))
                      }
                    >
                      <Strikethrough className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-1.5"
                      onClick={() =>
                        updateSelectedKeys((k) => ({
                          ...k,
                          font: { ...k.font, size: Math.max(6, k.font.size - 1) },
                        }))
                      }
                    >
                      <Minus className="h-3 w-3" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-1.5"
                      onClick={() =>
                        updateSelectedKeys((k) => ({
                          ...k,
                          font: { ...k.font, size: Math.min(48, k.font.size + 1) },
                        }))
                      }
                    >
                      <Plus className="h-3 w-3" />
                    </Button>
                    <input
                      type="color"
                      className="ml-auto h-7 w-8 cursor-pointer rounded border border-border"
                      title={isEs ? "Color de texto" : "Text Colour"}
                      value={primarySelectedKey.font.colour}
                      onChange={(e) =>
                        updateSelectedKeys((k) => ({
                          ...k,
                          font: { ...k.font, colour: e.target.value.toUpperCase() },
                        }))
                      }
                    />
                  </div>
                </div>

                {/* Appearance */}
                <div className="space-y-1.5 border-t border-border pt-2">
                  <div className="font-semibold text-muted-foreground">
                    {isEs ? "Apariencia" : "Appearance"}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {isEs ? "Color relleno" : "Fill Colour"}
                      </div>
                      <input
                        type="color"
                        className="h-7 w-full cursor-pointer rounded border border-border"
                        value={primarySelectedKey.appearance.colour1}
                        onChange={(e) =>
                          updateSelectedKeys((k) => ({
                            ...k,
                            appearance: { ...k.appearance, colour1: e.target.value.toUpperCase() },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {isEs ? "Color degradado" : "Gradient Colour"}
                      </div>
                      <input
                        type="color"
                        className="h-7 w-full cursor-pointer rounded border border-border"
                        value={primarySelectedKey.appearance.colour2}
                        onChange={(e) =>
                          updateSelectedKeys((k) => ({
                            ...k,
                            appearance: { ...k.appearance, colour2: e.target.value.toUpperCase() },
                          }))
                        }
                      />
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted-foreground">
                      {isEs ? "Estilo de degradado" : "Gradient Style"}
                    </div>
                    <select
                      className={INPUT_CLS}
                      value={primarySelectedKey.appearance.gradientStyle}
                      onChange={(e) =>
                        updateSelectedKeys((k) => ({
                          ...k,
                          appearance: {
                            ...k.appearance,
                            gradientStyle: Number.parseInt(e.target.value, 10) as KeyGradientStyle,
                          },
                        }))
                      }
                    >
                      <option value={0}>{isEs ? "Ninguno" : "None"}</option>
                      <option value={1}>{isEs ? "Horizontal" : "Horizontal"}</option>
                      <option value={2}>{isEs ? "Vertical" : "Vertical"}</option>
                      <option value={3}>{isEs ? "Diagonal adelante" : "Forward Diagonal"}</option>
                      <option value={4}>{isEs ? "Diagonal atrás" : "Reverse Diagonal"}</option>
                      <option value={5}>{isEs ? "Central" : "Central"}</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1 text-[11px]"
                      onClick={() => keyImgInputRef.current?.click()}
                    >
                      <ImagePlus className="mr-1 h-3.5 w-3.5" />
                      {primarySelectedKey.appearance.backgroundImage
                        ? primarySelectedKey.appearance.backgroundImage
                        : isEs
                          ? "Imagen de fondo"
                          : "Background Image"}
                    </Button>
                    {primarySelectedKey.appearance.backgroundImage && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          updateSelectedKeys((k) => ({
                            ...k,
                            appearance: { ...k.appearance, backgroundImage: "" },
                          }))
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                  <select
                    className={INPUT_CLS}
                    value={primarySelectedKey.appearance.layout}
                    onChange={(e) =>
                      updateSelectedKeys((k) => ({
                        ...k,
                        appearance: {
                          ...k.appearance,
                          layout: Number.parseInt(e.target.value, 10) as KeyImageLayout,
                        },
                      }))
                    }
                  >
                    <option value={0}>{isEs ? "Imagen: Ninguno" : "Image: None"}</option>
                    <option value={1}>{isEs ? "Imagen: Mosaico" : "Image: Tile"}</option>
                    <option value={2}>{isEs ? "Imagen: Centro" : "Image: Centre"}</option>
                    <option value={3}>{isEs ? "Imagen: Estirar" : "Image: Stretch"}</option>
                    <option value={4}>{isEs ? "Imagen: Zoom" : "Image: Zoom"}</option>
                  </select>
                </div>

                {/* Border */}
                <div className="space-y-1.5 border-t border-border pt-2">
                  <div className="font-semibold text-muted-foreground">
                    {isEs ? "Borde" : "Border"}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {isEs ? "Color" : "Colour"}
                      </div>
                      <input
                        type="color"
                        className="h-7 w-full cursor-pointer rounded border border-border"
                        value={primarySelectedKey.border.colour}
                        onChange={(e) =>
                          updateSelectedKeys((k) => ({
                            ...k,
                            border: { ...k.border, colour: e.target.value.toUpperCase() },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {isEs ? "Grosor" : "Width"}
                      </div>
                      <input
                        type="number"
                        min={0}
                        className={INPUT_CLS}
                        value={primarySelectedKey.border.thickness}
                        onChange={(e) =>
                          updateSelectedKeys((k) => ({
                            ...k,
                            border: {
                              ...k.border,
                              thickness: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                            },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <div className="text-[10px] text-muted-foreground">
                        {isEs ? "Radio" : "Radius"}
                      </div>
                      <input
                        type="number"
                        min={0}
                        className={INPUT_CLS}
                        value={primarySelectedKey.border.radius}
                        onChange={(e) =>
                          updateSelectedKeys((k) => ({
                            ...k,
                            border: {
                              ...k.border,
                              radius: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                            },
                          }))
                        }
                      />
                    </div>
                  </div>
                  <select
                    className={INPUT_CLS}
                    value={primarySelectedKey.border.style}
                    onChange={(e) =>
                      updateSelectedKeys((k) => ({
                        ...k,
                        border: {
                          ...k.border,
                          style: Number.parseInt(e.target.value, 10) as KeyBorderStyle,
                        },
                      }))
                    }
                  >
                    <option value={0}>{isEs ? "Sin borde" : "None"}</option>
                    <option value={1}>{isEs ? "Sólido" : "Solid"}</option>
                    <option value={2}>{isEs ? "Guion" : "Dash"}</option>
                    <option value={3}>{isEs ? "Guion-Punto" : "Dash Dot"}</option>
                    <option value={4}>{isEs ? "Guion-Punto-Punto" : "Dash Dot Dot"}</option>
                  </select>
                </div>

                {/* Padding & Sound */}
                <div className="space-y-1.5 border-t border-border pt-2">
                  <div className="font-semibold text-muted-foreground">
                    {isEs ? "Relleno (Padding) y Sonido" : "Padding & Sound"}
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {(["left", "top", "right", "bottom"] as const).map((side) => (
                      <div key={side}>
                        <div className="text-[9px] uppercase text-muted-foreground">{side}</div>
                        <input
                          type="number"
                          min={0}
                          className={INPUT_CLS}
                          value={primarySelectedKey.padding[side]}
                          onChange={(e) =>
                            updateSelectedKeys((k) => ({
                              ...k,
                              padding: {
                                ...k.padding,
                                [side]: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                              },
                            }))
                          }
                        />
                      </div>
                    ))}
                  </div>
                  <input
                    type="text"
                    className={INPUT_CLS}
                    placeholder={
                      isEs ? "Archivo de sonido (opcional)..." : "Sound file (optional)..."
                    }
                    value={primarySelectedKey.soundFilename}
                    onChange={(e) =>
                      updateSelectedKeys((k) => ({ ...k, soundFilename: e.target.value }))
                    }
                  />
                </div>
              </>
            )}

            {rightTab === "keyboard" && (
              <div className="space-y-2.5">
                <div>
                  <div className="mb-0.5 block text-[11px] text-muted-foreground">
                    {isEs ? "Nombre del diseño" : "Design Name"}
                  </div>
                  <input
                    type="text"
                    maxLength={100}
                    className={INPUT_CLS}
                    value={design.name}
                    onChange={(e) => commitDesign((prev) => ({ ...prev, name: e.target.value }))}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="mb-0.5 block text-[11px] text-muted-foreground">
                      {isEs ? "ID de Menú / Ref." : "Menu / Ref. ID"}
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={999999}
                      className={INPUT_CLS}
                      value={design.menuId}
                      onChange={(e) => {
                        const val = Math.max(1, Number.parseInt(e.target.value, 10) || 1);
                        commitDesign((prev) => ({
                          ...prev,
                          menuId: val,
                          keyboards: prev.keyboards.map((kb, idx) =>
                            idx === 0 ? { ...kb, reference: val } : kb,
                          ),
                        }));
                        if (activeKeyboardRef === design.keyboards[0]?.reference) {
                          setActiveKeyboardRef(val);
                        }
                      }}
                    />
                  </div>
                  <div>
                    <div className="mb-0.5 block text-[11px] text-muted-foreground">
                      {isEs ? "Nombre teclado activo" : "Active Keyboard Name"}
                    </div>
                    <input
                      type="text"
                      className={INPUT_CLS}
                      value={activeKeyboard.name}
                      onChange={(e) =>
                        updateActiveKeyboard((kb) => ({ ...kb, name: e.target.value }))
                      }
                    />
                  </div>
                </div>

                <div className="space-y-1.5 border-t border-border pt-2">
                  <div className="font-semibold text-muted-foreground">
                    {isEs ? "Imagen de fondo de plantilla" : "Overlay Background Image"}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1 text-[11px]"
                      onClick={() => overlayImgInputRef.current?.click()}
                    >
                      <ImagePlus className="mr-1 h-3.5 w-3.5" />
                      {activeKeyboard.overlay.backgroundImage ||
                        (isEs ? "Seleccionar imagen..." : "Choose image...")}
                    </Button>
                    {activeKeyboard.overlay.backgroundImage && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          updateActiveKeyboard((kb) => ({
                            ...kb,
                            overlay: { ...kb.overlay, backgroundImage: "" },
                          }))
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5 border-t border-border pt-2">
                  <div className="font-semibold text-muted-foreground">
                    {isEs ? "Márgenes y espaciado" : "Margins & Spacing"} (
                    {capability.pixels ? "px" : "0.01 mm"})
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ["marginLeft", isEs ? "Margen izq." : "Margin Left"],
                        ["marginRight", isEs ? "Margen der." : "Margin Right"],
                        ["marginTop", isEs ? "Margen sup." : "Margin Top"],
                        ["marginBottom", isEs ? "Margen inf." : "Margin Bottom"],
                        ["horizontalGap", isEs ? "Espacio horiz." : "Horiz. Gap"],
                        ["verticalGap", isEs ? "Espacio vert." : "Vert. Gap"],
                      ] as const
                    ).map(([field, label]) => (
                      <div key={field}>
                        <div className="text-[10px] text-muted-foreground">{label}</div>
                        <input
                          type="number"
                          min={0}
                          className={INPUT_CLS}
                          value={activeKeyboard.overlay[field]}
                          onChange={(e) =>
                            updateActiveKeyboard((kb) => ({
                              ...kb,
                              overlay: {
                                ...kb.overlay,
                                [field]: Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                              },
                            }))
                          }
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          className="fixed z-50 w-44 rounded-md border border-border bg-card p-1 text-xs shadow-xl"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseLeave={() => setContextMenu(null)}
        >
          <button
            type="button"
            className="w-full rounded px-2 py-1 text-left hover:bg-muted"
            onClick={() => {
              handleCut();
              setContextMenu(null);
            }}
          >
            {isEs ? "Cortar" : "Cut"}
          </button>
          <button
            type="button"
            className="w-full rounded px-2 py-1 text-left hover:bg-muted"
            onClick={() => {
              handleCopy();
              setContextMenu(null);
            }}
          >
            {isEs ? "Copiar" : "Copy"}
          </button>
          <button
            type="button"
            disabled={!clipboardKey}
            className="w-full rounded px-2 py-1 text-left hover:bg-muted disabled:opacity-40"
            onClick={() => {
              handlePaste("all");
              setContextMenu(null);
            }}
          >
            {isEs ? "Pegar todo" : "Paste All"}
          </button>
          <button
            type="button"
            disabled={!clipboardKey}
            className="w-full rounded px-2 py-1 text-left hover:bg-muted disabled:opacity-40"
            onClick={() => {
              handlePaste("style");
              setContextMenu(null);
            }}
          >
            {isEs ? "Pegar solo estilo" : "Paste Style Only"}
          </button>
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            disabled={!groupCheck.allowed}
            className="w-full rounded px-2 py-1 text-left hover:bg-muted disabled:opacity-40"
            onClick={() => {
              handleGroupSelected();
              setContextMenu(null);
            }}
          >
            {isEs ? "Agrupar teclas" : "Group Keys"}
          </button>
          <button
            type="button"
            disabled={!primarySelectedKey || primarySelectedKey.contains.length === 0}
            className="w-full rounded px-2 py-1 text-left hover:bg-muted disabled:opacity-40"
            onClick={() => {
              handleUngroupSelected();
              setContextMenu(null);
            }}
          >
            {isEs ? "Desagrupar tecla" : "Ungroup Key"}
          </button>
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            className="w-full rounded px-2 py-1 text-left hover:bg-muted"
            onClick={() => {
              updateSelectedKeys((k) => clearKeyStyle(k, capability));
              setContextMenu(null);
            }}
          >
            {isEs ? "Limpiar estilo" : "Clear Style"}
          </button>
          <button
            type="button"
            className="w-full rounded px-2 py-1 text-left hover:bg-muted"
            onClick={() => {
              updateSelectedKeys(clearKeyOperation);
              setContextMenu(null);
            }}
          >
            {isEs ? "Limpiar operación" : "Clear Operation"}
          </button>
        </div>
      )}

      {/* New Design Dialog */}
      <Dialog
        open={showNewDialog}
        onClose={() => setShowNewDialog(false)}
        title={isEs ? "Crear nuevo diseño de teclado" : "Create New Keyboard Design"}
      >
        <div className="space-y-3 text-xs">
          <div>
            <div className="mb-1 block font-medium">
              {isEs ? "Serie de báscula" : "Scale Series"}
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {(["XS", "XM", "M", "IM"] as const).map((fam) => (
                <button
                  key={fam}
                  type="button"
                  className={`rounded-md border py-1.5 font-medium ${
                    newScaleFamily === fam
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border hover:bg-muted"
                  }`}
                  onClick={() => {
                    setNewScaleFamily(fam);
                    const first = KEYBOARD_CAPABILITY_PROFILES.find((p) => p.scaleFamily === fam);
                    if (first) setNewCapabilityId(first.id);
                  }}
                >
                  {fam} Series
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1 block font-medium">
              {isEs ? "Tipo / Variante de teclado" : "Keyboard Type / Variant"}
            </div>
            <select
              className={INPUT_CLS}
              value={newCapabilityId}
              onChange={(e) => setNewCapabilityId(e.target.value)}
            >
              {familyProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {isEs ? p.variantNameEs : p.variantName} ({p.defaultColumns}×{p.defaultRows}, Type{" "}
                  {p.keyboardType})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-[1fr_110px] gap-2">
            <div>
              <div className="mb-1 block font-medium">
                {isEs ? "Nombre del diseño" : "Design Name"}
              </div>
              <input
                type="text"
                className={INPUT_CLS}
                value={newDesignName}
                onChange={(e) => setNewDesignName(e.target.value)}
              />
            </div>
            <div>
              <div className="mb-1 block font-medium">
                {isEs ? "ID / Referencia" : "Reference ID"}
              </div>
              <input
                type="number"
                min={1}
                max={999999}
                className={INPUT_CLS}
                value={newMenuId}
                onChange={(e) =>
                  setNewMenuId(Math.max(1, Number.parseInt(e.target.value, 10) || 1))
                }
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" size="sm" onClick={() => setShowNewDialog(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="default" size="sm" onClick={handleCreateNewDesign}>
              {isEs ? "Crear diseño" : "Create Design"}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Create Submenu Dialog */}
      <Dialog
        open={showSubMenuDialog}
        onClose={() => setShowSubMenuDialog(false)}
        title={isEs ? "Crear nuevo submenú" : "Create New Submenu"}
      >
        <div className="space-y-3 text-xs">
          <div>
            <div className="mb-1 block font-medium">
              {isEs ? "Nombre del submenú" : "Submenu Name"}
            </div>
            <input
              type="text"
              className={INPUT_CLS}
              value={newSubMenuName}
              onChange={(e) => setNewSubMenuName(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowSubMenuDialog(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={() => {
                const { design: nextDesign, subMenu } = createSubMenuInDesign(
                  design,
                  newSubMenuName,
                  true,
                );
                commitDesign(() => nextDesign);
                setActiveKeyboardRef(subMenu.reference);
                setSelectedKeyIds([]);
                setShowSubMenuDialog(false);
              }}
            >
              {isEs ? "Crear" : "Create"}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Convert Design Dialog */}
      <Dialog
        open={showConvertDialog}
        onClose={() => setShowConvertDialog(false)}
        title={isEs ? "Convertir diseño de teclado" : "Convert Keyboard Design"}
      >
        <div className="space-y-3 text-xs">
          <p className="text-muted-foreground">
            {isEs
              ? "Convierte el diseño actual a otro modelo o variante de teclado. Las operaciones no soportadas por el destino se omitirán con advertencia."
              : "Convert the current design to another scale model or keyboard variant. Unsupported operations will be cleared with a warning."}
          </p>
          <select
            className={INPUT_CLS}
            value={convertTargetCapId}
            onChange={(e) => setConvertTargetCapId(e.target.value)}
          >
            {KEYBOARD_CAPABILITY_PROFILES.filter((p) => p.id !== capability.id).map((p) => (
              <option key={p.id} value={p.id}>
                {p.scaleName} — {isEs ? p.variantNameEs : p.variantName}
              </option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowConvertDialog(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={() => {
                const res = convertKeyboardDesign(design, convertTargetCapId);
                const nextList = [...savedDesigns, res.design];
                setDesign(res.design);
                setActiveKeyboardRef(res.design.keyboards[0]?.reference ?? 1);
                setSelectedKeyIds([]);
                setShowConvertDialog(false);
                void persistAllDesigns(
                  nextList,
                  isEs
                    ? `Convertido (${res.mappedKeys} teclas mapeadas, ${res.warnings.length} aviso(s)).`
                    : `Converted (${res.mappedKeys} keys mapped, ${res.warnings.length} warning(s)).`,
                  [res.design],
                );
              }}
            >
              {isEs ? "Convertir" : "Convert"}
            </Button>
          </div>
        </div>
      </Dialog>

      {/* Print Design Dialog (with Cutting Guides & Calibration) */}
      <Dialog
        open={showPrintDialog}
        onClose={() => setShowPrintDialog(false)}
        title={isEs ? "Imprimir plantilla de teclado (1:1)" : "Print Keyboard Overlay (1:1)"}
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div>
              <div className="mb-0.5 block text-[11px] text-muted-foreground">
                {isEs ? "Orientación" : "Orientation"}
              </div>
              <select
                className={INPUT_CLS}
                value={printOrientation}
                onChange={(e) => setPrintOrientation(e.target.value as "portrait" | "landscape")}
              >
                <option value="landscape">{isEs ? "Horizontal" : "Landscape"}</option>
                <option value="portrait">{isEs ? "Vertical" : "Portrait"}</option>
              </select>
            </div>
            <div>
              <div className="mb-0.5 block text-[11px] text-muted-foreground">
                {isEs ? "Unidades" : "Units"}
              </div>
              <select
                className={INPUT_CLS}
                value={printUnits}
                onChange={(e) => setPrintUnits(e.target.value as "mm" | "in")}
              >
                <option value="mm">{isEs ? "Milímetros (mm)" : "Millimeters (mm)"}</option>
                <option value="in">{isEs ? "Pulgadas (in)" : "Inches (in)"}</option>
              </select>
            </div>
            <div>
              <div className="mb-0.5 block text-[11px] text-muted-foreground">
                {isEs ? "Ancho calibrado" : "Calibrated Width"} ({printUnits})
              </div>
              <input
                type="number"
                step="0.5"
                className={INPUT_CLS}
                value={
                  printUnits === "mm" ? printWidthMm : Math.round((printWidthMm / 25.4) * 100) / 100
                }
                onChange={(e) => {
                  const val = Number.parseFloat(e.target.value) || 100;
                  setPrintWidthMm(printUnits === "mm" ? val : Math.round(val * 25.4 * 10) / 10);
                }}
              />
            </div>
            <div className="flex items-end">
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                onClick={() =>
                  setPrintWidthMm(getNaturalOverlayWidthMm(activeKeyboard, capability))
                }
              >
                {isEs ? "Restablecer" : "Reset Width"}
              </Button>
            </div>
          </div>

          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={printCuttingGuides}
              onChange={(e) => setPrintCuttingGuides(e.target.checked)}
            />
            {isEs
              ? "Imprimir guías de corte (contorno físico + marcas de esquina)"
              : "Print Cutting Guides (physical outline + crop marks)"}
          </label>

          <div className="h-72 overflow-hidden rounded border border-border bg-white">
            <iframe
              title="Keyboard Print Preview"
              srcDoc={printPreviewHtml}
              className="h-full w-full border-0"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowPrintDialog(false)}>
              {t("common.close")}
            </Button>
            <Button variant="default" size="sm" onClick={handleExecutePrint}>
              <Printer className="mr-1 h-3.5 w-3.5" />
              {isEs ? "Imprimir" : "Print"}
            </Button>
          </div>
        </div>
      </Dialog>

      <SendKeyboardDialog
        open={showSendDialog}
        design={design}
        scales={scales}
        branches={branches}
        departments={departments}
        plus={plus}
        onClose={() => setShowSendDialog(false)}
        onStatus={onStatus}
      />

      <ImportKeyboardDialog
        open={showImportScaleDialog}
        scales={scales}
        branches={branches}
        plus={plus}
        departments={departments}
        existingDesigns={savedDesigns}
        onImported={handleImportedFromScale}
        onClose={() => setShowImportScaleDialog(false)}
        onStatus={onStatus}
      />
    </div>
  );
}
