import type { BarcodeFormat, Plu } from "./types.js";

export interface XsBarcodeFormatDef {
  bmc: number; // 0=Label, 1=Receipt, 2=Stub, 3=Promo Voucher
  bt: number; // 0=EAN-8, 1=UPC-12, 2=UPC-13, 3=EAN-13, 5=EAN-128, 6=Code39, 7=Code128, 8=ITF-14
  bpd: number; // Price divisor: 1, 10, 100
  subtype: number; // Usually 3 (CVN 5000)
  /** Simple / native XS wire BFD template (e.g. "2AAAAAAWWWWW%%+3.2%%" or "2NNAAAAWWWWWC"). */
  template: string;
  /** Optional MXBusiness expanded Barcode Definition (e.g. "2%%+.'PLU_EAN'...%%%%+3.2%%"). */
  mx_definition?: string;
}

export const BARCODE_CATEGORIES = [
  { value: 0, label: "Etiqueta (Label)" },
  { value: 1, label: "Recibo (Receipt)" },
  { value: 2, label: "Talón (Stub)" },
  { value: 3, label: "Vale Promocional (Voucher)" },
] as const;

export const BARCODE_SYMBOLOGIES = [
  { value: 0, label: "EAN-8", expectedLen: 8 },
  { value: 1, label: "UPC-12 (UPC-A)", expectedLen: 12 },
  { value: 2, label: "UPC-13", expectedLen: 13 },
  { value: 3, label: "EAN-13", expectedLen: 13 },
  { value: 5, label: "EAN-128 / GS1-128", expectedLen: null },
  { value: 6, label: "Code 39", expectedLen: null },
  { value: 7, label: "Code 128", expectedLen: null },
  { value: 8, label: "ITF-14", expectedLen: 14 },
  { value: 12, label: "GS1 DataBar Expanded", expectedLen: null },
  { value: 13, label: "GS1 DataBar-14", expectedLen: 14 },
] as const;

export const BARCODE_TEMPLATE_TOKENS = [
  { token: "N", label: "Operador (ID 1–99)", color: "#9333ea" },
  { token: "A", label: "Artículo / PLU", color: "#2563eb" },
  { token: "W", label: "Peso (g) / Cantidad (pz)", color: "#059669" },
  { token: "P", label: "Precio Total", color: "#d97706" },
  { token: "U", label: "Precio Unit.", color: "#7c3aed" },
  { token: "V", label: "Verif. interno", color: "#db2777" },
  { token: "C", label: "Checksum EAN", color: "#dc2626" },
] as const;

export type BarcodeKnownToken = (typeof BARCODE_TEMPLATE_TOKENS)[number]["token"];

export type BarcodeBlockKind = "fixed" | "op_name" | BarcodeKnownToken | "custom";

export interface BarcodeTemplateBlock {
  id: string;
  kind: BarcodeBlockKind;
  /** Single character token for variable/custom blocks, or fixed literal text/digits for `"fixed"`. */
  token: string;
  /** Number of characters for variable/custom blocks (for `"fixed"`, mirrors `token.length`). */
  length: number;
}

export interface BarcodePreset {
  id: string;
  name: string;
  description: string;
  def: XsBarcodeFormatDef;
}

export const BARCODE_PRESETS: readonly BarcodePreset[] = [
  {
    id: "xs_plu_weight_opname_code128",
    name: "XS: PLU + Peso + Nombre Operador (Code 128)",
    description: "Formato nativo XS: 2 + AAAAAA (PLU) + WWWWW (peso) + %%+3.2%% (Nombre/Nómina)",
    def: {
      bmc: 0,
      bt: 7,
      bpd: 1,
      subtype: 3,
      template: "2AAAAAAWWWWW%%+3.2%%",
    },
  },
  {
    id: "operator_plu_weight_ean13",
    name: "Operador (ID) + PLU + Peso (EAN-13 · 13 dig)",
    description: "2 + NN (ID operador 01–99) + AAAA (PLU) + WWWWW (peso) + C",
    def: { bmc: 0, bt: 3, bpd: 1, subtype: 3, template: "2NNAAAAWWWWWC" },
  },
  {
    id: "ean13_plu_weight",
    name: "EAN-13 PLU 6 dig + Peso (13 dig)",
    description: "2 + AAAAAA (PLU/artículo 6 dig) + WWWWW (peso) + C",
    def: { bmc: 0, bt: 3, bpd: 1, subtype: 3, template: "2AAAAAAWWWWWC" },
  },
  {
    id: "ean13_price",
    name: "EAN-13 Estándar Precio (13 dig)",
    description: "02 + AAAA (PLU) + V (verif.) + PPPPP (precio) + C",
    def: { bmc: 0, bt: 3, bpd: 1, subtype: 3, template: "02AAAAVPPPPPC" },
  },
] as const;

