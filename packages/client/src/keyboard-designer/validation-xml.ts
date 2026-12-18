import type {
  Department,
  KeyboardDeployPayload,
  KeyboardDeployTarget,
  KeyboardDesignRecord,
  KeyboardKeyProgram,
  Plu,
  Scale,
  ScaleFamily,
  ScaleKeyboardSnapshot,
} from "../types.js";
import {
  argbIntToHex,
  computeKeyRects,
  createDefaultKey,
  createKeyboardDesign,
  createKeyboardPage,
  getOverlayCanvasBounds,
  hexToArgbInt,
} from "./layout.js";
import {
  type KeyBorderStyle,
  type KeyGradientStyle,
  type KeyImageLayout,
  type KeyTextAlignment,
  getKeyboardOperation,
} from "./operations-catalog.js";
import {
  type KeyAppearanceModel,
  type KeyboardCapabilityProfile,
  type KeyboardDesignModel,
  type KeyboardKeyModel,
  type KeyboardOverlayModel,
  type KeyboardPageModel,
  findCapabilityByTypeOrFile,
  getKeyboardCapabilityProfile,
} from "./profiles.js";

// ---------------------------------------------------------------------------
// Validation (with Problem Key Reference for Flash Highlighting)
// ---------------------------------------------------------------------------

export interface KeyboardValidationIssue {
  severity: "error" | "warning";
  keyboardReference: number;
  keyId?: number;
  code: string;
  message: string;
}

export interface KeyboardReferenceContext {
  plus?: readonly Plu[];
  departments?: readonly Department[];
}

