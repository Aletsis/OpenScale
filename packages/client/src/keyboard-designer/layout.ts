import type { PasteSpecialMode } from "./operations-catalog.js";
import {
  type KeyStylePreset,
  type KeyboardCapabilityProfile,
  type KeyboardDesignModel,
  type KeyboardKeyModel,
  type KeyboardPageModel,
  getKeyboardCapabilityProfile,
} from "./profiles.js";

// ---------------------------------------------------------------------------
// Color Helpers (.NET signed 32-bit ARGB <-> #RRGGBB)
// ---------------------------------------------------------------------------

export function argbIntToHex(argb: number): string {
  const unsigned = argb >>> 0;
  const r = (unsigned >> 16) & 0xff;
  const g = (unsigned >> 8) & 0xff;
  const b = unsigned & 0xff;
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b
    .toString(16)
    .padStart(2, "0")}`.toUpperCase();
}

export function hexToArgbInt(hex: string): number {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(clean)) {
    return -1; // white fallback
  }
  const rgb = Number.parseInt(clean, 16);
  const argb = 0xff000000 | rgb | 0; // signed 32-bit int
  return argb;
}

// ---------------------------------------------------------------------------
// Design & Key Creation
// ---------------------------------------------------------------------------

export function createDefaultKey(
  id: number,
  capability: KeyboardCapabilityProfile,
): KeyboardKeyModel {
  const override = capability.initialKeyOverrides?.[id];
  const styleId = override?.styleId ?? 1;
  const style = capability.styles.find((s) => s.id === styleId) ?? capability.styles[0];

  return {
    id,
    styleId,
    enabled: override?.enabled ?? style?.enabled ?? true,
    operationId: 0,
    reference1: 0,
    reference2: 0,
    mainText: override?.mainText ?? "",
    alignment: 4,
    pluNumber: "",
    letter1: override?.letter1 ?? "",
    letter2: override?.letter2 ?? "",
    font: {
      ...capability.defaultFont,
      colour: style?.fontColour ?? capability.defaultFont.colour,
      bold: style?.fontBold ?? capability.defaultFont.bold,
      size: style?.fontSize ?? capability.defaultFont.size,
    },
    appearance: {
      colour1: style?.colour1 ?? "#FFFFFF",
      colour2: style?.colour2 ?? "#E5E7EB",
      gradientStyle: style?.gradientStyle ?? 0,
      backgroundImage: "",
      layout: 2,
    },
    border: {
      ...capability.defaultBorder,
      colour: style?.borderColour ?? capability.defaultBorder.colour,
    },
    padding: { left: 2, top: 2, right: 2, bottom: 2 },
    soundFilename: "",
    contains: override?.contains ? [...override.contains] : [],
  };
}

export function createKeyboardPage(
  capability: KeyboardCapabilityProfile,
  reference: number,
  name: string,
  unassigned = false,
): KeyboardPageModel {
  const cols = capability.defaultColumns;
  const rows = capability.defaultRows;
  const total = cols * rows;
  const keys: KeyboardKeyModel[] = [];

  for (let id = 1; id <= total; id += 1) {
    keys.push(createDefaultKey(id, capability));
  }

  // Remove child keys that are pre-grouped into another key (e.g. XS 58-key key 60 inside 59)
  const containedIds = new Set<number>();
  for (const key of keys) {
    for (const childId of key.contains) {
      containedIds.add(childId);
    }
  }
  const filteredKeys = keys.filter((k) => !containedIds.has(k.id));

  return {
    reference,
    name,
    unassigned,
    overlay: { ...capability.defaultOverlay },
    keys: filteredKeys,
  };
}

export function createKeyboardDesign(
  capabilityId: string,
  name: string,
  menuId = 1,
): KeyboardDesignModel {
  const capability = getKeyboardCapabilityProfile(capabilityId);
  const safeName = name.trim() || `${capability.scaleName} ${capability.variantName}`;
  const rootPage = createKeyboardPage(capability, menuId, safeName, false);
  return {
    id: `kbd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    menuId,
    name: safeName,
    capabilityId: capability.id,
    keyboardType: capability.keyboardType,
    pages: 1,
    keyboards: [rootPage],
    images: {},
    updatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Geometry & Grid Layout Computation
// ---------------------------------------------------------------------------

export interface KeyRect {
  keyId: number;
  x: number;
  y: number;
  width: number;
  height: number;
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
}

export interface CanvasBounds {
  width: number;
  height: number;
}