export interface BarcodePreviewContext {
  /** Operator payroll number (stored as operator name on XS scales). */
  operatorPayroll?: string;
  /** Fallback numeric operator slot ID (1..99). */
  operatorId?: number;
}

const KNOWN_TOKEN_SET = new Set<string>(BARCODE_TEMPLATE_TOKENS.map((t) => t.token));

/** Returns true when a BFD string uses MXBusiness / Avery Berkel expanded `%%...%%` macro syntax. */
export function isMacroBarcodeTemplate(template: string): boolean {
  return (template || "").includes("%%");
}

function extractMacroLength(expr: string, fallback: number): number {
  const tMatch = expr.match(/!T'?(\d+)'?/i);
  if (tMatch) {
    return Math.max(1, Math.min(24, Number(tMatch[1])));
  }
  const arMatch = expr.match(/!A[RL],'(\d+)'/i) ?? expr.match(/!A[RL],(\d+)/i);
  if (arMatch) {
    return Math.max(1, Math.min(24, Number(arMatch[1])));
  }
  const xMatch = expr.match(/!X'?\d+'?,'?(\d+)'?/i);
  if (xMatch) {
    return Math.max(1, Math.min(24, Number(xMatch[1])));
  }
  return fallback;
}

/**
 * Converts an MXBusiness expanded Barcode Definition (e.g. `2%%+.'PLU_EAN'!X'1','6'!AR,'6','0'!T'6'%%...`)
 * into the native Avery Berkel XS Simple Format (`2AAAAAAWWWWW%%+3.2%%`), mirroring `LegacyXForm.dll`.
 */
export function mxDefinitionToXsTemplate(mxDefinition: string): string {
  const raw = (mxDefinition || "").trim();
  if (!raw.includes("%%")) {
    return raw.toUpperCase().replace(/\s+/g, "");
  }
  let out = "";
  const regex = /%%([^%]+)%%/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(raw);

  while (match !== null) {
    if (match.index > lastIndex) {
      out += raw.slice(lastIndex, match.index).toUpperCase().replace(/\s+/g, "");
    }
    const expr = match[1] ?? "";
    const upper = expr.toUpperCase();
    if (upper.includes("!CHK")) {
      out += "C";
    } else if (upper.includes("PLU_EAN") || upper.includes("PLU_PLU")) {
      out += "A".repeat(extractMacroLength(expr, 6));
    } else if (upper.includes("TRNLN_TQ") || /\+10\.1\.2\b/.test(upper)) {
      const hasPv = upper.includes("!PV");
      if (hasPv) {
        out += "V";
      }
      out += "W".repeat(extractMacroLength(expr, 5));
    } else if (upper.includes("TRNLN_TP")) {
      const hasPv = upper.includes("!PV");
      if (hasPv) {
        out += "V";
      }
      out += "P".repeat(extractMacroLength(expr, 5));
    } else if (upper.includes("TRNLN_TUP") || upper.includes("TRNLN_UP")) {
      out += "U".repeat(extractMacroLength(expr, 5));
    } else if (upper.includes("OPR_OPID") || /\+3\.1\b/.test(upper)) {
      out += "N".repeat(extractMacroLength(expr, 2));
    } else {
      // Pass native XS Dewey codes (like %%+3.2%% or %%V2%%) straight through
      out += match[0];
    }
    lastIndex = regex.lastIndex;
    match = regex.exec(raw);
  }

  if (lastIndex < raw.length) {
    out += raw.slice(lastIndex).toUpperCase().replace(/\s+/g, "");
  }
  return out;
}

