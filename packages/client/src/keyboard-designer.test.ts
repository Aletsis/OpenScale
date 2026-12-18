import { describe, expect, it } from "vitest";
import {
  KEYBOARD_CAPABILITY_PROFILES,
  KEYBOARD_OPERATIONS,
  KEYBOARD_OPERATION_CATEGORIES,
  type KeyboardDesignModel,
  type KeyboardKeyModel,
  type KeyboardPageModel,
  addKeyboardColumn,
  addKeyboardRow,
  applyOperatorKeysToDesign,
  applyStylePreset,
  argbIntToHex,
  assignSubMenuToKey,
  autoFitKeyFontSize,
  buildKeyboardDeployPayload,
  buildKeyboardDesignFromScaleSnapshot,
  canGroupKeys,
  clearKeyOperation,
  clearKeyStyle,
  computeKeyRects,
  convertKeyboardDesign,
  createKeyboardDesign,
  createSubMenuInDesign,
  deleteSubMenuFromDesign,
  filterScalesForKeyboardTarget,
  findCapabilityByTypeOrFile,
  getKeyboardCapabilityProfile,
  getKeyboardOperation,
  getNaturalOverlayWidthMm,
  getOverlayCanvasBounds,
  groupKeys,
  hexToArgbInt,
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
} from "./keyboard-designer.js";
import type { Department, Plu } from "./types.js";

function mustKb(design: KeyboardDesignModel, idx = 0): KeyboardPageModel {
  const kb = design.keyboards[idx];
  if (!kb) throw new Error(`Missing keyboard at index ${idx}`);
  return kb;
}

function mustKey(kb: KeyboardPageModel, idx = 0): KeyboardKeyModel {
  const key = kb.keys[idx];
  if (!key) throw new Error(`Missing key at index ${idx}`);
  return key;
}