export function getOverlayCanvasBounds(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): CanvasBounds {
  let maxX = 0;
  let maxY = 0;
  for (const pt of capability.outlinePoints) {
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  const ov = keyboard.overlay;
  const gridW =
    ov.marginLeft +
    ov.marginRight +
    ov.columns * ov.keyWidth +
    Math.max(0, ov.columns - 1) * ov.horizontalGap;
  const gridH =
    ov.marginTop +
    ov.marginBottom +
    ov.rows * ov.keyHeight +
    Math.max(0, ov.rows - 1) * ov.verticalGap;

  return {
    width: Math.max(maxX, gridW, 100),
    height: Math.max(maxY, gridH, 100),
  };
}

export function keyIdToRowCol(keyId: number, columns: number): { row: number; col: number } {
  const idx = Math.max(0, keyId - 1);
  return {
    row: Math.floor(idx / columns),
    col: idx % columns,
  };
}

export function computeKeyRects(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): KeyRect[] {
  const ov = keyboard.overlay;
  const cols = Math.max(1, ov.columns);
  const rows = Math.max(1, ov.rows);

  // For dynamic auto-layout (XM Touch), fit keys neatly inside outline bounds
  let cellW = ov.keyWidth;
  let cellH = ov.keyHeight;
  if (capability.autoLayout === 2) {
    const bounds = getOverlayCanvasBounds(keyboard, capability);
    const availW =
      bounds.width - ov.marginLeft - ov.marginRight - Math.max(0, cols - 1) * ov.horizontalGap;
    const availH =
      bounds.height - ov.marginTop - ov.marginBottom - Math.max(0, rows - 1) * ov.verticalGap;
    if (availW > 0 && availH > 0) {
      cellW = Math.floor(availW / cols);
      cellH = Math.floor(availH / rows);
    }
  }

  const rects: KeyRect[] = [];
  for (const key of keyboard.keys) {
    const allIds = [key.id, ...key.contains];
    let minRow = Number.POSITIVE_INFINITY;
    let maxRow = Number.NEGATIVE_INFINITY;
    let minCol = Number.POSITIVE_INFINITY;
    let maxCol = Number.NEGATIVE_INFINITY;

    for (const id of allIds) {
      const { row, col } = keyIdToRowCol(id, cols);
      if (row < minRow) minRow = row;
      if (row > maxRow) maxRow = row;
      if (col < minCol) minCol = col;
      if (col > maxCol) maxCol = col;
    }

    const rowSpan = maxRow - minRow + 1;
    const colSpan = maxCol - minCol + 1;
    const x = ov.marginLeft + minCol * (cellW + ov.horizontalGap);
    const y = ov.marginTop + minRow * (cellH + ov.verticalGap);
    const width = colSpan * cellW + (colSpan - 1) * ov.horizontalGap;
    const height = rowSpan * cellH + (rowSpan - 1) * ov.verticalGap;

    rects.push({
      keyId: key.id,
      x,
      y,
      width,
      height,
      row: minRow,
      col: minCol,
      rowSpan,
      colSpan,
    });
  }

  return rects;
}

// ---------------------------------------------------------------------------
// Grouping & Ungrouping Keys (MXBusiness Group Keys / Ungroup Key)
// ---------------------------------------------------------------------------

export interface GroupCheckResult {
  allowed: boolean;
  reason?: string;
}

export function canGroupKeys(
  keyboard: KeyboardPageModel,
  selectedIds: number[],
  capability: KeyboardCapabilityProfile,
): GroupCheckResult {
  if (!capability.allowGrouping) {
    return { allowed: false, reason: "Grouping is not allowed for this keyboard type." };
  }
  if (selectedIds.length < 2) {
    return { allowed: false, reason: "Select at least two keys to group." };
  }

  const selectedKeys = keyboard.keys.filter((k) => selectedIds.includes(k.id));
  if (selectedKeys.length !== selectedIds.length) {
    return { allowed: false, reason: "Some selected keys were not found." };
  }

  // MXBusiness rule: singular operations cannot be grouped
  for (const key of selectedKeys) {
    if (capability.singularOperations.includes(key.operationId)) {
      return {
        allowed: false,
        reason: "One or more selected keys have a singular operation and cannot be grouped.",
      };
    }
  }

  // Must form a complete contiguous rectangle of grid cells
  const cols = Math.max(1, keyboard.overlay.columns);
  const allCells = new Set<number>();
  let minRow = Number.POSITIVE_INFINITY;
  let maxRow = Number.NEGATIVE_INFINITY;
  let minCol = Number.POSITIVE_INFINITY;
  let maxCol = Number.NEGATIVE_INFINITY;

  for (const key of selectedKeys) {
    for (const cellId of [key.id, ...key.contains]) {
      allCells.add(cellId);
      const { row, col } = keyIdToRowCol(cellId, cols);
      if (row < minRow) minRow = row;
      if (row > maxRow) maxRow = row;
      if (col < minCol) minCol = col;
      if (col > maxCol) maxCol = col;
    }
  }

  const expectedCount = (maxRow - minRow + 1) * (maxCol - minCol + 1);
  if (allCells.size !== expectedCount) {
    return {
      allowed: false,
      reason: "Selected keys must form a contiguous rectangle to be grouped.",
    };
  }

  return { allowed: true };
}

export function groupKeys(
  keyboard: KeyboardPageModel,
  selectedIds: number[],
  capability: KeyboardCapabilityProfile,
): { keyboard: KeyboardPageModel; mergedKeyId: number } | null {
  const check = canGroupKeys(keyboard, selectedIds, capability);
  if (!check.allowed) {
    return null;
  }

  const selectedKeys = keyboard.keys.filter((k) => selectedIds.includes(k.id));
  const allCellIds: number[] = [];
  for (const k of selectedKeys) {
    allCellIds.push(k.id, ...k.contains);
  }
  allCellIds.sort((a, b) => a - b);

  const primaryId = allCellIds[0] ?? selectedKeys[0]?.id ?? 1;
  const primarySource = selectedKeys.find((k) => k.id === primaryId) ?? selectedKeys[0];
  if (!primarySource) {
    return null;
  }
  const mergedKey: KeyboardKeyModel = {
    ...primarySource,
    id: primaryId,
    contains: allCellIds.slice(1),
  };

  const selectedSet = new Set(selectedIds);
  const remainingKeys = keyboard.keys.filter((k) => !selectedSet.has(k.id));
  remainingKeys.push(mergedKey);
  remainingKeys.sort((a, b) => a.id - b.id);

  return {
    keyboard: { ...keyboard, keys: remainingKeys },
    mergedKeyId: primaryId,
  };
}

export function ungroupKey(
  keyboard: KeyboardPageModel,
  keyId: number,
  capability: KeyboardCapabilityProfile,
): KeyboardPageModel {
  const target = keyboard.keys.find((k) => k.id === keyId);
  if (!target || target.contains.length === 0) {
    return keyboard;
  }

  const restoredChildren = target.contains.map((childId) => createDefaultKey(childId, capability));
  const updatedPrimary: KeyboardKeyModel = { ...target, contains: [] };

  const nextKeys = keyboard.keys
    .map((k) => (k.id === keyId ? updatedPrimary : k))
    .concat(restoredChildren)
    .sort((a, b) => a.id - b.id);

  return { ...keyboard, keys: nextKeys };
}

// ---------------------------------------------------------------------------
// Dynamic Rows / Columns (auto_layout = 2, XM Touch)
// ---------------------------------------------------------------------------

export function addKeyboardRow(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): KeyboardPageModel {
  if (capability.autoLayout !== 2 || keyboard.overlay.rows >= capability.maxRows) {
    return keyboard;
  }
  const cols = keyboard.overlay.columns;
  const newRowIdx = keyboard.overlay.rows;
  const newKeys: KeyboardKeyModel[] = [];
  for (let c = 0; c < cols; c += 1) {
    const id = newRowIdx * cols + c + 1;
    newKeys.push(createDefaultKey(id, capability));
  }
  return {
    ...keyboard,
    overlay: { ...keyboard.overlay, rows: keyboard.overlay.rows + 1 },
    keys: [...keyboard.keys, ...newKeys].sort((a, b) => a.id - b.id),
  };
}

export function removeKeyboardRow(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): { keyboard: KeyboardPageModel; error?: string } {
  if (capability.autoLayout !== 2 || keyboard.overlay.rows <= 1) {
    return { keyboard };
  }
  const cols = keyboard.overlay.columns;
  const lastRowStartId = (keyboard.overlay.rows - 1) * cols + 1;

  // Check if any grouped key spans across the boundary into the last row
  const hasGroupedInLastRow = keyboard.keys.some(
    (k) =>
      k.contains.length > 0 &&
      (k.id >= lastRowStartId || k.contains.some((c) => c >= lastRowStartId)),
  );
  if (hasGroupedInLastRow) {
    return {
      keyboard,
      error: "Ungroup the grouped keys in the last row before removing it.",
    };
  }

  return {
    keyboard: {
      ...keyboard,
      overlay: { ...keyboard.overlay, rows: keyboard.overlay.rows - 1 },
      keys: keyboard.keys.filter((k) => k.id < lastRowStartId),
    },
  };
}

export function addKeyboardColumn(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): { keyboard: KeyboardPageModel; error?: string } {
  if (capability.autoLayout !== 2 || keyboard.overlay.columns >= capability.maxColumns) {
    return { keyboard };
  }
  const oldCols = keyboard.overlay.columns;
  const newCols = oldCols + 1;
  const rows = keyboard.overlay.rows;

  const remapId = (id: number): number => {
    const { row, col } = keyIdToRowCol(id, oldCols);
    return row * newCols + col + 1;
  };

  const remappedKeys = keyboard.keys.map((k) => ({
    ...k,
    id: remapId(k.id),
    contains: k.contains.map(remapId),
  }));

  for (let r = 0; r < rows; r += 1) {
    const newId = r * newCols + newCols;
    remappedKeys.push(createDefaultKey(newId, capability));
  }

  return {
    keyboard: {
      ...keyboard,
      overlay: { ...keyboard.overlay, columns: newCols },
      keys: remappedKeys.sort((a, b) => a.id - b.id),
    },
  };
}

export function removeKeyboardColumn(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): { keyboard: KeyboardPageModel; error?: string } {
  if (capability.autoLayout !== 2 || keyboard.overlay.columns <= 1) {
    return { keyboard };
  }
  const oldCols = keyboard.overlay.columns;
  const newCols = oldCols - 1;

  const inLastCol = (id: number): boolean => keyIdToRowCol(id, oldCols).col === oldCols - 1;
  const hasGroupedInLastCol = keyboard.keys.some(
    (k) => k.contains.length > 0 && (inLastCol(k.id) || k.contains.some(inLastCol)),
  );
  if (hasGroupedInLastCol) {
    return {
      keyboard,
      error: "Ungroup the grouped keys in the last column before removing it.",
    };
  }

  const remapId = (id: number): number => {
    const { row, col } = keyIdToRowCol(id, oldCols);
    return row * newCols + col + 1;
  };

  const nextKeys = keyboard.keys
    .filter((k) => !inLastCol(k.id))
    .map((k) => ({
      ...k,
      id: remapId(k.id),
      contains: k.contains.map(remapId),
    }))
    .sort((a, b) => a.id - b.id);

  return {
    keyboard: {
      ...keyboard,
      overlay: { ...keyboard.overlay, columns: newCols },
      keys: nextKeys,
    },
  };
}

// ---------------------------------------------------------------------------
// Clipboard / Paste Special, Styles, Clear & Auto-Fit Text
// ---------------------------------------------------------------------------

export function pasteKeyProperties(
  target: KeyboardKeyModel,
  source: KeyboardKeyModel,
  mode: PasteSpecialMode,
): KeyboardKeyModel {
  switch (mode) {
    case "style":
      return {
        ...target,
        styleId: source.styleId,
        appearance: { ...source.appearance },
        border: { ...source.border },
        font: { ...source.font },
        padding: { ...source.padding },
        alignment: source.alignment,
      };
    case "font":
      return { ...target, font: { ...source.font } };
    case "border":
      return { ...target, border: { ...source.border } };
    case "operation":
      return {
        ...target,
        enabled: source.enabled,
        operationId: source.operationId,
        reference1: source.reference1,
        reference2: source.reference2,
        soundFilename: source.soundFilename,
      };
    case "text":
      return {
        ...target,
        mainText: source.mainText,
        alignment: source.alignment,
        pluNumber: source.pluNumber,
        letter1: source.letter1,
        letter2: source.letter2,
      };
    case "all":
      return {
        ...target,
        styleId: source.styleId,
        enabled: source.enabled,
        operationId: source.operationId,
        reference1: source.reference1,
        reference2: source.reference2,
        mainText: source.mainText,
        alignment: source.alignment,
        pluNumber: source.pluNumber,
        letter1: source.letter1,
        letter2: source.letter2,
        font: { ...source.font },
        appearance: { ...source.appearance },
        border: { ...source.border },
        padding: { ...source.padding },
        soundFilename: source.soundFilename,
      };
  }
}

export function clearKeyStyle(
  key: KeyboardKeyModel,
  capability: KeyboardCapabilityProfile,
): KeyboardKeyModel {
  const fresh = createDefaultKey(key.id, capability);
  return {
    ...key,
    styleId: 1,
    font: fresh.font,
    appearance: fresh.appearance,
    border: fresh.border,
    padding: fresh.padding,
    alignment: 4,
  };
}

export function clearKeyOperation(key: KeyboardKeyModel): KeyboardKeyModel {
  return {
    ...key,
    operationId: 0,
    reference1: 0,
    reference2: 0,
    pluNumber: "",
  };
}

export function applyStylePreset(key: KeyboardKeyModel, preset: KeyStylePreset): KeyboardKeyModel {
  return {
    ...key,
    styleId: preset.id,
    enabled: preset.enabled ?? key.enabled,
    appearance: {
      ...key.appearance,
      colour1: preset.colour1,
      colour2: preset.colour2 ?? key.appearance.colour2,
      gradientStyle: preset.gradientStyle ?? 0,
    },
    font: {
      ...key.font,
      colour: preset.fontColour ?? key.font.colour,
      bold: preset.fontBold ?? key.font.bold,
      size: preset.fontSize ?? key.font.size,
    },
    border: {
      ...key.border,
      colour: preset.borderColour ?? key.border.colour,
    },
  };
}

export function autoFitKeyFontSize(
  text: string,
  rectWidthUnits: number,
  rectHeightUnits: number,
  isPixels: boolean,
): number {
  const clean = text.trim();
  if (!clean) {
    return 11;
  }
  const widthPx = isPixels ? rectWidthUnits : (rectWidthUnits / 100) * 3.78;
  const heightPx = isPixels ? rectHeightUnits : (rectHeightUnits / 100) * 3.78;
  const lines = clean.split(/\r?\n/);
  const longestLine = Math.max(...lines.map((l) => l.length), 1);

  const byWidth = (widthPx * 0.82) / (longestLine * 0.6);
  const byHeight = (heightPx * 0.72) / Math.max(lines.length, 1);
  const computed = Math.floor(Math.min(byWidth, byHeight));
  return Math.max(6, Math.min(28, computed));
}

// ---------------------------------------------------------------------------
// Menu System / Submenu Management
// ---------------------------------------------------------------------------

export function findNextSubMenuReference(design: KeyboardDesignModel): number {
  const used = new Set(design.keyboards.map((k) => k.reference));
  let candidate = Math.max(1, design.menuId + 1);
  while (used.has(candidate)) {
    candidate += 1;
  }
  return candidate;
}

export function createSubMenuInDesign(
  design: KeyboardDesignModel,
  name: string,
  unassigned = true,
): { design: KeyboardDesignModel; subMenu: KeyboardPageModel } {
  const capability = getKeyboardCapabilityProfile(design.capabilityId);
  const ref = findNextSubMenuReference(design);
  const subMenu = createKeyboardPage(capability, ref, name.trim() || `Submenu ${ref}`, unassigned);
  return {
    design: {
      ...design,
      keyboards: [...design.keyboards, subMenu],
      updatedAt: new Date().toISOString(),
    },
    subMenu,
  };
}

export function assignSubMenuToKey(
  design: KeyboardDesignModel,
  parentReference: number,
  keyId: number,
  subMenuReference: number,
): KeyboardDesignModel {
  const subMenu = design.keyboards.find((k) => k.reference === subMenuReference);
  if (!subMenu) {
    return design;
  }
  return {
    ...design,
    keyboards: design.keyboards.map((kb) => {
      if (kb.reference === subMenuReference) {
        return { ...kb, unassigned: false };
      }
      if (kb.reference === parentReference) {
        return {
          ...kb,
          keys: kb.keys.map((k) =>
            k.id === keyId
              ? {
                  ...k,
                  operationId: 304,
                  reference1: subMenuReference,
                  reference2: 0,
                  mainText: k.mainText || subMenu.name,
                }
              : k,
          ),
        };
      }
      return kb;
    }),
    updatedAt: new Date().toISOString(),
  };
}

export function deleteSubMenuFromDesign(
  design: KeyboardDesignModel,
  subMenuReference: number,
): KeyboardDesignModel {
  // Never delete root keyboard (index 0)
  const rootKb = design.keyboards[0];
  if (design.keyboards.length <= 1 || !rootKb || rootKb.reference === subMenuReference) {
    return design;
  }
  return {
    ...design,
    keyboards: design.keyboards
      .filter((kb) => kb.reference !== subMenuReference)
      .map((kb) => ({
        ...kb,
        keys: kb.keys.map((k) =>
          k.operationId === 304 && k.reference1 === subMenuReference ? clearKeyOperation(k) : k,
        ),
      })),
    updatedAt: new Date().toISOString(),
  };
}