/**
 * Converts a Simple / native XS BFD template (`2AAAAAAWWWWW%%+3.2%%`) into the
 * equivalent MXBusiness expanded Barcode Definition (`2%%+.'PLU_EAN'...%%%%+3.2%%`).
 */
export function xsTemplateToMxDefinition(simpleTemplate: string): string {
  const blocks = parseTemplateToBlocks(simpleTemplate);
  let pendingPv = false;
  const parts: string[] = [];

  for (const blk of blocks) {
    if (blk.kind === "fixed") {
      parts.push(blk.token);
    } else if (blk.kind === "op_name") {
      parts.push(blk.token.startsWith("%%") ? blk.token : "%%+3.2%%");
    } else if (blk.kind === "A") {
      const len = blk.length;
      parts.push(`%%+.'PLU_EAN'!X'1','${len}'!AR,'${len}','0'!T'${len}'%%`);
    } else if (blk.kind === "W") {
      const len = blk.length;
      const pv = pendingPv ? "!PV" : "";
      pendingPv = false;
      parts.push(`%%+.'TRNLN_TQ'!AR,'${len}','0'!T'${len}'${pv}%%`);
    } else if (blk.kind === "P") {
      const len = blk.length;
      const pv = pendingPv ? "!PV" : "";
      pendingPv = false;
      parts.push(`%%+.'TRNLN_TP'!AR,'${len}','0'!T'${len}'${pv}%%`);
    } else if (blk.kind === "U") {
      const len = blk.length;
      parts.push(`%%+.'TRNLN_TUP'!AR,'${len}','0'!T'${len}'%%`);
    } else if (blk.kind === "N") {
      const len = blk.length;
      parts.push(`%%+.'OPR_OPID'!AR,'${len}','0'!T'${len}'%%`);
    } else if (blk.kind === "V") {
      pendingPv = true;
    } else if (blk.kind === "C") {
      parts.push("%%+!CHK1%%");
    } else if (blk.token.startsWith("%%") && blk.token.endsWith("%%")) {
      parts.push(blk.token);
    } else {
      parts.push(blk.token.repeat(blk.length));
    }
  }
  return parts.join("");
}

function applyMacroModifiers(rawValue: string, expr: string): string {
  let val = rawValue;
  // Extract 1-based substring: !X'start','len'
  const extractMatch = expr.match(/!X'(\d+)','(\d+)'/i);
  if (extractMatch) {
    const start = Math.max(1, Number(extractMatch[1])) - 1;
    const len = Math.max(0, Number(extractMatch[2]));
    val = val.slice(start, start + len);
  }
  // Right-align / left-pad: !AR,'len','pad'
  const alignRightMatch = expr.match(/!AR,'(\d+)','([^']*)'/i);
  if (alignRightMatch) {
    const len = Math.max(1, Number(alignRightMatch[1]));
    const pad = alignRightMatch[2] || "0";
    val = val.padStart(len, pad);
  }
  // Left-align / right-pad: !AL,'len','pad'
  const alignLeftMatch = expr.match(/!AL,'(\d+)','([^']*)'/i);
  if (alignLeftMatch) {
    const len = Math.max(1, Number(alignLeftMatch[1]));
    const pad = alignLeftMatch[2] || "0";
    val = val.padEnd(len, pad);
  }
  // Truncate: !T'len'
  const truncMatch = expr.match(/!T'(\d+)'/i);
  if (truncMatch) {
    const len = Math.max(1, Number(truncMatch[1]));
    val = val.length > len ? val.slice(val.length - len) : val;
  }
  return val;
}

/**
 * Parses an Avery Berkel BFD template string (including native XS Dewey codes like `%%+3.2%%`)
 * into editable visual blocks.
 */