export function validateKeyboardDesign(
  design: KeyboardDesignModel,
  ctx?: KeyboardReferenceContext,
): KeyboardValidationIssue[] {
  const issues: KeyboardValidationIssue[] = [];
  const capability = getKeyboardCapabilityProfile(design.capabilityId);

  if (!design.name.trim()) {
    issues.push({
      severity: "error",
      keyboardReference: design.keyboards[0]?.reference ?? design.menuId,
      code: "BLANK_NAME",
      message: "Keyboard design name cannot be blank.",
    });
  } else if (design.name.length > 100) {
    issues.push({
      severity: "error",
      keyboardReference: design.keyboards[0]?.reference ?? design.menuId,
      code: "NAME_TOO_LONG",
      message: "Keyboard design name cannot exceed 100 characters.",
    });
  }

  if (design.menuId < 1 || design.menuId > 999999) {
    issues.push({
      severity: "error",
      keyboardReference: design.menuId,
      code: "INVALID_MENU_ID",
      message: "Menu / Keyboard reference ID must be between 1 and 999999.",
    });
  }

  const pluSet = ctx?.plus ? new Set(ctx.plus.map((p) => `${p.key.did}:${p.key.plu}`)) : null;
  const deptSet = ctx?.departments ? new Set(ctx.departments.map((d) => d.did)) : null;
  const subMenuRefs = new Set(design.keyboards.map((kb) => kb.reference));

  for (const kb of design.keyboards) {
    if (kb.keys.length === 0) {
      issues.push({
        severity: "error",
        keyboardReference: kb.reference,
        code: "NO_KEYS",
        message: `Keyboard "${kb.name}" must contain at least one key.`,
      });
      continue;
    }

    const singularSeen = new Map<number, number>();

    for (const key of kb.keys) {
      if (key.operationId === 0) {
        continue;
      }

      const op = getKeyboardOperation(key.operationId);
      if (!op) {
        issues.push({
          severity: "error",
          keyboardReference: kb.reference,
          keyId: key.id,
          code: "UNKNOWN_OPERATION",
          message: `Key #${key.id}: Unknown operation ID ${key.operationId}.`,
        });
        continue;
      }

      if (!capability.allowedOperations.includes(key.operationId)) {
        issues.push({
          severity: "warning",
          keyboardReference: kb.reference,
          keyId: key.id,
          code: "UNSUPPORTED_OPERATION",
          message: `Key #${key.id}: Operation "${op.name}" (${op.id}) is not supported by ${capability.scaleName} ${capability.variantName}.`,
        });
      }

      if (capability.singularOperations.includes(key.operationId)) {
        if (singularSeen.has(key.operationId)) {
          issues.push({
            severity: "error",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "DUPLICATE_SINGULAR",
            message: `Key #${key.id}: Singular operation "${op.name}" is already assigned to Key #${singularSeen.get(key.operationId)}.`,
          });
        } else {
          singularSeen.set(key.operationId, key.id);
        }
        if (key.contains.length > 0) {
          issues.push({
            severity: "error",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "SINGULAR_GROUPED",
            message: `Key #${key.id}: Singular operation "${op.name}" cannot be assigned to a grouped key.`,
          });
        }
      }

      if (op.minRange1 !== undefined && op.maxRange1 !== undefined) {
        if (key.reference1 < op.minRange1 || key.reference1 > op.maxRange1) {
          issues.push({
            severity: "error",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "REF1_OUT_OF_RANGE",
            message: `Key #${key.id}: ${op.reference1 ?? "Reference 1"} (${key.reference1}) must be between ${op.minRange1} and ${op.maxRange1}.`,
          });
        }
      }

      if (op.minRange2 !== undefined && op.maxRange2 !== undefined) {
        if (key.reference2 < op.minRange2 || key.reference2 > op.maxRange2) {
          issues.push({
            severity: "error",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "REF2_OUT_OF_RANGE",
            message: `Key #${key.id}: ${op.reference2 ?? "Reference 2"} (${key.reference2}) must be between ${op.minRange2} and ${op.maxRange2}.`,
          });
        }
      }

      // Cross-check live OpenScale DB references
      if (op.id === 300 && pluSet && pluSet.size > 0) {
        const composite = `${key.reference1}:${key.reference2}`;
        if (!pluSet.has(composite)) {
          issues.push({
            severity: "warning",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "MISSING_PLU",
            message: `Key #${key.id}: PLU ${key.reference1}-${key.reference2} does not exist in catalog.`,
          });
        }
      }

      if ((op.id === 301 || op.id === 316) && deptSet && deptSet.size > 0) {
        if (!deptSet.has(key.reference1)) {
          issues.push({
            severity: "warning",
            keyboardReference: kb.reference,
            keyId: key.id,
            code: "MISSING_DEPT",
            message: `Key #${key.id}: Department ${key.reference1} does not exist.`,
          });
        }
      }

      if (op.id === 304 && !subMenuRefs.has(key.reference1)) {
        issues.push({
          severity: "error",
          keyboardReference: kb.reference,
          keyId: key.id,
          code: "MISSING_SUBMENU",
          message: `Key #${key.id}: Referenced Submenu #${key.reference1} was not found.`,
        });
      }
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Convert Design Between Keyboard Profiles
// ---------------------------------------------------------------------------

export interface KeyboardConversionResult {
  design: KeyboardDesignModel;
  warnings: string[];
  mappedKeys: number;
  droppedKeys: number;
}

export function convertKeyboardDesign(
  source: KeyboardDesignModel,
  targetCapabilityId: string,
): KeyboardConversionResult {
  const targetCap = getKeyboardCapabilityProfile(targetCapabilityId);
  const warnings: string[] = [];
  let mappedKeys = 0;
  let droppedKeys = 0;

  const convertedKeyboards: KeyboardPageModel[] = source.keyboards.map((srcKb, idx) => {
    const freshKb = createKeyboardPage(targetCap, srcKb.reference, srcKb.name, srcKb.unassigned);
    if (idx > 0 && !targetCap.supportsSubMenus) {
      warnings.push(
        `Submenu "${srcKb.name}" may not be supported on ${targetCap.scaleName} ${targetCap.variantName}.`,
      );
    }

    const srcById = new Map(srcKb.keys.map((k) => [k.id, k]));
    const hasGrouped = srcKb.keys.some((k) => k.contains.length > 0);
    if (hasGrouped) {
      warnings.push(
        `Source keyboard "${srcKb.name}" contains grouped keys; converted layout may not match exactly.`,
      );
    }

    const targetIds = new Set(freshKb.keys.map((k) => k.id));
    for (const srcKey of srcKb.keys) {
      if (!targetIds.has(srcKey.id) && (srcKey.operationId !== 0 || srcKey.mainText.trim())) {
        droppedKeys += 1;
      }
    }

    const nextKeys = freshKb.keys.map((dstKey) => {
      const srcKey = srcById.get(dstKey.id);
      if (!srcKey) {
        return dstKey;
      }
      mappedKeys += 1;
      let opId = srcKey.operationId;
      let ref1 = srcKey.reference1;
      let ref2 = srcKey.reference2;
      if (opId !== 0 && !targetCap.allowedOperations.includes(opId)) {
        warnings.push(
          `Key #${dstKey.id}: Operation ${opId} is not supported on ${targetCap.variantName} and was cleared.`,
        );
        opId = 0;
        ref1 = 0;
        ref2 = 0;
      }
      return {
        ...dstKey,
        enabled: srcKey.enabled,
        operationId: opId,
        reference1: ref1,
        reference2: ref2,
        mainText: srcKey.mainText,
        alignment: srcKey.alignment,
        pluNumber: srcKey.pluNumber,
        font: { ...srcKey.font },
        appearance: { ...srcKey.appearance },
        border: { ...srcKey.border },
        padding: { ...srcKey.padding },
        soundFilename: srcKey.soundFilename,
      };
    });

    return {
      ...freshKb,
      keys: nextKeys,
    };
  });

  return {
    design: {
      ...source,
      id: `kbd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      capabilityId: targetCap.id,
      keyboardType: targetCap.keyboardType,
      keyboards: convertedKeyboards,
      updatedAt: new Date().toISOString(),
    },
    warnings,
    mappedKeys,
    droppedKeys,
  };
}

// ---------------------------------------------------------------------------
// MXBusiness KDE_Design.xsd XML Serializer & Parser (.kdd / .xml)
// ---------------------------------------------------------------------------

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXml(value: string): string {
  return value
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

/**
 * Serializes a KeyboardDesignModel into MXBusiness `KDE_Design.xsd` compatible XML.
 */
export function serializeKeyboardDesignToXml(design: KeyboardDesignModel): string {
  const capability = getKeyboardCapabilityProfile(design.capabilityId);
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="utf-8"?>');
  const dynAttr = design.dynamicKeyboardType
    ? ` dynamic_keyboard_type="${escapeXml(design.dynamicKeyboardType)}"`
    : "";
  lines.push(
    `<menu id="${design.menuId}" capability="${escapeXml(capability.capabilityFileName)}" type="${capability.keyboardType}" name="${escapeXml(design.name)}" pages="${design.pages}"${dynAttr}>`,
  );

  for (const kb of design.keyboards) {
    const menuImgAttr = kb.menuImage ? ` menu_image="${escapeXml(kb.menuImage)}"` : "";
    const mediaIdAttr = kb.mediaId ? ` media_id="${escapeXml(kb.mediaId)}"` : "";
    lines.push(
      `  <keyboard reference="${kb.reference}" name="${escapeXml(kb.name)}" unassigned="${kb.unassigned ? "true" : "false"}"${menuImgAttr}${mediaIdAttr}>`,
    );
    lines.push("    <properties>");
    lines.push(
      `      <property type="general" name="capability_id">${escapeXml(design.capabilityId)}</property>`,
    );
    lines.push("    </properties>");

    lines.push("    <overlay>");
    lines.push(
      `      <property type="background_image" name="filename">${escapeXml(kb.overlay.backgroundImage)}</property>`,
    );
    lines.push(
      `      <property type="background_image" name="layout">${kb.overlay.backgroundImageLayout}</property>`,
    );
    lines.push(`      <property type="margin" name="left">${kb.overlay.marginLeft}</property>`);
    lines.push(`      <property type="margin" name="right">${kb.overlay.marginRight}</property>`);
    lines.push(`      <property type="margin" name="top">${kb.overlay.marginTop}</property>`);
    lines.push(`      <property type="margin" name="bottom">${kb.overlay.marginBottom}</property>`);
    lines.push(`      <property type="key_layout" name="columns">${kb.overlay.columns}</property>`);
    lines.push(`      <property type="key_layout" name="rows">${kb.overlay.rows}</property>`);
    lines.push(
      `      <property type="key_layout" name="horizontal_gap">${kb.overlay.horizontalGap}</property>`,
    );
    lines.push(
      `      <property type="key_layout" name="vertical_gap">${kb.overlay.verticalGap}</property>`,
    );
    lines.push(`      <property type="key_layout" name="width">${kb.overlay.keyWidth}</property>`);
    lines.push(
      `      <property type="key_layout" name="height">${kb.overlay.keyHeight}</property>`,
    );
    lines.push("    </overlay>");

    lines.push("    <keys>");
    for (const key of kb.keys) {
      lines.push(`      <key id="${key.id}">`);
      lines.push(
        `        <property type="appearance" name="background_image">${escapeXml(key.appearance.backgroundImage)}</property>`,
      );
      lines.push(
        `        <property type="appearance" name="layout">${key.appearance.layout}</property>`,
      );
      lines.push(
        `        <property type="appearance" name="colour1">${hexToArgbInt(key.appearance.colour1)}</property>`,
      );
      lines.push(
        `        <property type="appearance" name="colour2">${hexToArgbInt(key.appearance.colour2)}</property>`,
      );
      lines.push(
        `        <property type="appearance" name="gradient_style">${key.appearance.gradientStyle}</property>`,
      );
      lines.push(
        `        <property type="behaviour" name="enabled">${key.enabled ? "true" : "false"}</property>`,
      );
      lines.push(
        `        <property type="behaviour" name="operation_id">${key.operationId}</property>`,
      );
      lines.push(
        `        <property type="behaviour" name="reference_1">${key.reference1}</property>`,
      );
      lines.push(
        `        <property type="behaviour" name="reference_2">${key.reference2}</property>`,
      );
      lines.push(
        `        <property type="border" name="colour">${hexToArgbInt(key.border.colour)}</property>`,
      );
      lines.push(
        `        <property type="border" name="thickness">${key.border.thickness}</property>`,
      );
      lines.push(`        <property type="border" name="radius">${key.border.radius}</property>`);
      lines.push(`        <property type="border" name="style">${key.border.style}</property>`);
      lines.push(
        `        <property type="font" name="name">${escapeXml(key.font.name)}</property>`,
      );
      lines.push(`        <property type="font" name="size">${key.font.size}</property>`);
      lines.push(
        `        <property type="font" name="bold">${key.font.bold ? "true" : "false"}</property>`,
      );
      lines.push(
        `        <property type="font" name="italic">${key.font.italic ? "true" : "false"}</property>`,
      );
      lines.push(
        `        <property type="font" name="underline">${key.font.underline ? "true" : "false"}</property>`,
      );
      lines.push(
        `        <property type="font" name="strikeout">${key.font.strikeout ? "true" : "false"}</property>`,
      );
      lines.push(
        `        <property type="font" name="colour">${hexToArgbInt(key.font.colour)}</property>`,
      );
      lines.push(
        `        <property type="text" name="main_text">${escapeXml(key.mainText)}</property>`,
      );
      lines.push(`        <property type="text" name="alignment">${key.alignment}</property>`);
      lines.push(
        `        <property type="text" name="plu_number">${escapeXml(key.pluNumber)}</property>`,
      );
      lines.push(
        `        <property type="text" name="letter_1">${escapeXml(key.letter1)}</property>`,
      );
      lines.push(
        `        <property type="text" name="letter_2">${escapeXml(key.letter2)}</property>`,
      );
      lines.push(`        <property type="padding" name="left">${key.padding.left}</property>`);
      lines.push(`        <property type="padding" name="top">${key.padding.top}</property>`);
      lines.push(`        <property type="padding" name="right">${key.padding.right}</property>`);
      lines.push(`        <property type="padding" name="bottom">${key.padding.bottom}</property>`);
      lines.push(
        `        <property type="sound" name="filename">${escapeXml(key.soundFilename)}</property>`,
      );
      if (key.contains.length > 0) {
        lines.push("        <contains>");
        for (const childId of key.contains) {
          lines.push(`          <key id="${childId}"/>`);
        }
        lines.push("        </contains>");
      }
      lines.push("      </key>");
    }
    lines.push("    </keys>");
    lines.push("    <thumbnail></thumbnail>");
    lines.push("  </keyboard>");
  }

  const imageEntries = Object.entries(design.images);
  if (imageEntries.length > 0) {
    lines.push("  <images>");
    for (const [filename, dataUrl] of imageEntries) {
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
      lines.push(`    <image filename="${escapeXml(filename)}">${base64}</image>`);
    }
    lines.push("  </images>");
  }

  lines.push("</menu>");
  return lines.join("\n");
}

function readXmlAttr(tag: string, attr: string): string | undefined {
  const re = new RegExp(`\\b${attr}\\s*=\\s*"([^"]*)"`, "i");
  const m = tag.match(re);
  return m?.[1] !== undefined ? unescapeXml(m[1]) : undefined;
}

function parsePropertiesMap(block: string): Map<string, string> {
  const map = new Map<string, string>();
  const propRe = /<property\b([^>]*)>([\s\S]*?)<\/property>/gi;
  let m: RegExpExecArray | null = propRe.exec(block);
  while (m !== null) {
    const attrs = m[1] ?? "";
    const type = readXmlAttr(attrs, "type") ?? "";
    const name = readXmlAttr(attrs, "name") ?? "";
    map.set(`${type}:${name}`, unescapeXml(m[2] ?? ""));
    m = propRe.exec(block);
  }
  return map;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const v = value.trim().toLowerCase();
  return v === "true" || v === "1";
}

function parseIntOr(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number.parseInt(value, 10);
  return Number.isNaN(n) ? fallback : n;
}

function parseColorOr(value: string | undefined, fallback: string): string {
  if (!value || !value.trim()) return fallback;
  if (value.trim().startsWith("#")) return value.trim().toUpperCase();
  const num = Number.parseInt(value, 10);
  return Number.isNaN(num) ? fallback : argbIntToHex(num);
}

function extractOuterKeyBlocks(keysBody: string): Array<{ attrs: string; body: string }> {
  const blocks: Array<{ attrs: string; body: string }> = [];
  const tagRe = /<(\/?)key\b([^>]*?)(\/?)>/gi;
  let depth = 0;
  let openAttrs = "";
  let bodyStart = 0;
  let match: RegExpExecArray | null = tagRe.exec(keysBody);
  while (match !== null) {
    const isClose = match[1] === "/";
    const attrs = match[2] ?? "";
    const isSelfClose = match[3] === "/";
    if (isClose) {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0) {
          blocks.push({ attrs: openAttrs, body: keysBody.slice(bodyStart, match.index) });
        }
      }
    } else if (isSelfClose) {
      if (depth === 0) {
        blocks.push({ attrs, body: "" });
      }
    } else {
      if (depth === 0) {
        openAttrs = attrs;
        bodyStart = tagRe.lastIndex;
      }
      depth += 1;
    }
    match = tagRe.exec(keysBody);
  }
  return blocks;
}

/**
 * Parses an MXBusiness `KDE_Design.xsd` XML string into a KeyboardDesignModel.
 */
export function parseKeyboardDesignFromXml(xml: string): KeyboardDesignModel {
  const menuMatch = xml.match(/<menu\b([^>]*)>/i);
  if (!menuMatch) {
    throw new Error("Invalid MXBusiness keyboard XML: missing <menu> root element.");
  }

  const menuAttrs = menuMatch[1] ?? "";
  const menuId = parseIntOr(readXmlAttr(menuAttrs, "id"), 1);
  const capabilityFile = readXmlAttr(menuAttrs, "capability") ?? "";
  const keyboardType = parseIntOr(readXmlAttr(menuAttrs, "type"), 54);
  const name = readXmlAttr(menuAttrs, "name") ?? "Imported Keyboard";
  const pages = parseIntOr(readXmlAttr(menuAttrs, "pages"), 1);
  const dynamicKeyboardType = readXmlAttr(menuAttrs, "dynamic_keyboard_type");

  const capability = findCapabilityByTypeOrFile(keyboardType, capabilityFile);

  const keyboards: KeyboardPageModel[] = [];
  const kbRe = /<keyboard\b([^>]*)>([\s\S]*?)<\/keyboard>/gi;
  let kbMatch: RegExpExecArray | null = kbRe.exec(xml);
  while (kbMatch !== null) {
    const kbAttrs = kbMatch[1] ?? "";
    const kbBody = kbMatch[2] ?? "";

    const reference = parseIntOr(readXmlAttr(kbAttrs, "reference"), menuId);
    const kbName = readXmlAttr(kbAttrs, "name") ?? name;
    const unassigned = parseBool(readXmlAttr(kbAttrs, "unassigned"), false);
    const menuImage = readXmlAttr(kbAttrs, "menu_image");
    const mediaId = readXmlAttr(kbAttrs, "media_id");

    const overlayMatch = kbBody.match(/<overlay\b[^>]*>([\s\S]*?)<\/overlay>/i);
    const ovProps = overlayMatch?.[1]
      ? parsePropertiesMap(overlayMatch[1])
      : new Map<string, string>();
    const overlay: KeyboardOverlayModel = {
      backgroundImage: ovProps.get("background_image:filename") ?? "",
      backgroundImageLayout: parseIntOr(
        ovProps.get("background_image:layout"),
        capability.defaultOverlay.backgroundImageLayout,
      ) as KeyImageLayout,
      marginLeft: parseIntOr(ovProps.get("margin:left"), capability.defaultOverlay.marginLeft),
      marginRight: parseIntOr(ovProps.get("margin:right"), capability.defaultOverlay.marginRight),
      marginTop: parseIntOr(ovProps.get("margin:top"), capability.defaultOverlay.marginTop),
      marginBottom: parseIntOr(
        ovProps.get("margin:bottom"),
        capability.defaultOverlay.marginBottom,
      ),
      columns: parseIntOr(ovProps.get("key_layout:columns"), capability.defaultOverlay.columns),
      rows: parseIntOr(ovProps.get("key_layout:rows"), capability.defaultOverlay.rows),
      horizontalGap: parseIntOr(
        ovProps.get("key_layout:horizontal_gap"),
        capability.defaultOverlay.horizontalGap,
      ),
      verticalGap: parseIntOr(
        ovProps.get("key_layout:vertical_gap"),
        capability.defaultOverlay.verticalGap,
      ),
      keyWidth: parseIntOr(ovProps.get("key_layout:width"), capability.defaultOverlay.keyWidth),
      keyHeight: parseIntOr(ovProps.get("key_layout:height"), capability.defaultOverlay.keyHeight),
    };

    const keys: KeyboardKeyModel[] = [];
    const keysMatch = kbBody.match(/<keys\b[^>]*>([\s\S]*?)<\/keys>/i);
    const keysBody = keysMatch?.[1];
    if (keysBody !== undefined) {
      // Depth-aware scan handles both `<key id="M"/>` and `<key id="M"></key>` inside `<contains>`
      for (const block of extractOuterKeyBlocks(keysBody)) {
        const keyId = parseIntOr(readXmlAttr(block.attrs, "id"), keys.length + 1);
        const keyBody = block.body;
        const props = parsePropertiesMap(keyBody);
        const base = createDefaultKey(keyId, capability);

        const contains: number[] = [];
        const containsMatch = keyBody.match(/<contains\b[^>]*>([\s\S]*?)<\/contains>/i);
        const containsBody = containsMatch?.[1];
        if (containsBody !== undefined) {
          const childRe = /<key\b([^>]*)\/?>/gi;
          let cMatch: RegExpExecArray | null = childRe.exec(containsBody);
          while (cMatch !== null) {
            const cid = parseIntOr(readXmlAttr(cMatch[1] ?? "", "id"), -1);
            if (cid > 0) contains.push(cid);
            cMatch = childRe.exec(containsBody);
          }
        }

        keys.push({
          ...base,
          enabled: parseBool(props.get("behaviour:enabled"), base.enabled),
          operationId: parseIntOr(props.get("behaviour:operation_id"), base.operationId),
          reference1: parseIntOr(props.get("behaviour:reference_1"), base.reference1),
          reference2: parseIntOr(props.get("behaviour:reference_2"), base.reference2),
          mainText: props.get("text:main_text") ?? base.mainText,
          alignment: parseIntOr(props.get("text:alignment"), base.alignment) as KeyTextAlignment,
          pluNumber: props.get("text:plu_number") ?? base.pluNumber,
          letter1: props.get("text:letter_1") ?? base.letter1,
          letter2: props.get("text:letter_2") ?? base.letter2,
          font: {
            name: props.get("font:name") ?? base.font.name,
            size: parseIntOr(props.get("font:size"), base.font.size),
            bold: parseBool(props.get("font:bold"), base.font.bold),
            italic: parseBool(props.get("font:italic"), base.font.italic),
            underline: parseBool(props.get("font:underline"), base.font.underline),
            strikeout: parseBool(props.get("font:strikeout"), base.font.strikeout),
            colour: parseColorOr(props.get("font:colour"), base.font.colour),
          },
          appearance: {
            backgroundImage:
              props.get("appearance:background_image") ?? base.appearance.backgroundImage,
            layout: parseIntOr(
              props.get("appearance:layout"),
              base.appearance.layout,
            ) as KeyImageLayout,
            colour1: parseColorOr(props.get("appearance:colour1"), base.appearance.colour1),
            colour2: parseColorOr(props.get("appearance:colour2"), base.appearance.colour2),
            gradientStyle: parseIntOr(
              props.get("appearance:gradient_style"),
              base.appearance.gradientStyle,
            ) as KeyGradientStyle,
          },
          border: {
            colour: parseColorOr(props.get("border:colour"), base.border.colour),
            thickness: parseIntOr(props.get("border:thickness"), base.border.thickness),
            radius: parseIntOr(props.get("border:radius"), base.border.radius),
            style: parseIntOr(props.get("border:style"), base.border.style) as KeyBorderStyle,
          },
          padding: {
            left: parseIntOr(props.get("padding:left"), base.padding.left),
            top: parseIntOr(props.get("padding:top"), base.padding.top),
            right: parseIntOr(props.get("padding:right"), base.padding.right),
            bottom: parseIntOr(props.get("padding:bottom"), base.padding.bottom),
          },
          soundFilename: props.get("sound:filename") ?? base.soundFilename,
          contains,
        });
      }
    }

    keyboards.push({
      reference,
      name: kbName,
      unassigned,
      menuImage,
      mediaId,
      overlay,
      keys,
    });

    kbMatch = kbRe.exec(xml);
  }

  const images: Record<string, string> = {};
  const imgRe = /<image\b([^>]*)>([\s\S]*?)<\/image>/gi;
  let imgMatch: RegExpExecArray | null = imgRe.exec(xml);
  while (imgMatch !== null) {
    const filename = readXmlAttr(imgMatch[1] ?? "", "filename");
    const content = (imgMatch[2] ?? "").trim();
    if (filename && content) {
      const ext =
        filename.toLowerCase().endsWith(".jpg") || filename.toLowerCase().endsWith(".jpeg")
          ? "image/jpeg"
          : "image/png";
      images[filename] = content.startsWith("data:") ? content : `data:${ext};base64,${content}`;
    }
    imgMatch = imgRe.exec(xml);
  }

  if (keyboards.length === 0) {
    keyboards.push(createKeyboardPage(capability, menuId, name, false));
  }

  return {
    id: `kbd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    menuId,
    name,
    capabilityId: capability.id,
    keyboardType: capability.keyboardType,
    pages,
    dynamicKeyboardType,
    keyboards,
    images,
    updatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Visual CSS Helpers (shared by Canvas and Print Output)
// ---------------------------------------------------------------------------

export function keyBackgroundCss(appearance: KeyAppearanceModel): string {
  switch (appearance.gradientStyle) {
    case 1:
      return `linear-gradient(90deg, ${appearance.colour1}, ${appearance.colour2})`;
    case 2:
      return `linear-gradient(180deg, ${appearance.colour1}, ${appearance.colour2})`;
    case 3:
      return `linear-gradient(135deg, ${appearance.colour1}, ${appearance.colour2})`;
    case 4:
      return `linear-gradient(225deg, ${appearance.colour1}, ${appearance.colour2})`;
    case 5:
      return `radial-gradient(circle, ${appearance.colour1}, ${appearance.colour2})`;
    default:
      return appearance.colour1;
  }
}

export function keyBorderStyleCss(style: KeyBorderStyle): string {
  switch (style) {
    case 0:
      return "none";
    case 2:
      return "dashed";
    case 3:
    case 4:
      return "dotted";
    default:
      return "solid";
  }
}

export function keyAlignmentFlexCss(alignment: KeyTextAlignment): {
  justifyContent: string;
  alignItems: string;
  textAlign: "left" | "center" | "right";
} {
  const row = Math.floor(alignment / 3);
  const col = alignment % 3;
  const alignItems = row === 0 ? "flex-start" : row === 2 ? "flex-end" : "center";
  const justifyContent = col === 0 ? "flex-start" : col === 2 ? "flex-end" : "center";
  const textAlign = col === 0 ? "left" : col === 2 ? "right" : "center";
  return { justifyContent, alignItems, textAlign };
}

// ---------------------------------------------------------------------------
// Print Design HTML Generator (1:1 mm physical overlay + Cutting Guides)
// ---------------------------------------------------------------------------

export interface KeyboardPrintOptions {
  orientation: "portrait" | "landscape";
  /** Calibrated print width in mm (defaults to physical capability width). */
  widthMm: number;
  printCuttingGuides: boolean;
  showDecorations: boolean;
}

export function getNaturalOverlayWidthMm(
  keyboard: KeyboardPageModel,
  capability: KeyboardCapabilityProfile,
): number {
  const bounds = getOverlayCanvasBounds(keyboard, capability);
  if (capability.pixels) {
    // 96 DPI approx conversion for touch screen preview printouts
    return Math.round((bounds.width / 96) * 25.4 * 10) / 10;
  }
  return Math.round((bounds.width / 100) * 10) / 10;
}

export function renderKeyboardPrintHtml(
  design: KeyboardDesignModel,
  keyboard: KeyboardPageModel,
  options: KeyboardPrintOptions,
): string {
  const capability = getKeyboardCapabilityProfile(design.capabilityId);
  const bounds = getOverlayCanvasBounds(keyboard, capability);
  const rects = computeKeyRects(keyboard, capability);
  const keyMap = new Map(keyboard.keys.map((k) => [k.id, k]));

  const scaleToMm = options.widthMm / bounds.width;
  const heightMm = bounds.height * scaleToMm;

  const outlineSvgPoints = capability.outlinePoints
    .map((p) => `${(p.x * scaleToMm).toFixed(2)},${(p.y * scaleToMm).toFixed(2)}`)
    .join(" ");

  const keysHtml = rects
    .map((r) => {
      const k = keyMap.get(r.keyId);
      if (!k) return "";
      const leftMm = (r.x * scaleToMm).toFixed(2);
      const topMm = (r.y * scaleToMm).toFixed(2);
      const wMm = (r.width * scaleToMm).toFixed(2);
      const hMm = (r.height * scaleToMm).toFixed(2);
      const align = keyAlignmentFlexCss(k.alignment);
      const borderWidthMm = Math.max(0.15, k.border.thickness * scaleToMm).toFixed(2);
      const radiusMm = (k.border.radius * scaleToMm).toFixed(2);
      const bgCss = keyBackgroundCss(k.appearance);
      const borderStyle = keyBorderStyleCss(k.border.style);
      const imgUrl = k.appearance.backgroundImage
        ? (design.images[k.appearance.backgroundImage] ?? k.appearance.backgroundImage)
        : "";
      const bgImgStyle = imgUrl
        ? `background-image:url('${imgUrl}');background-size:${k.appearance.layout === 3 ? "100% 100%" : k.appearance.layout === 4 ? "contain" : "auto"};background-repeat:${k.appearance.layout === 1 ? "repeat" : "no-repeat"};background-position:center;`
        : "";
      const deco = options.showDecorations
        ? `${k.letter1 ? `<span style="position:absolute;top:0.5mm;left:0.8mm;font-size:6pt;font-weight:700;color:#333;">${escapeXml(k.letter1)}</span>` : ""}${k.letter2 ? `<span style="position:absolute;top:0.5mm;right:0.8mm;font-size:6pt;font-weight:700;color:#333;">${escapeXml(k.letter2)}</span>` : ""}${k.pluNumber ? `<span style="position:absolute;bottom:0.4mm;right:0.8mm;font-size:6pt;color:#444;">${escapeXml(k.pluNumber)}</span>` : ""}`
        : "";
      const textDecoration = [
        k.font.underline ? "underline" : "",
        k.font.strikeout ? "line-through" : "",
      ]
        .filter(Boolean)
        .join(" ");

      return `<div style="position:absolute;box-sizing:border-box;left:${leftMm}mm;top:${topMm}mm;width:${wMm}mm;height:${hMm}mm;background:${bgCss};${bgImgStyle}border:${borderWidthMm}mm ${borderStyle} ${k.border.colour};border-radius:${radiusMm}mm;display:flex;align-items:${align.alignItems};justify-content:${align.justifyContent};text-align:${align.textAlign};padding:${(k.padding.top * 0.25).toFixed(1)}mm ${(k.padding.right * 0.25).toFixed(1)}mm ${(k.padding.bottom * 0.25).toFixed(1)}mm ${(k.padding.left * 0.25).toFixed(1)}mm;overflow:hidden;opacity:${k.enabled ? "1" : "0.65"};">${deco}<span style="font-family:'${escapeXml(k.font.name)}',sans-serif;font-size:${k.font.size}pt;font-weight:${k.font.bold ? "700" : "400"};font-style:${k.font.italic ? "italic" : "normal"};text-decoration:${textDecoration || "none"};color:${k.font.colour};line-height:1.15;word-break:break-word;">${escapeXml(k.mainText)}</span></div>`;
    })
    .join("\n");

  const cuttingGuidesSvg = options.printCuttingGuides
    ? `<svg style="position:absolute;left:-5mm;top:-5mm;width:${(options.widthMm + 10).toFixed(2)}mm;height:${(heightMm + 10).toFixed(2)}mm;pointer-events:none;" viewBox="-5 -5 ${(options.widthMm + 10).toFixed(2)} ${(heightMm + 10).toFixed(2)}">
      <polygon points="${outlineSvgPoints}" fill="none" stroke="#000" stroke-width="0.35" stroke-dasharray="2,1.5"/>
      <line x1="-4" y1="0" x2="-1" y2="0" stroke="#000" stroke-width="0.25"/>
      <line x1="0" y1="-4" x2="0" y2="-1" stroke="#000" stroke-width="0.25"/>
      <line x1="${(options.widthMm + 1).toFixed(2)}" y1="0" x2="${(options.widthMm + 4).toFixed(2)}" y2="0" stroke="#000" stroke-width="0.25"/>
      <line x1="${options.widthMm.toFixed(2)}" y1="-4" x2="${options.widthMm.toFixed(2)}" y2="-1" stroke="#000" stroke-width="0.25"/>
      <line x1="-4" y1="${heightMm.toFixed(2)}" x2="-1" y2="${heightMm.toFixed(2)}" stroke="#000" stroke-width="0.25"/>
      <line x1="0" y1="${(heightMm + 1).toFixed(2)}" x2="0" y2="${(heightMm + 4).toFixed(2)}" stroke="#000" stroke-width="0.25"/>
      <line x1="${(options.widthMm + 1).toFixed(2)}" y1="${heightMm.toFixed(2)}" x2="${(options.widthMm + 4).toFixed(2)}" y2="${heightMm.toFixed(2)}" stroke="#000" stroke-width="0.25"/>
      <line x1="${options.widthMm.toFixed(2)}" y1="${(heightMm + 1).toFixed(2)}" x2="${options.widthMm.toFixed(2)}" y2="${(heightMm + 4).toFixed(2)}" stroke="#000" stroke-width="0.25"/>
    </svg>`
    : "";

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<title>${escapeXml(design.name)} — ${escapeXml(keyboard.name)}</title>
<style>
  @page { size: A4 ${options.orientation}; margin: 10mm; }
  body { margin: 0; padding: 8mm; font-family: Arial, sans-serif; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .header { font-size: 9pt; color: #555; margin-bottom: 6mm; display: flex; justify-content: space-between; }
  .sheet { position: relative; width: ${options.widthMm.toFixed(2)}mm; height: ${heightMm.toFixed(2)}mm; margin: 4mm auto; }
</style>
</head>
<body>
  <div class="header">
    <span><strong>${escapeXml(design.name)}</strong> — ${escapeXml(keyboard.name)} (Ref #${keyboard.reference})</span>
    <span>${escapeXml(capability.scaleName)} ${escapeXml(capability.variantName)} | ${options.widthMm.toFixed(1)} × ${heightMm.toFixed(1)} mm</span>
  </div>
  <div class="sheet">
    ${cuttingGuidesSvg}
    ${keysHtml}
  </div>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Scale Deployment Helpers (XS CMD 68 + XTi DKYB:WRITE + Target Resolution)
// ---------------------------------------------------------------------------

/**
 * Converts a `KeyboardDesignModel` into a wire-ready `KeyboardDeployPayload`
 * for both Avery Berkel XS (`CMD_KEY_PROGRAM`, key-by-key) and XTi (`DKYB:WRITE`, XML).
 *
 * Only non-absorbed (visible) keys are emitted. When `includeUnassigned` is true
 * (default), unassigned keys are also sent with `operation_id = 0` so previously
 * programmed slots on the scale are cleanly cleared.
 */
export function buildKeyboardDeployPayload(
  design: KeyboardDesignModel,
  options?: { includeUnassigned?: boolean },
): KeyboardDeployPayload {
  const includeUnassigned = options?.includeUnassigned ?? true;
  const capability = getKeyboardCapabilityProfile(design.capabilityId);
  const kty = capability.keyboardType;
  const keys: KeyboardKeyProgram[] = [];

  for (const kb of design.keyboards) {
    const keyboardId = kb.reference || design.menuId || 1;
    const absorbedIds = new Set(kb.keys.flatMap((key) => key.contains));
    for (const k of kb.keys) {
      if (absorbedIds.has(k.id)) continue;
      if (!includeUnassigned && k.operationId === 0) continue;

      const op = k.operationId > 0 ? getKeyboardOperation(k.operationId) : undefined;
      keys.push({
        keyboard_id: keyboardId,
        keyboard_type: kty,
        key_position: k.id,
        operation_id: k.operationId,
        xs_scale_code: op?.xsScaleCode ?? null,
        reference1: k.reference1 ?? 0,
        reference2: k.reference2 ?? 0,
        active: k.enabled && k.operationId > 0,
      });
    }
  }

  return {
    design_id: design.id,
    design_name: design.name,
    menu_id: design.menuId || 1,
    keyboard_type: kty,
    keys,
    xml: serializeKeyboardDesignToXml(design),
  };
}

/**
 * Filters a list of registered scales according to a `KeyboardDeployTarget`
 * (`branch`, `department`, `branch_department`, or `individual`).
 * Mirrors `OpenScaleApp::resolve_keyboard_target_scales` on the Rust backend.
 */
export function filterScalesForKeyboardTarget(
  scales: readonly Scale[],
  target: KeyboardDeployTarget,
): Scale[] {
  switch (target.mode) {
    case "branch":
      return scales.filter((s) => s.branch_id === target.branch_id);
    case "department":
      return scales.filter((s) => s.department_id === target.department_id);
    case "branch_department":
      return scales.filter(
        (s) => s.branch_id === target.branch_id && s.department_id === target.department_id,
      );
    case "individual": {
      const seen = new Set<string>();
      const byId = new Map(scales.map((s) => [s.id, s]));
      const out: Scale[] = [];
      for (const id of target.scale_ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const found = byId.get(id);
        if (found) out.push(found);
      }
      return out;
    }
  }
}

export interface OperatorKeyAssignmentInput {
  operatorId: number;
  keyboardType: number;
  keyPosition: number;
  label?: string;
}

export interface ApplyOperatorKeysResult {
  design: KeyboardDesignModel;
  appliedCount: number;
  skippedCount: number;
}

/**
 * Applies operator key assignments (Operation 302) onto a saved `KeyboardDesignModel`'s
 * primary keyboard when `assignment.keyboardType` matches the design's `keyboardType`.
 */
export function applyOperatorKeysToDesign(
  design: KeyboardDesignModel,
  assignments: readonly OperatorKeyAssignmentInput[],
): ApplyOperatorKeysResult {
  const capability = getKeyboardCapabilityProfile(design.capabilityId);
  const designKty = design.keyboardType || capability.keyboardType;
  const primary = design.keyboards[0];
  if (!primary) {
    return { design, appliedCount: 0, skippedCount: assignments.length };
  }

  const absorbedIds = new Set(primary.keys.flatMap((k) => k.contains));
  const byPos = new Map<number, OperatorKeyAssignmentInput>();
  let skippedCount = 0;

  for (const a of assignments) {
    if (a.keyboardType !== designKty) {
      skippedCount += 1;
      continue;
    }
    if (absorbedIds.has(a.keyPosition)) {
      skippedCount += 1;
      continue;
    }
    byPos.set(a.keyPosition, a);
  }

  if (byPos.size === 0) {
    return { design, appliedCount: 0, skippedCount };
  }

  let appliedCount = 0;
  const matchedPositions = new Set<number>();
  const nextKeys = primary.keys.map((k) => {
    const a = byPos.get(k.id);
    if (!a) return k;
    matchedPositions.add(k.id);
    appliedCount += 1;
    const label = a.label?.trim() || `Op. ${a.operatorId}`;
    return {
      ...k,
      operationId: 302,
      reference1: a.operatorId,
      reference2: 0,
      mainText: label,
      enabled: true,
    };
  });

  skippedCount += byPos.size - matchedPositions.size;

  const nextDesign: KeyboardDesignModel = {
    ...design,
    updatedAt: new Date().toISOString(),
    keyboards: [{ ...primary, keys: nextKeys }, ...design.keyboards.slice(1)],
  };

  return { design: nextDesign, appliedCount, skippedCount };
}

// ---------------------------------------------------------------------------
// Scale Snapshot Reconstruction & SQLite Persistence Conversion
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ensureUuid(raw: string | undefined | null): string {
  if (raw && UUID_RE.test(raw)) return raw;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Returns the compatible `ScaleFamily` for a `KeyboardDesignModel`.
 * XM touchscreen designs target `avery_berkel_xti`; XS/M/IM designs target `avery_berkel_xs`.
 */
export function keyboardDesignFamily(design: KeyboardDesignModel): ScaleFamily {
  const cap = getKeyboardCapabilityProfile(design.capabilityId);
  return cap.scaleFamily === "XM" ? "avery_berkel_xti" : "avery_berkel_xs";
}

export interface BuildFromScaleSnapshotOptions extends KeyboardReferenceContext {
  branchId?: string | null;
  sourceScaleId?: string | null;
  nameOverride?: string;
  idOverride?: string;
}

/**
 * Reconstructs a full visual `KeyboardDesignModel` from a `ScaleKeyboardSnapshot` read from
 * either an XTi scale (`DKYB:READ` XML) or an XS scale (`CMD 119` `KEY:READONE` key list).
 */
export function buildKeyboardDesignFromScaleSnapshot(
  snapshot: ScaleKeyboardSnapshot,
  options?: BuildFromScaleSnapshotOptions,
): KeyboardDesignModel {
  const id = ensureUuid(options?.idOverride);

  if (snapshot.raw_xml?.trim()) {
    const parsed = parseKeyboardDesignFromXml(snapshot.raw_xml);
    return {
      ...parsed,
      id,
      menuId: snapshot.menu_id || parsed.menuId,
      name: options?.nameOverride?.trim() || parsed.name || snapshot.name,
      branchId: options?.branchId ?? null,
      sourceScaleId: options?.sourceScaleId ?? null,
      updatedAt: new Date().toISOString(),
    };
  }

  const capId = snapshot.keyboard_type === 55 ? "xs_9100_tk" : "xs_9100_58key";
  const base = createKeyboardDesign(
    capId,
    options?.nameOverride?.trim() || snapshot.name || `XS KID ${snapshot.menu_id}`,
    snapshot.menu_id || 1,
  );
  const primary = base.keyboards[0];
  if (!primary) {
    return {
      ...base,
      id,
      branchId: options?.branchId ?? null,
      sourceScaleId: options?.sourceScaleId ?? null,
    };
  }

  const pluMap = new Map<string, Plu>();
  for (const p of options?.plus ?? []) {
    pluMap.set(`${p.key.did}:${p.key.plu}`, p);
  }
  const deptMap = new Map<number, Department>();
  for (const d of options?.departments ?? []) {
    deptMap.set(d.did, d);
  }

  const byPos = new Map<number, KeyboardKeyProgram>();
  for (const kp of snapshot.keys) {
    byPos.set(kp.key_position, kp);
  }

  const nextKeys = primary.keys.map((k) => {
    const prog = byPos.get(k.id);
    if (!prog || !prog.active || prog.operation_id === 0) return k;

    let mainText = k.mainText;
    let pluNumber = k.pluNumber;

    if (prog.operation_id === 300) {
      const matched = pluMap.get(`${prog.reference1}:${prog.reference2}`);
      mainText = matched?.button_text || matched?.description || `PLU ${prog.reference2}`;
      pluNumber = String(prog.reference2);
    } else if (prog.operation_id === 301 || prog.operation_id === 316) {
      const dept = deptMap.get(prog.reference1);
      mainText = dept?.name || `Dept ${prog.reference1}`;
    } else if (prog.operation_id === 302) {
      mainText = `Op. ${prog.reference1}`;
    } else if (prog.operation_id === 303) {
      mainText = `Tara ${prog.reference1}`;
    } else {
      const opDef = getKeyboardOperation(prog.operation_id);
      if (opDef) {
        mainText = opDef.nameEs || opDef.name;
      }
    }

    return {
      ...k,
      enabled: prog.active,
      operationId: prog.operation_id,
      reference1: prog.reference1,
      reference2: prog.reference2,
      mainText,
      pluNumber,
    };
  });

  return {
    ...base,
    id,
    branchId: options?.branchId ?? null,
    sourceScaleId: options?.sourceScaleId ?? null,
    keyboards: [{ ...primary, keys: nextKeys }],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Converts a UI `KeyboardDesignModel` into a SQLite `KeyboardDesignRecord` for persistence.
 */
export function keyboardDesignToRecord(
  design: KeyboardDesignModel,
  storeId = "00000000-0000-0000-0000-000000000001",
): KeyboardDesignRecord {
  const id = ensureUuid(design.id);
  const family = keyboardDesignFamily(design);
  const normalized: KeyboardDesignModel = { ...design, id };
  const rawXml =
    family === "avery_berkel_xti" ? serializeKeyboardDesignToXml(normalized) : null;

  return {
    id,
    family,
    branch_id: design.branchId ?? null,
    menu_id: Math.max(1, design.menuId || 1),
    name: design.name.trim() || `Keyboard ${design.menuId || 1}`,
    capability_id: design.capabilityId,
    keyboard_type: design.keyboardType,
    definition_json: JSON.stringify(normalized),
    raw_xml: rawXml,
    source_scale_id: design.sourceScaleId ?? null,
    meta: {
      store_id: storeId,
      sync_version: 1,
      updated_at: design.updatedAt || new Date().toISOString(),
      deleted_at: null,
    },
  };
}

/**
 * Hydrates a UI `KeyboardDesignModel` from a persisted SQLite `KeyboardDesignRecord`.
 */
export function keyboardDesignFromRecord(record: KeyboardDesignRecord): KeyboardDesignModel {
  try {
    const parsed = JSON.parse(record.definition_json) as KeyboardDesignModel;
    if (parsed && Array.isArray(parsed.keyboards) && parsed.keyboards.length > 0) {
      return {
        ...parsed,
        id: record.id,
        menuId: record.menu_id,
        name: record.name,
        capabilityId: record.capability_id,
        keyboardType: record.keyboard_type,
        branchId: record.branch_id ?? null,
        sourceScaleId: record.source_scale_id ?? null,
        updatedAt: record.meta.updated_at || parsed.updatedAt,
      };
    }
  } catch {
    // Fall back to XML or fresh design below
  }

  if (record.raw_xml?.trim()) {
    const fromXml = parseKeyboardDesignFromXml(record.raw_xml);
    return {
      ...fromXml,
      id: record.id,
      menuId: record.menu_id,
      name: record.name,
      branchId: record.branch_id ?? null,
      sourceScaleId: record.source_scale_id ?? null,
      updatedAt: record.meta.updated_at,
    };
  }

  return {
    ...createKeyboardDesign(record.capability_id, record.name, record.menu_id),
    id: record.id,
    branchId: record.branch_id ?? null,
    sourceScaleId: record.source_scale_id ?? null,
    updatedAt: record.meta.updated_at,
  };
}