describe("keyboard-designer", () => {
  it("exposes full MXBusiness operations and capability profiles", () => {
    expect(KEYBOARD_OPERATION_CATEGORIES.length).toBe(7);
    expect(KEYBOARD_OPERATIONS.length).toBeGreaterThan(80);
    expect(getKeyboardOperation(300)?.name).toBe("PLU");
    expect(getKeyboardOperation(99999)).toBeUndefined();

    expect(KEYBOARD_CAPABILITY_PROFILES.length).toBeGreaterThanOrEqual(10);
    expect(getKeyboardCapabilityProfile("xs_9100_58key").keyboardType).toBe(54);
    expect(getKeyboardCapabilityProfile("unknown_id").id).toBe("xs_9100_58key");
    expect(findCapabilityByTypeOrFile(55).id).toBe("xs_9100_tk");
    expect(findCapabilityByTypeOrFile(99, "XM Series_XX_5200_Main Screen.xml").id).toBe(
      "xm_5200_main",
    );
    expect(findCapabilityByTypeOrFile(999, "nonexistent.xml").id).toBe("xs_9100_58key");
  });

  it("converts .NET ARGB signed 32-bit integers to/from hex colors", () => {
    expect(argbIntToHex(-1)).toBe("#FFFFFF");
    expect(argbIntToHex(-16777216)).toBe("#000000");
    expect(argbIntToHex(-2613756)).toBe("#D81E04");
    expect(hexToArgbInt("#FFFFFF")).toBe(-1);
    expect(hexToArgbInt("#000000")).toBe(-16777216);
    expect(hexToArgbInt("invalid")).toBe(-1);
  });

  it("creates XS 58-Key design with QWERTY letters and pre-grouped logo key 59+60", () => {
    const design = createKeyboardDesign("xs_9100_58key", "Carnecería XS", 10);
    expect(design.name).toBe("Carnecería XS");
    expect(design.menuId).toBe(10);
    expect(design.keyboards.length).toBe(1);

    const root = mustKb(design);
    expect(root.keys.length).toBe(59);
    expect(root.keys.find((k) => k.id === 2)?.letter1).toBe("Q");
    const logoKey = root.keys.find((k) => k.id === 59);
    expect(logoKey?.enabled).toBe(false);
    expect(logoKey?.contains).toEqual([60]);
    expect(root.keys.find((k) => k.id === 60)).toBeUndefined();

    const fallback = createKeyboardDesign("xs_9100_tk", "   ");
    expect(fallback.name).toContain("XS Series");
  });

  it("computes overlay bounds and key rectangles for fixed and auto-layout keyboards", () => {
    const xs = createKeyboardDesign("xs_9100_58key", "XS");
    const xsCap = getKeyboardCapabilityProfile(xs.capabilityId);
    const xsBounds = getOverlayCanvasBounds(mustKb(xs), xsCap);
    expect(xsBounds.width).toBeGreaterThanOrEqual(25400);
    expect(xsBounds.height).toBeGreaterThanOrEqual(8000);

    const xsRects = computeKeyRects(mustKb(xs), xsCap);
    const logoRect = xsRects.find((r) => r.keyId === 59);
    expect(logoRect?.colSpan).toBe(2);
    expect(logoRect?.rowSpan).toBe(1);

    const xm = createKeyboardDesign("xm_5200_main", "XM Touch");
    const xmCap = getKeyboardCapabilityProfile(xm.capabilityId);
    const xmRects = computeKeyRects(mustKb(xm), xmCap);
    expect(xmRects.length).toBe(20);
    expect(xmRects[0]?.width).toBeGreaterThan(100);
  });

  it("groups and ungroups rectangular key selections and enforces grouping rules", () => {
    const design = createKeyboardDesign("xs_9100_58key", "XS");
    const cap = getKeyboardCapabilityProfile(design.capabilityId);
    const kb = mustKb(design);

    expect(canGroupKeys(kb, [1], cap).allowed).toBe(false);
    expect(canGroupKeys(kb, [1, 999], cap).allowed).toBe(false);
    expect(canGroupKeys(kb, [1, 2, 16], cap).allowed).toBe(false);

    const touchCap = getKeyboardCapabilityProfile("m_7200_12touch");
    expect(canGroupKeys(kb, [1, 2], touchCap).allowed).toBe(false);

    const kbWithSingular: KeyboardPageModel = {
      ...kb,
      keys: kb.keys.map((k) => (k.id === 1 ? { ...k, operationId: 115 } : k)),
    };
    expect(canGroupKeys(kbWithSingular, [1, 2], cap).allowed).toBe(false);
    expect(groupKeys(kbWithSingular, [1, 2], cap)).toBeNull();

    const grouped = groupKeys(kb, [1, 2, 16, 17], cap);
    if (!grouped) throw new Error("Expected groupKeys to succeed");
    expect(grouped.mergedKeyId).toBe(1);
    const mergedKey = grouped.keyboard.keys.find((k) => k.id === 1);
    expect(mergedKey?.contains).toEqual([2, 16, 17]);

    const ungrouped = ungroupKey(grouped.keyboard, 1, cap);
    expect(ungrouped.keys.find((k) => k.id === 1)?.contains).toEqual([]);
    expect(ungrouped.keys.find((k) => k.id === 17)).toBeDefined();

    expect(ungroupKey(ungrouped, 1, cap)).toBe(ungrouped);
  });

  it("adds and removes rows and columns on dynamic XM touch keyboards", () => {
    const design = createKeyboardDesign("xm_5200_main", "XM Dynamic");
    const cap = getKeyboardCapabilityProfile(design.capabilityId);
    let kb = mustKb(design);
    expect(kb.overlay.columns).toBe(4);
    expect(kb.overlay.rows).toBe(5);
    expect(kb.keys.length).toBe(20);

    kb = addKeyboardRow(kb, cap);
    expect(kb.overlay.rows).toBe(6);
    expect(kb.keys.length).toBe(24);

    const addedCol = addKeyboardColumn(kb, cap);
    expect(addedCol.keyboard.overlay.columns).toBe(5);
    expect(addedCol.keyboard.keys.length).toBe(30);

    const groupedCol = groupKeys(addedCol.keyboard, [4, 5], cap);
    if (!groupedCol) throw new Error("Expected groupedCol");
    const blockedCol = removeKeyboardColumn(groupedCol.keyboard, cap);
    expect(blockedCol.error).toBeDefined();

    const ungroupedCol = ungroupKey(groupedCol.keyboard, 4, cap);
    const removedCol = removeKeyboardColumn(ungroupedCol, cap);
    expect(removedCol.error).toBeUndefined();
    expect(removedCol.keyboard.overlay.columns).toBe(4);

    const groupedRow = groupKeys(removedCol.keyboard, [21, 22], cap);
    if (!groupedRow) throw new Error("Expected groupedRow");
    const blockedRow = removeKeyboardRow(groupedRow.keyboard, cap);
    expect(blockedRow.error).toBeDefined();

    const ungroupedRow = ungroupKey(groupedRow.keyboard, 21, cap);
    const removedRow = removeKeyboardRow(ungroupedRow, cap);
    expect(removedRow.error).toBeUndefined();
    expect(removedRow.keyboard.overlay.rows).toBe(5);

    const xsCap = getKeyboardCapabilityProfile("xs_9100_58key");
    const xsKb = mustKb(createKeyboardDesign("xs_9100_58key", "XS"));
    expect(addKeyboardRow(xsKb, xsCap)).toBe(xsKb);
    expect(removeKeyboardRow(xsKb, xsCap).keyboard).toBe(xsKb);
    expect(addKeyboardColumn(xsKb, xsCap).keyboard).toBe(xsKb);
    expect(removeKeyboardColumn(xsKb, xsCap).keyboard).toBe(xsKb);
  });

  it("supports paste special modes, style presets, clear style/operation, and auto-fit text", () => {
    const design = createKeyboardDesign("xs_9100_58key", "XS");
    const cap = getKeyboardCapabilityProfile(design.capabilityId);
    const root = mustKb(design);
    const k0 = mustKey(root, 0);
    const dst = mustKey(root, 1);

    const src: KeyboardKeyModel = {
      ...k0,
      operationId: 300,
      reference1: 2,
      reference2: 105,
      mainText: "Pollo Fresco",
      pluNumber: "105",
      font: { ...k0.font, size: 16, bold: true, colour: "#FF0000" },
      appearance: {
        ...k0.appearance,
        colour1: "#FEF08A",
        gradientStyle: 2,
      },
      border: { ...k0.border, colour: "#1D4ED8", radius: 6 },
    };

    expect(pasteKeyProperties(dst, src, "font").font.size).toBe(16);
    expect(pasteKeyProperties(dst, src, "border").border.colour).toBe("#1D4ED8");
    expect(pasteKeyProperties(dst, src, "operation").operationId).toBe(300);
    expect(pasteKeyProperties(dst, src, "text").mainText).toBe("Pollo Fresco");
    expect(pasteKeyProperties(dst, src, "style").appearance.colour1).toBe("#FEF08A");
    const allPasted = pasteKeyProperties(dst, src, "all");
    expect(allPasted.operationId).toBe(300);
    expect(allPasted.mainText).toBe("Pollo Fresco");

    const preset = cap.styles[2];
    if (!preset) throw new Error("Expected style preset 2");
    const styled = applyStylePreset(dst, preset);
    expect(styled.styleId).toBe(preset.id);

    const clearedStyle = clearKeyStyle(styled, cap);
    expect(clearedStyle.styleId).toBe(1);

    const clearedOp = clearKeyOperation(allPasted);
    expect(clearedOp.operationId).toBe(0);
    expect(clearedOp.pluNumber).toBe("");

    expect(autoFitKeyFontSize("", 1610, 1610, false)).toBe(11);
    expect(autoFitKeyFontSize("A", 1610, 1610, false)).toBeGreaterThanOrEqual(10);
    expect(autoFitKeyFontSize("Very Long Product Name", 141, 74, true)).toBeLessThanOrEqual(14);
  });

  it("manages submenus (create, assign, delete) and validates references", () => {
    let design = createKeyboardDesign("xm_5200_main", "Menú Carnes", 1);
    const created = createSubMenuInDesign(design, "Res");
    design = created.design;
    expect(design.keyboards.length).toBe(2);
    expect(created.subMenu.reference).toBe(2);

    design = assignSubMenuToKey(design, 1, 1, 2);
    expect(mustKey(mustKb(design, 0), 0).operationId).toBe(304);
    expect(mustKey(mustKb(design, 0), 0).reference1).toBe(2);
    expect(mustKb(design, 1).unassigned).toBe(false);

    expect(assignSubMenuToKey(design, 1, 1, 999)).toBe(design);
    expect(deleteSubMenuFromDesign(design, 1).keyboards.length).toBe(2);

    const afterDel = deleteSubMenuFromDesign(design, 2);
    expect(afterDel.keyboards.length).toBe(1);
    expect(mustKey(mustKb(afterDel, 0), 0).operationId).toBe(0);
  });

  it("validates blank names, out-of-range refs, duplicates, singular grouped, and DB refs", () => {
    const design = createKeyboardDesign("xs_9100_58key", "Valid", 1);
    const cap = getKeyboardCapabilityProfile(design.capabilityId);
    const root = mustKb(design);

    expect(validateKeyboardDesign(design)).toEqual([]);

    const groupedRes = groupKeys(root, [1, 2], cap);
    if (!groupedRes) throw new Error("Expected groupedRes");
    const grouped = groupedRes.keyboard;
    const brokenDesign: KeyboardDesignModel = {
      ...design,
      name: "",
      menuId: 0,
      keyboards: [
        {
          ...grouped,
          keys: grouped.keys.map((k) => {
            if (k.id === 1) return { ...k, operationId: 115 };
            if (k.id === 3) return { ...k, operationId: 115 };
            if (k.id === 4) return { ...k, operationId: 300, reference1: 200, reference2: 0 };
            if (k.id === 5) return { ...k, operationId: 300, reference1: 1, reference2: 999 };
            if (k.id === 6) return { ...k, operationId: 301, reference1: 50 };
            if (k.id === 7) return { ...k, operationId: 304, reference1: 77 };
            if (k.id === 8) return { ...k, operationId: 99999 };
            return k;
          }),
        },
        { ...root, reference: 2, name: "Empty", keys: [] },
      ],
    };

    const meta = {
      store_id: "s1",
      sync_version: 1,
      updated_at: "",
      deleted_at: null,
    };
    const plus: Plu[] = [
      {
        id: "plu-1",
        key: { did: 1, plu: 100 },
        description: "Bistec",
        button_text: "Bistec",
        price_1: 15000,
        price_2: 0,
        price_3: 0,
        product_type: "by_weight",
        ean: null,
        sku: null,
        group_id: 0,
        barcode_format_id: 1,
        label_format_id: 1,
        tare_id: null,
        tare_grams: null,
        date_offset_1: 0,
        date_print_control_1: 0,
        date_offset_2: 0,
        date_print_control_2: 0,
        tax_rate_id_1: 0,
        tax_rate_id_2: 0,
        text_areas: [],
        delta_hash: "",
        meta,
      },
    ];
    const departments: Department[] = [{ id: "dept-1", did: 1, name: "Carnes", meta }];

    const issues = validateKeyboardDesign(brokenDesign, { plus, departments });
    const codes = new Set(issues.map((i) => i.code));
    expect(codes.has("BLANK_NAME")).toBe(true);
    expect(codes.has("INVALID_MENU_ID")).toBe(true);
    expect(codes.has("SINGULAR_GROUPED")).toBe(true);
    expect(codes.has("DUPLICATE_SINGULAR")).toBe(true);
    expect(codes.has("REF1_OUT_OF_RANGE")).toBe(true);
    expect(codes.has("REF2_OUT_OF_RANGE")).toBe(true);
    expect(codes.has("MISSING_PLU")).toBe(true);
    expect(codes.has("MISSING_DEPT")).toBe(true);
    expect(codes.has("MISSING_SUBMENU")).toBe(true);
    expect(codes.has("UNKNOWN_OPERATION")).toBe(true);
    expect(codes.has("NO_KEYS")).toBe(true);

    const longNameIssues = validateKeyboardDesign({ ...design, name: "A".repeat(101) });
    expect(longNameIssues.some((i) => i.code === "NAME_TOO_LONG")).toBe(true);
  });

  it("converts keyboard designs between profiles and reports warnings", () => {
    let xm = createKeyboardDesign("xm_5200_main", "XM Source", 1);
    xm = createSubMenuInDesign(xm, "Frutas").design;
    const root = mustKb(xm);
    root.keys[0] = {
      ...mustKey(root, 0),
      operationId: 300,
      reference1: 1,
      reference2: 42,
      mainText: "Manzana",
    };
    root.keys[1] = {
      ...mustKey(root, 1),
      operationId: 308,
      reference1: 1,
      mainText: "Dinámico",
    };

    const result = convertKeyboardDesign(xm, "xs_9100_58key");
    expect(result.design.capabilityId).toBe("xs_9100_58key");
    expect(mustKey(mustKb(result.design), 0).operationId).toBe(300);
    expect(mustKey(mustKb(result.design), 0).mainText).toBe("Manzana");
    expect(mustKey(mustKb(result.design), 1).operationId).toBe(0);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("round-trips MXBusiness KDE_Design.xsd XML including grouped keys and embedded images", () => {
    const design = createKeyboardDesign("xs_9100_58key", "Teclado XML & Test", 7);
    const root = mustKb(design);
    const k0 = mustKey(root, 0);
    root.keys[0] = {
      ...k0,
      operationId: 300,
      reference1: 2,
      reference2: 505,
      mainText: "Queso <Oaxaca>",
      pluNumber: "505",
      appearance: {
        ...k0.appearance,
        colour1: "#FEF08A",
        colour2: "#FDE047",
        gradientStyle: 2,
        backgroundImage: "queso.png",
        layout: 4,
      },
    };
    design.images["queso.png"] = "data:image/png;base64,iVBORw0KGgo=";

    const xml = serializeKeyboardDesignToXml(design);
    expect(xml).toContain("<menu ");
    expect(xml).toContain("<contains>");
    expect(xml).toContain("<images>");

    const parsed = parseKeyboardDesignFromXml(xml);
    expect(parsed.name).toBe("Teclado XML & Test");
    expect(parsed.menuId).toBe(7);
    expect(parsed.capabilityId).toBe("xs_9100_58key");
    const parsedKey0 = mustKey(mustKb(parsed), 0);
    expect(parsedKey0.mainText).toBe("Queso <Oaxaca>");
    expect(parsedKey0.operationId).toBe(300);
    expect(parsedKey0.reference2).toBe(505);
    expect(parsedKey0.appearance.colour1).toBe("#FEF08A");
    expect(mustKb(parsed).keys.find((k) => k.id === 59)?.contains).toEqual([60]);
    expect(parsed.images["queso.png"]).toContain("data:image/png;base64,iVBORw0KGgo=");

    expect(() => parseKeyboardDesignFromXml("<invalid/>")).toThrow();
  });

  it("generates CSS helpers and 1:1 printable HTML with cutting guides", () => {
    expect(
      keyBackgroundCss({
        colour1: "#FFF",
        colour2: "#000",
        gradientStyle: 0,
        backgroundImage: "",
        layout: 2,
      }),
    ).toBe("#FFF");
    for (const gs of [1, 2, 3, 4, 5] as const) {
      expect(
        keyBackgroundCss({
          colour1: "#FFF",
          colour2: "#000",
          gradientStyle: gs,
          backgroundImage: "",
          layout: 2,
        }),
      ).toContain("gradient");
    }
    expect(keyBorderStyleCss(0)).toBe("none");
    expect(keyBorderStyleCss(1)).toBe("solid");
    expect(keyBorderStyleCss(2)).toBe("dashed");
    expect(keyBorderStyleCss(3)).toBe("dotted");
    expect(keyAlignmentFlexCss(0)).toEqual({
      justifyContent: "flex-start",
      alignItems: "flex-start",
      textAlign: "left",
    });
    expect(keyAlignmentFlexCss(8)).toEqual({
      justifyContent: "flex-end",
      alignItems: "flex-end",
      textAlign: "right",
    });

    const design = createKeyboardDesign("xs_9100_58key", "Print Test", 1);
    const cap = getKeyboardCapabilityProfile(design.capabilityId);
    const widthMm = getNaturalOverlayWidthMm(mustKb(design), cap);
    expect(widthMm).toBe(255.5);

    const html = renderKeyboardPrintHtml(design, mustKb(design), {
      orientation: "landscape",
      widthMm,
      printCuttingGuides: true,
      showDecorations: true,
    });
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("<polygon points=");
    expect(html).toContain("A4 landscape");

    const xm = createKeyboardDesign("xm_5200_main", "XM Print", 1);
    const xmCap = getKeyboardCapabilityProfile(xm.capabilityId);
    expect(getNaturalOverlayWidthMm(mustKb(xm), xmCap)).toBeGreaterThan(200);
  });

  it("builds wire deploy payload for XS and XTi and filters target scales by all 4 modes", () => {
    const design = createKeyboardDesign("xs_9100_58key", "Teclado Carnicería", 3);
    const kb = mustKb(design);
    const k0 = mustKey(kb, 0);
    const k1 = mustKey(kb, 1);
    kb.keys[0] = {
      ...k0,
      operationId: 300,
      reference1: 2,
      reference2: 105,
      mainText: "Pollo",
      pluNumber: "105",
    };
    kb.keys[1] = {
      ...k1,
      operationId: 101, // Tare (xsScaleCode = 57)
      mainText: "Tara",
    };

    const fullPayload = buildKeyboardDeployPayload(design);
    expect(fullPayload.menu_id).toBe(3);
    expect(fullPayload.keyboard_type).toBe(54);
    expect(fullPayload.xml).toContain("<menu ");
    expect(fullPayload.keys.length).toBe(kb.keys.length);
    expect(fullPayload.keys[0]).toMatchObject({
      key_position: k0.id,
      operation_id: 300,
      reference1: 2,
      reference2: 105,
      active: true,
    });
    expect(fullPayload.keys[1]).toMatchObject({
      key_position: k1.id,
      operation_id: 101,
      xs_scale_code: 57,
      active: true,
    });

    const assignedOnly = buildKeyboardDeployPayload(design, { includeUnassigned: false });
    expect(assignedOnly.keys).toHaveLength(2);

    const mkScale = (id: string, branch_id: string | null, department_id: string | null) => ({
      id,
      branch_id,
      department_id,
      group_id: null,
      name: id,
      family: "avery_berkel_xs" as const,
      ip_address: "192.168.1.10",
      data_port: 3001,
      service_port: 28822,
      serial_number: null,
      model: "XS200",
      firmware_version: null,
      mac_address: null,
      status: "online" as const,
      last_seen_at: null,
      meta: { store_id: "s", sync_version: 1, updated_at: "", deleted_at: null },
    });

    const scales = [
      mkScale("s1", "b1", "d1"),
      mkScale("s2", "b1", "d2"),
      mkScale("s3", "b2", "d1"),
      mkScale("s4", null, null),
    ];

    expect(
      filterScalesForKeyboardTarget(scales, { mode: "branch", branch_id: "b1" }).map((s) => s.id),
    ).toEqual(["s1", "s2"]);
    expect(
      filterScalesForKeyboardTarget(scales, { mode: "department", department_id: "d1" }).map(
        (s) => s.id,
      ),
    ).toEqual(["s1", "s3"]);
    expect(
      filterScalesForKeyboardTarget(scales, {
        mode: "branch_department",
        branch_id: "b1",
        department_id: "d1",
      }).map((s) => s.id),
    ).toEqual(["s1"]);
    expect(
      filterScalesForKeyboardTarget(scales, {
        mode: "individual",
        scale_ids: ["s4", "s2", "s4", "missing"],
      }).map((s) => s.id),
    ).toEqual(["s4", "s2"]);
  });

  it("applies operator key assignments onto matching keyboard design", () => {
    const design = createKeyboardDesign("xs_9100_58key", "XS 58", 1);
    const res = applyOperatorKeysToDesign(design, [
      { operatorId: 3, keyboardType: 54, keyPosition: 5, label: "Ana" },
      { operatorId: 7, keyboardType: 54, keyPosition: 12 },
      { operatorId: 9, keyboardType: 55, keyPosition: 72, label: "TK Only" },
    ]);

    expect(res.appliedCount).toBe(2);
    expect(res.skippedCount).toBe(1);
    const k5 = res.design.keyboards[0]?.keys.find((k) => k.id === 5);
    const k12 = res.design.keyboards[0]?.keys.find((k) => k.id === 12);
    expect(k5?.operationId).toBe(302);
    expect(k5?.reference1).toBe(3);
    expect(k5?.mainText).toBe("Ana");
    expect(k12?.operationId).toBe(302);
    expect(k12?.reference1).toBe(7);
    expect(k12?.mainText).toBe("Op. 7");
  });

  it("reconstructs XS and XTi designs from scale snapshots and round-trips records", () => {
    const meta = { store_id: "s1", sync_version: 1, updated_at: "", deleted_at: null };
    const plus: Plu[] = [
      {
        id: "plu-1",
        key: { did: 2, plu: 105 },
        description: "Pierna de Pollo",
        button_text: "Pierna",
        price_1: 6800,
        price_2: 0,
        price_3: 0,
        product_type: "by_weight",
        ean: null,
        sku: null,
        group_id: 0,
        barcode_format_id: 1,
        label_format_id: 1,
        tare_id: null,
        tare_grams: null,
        date_offset_1: 0,
        date_print_control_1: 0,
        date_offset_2: 0,
        date_print_control_2: 0,
        tax_rate_id_1: 0,
        tax_rate_id_2: 0,
        text_areas: [],
        delta_hash: "",
        meta,
      },
    ];
    const departments: Department[] = [{ id: "d1", did: 4, name: "Carniceria", meta }];

    const xsDesign = buildKeyboardDesignFromScaleSnapshot(
      {
        family: "avery_berkel_xs",
        menu_id: 1,
        name: "XS Norte",
        keyboard_type: 54,
        raw_xml: null,
        clob_file: null,
        keys: [
          {
            keyboard_id: 1,
            keyboard_type: 54,
            key_position: 1,
            operation_id: 300,
            xs_scale_code: null,
            reference1: 2,
            reference2: 105,
            active: true,
          },
          {
            keyboard_id: 1,
            keyboard_type: 54,
            key_position: 2,
            operation_id: 301,
            xs_scale_code: null,
            reference1: 4,
            reference2: 0,
            active: true,
          },
        ],
      },
      { plus, departments, branchId: "branch-norte", sourceScaleId: "scale-1" },
    );

    expect(keyboardDesignFamily(xsDesign)).toBe("avery_berkel_xs");
    expect(xsDesign.branchId).toBe("branch-norte");
    expect(xsDesign.sourceScaleId).toBe("scale-1");
    expect(xsDesign.keyboards[0]?.keys.find((k) => k.id === 1)?.mainText).toBe("Pierna");
    expect(xsDesign.keyboards[0]?.keys.find((k) => k.id === 2)?.mainText).toBe("Carniceria");

    const xsRecord = keyboardDesignToRecord(xsDesign);
    expect(xsRecord.family).toBe("avery_berkel_xs");
    expect(xsRecord.branch_id).toBe("branch-norte");
    expect(xsRecord.raw_xml).toBeNull();
    const hydratedXs = keyboardDesignFromRecord(xsRecord);
    expect(hydratedXs.id).toBe(xsRecord.id);
    expect(hydratedXs.branchId).toBe("branch-norte");
    expect(hydratedXs.keyboards[0]?.keys.find((k) => k.id === 1)?.mainText).toBe("Pierna");

    // Non-self-closing nested <key id="2"></key> inside <contains>
    const xtiXml = `<?xml version="1.0" encoding="UTF-8"?>
<menu id="3" capability="XM Series_XX_5200_Main Screen.xml" type="60" name="XTi Sur" pages="1">
  <keyboard reference="3" name="XTi Sur" unassigned="false">
    <overlay></overlay>
    <keys>
      <key id="1">
        <property type="behaviour" name="operation_id">300</property>
        <property type="behaviour" name="reference_1">1</property>
        <property type="behaviour" name="reference_2">50</property>
        <property type="text" name="main_text">Bistec</property>
        <contains><key id="2"></key></contains>
      </key>
    </keys>
  </keyboard>
</menu>`;
    const xtiDesign = buildKeyboardDesignFromScaleSnapshot(
      {
        family: "avery_berkel_xti",
        menu_id: 3,
        name: "XTi Sur",
        keyboard_type: 60,
        keys: [],
        raw_xml: xtiXml,
        clob_file: "keyboard_3.xml",
      },
      { branchId: "branch-sur", sourceScaleId: "scale-xti" },
    );
    expect(keyboardDesignFamily(xtiDesign)).toBe("avery_berkel_xti");
    expect(xtiDesign.keyboards[0]?.keys[0]?.contains).toEqual([2]);
    expect(xtiDesign.keyboards[0]?.keys[0]?.mainText).toBe("Bistec");
    const xtiRecord = keyboardDesignToRecord(xtiDesign);
    expect(xtiRecord.family).toBe("avery_berkel_xti");
    expect(xtiRecord.raw_xml).toContain("<menu");
  });
});