export function parseTemplateToBlocks(template: string): BarcodeTemplateBlock[] {
  const normalized = mxDefinitionToXsTemplate(template);
  const clean = normalized.trim().replace(/\s+/g, "");
  const blocks: BarcodeTemplateBlock[] = [];
  let idx = 0;

  while (idx < clean.length) {
    // Recognize native XS Dewey macro %%...%% as a single visual block
    if (clean.startsWith("%%", idx)) {
      const closeIdx = clean.indexOf("%%", idx + 2);
      if (closeIdx !== -1) {
        const rawMacro = clean.slice(idx, closeIdx + 2);
        const inner = clean.slice(idx + 2, closeIdx).toUpperCase();
        if (inner === "+3.2" || inner === "V2") {
          blocks.push({
            id: `blk-${blocks.length}`,
            kind: "op_name",
            token: rawMacro,
            length: 4,
          });
        } else {
          blocks.push({
            id: `blk-${blocks.length}`,
            kind: "custom",
            token: rawMacro,
            length: 1,
          });
        }
        idx = closeIdx + 2;
        continue;
      }
    }

    const ch = (clean[idx] ?? "").toUpperCase();
    if (ch >= "0" && ch <= "9") {
      let end = idx + 1;
      while (end < clean.length) {
        const next = clean[end] ?? "";
        if (next >= "0" && next <= "9") {
          end += 1;
        } else {
          break;
        }
      }
      const literal = clean.slice(idx, end);
      blocks.push({
        id: `blk-${blocks.length}`,
        kind: "fixed",
        token: literal,
        length: literal.length,
      });
      idx = end;
    } else {
      let end = idx + 1;
      while (
        end < clean.length &&
        !clean.startsWith("%%", end) &&
        (clean[end] ?? "").toUpperCase() === ch
      ) {
        end += 1;
      }
      const len = end - idx;
      const kind: BarcodeBlockKind = KNOWN_TOKEN_SET.has(ch) ? (ch as BarcodeKnownToken) : "custom";
      blocks.push({
        id: `blk-${blocks.length}`,
        kind,
        token: ch,
        length: len,
      });
      idx = end;
    }
  }

  return blocks;
}

/** Serializes visual builder blocks back into an Avery Berkel BFD template string. */
export function blocksToTemplate(blocks: readonly BarcodeTemplateBlock[]): string {
  return blocks
    .map((block) => {
      if (block.kind === "fixed") {
        return block.token.replace(/\s+/g, "").toUpperCase();
      }
      if (block.kind === "op_name") {
        return block.token.startsWith("%%") ? block.token : "%%+3.2%%";
      }
      if (block.token.startsWith("%%") && block.token.endsWith("%%")) {
        return block.token;
      }
      const ch = (block.token.trim().toUpperCase()[0] ?? "X").replace(/\s+/g, "");
      const len = Math.max(1, Math.min(24, Math.round(block.length) || 1));
      return ch.repeat(len);
    })
    .join("");
}

export interface ResolvedBarcodeSegment {
  token: string;
  value: string;
  color: string;
}

export interface ResolvedBarcode {
  code: string;
  segments: ResolvedBarcodeSegment[];
  symbology: string;
  valid: boolean;
  warnings: string[];
}

export function parseBarcodeDefinition(fmt: BarcodeFormat | null | undefined): XsBarcodeFormatDef {
  if (!fmt?.definition_json) {
    return { bmc: 0, bt: 3, bpd: 1, subtype: 3, template: "2NNAAAAWWWWWC" };
  }
  try {
    const parsed = JSON.parse(fmt.definition_json) as Partial<XsBarcodeFormatDef>;
    const rawTemplate = typeof parsed.template === "string" ? parsed.template : "2NNAAAAWWWWWC";
    const simpleTemplate = mxDefinitionToXsTemplate(rawTemplate);
    return {
      bmc: typeof parsed.bmc === "number" ? parsed.bmc : 0,
      bt: typeof parsed.bt === "number" ? parsed.bt : 3,
      bpd: typeof parsed.bpd === "number" && parsed.bpd > 0 ? parsed.bpd : 1,
      subtype: typeof parsed.subtype === "number" ? parsed.subtype : 3,
      template: simpleTemplate,
      mx_definition:
        typeof parsed.mx_definition === "string" && parsed.mx_definition.trim()
          ? parsed.mx_definition
          : rawTemplate !== simpleTemplate
            ? rawTemplate
            : undefined,
    };
  } catch {
    return { bmc: 0, bt: 3, bpd: 1, subtype: 3, template: "2NNAAAAWWWWWC" };
  }
}

/** Standard GS1 / EAN / UPC Mod-10 check digit (weights 3,1 from right to left). */
export function computeEanCheckDigit(digits: string): string {
  const clean = digits.replace(/\D/g, "");
  let sum = 0;
  for (let i = 0; i < clean.length; i++) {
    const d = Number(clean[clean.length - 1 - i]);
    sum += i % 2 === 0 ? d * 3 : d;
  }
  const mod = sum % 10;
  return String(mod === 0 ? 0 : 10 - mod);
}

/** Internal price/weight check digit used by retail scales (4-digit or 5-digit weighted Mod-10). */
export function computeInternalCheckDigit(valueDigits: string): string {
  const weights4 = [2, 2, 3, 5];
  const weights5 = [5, 2, 5, 2, 5];
  const weights = valueDigits.length === 4 ? weights4 : weights5;
  let sum = 0;
  for (let i = 0; i < valueDigits.length; i++) {
    const d = Number(valueDigits[i]) || 0;
    const w = weights[i % weights.length] ?? 3;
    const prod = d * w;
    sum += prod >= 10 ? Math.floor(prod / 10) + (prod % 10) : prod;
  }
  return String((10 - (sum % 10)) % 10);
}

function padRightSlice(num: number, len: number): string {
  const s = String(Math.max(0, Math.round(num)));
  return s.length >= len ? s.slice(s.length - len) : s.padStart(len, "0");
}

function padOperatorValue(rawPayroll: string | undefined, fallbackId: number, len: number): string {
  const trimmed = (rawPayroll ?? "").trim();
  if (!trimmed) {
    return padRightSlice(fallbackId, len);
  }
  return trimmed.length >= len ? trimmed.slice(trimmed.length - len) : trimmed.padStart(len, "0");
}

function tokenColor(ch: string): string {
  if (ch >= "0" && ch <= "9") {
    return "#475569";
  }
  return BARCODE_TEMPLATE_TOKENS.find((t) => t.token === ch)?.color ?? "#64748b";
}

/**
 * Resolves an Avery Berkel `BFD` barcode template using a real `Plu`, sample weight/qty,
 * and optional operator payroll context.
 */
export function resolveBarcodeTemplate(
  def: XsBarcodeFormatDef,
  plu: Plu | null,
  sampleWeightKg = 0.5,
  context?: BarcodePreviewContext,
): ResolvedBarcode {
  const rawTemplate = (def.template || "").trim();
  const warnings: string[] = [];
  const sym = BARCODE_SYMBOLOGIES.find((s) => s.value === def.bt);
  const symbology = sym?.label ?? `BT ${def.bt}`;

  const pluNum = plu?.key.plu ?? 1001;
  const unitPriceCents = plu?.price_1 ?? 7000;
  const isByCount =
    plu?.product_type === "by_count" || plu?.product_type === "negative_by_count";
  const quantityValue = isByCount
    ? Math.max(1, Math.round(sampleWeightKg))
    : Math.round(sampleWeightKg * 1000);
  const effectiveUnits = isByCount ? Math.max(1, Math.round(sampleWeightKg)) : sampleWeightKg;
  const divisor = def.bpd > 0 ? def.bpd : 1;
  const totalPriceScaled = Math.round((unitPriceCents * effectiveUnits) / divisor);
  const unitPriceScaled = Math.round(unitPriceCents / divisor);
  const operatorId = context?.operatorId ?? 1;
  const operatorPayroll = context?.operatorPayroll;

  if (isMacroBarcodeTemplate(rawTemplate)) {
    const segments: ResolvedBarcodeSegment[] = [];
    let warnedLiteralQ = false;
    let warnedLiteralO = false;
    const appendPlainChunk = (chunk: string) => {
      const upper = chunk.toUpperCase();
      if (!warnedLiteralO && upper.includes("O")) {
        warnedLiteralO = true;
        warnings.push(
          "En básculas Avery Berkel XS el token 'O' se imprime literal ('OO'); usa 'NN' para el ID numérico de operador (01–99).",
        );
      }
      if (!warnedLiteralQ && upper.includes("Q")) {
        warnedLiteralQ = true;
        warnings.push(
          "En básculas Avery Berkel XS el token 'Q' se imprime literal ('QQ'); usa 'W' (TRNLN_TQ), que codifica peso en artículos pesados y cantidad en piezas en artículos por pieza.",
        );
      }
      const runs: Array<{ token: string; len: number }> = [];
      for (const ch of upper) {
        const last = runs[runs.length - 1];
        if (last && last.token === ch) {
          last.len += 1;
        } else {
          runs.push({ token: ch, len: 1 });
        }
      }
      for (const run of runs) {
        let value: string;
        switch (run.token) {
          case "N":
            value = padRightSlice(operatorId, run.len);
            break;
          case "A":
            value = padRightSlice(pluNum, run.len);
            break;
          case "W":
            value = padRightSlice(quantityValue, run.len);
            break;
          case "P":
            value = padRightSlice(totalPriceScaled, run.len);
            break;
          case "U":
            value = padRightSlice(unitPriceScaled, run.len);
            break;
          case "V":
          case "C":
            value = "0".repeat(run.len);
            break;
          default:
            value = run.token.repeat(run.len);
            break;
        }
        segments.push({ token: run.token, value, color: tokenColor(run.token) });
      }
    };

    const regex = /%%([^%]+)%%/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null = regex.exec(rawTemplate);
    while (match !== null) {
      if (match.index > lastIndex) {
        appendPlainChunk(rawTemplate.slice(lastIndex, match.index));
      }
      const expr = match[1] ?? "";
      const upperExpr = expr.toUpperCase();
      if (upperExpr.includes("!CHK")) {
        const prefix = segments.map((s) => s.value).join("");
        segments.push({ token: "CHK", value: computeEanCheckDigit(prefix), color: "#dc2626" });
      } else if (upperExpr.includes("PLU_EAN") || upperExpr.includes("PLU_PLU")) {
        const base =
          upperExpr.includes("PLU_EAN") && plu?.ean ? plu.ean.replace(/\D/g, "") : String(pluNum);
        segments.push({
          token: "PLU",
          value: applyMacroModifiers(base || String(pluNum), expr),
          color: "#2563eb",
        });
      } else if (upperExpr.includes("TRNLN_TQ") || /\+10\.1\.2\b/.test(upperExpr)) {
        segments.push({
          token: "PESO",
          value: applyMacroModifiers(String(quantityValue), expr),
          color: "#059669",
        });
      } else if (upperExpr.includes("TRNLN_TP")) {
        segments.push({
          token: "PRECIO",
          value: applyMacroModifiers(String(totalPriceScaled), expr),
          color: "#d97706",
        });
      } else if (upperExpr.includes("TRNLN_UP")) {
        segments.push({
          token: "P.UNIT",
          value: applyMacroModifiers(String(unitPriceScaled), expr),
          color: "#7c3aed",
        });
      } else if (/\+3\.2\b/.test(upperExpr) || upperExpr === "V2") {
        const opName = (operatorPayroll ?? "").trim() || String(operatorId).padStart(2, "0");
        segments.push({
          token: "OP.NOM",
          value: applyMacroModifiers(opName, expr),
          color: "#9333ea",
        });
      } else if (/\+3\.1\b/.test(upperExpr) || upperExpr === "V1") {
        segments.push({
          token: "OP.ID",
          value: applyMacroModifiers(String(operatorId), expr),
          color: "#9333ea",
        });
      } else {
        segments.push({ token: expr, value: "0", color: "#64748b" });
      }
      lastIndex = regex.lastIndex;
      match = regex.exec(rawTemplate);
    }
    if (lastIndex < rawTemplate.length) {
      appendPlainChunk(rawTemplate.slice(lastIndex));
    }

    // Resolve any trailing C check digit in hybrid XS templates (e.g. 2AAAAAAWWWWW%%+3.2%%C)
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg?.token === "C") {
        const prefix = segments
          .slice(0, i)
          .map((s) => s.value)
          .join("");
        const digit = computeEanCheckDigit(prefix);
        segments[i] = { ...seg, value: digit.repeat(seg.value.length) };
      }
    }

    const code = segments.map((s) => s.value).join("");
    if (sym?.expectedLen && code.length !== sym.expectedLen) {
      warnings.push(
        `El código resuelto tiene ${code.length} caracteres; ${symbology} requiere ${sym.expectedLen}.`,
      );
    }
    return {
      code,
      segments,
      symbology,
      valid: warnings.length === 0 && code.length > 0,
      warnings,
    };
  }

  const template = rawTemplate.toUpperCase();

  if (sym?.expectedLen && template.length !== sym.expectedLen) {
    warnings.push(
      `La plantilla tiene ${template.length} caracteres; ${symbology} requiere ${sym.expectedLen}.`,
    );
  }
  if (def.bt === 5 && /[AN]/.test(template)) {
    warnings.push(
      "EAN-128 (GS1-128) inserta identificadores GS1 (02/3103) en básculas XS y puede imprimir letras como 'AAAA' de forma literal. Usa EAN-13 (BT 3) o Code 128 (BT 7).",
    );
  }
  if (template.includes("O")) {
    warnings.push(
      "En básculas Avery Berkel XS el token 'O' se imprime literal ('OO'); usa 'NN' para el ID numérico de operador (01–99).",
    );
  }
  if (template.includes("Q")) {
    warnings.push(
      "En básculas Avery Berkel XS el token 'Q' se imprime literal ('QQ'); usa 'W' (TRNLN_TQ), que codifica peso en artículos pesados y cantidad en piezas en artículos por pieza.",
    );
  }

  // Group consecutive identical tokens
  const runs: Array<{ token: string; len: number }> = [];
  for (const ch of template) {
    const last = runs[runs.length - 1];
    if (last && last.token === ch) {
      last.len += 1;
    } else {
      runs.push({ token: ch, len: 1 });
    }
  }

  // First pass: resolve all non-check tokens
  const segments: ResolvedBarcodeSegment[] = runs.map((run) => {
    let value: string;
    switch (run.token) {
      case "O":
        value = padOperatorValue(operatorPayroll, operatorId, run.len);
        break;
      case "N":
        value = padRightSlice(operatorId, run.len);
        break;
      case "A":
        value = padRightSlice(pluNum, run.len);
        break;
      case "W":
        value = padRightSlice(quantityValue, run.len);
        break;
      case "P":
        value = padRightSlice(totalPriceScaled, run.len);
        break;
      case "U":
        value = padRightSlice(unitPriceScaled, run.len);
        break;
      case "V":
      case "C":
        value = "0".repeat(run.len);
        break;
      default:
        value = run.token.repeat(run.len);
        break;
    }
    return { token: run.token, value, color: tokenColor(run.token) };
  });

  // Second pass: compute internal check digit 'V' from following P/W segment if present
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg?.token === "V") {
      const targetSeg = segments.slice(i + 1).find((s) => s.token === "P" || s.token === "W");
      const digit = computeInternalCheckDigit(targetSeg?.value ?? "0000");
      segments[i] = { ...seg, value: digit.repeat(seg.value.length) };
    }
  }

  // Third pass: compute final EAN/UPC Mod-10 check digit 'C'
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg?.token === "C") {
      const prefix = segments
        .slice(0, i)
        .map((s) => s.value)
        .join("");
      const digit = computeEanCheckDigit(prefix);
      segments[i] = { ...seg, value: digit.repeat(seg.value.length) };
    }
  }

  const code = segments.map((s) => s.value).join("");
  return {
    code,
    segments,
    symbology,
    valid: warnings.length === 0 && code.length > 0,
    warnings,
  };
}

// --- Pure SVG 1D Barcode Encoder (EAN-13, EAN-8, UPC-A, Code 128B fallback) ---

const EAN_L = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];
const EAN_G = [
  "0100111",
  "0110011",
  "0011011",
  "0100001",
  "0011101",
  "0111001",
  "0000101",
  "0010001",
  "0001001",
  "0010111",
];
const EAN_R = [
  "1110010",
  "1100110",
  "1101100",
  "1000010",
  "1011100",
  "1001110",
  "1010000",
  "1000100",
  "1001000",
  "1110100",
];
const EAN13_PARITY = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
];

function encodeEan13Bits(code: string): string | null {
  const digits = code.replace(/\D/g, "");
  if (digits.length !== 13) {
    return null;
  }
  const first = Number(digits[0]);
  const parity = EAN13_PARITY[first] ?? "LLLLLL";
  let bits = "101";
  for (let i = 1; i <= 6; i++) {
    const d = Number(digits[i]);
    bits += parity[i - 1] === "L" ? EAN_L[d] : EAN_G[d];
  }
  bits += "01010";
  for (let i = 7; i <= 12; i++) {
    const d = Number(digits[i]);
    bits += EAN_R[d];
  }
  bits += "101";
  return bits;
}

function encodeEan8Bits(code: string): string | null {
  const digits = code.replace(/\D/g, "");
  if (digits.length !== 8) {
    return null;
  }
  let bits = "101";
  for (let i = 0; i < 4; i++) {
    bits += EAN_L[Number(digits[i])];
  }
  bits += "01010";
  for (let i = 4; i < 8; i++) {
    bits += EAN_R[Number(digits[i])];
  }
  bits += "101";
  return bits;
}

function encodeUpcABits(code: string): string | null {
  const digits = code.replace(/\D/g, "");
  if (digits.length !== 12) {
    return null;
  }
  return encodeEan13Bits(`0${digits}`);
}

/** Simple deterministic 1D bar pattern fallback for Code 128 / Code 39 / ITF-14 preview. */
function encodeGeneric1DBits(code: string): string {
  let bits = "11010010000"; // Code 128B Start
  for (let i = 0; i < code.length; i++) {
    const v = code.charCodeAt(i);
    // Deterministic 11-module bar pattern per character
    bits += "1";
    bits += v & 1 ? "10" : "01";
    bits += v & 2 ? "10" : "00";
    bits += v & 4 ? "11" : "10";
    bits += v & 8 ? "01" : "10";
    bits += "00";
  }
  bits += "1100011101011"; // Stop
  return bits;
}

export interface BarcodeBarRect {
  x: number;
  width: number;
}

export interface BarcodeSvgLayout {
  totalModules: number;
  bars: BarcodeBarRect[];
}

/**
 * Generates exact bar positions (in module units) for rendering an authentic SVG barcode.
 */
export function encodeBarcodeToBars(code: string, bt: number): BarcodeSvgLayout {
  let bits: string | null = null;
  if (bt === 3 || bt === 2) {
    bits = encodeEan13Bits(code);
  } else if (bt === 0) {
    bits = encodeEan8Bits(code);
  } else if (bt === 1) {
    bits = encodeUpcABits(code);
  }
  if (!bits) {
    bits = encodeGeneric1DBits(code || "0000000000000");
  }

  const bars: BarcodeBarRect[] = [];
  let i = 0;
  while (i < bits.length) {
    if (bits[i] === "1") {
      const start = i;
      while (i < bits.length && bits[i] === "1") {
        i++;
      }
      bars.push({ x: start, width: i - start });
    } else {
      i++;
    }
  }
  return { totalModules: bits.length, bars };
}
