import {
  type BarcodePreviewContext,
  type BarcodeSvgLayout,
  type ResolvedBarcode,
  type ResolvedBarcodeSegment,
  computeEanCheckDigit,
  computeInternalCheckDigit,
  encodeBarcodeToBars,
} from "./barcode-renderer.js";
import type { BarcodeFormat, Plu } from "./types.js";

/**
 * Tagged JSON payload stored in `BarcodeFormat.definition_json` for Avery Berkel XTi / XTRA scales.
 * Matches `XtiBarcodeDefinition` in `crates/openscale-driver-xti/src/master_tables.rs`.
 */
export interface XtiBarcodeFormatDef {
  family: "avery_berkel_xti";
  /** `BMC` — Barcode Media Control (`1`=Receipt, `2`=Stub, `3`=Label, `4`=Promo Voucher). */
  bmc: number;
  /** `BT` — Barcode Type (`0..=3`, `5..=19`, per MXBusiness `XMP5.3.0.0.DRI`). */
  bt: number;
  /** `BPD` — Barcode Price Divider (`1`, `10`, `100`). */
  bpd: number;
  /** `BFD` — Barcode Format Definition expression (e.g. `02%%+.PLU_EAN!X2,4!T4!AR,4,0%%...`). */
  bfd: string;
}

export const XTI_BARCODE_CATEGORIES = [
  { value: 3, label: "Etiqueta (Label)" },
  { value: 1, label: "Recibo (Receipt)" },
  { value: 2, label: "Talón (Stub)" },
  { value: 4, label: "Cupón Promocional (Voucher)" },
] as const;

/**
 * Official XTi / XTRA `BT` symbology codes (`XMP5.3.0.0.DRI` / `DatabaseDefaults_XM SERIES_5.3.0.0.xml`).
 * Note: `BT=0` is EAN-13 on XTi (unlike XS where `BT=3` is EAN-13).
 * `payloadLen` is the number of digits before the automatic check digit (if applicable).
 */
export const XTI_BARCODE_SYMBOLOGIES = [
  { value: 0, label: "EAN-13", expectedLen: 13, autoCheckPayloadLen: 12 },
  { value: 1, label: "UPC-12 (UPC-A)", expectedLen: 12, autoCheckPayloadLen: 11 },
  { value: 2, label: "UPC-13", expectedLen: 13, autoCheckPayloadLen: 12 },
  { value: 3, label: "EAN-8", expectedLen: 8, autoCheckPayloadLen: 7 },
  { value: 5, label: "EAN-128 / GS1-128", expectedLen: null, autoCheckPayloadLen: null },
  { value: 6, label: "Code 128", expectedLen: null, autoCheckPayloadLen: null },
  { value: 7, label: "Code 39", expectedLen: null, autoCheckPayloadLen: null },
  { value: 8, label: "ITF-14", expectedLen: 14, autoCheckPayloadLen: 13 },
  { value: 9, label: "Code 39 Extendido", expectedLen: null, autoCheckPayloadLen: null },
  { value: 10, label: "PDF417 Texto", expectedLen: null, autoCheckPayloadLen: null },
  { value: 11, label: "PDF417 AI", expectedLen: null, autoCheckPayloadLen: null },
  { value: 12, label: "GS1 DataBar Ampliada", expectedLen: null, autoCheckPayloadLen: null },
  { value: 13, label: "GS1 DataBar-14", expectedLen: 14, autoCheckPayloadLen: 13 },
  { value: 16, label: "EAN-14", expectedLen: 14, autoCheckPayloadLen: 13 },
  { value: 17, label: "QR Code", expectedLen: null, autoCheckPayloadLen: null },
  { value: 18, label: "Micro QR", expectedLen: null, autoCheckPayloadLen: null },
  { value: 19, label: "Data Matrix", expectedLen: null, autoCheckPayloadLen: null },
] as const;

export type XtiBarcodeBlockKind =
  | "fixed"
  | "plu_ean"
  | "plu_num"
  | "weight"
  | "total_price"
  | "unit_price"
  | "op_name"
  | "op_id"
  | "trn_total"
  | "trn_seq"
  | "machine_id"
  | "dept_id"
  | "checksum"
  | "raw_macro";

export interface XtiBarcodeBlock {
  id: string;
  kind: XtiBarcodeBlockKind;
  /** Fixed literal digits/text for `"fixed"`, or raw `%%...%%` string for `"raw_macro"`. */
  value: string;
  /** Target output width in digits (used for padded/truncated numeric fields). */
  length: number;
  /** Optional 0-based/1-based extract offset `!X{start},{length}` for `plu_ean` (e.g. `2`). */
  extractStart?: number;
  /** Optional `!PV` internal price/weight verifier digit prepended by XTi (`+1` digit). */
  priceVerifier?: boolean;
}

export interface XtiBarcodeBlockMeta {
  kind: XtiBarcodeBlockKind;
  label: string;
  shortLabel: string;
  color: string;
  defaultLength: number;
}

export const XTI_BARCODE_BLOCK_KINDS: readonly XtiBarcodeBlockMeta[] = [
  {
    kind: "fixed",
    label: "Prefijo fijo",
    shortLabel: "Prefijo",
    color: "#475569",
    defaultLength: 2,
  },
  {
    kind: "plu_ean",
    label: "Artículo / EAN (PLU_EAN)",
    shortLabel: "PLU/EAN",
    color: "#2563eb",
    defaultLength: 5,
  },
  {
    kind: "plu_num",
    label: "Número PLU (PLU_PLU)",
    shortLabel: "PLU #",
    color: "#1d4ed8",
    defaultLength: 4,
  },
  {
    kind: "weight",
    label: "Peso / Cantidad (TRNLN_TQ)",
    shortLabel: "Peso / Cant.",
    color: "#059669",
    defaultLength: 5,
  },
  {
    kind: "total_price",
    label: "Precio Total (TRNLN_TP)",
    shortLabel: "Precio",
    color: "#d97706",
    defaultLength: 5,
  },
  {
    kind: "unit_price",
    label: "Precio Unit. (TRNLN_UP)",
    shortLabel: "P. Unit",
    color: "#0d9488",
    defaultLength: 5,
  },
  {
    kind: "op_name",
    label: "Nómina / Nombre Op. (+3.2)",
    shortLabel: "Nómina Op.",
    color: "#9333ea",
    defaultLength: 4,
  },
  {
    kind: "op_id",
    label: "ID Operador (+3.1)",
    shortLabel: "ID Op.",
    color: "#7c3aed",
    defaultLength: 2,
  },
  {
    kind: "trn_total",
    label: "Total Recibo (TRN_TTA)",
    shortLabel: "Total Recibo",
    color: "#ea580c",
    defaultLength: 5,
  },
  {
    kind: "trn_seq",
    label: "Consecutivo Recibo (TRN_CN)",
    shortLabel: "Secuencia",
    color: "#0284c7",
    defaultLength: 5,
  },
  {
    kind: "machine_id",
    label: "ID Báscula (MACH.MIDS)",
    shortLabel: "Báscula",
    color: "#4f46e5",
    defaultLength: 5,
  },
  {
    kind: "dept_id",
    label: "Departamento (PLU_DID)",
    shortLabel: "Depto.",
    color: "#0891b2",
    defaultLength: 2,
  },
  {
    kind: "checksum",
    label: "Checksum EAN explícito (!CHK1)",
    shortLabel: "Checksum",
    color: "#dc2626",
    defaultLength: 1,
  },
  {
    kind: "raw_macro",
    label: "Macro BFD personalizado",
    shortLabel: "Macro",
    color: "#64748b",
    defaultLength: 4,
  },
] as const;

export interface XtiBarcodePreset {
  id: string;
  name: string;
  description: string;
  bid: number;
  def: XtiBarcodeFormatDef;
}

export const XTI_BARCODE_PRESETS: readonly XtiBarcodePreset[] = [
  {
    id: "xti_label_4art_5price_pv",
    name: "EAN-13: 4 Art + Verif + 5 Precio (MXBusiness #1)",
    description: "02 + PLU_EAN(4) + Verificador (!PV) + Precio(5) + Checksum EAN",
    bid: 1,
    def: {
      family: "avery_berkel_xti",
      bmc: 3,
      bt: 0,
      bpd: 1,
      bfd: "02%%+.PLU_EAN!X2,4!T4!AR,4,0%%%%+.TRNLN_TP!T5!AR,5,0!FB!PV%%",
    },
  },
  {
    id: "xti_label_5art_5weight",
    name: "EAN-13: 5 Art + 5 Peso (g) (MXBusiness #4)",
    description: "26 + PLU_EAN(5) + Peso neto TRNLN_TQ(5) + Checksum EAN",
    bid: 4,
    def: {
      family: "avery_berkel_xti",
      bmc: 3,
      bt: 0,
      bpd: 1,
      bfd: "26%%+.PLU_EAN!X2,5!AR,5,0!T5%%%%+.TRNLN_TQ!AR,5,0!T5!FB%%",
    },
  },
  {
    id: "xti_plu_weight_opname_code128",
    name: "Code 128: PLU + Peso + Nómina Operador",
    description: "2 + PLU_EAN(6) + Peso(5) + %%+3.2%% (Nombre/Nómina del operador)",
    bid: 1,
    def: {
      family: "avery_berkel_xti",
      bmc: 3,
      bt: 6,
      bpd: 1,
      bfd: "2%%+.PLU_EAN!X2,6!AR,6,0!T6%%%%+.TRNLN_TQ!AR,5,0!T5!FB%%%%+3.2%%",
    },
  },
  {
    id: "xti_label_4art_5price_nopv",
    name: "EAN-13: 4 Art + 0 + 5 Precio (MXBusiness #2)",
    description: "02 + PLU_EAN(4) + 0 + Precio(5) sin verificador interno",
    bid: 2,
    def: {
      family: "avery_berkel_xti",
      bmc: 3,
      bt: 0,
      bpd: 1,
      bfd: "02%%+.PLU_EAN!X2,4!T4!AR,4,0%%0%%+.TRNLN_TP!T5!AR,5,0!FB%%",
    },
  },
  {
    id: "xti_label_5art_4price_pv",
    name: "EAN-13: 5 Art + Verif + 4 Precio (MXBusiness #3)",
    description: "02 + PLU_EAN(5) + Verificador (!PV) + Precio(4) + Checksum EAN",
    bid: 3,
    def: {
      family: "avery_berkel_xti",
      bmc: 3,
      bt: 0,
      bpd: 1,
      bfd: "02%%+.PLU_EAN!X2,5!T5!AR,5,0%%%%+.TRNLN_TP!T4!AR,4,0!FB!PV%%",
    },
  },
  {
    id: "xti_receipt_subtotal",
    name: "Recibo Subtotal (MXBusiness #10)",
    description: "29 + Consecutivo TRN_CN(10) en EAN-13 para recibo",
    bid: 10,
    def: {
      family: "avery_berkel_xti",
      bmc: 1,
      bt: 0,
      bpd: 1,
      bfd: "29%%+.TRN_CN!T10!AR,10,0%%",
    },
  },
] as const;

export const DEFAULT_XTI_BARCODE_DEF: XtiBarcodeFormatDef = {
  family: "avery_berkel_xti",
  bmc: 3,
  bt: 0,
  bpd: 1,
  bfd: "02%%+.PLU_EAN!X2,4!T4!AR,4,0%%%%+.TRNLN_TP!T5!AR,5,0!FB!PV%%",
};

const FALLBACK_XTI_BLOCK_META: XtiBarcodeBlockMeta = {
  kind: "raw_macro",
  label: "Macro BFD personalizado",
  shortLabel: "Macro",
  color: "#64748b",
  defaultLength: 4,
};

export function xtiBlockMeta(kind: XtiBarcodeBlockKind): XtiBarcodeBlockMeta {
  return XTI_BARCODE_BLOCK_KINDS.find((m) => m.kind === kind) ?? FALLBACK_XTI_BLOCK_META;
}

/** Parses `BarcodeFormat.definition_json` for an XTi format safely. */
export function parseXtiBarcodeDefinition(
  fmt: BarcodeFormat | string | null | undefined,
): XtiBarcodeFormatDef {
  const raw = typeof fmt === "string" ? fmt : fmt?.definition_json;
  if (!raw) {
    return { ...DEFAULT_XTI_BARCODE_DEF };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<XtiBarcodeFormatDef>;
    const bmc =
      typeof parsed.bmc === "number" && parsed.bmc >= 1 && parsed.bmc <= 4 ? parsed.bmc : 3;
    const bt =
      typeof parsed.bt === "number" &&
      ((parsed.bt >= 0 && parsed.bt <= 3) || (parsed.bt >= 5 && parsed.bt <= 19))
        ? parsed.bt
        : 0;
    const bpd = parsed.bpd === 10 || parsed.bpd === 100 ? parsed.bpd : 1;
    const bfd = typeof parsed.bfd === "string" ? parsed.bfd : DEFAULT_XTI_BARCODE_DEF.bfd;
    return {
      family: "avery_berkel_xti",
      bmc,
      bt,
      bpd,
      bfd,
    };
  } catch {
    return {
      family: "avery_berkel_xti",
      bmc: 3,
      bt: 0,
      bpd: 1,
      bfd: raw,
    };
  }
}

function extractLengthFromXtiMacro(expr: string, fallback: number): number {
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

function extractStartFromXtiMacro(expr: string): number | undefined {
  const xMatch = expr.match(/!X'?(\d+)'?,'?\d+'?/i);
  if (xMatch) {
    return Math.max(0, Math.min(24, Number(xMatch[1])));
  }
  return undefined;
}

/**
 * Parses an XTi `BFD` expression string into structured, editable visual blocks.
 * Preserves unknown `%%...%%` expressions as `raw_macro` blocks so editing is lossless.
 */
export function parseXtiBfdToBlocks(bfd: string): XtiBarcodeBlock[] {
  const raw = (bfd || "").trim();
  const blocks: XtiBarcodeBlock[] = [];
  const regex = /%%([^%]+)%%/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(raw);

  while (match !== null) {
    if (match.index > lastIndex) {
      const literal = raw.slice(lastIndex, match.index);
      if (literal.length > 0) {
        blocks.push({
          id: `xti-blk-${blocks.length}`,
          kind: "fixed",
          value: literal,
          length: literal.length,
        });
      }
    }

    const fullToken = match[0];
    const expr = match[1] ?? "";
    const upper = expr.toUpperCase();
    const hasPv = /!PV\b/i.test(upper);

    if (upper.includes("!CHK")) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "checksum",
        value: fullToken,
        length: 1,
      });
    } else if (upper.includes("PLU_EAN")) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "plu_ean",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 5),
        extractStart: extractStartFromXtiMacro(expr) ?? 2,
      });
    } else if (upper.includes("PLU_PLU") || /\+6\.1\b/.test(upper)) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "plu_num",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 4),
      });
    } else if (
      upper.includes("TRNLN_TQ") ||
      upper.includes("TRNLN_WT") ||
      /\+10\.1\.2\b/.test(upper)
    ) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "weight",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 5),
        priceVerifier: hasPv,
      });
    } else if (upper.includes("TRNLN_TP")) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "total_price",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 5),
        priceVerifier: hasPv,
      });
    } else if (upper.includes("TRNLN_UP") || upper.includes("TRNLN_TUP")) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "unit_price",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 5),
      });
    } else if (/\+3\.2\b/.test(upper) || upper.includes("OPR_NAME")) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "op_name",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 4),
      });
    } else if (/\+3\.1\b/.test(upper) || upper.includes("OPR_OPID")) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "op_id",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 2),
      });
    } else if (upper.includes("TRN_TTA") || upper.includes("TRN_TP")) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "trn_total",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 5),
        priceVerifier: hasPv,
      });
    } else if (upper.includes("TRN_CN") || upper.includes("TRN_SEQ")) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "trn_seq",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 5),
      });
    } else if (upper.includes("MACH[].MIDS") || /\+8\.1\b/.test(upper)) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "machine_id",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 5),
      });
    } else if (upper.includes("PLU_DID") || /\+6\.2\b/.test(upper)) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "dept_id",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 2),
      });
    } else {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "raw_macro",
        value: fullToken,
        length: extractLengthFromXtiMacro(expr, 4),
      });
    }

    lastIndex = regex.lastIndex;
    match = regex.exec(raw);
  }

  if (lastIndex < raw.length) {
    const tail = raw.slice(lastIndex);
    if (tail.length > 0) {
      blocks.push({
        id: `xti-blk-${blocks.length}`,
        kind: "fixed",
        value: tail,
        length: tail.length,
      });
    }
  }

  return blocks;
}

/** Serializes visual XTi blocks back into a valid XTi `BFD` expression string. */
export function xtiBlocksToBfd(blocks: readonly XtiBarcodeBlock[]): string {
  return blocks
    .map((blk) => {
      const len = Math.max(1, Math.min(24, Math.round(blk.length) || 1));
      const pv = blk.priceVerifier ? "!PV" : "";
      switch (blk.kind) {
        case "fixed":
          return blk.value.replace(/\s+/g, "");
        case "plu_ean": {
          const start = Math.max(0, Math.min(24, Math.round(blk.extractStart ?? 2)));
          return `%%+.PLU_EAN!X${start},${len}!T${len}!AR,${len},0%%`;
        }
        case "plu_num":
          return `%%+.PLU_PLU!T${len}!AR,${len},0%%`;
        case "weight":
          return `%%+.TRNLN_TQ!T${len}!AR,${len},0!FB${pv}%%`;
        case "total_price":
          return `%%+.TRNLN_TP!T${len}!AR,${len},0!FB${pv}%%`;
        case "unit_price":
          return `%%+.TRNLN_UP!T${len}!AR,${len},0!FB%%`;
        case "op_name":
          return blk.value.trim().startsWith("%%") && !/!T\d+/i.test(blk.value)
            ? blk.value.trim()
            : `%%+3.2!T${len}!AR,${len},0%%`;
        case "op_id":
          return `%%+.OPR_OPID!T${len}!AR,${len},0%%`;
        case "trn_total":
          return `%%+.TRN_TTA!T${len}!AR,${len},0!FB${pv}%%`;
        case "trn_seq":
          return `%%+.TRN_CN!T${len}!AR,${len},0%%`;
        case "machine_id":
          return `%%+MACH[].MIDS!T${len}!AR,${len},0%%`;
        case "dept_id":
          return `%%+.PLU_DID!T${len}!AR,${len},0%%`;
        case "checksum":
          return "%%+!CHK1%%";
        case "raw_macro":
          return blk.value.trim();
      }
    })
    .join("");
}

function padRightSlice(num: number, len: number): string {
  const s = String(Math.max(0, Math.round(num)));
  return s.length >= len ? s.slice(s.length - len) : s.padStart(len, "0");
}

function applyXtiModifiers(rawValue: string, expr: string): string {
  let val = rawValue;
  // Extract substring: !X2,4 or !X'2','4'
  const extractMatch = expr.match(/!X'?(\d+)'?,'?(\d+)'?/i);
  if (extractMatch) {
    const start = Math.max(0, Number(extractMatch[1]));
    const len = Math.max(0, Number(extractMatch[2]));
    // If rawValue is long enough for start offset (e.g. 13-digit EAN), slice at offset;
    // otherwise keep rawValue (e.g. short PLU fallback) so right-align/pad produces meaningful digits.
    if (val.length > start) {
      val = val.slice(start, start + len);
    }
  }
  // Right-align / left-pad: !AR,4,0 or !AR,'4','0'
  const alignRightMatch = expr.match(/!AR,'?(\d+)'?,'?([^',!%]*)'?/i);
  if (alignRightMatch) {
    const len = Math.max(1, Number(alignRightMatch[1]));
    const pad = alignRightMatch[2] || "0";
    val = val.padStart(len, pad);
  }
  // Left-align / right-pad: !AL,4,0 or !AL,'4','0'
  const alignLeftMatch = expr.match(/!AL,'?(\d+)'?,'?([^',!%]*)'?/i);
  if (alignLeftMatch) {
    const len = Math.max(1, Number(alignLeftMatch[1]));
    const pad = alignLeftMatch[2] || "0";
    val = val.padEnd(len, pad);
  }
  // Truncate: !T5 or !T'5'
  const truncMatch = expr.match(/!T'?(\d+)'?/i);
  if (truncMatch) {
    const len = Math.max(1, Number(truncMatch[1]));
    val = val.length > len ? val.slice(val.length - len) : val;
  }
  return val;
}

/**
 * Evaluates an XTi `BFD` expression using a sample `Plu`, weight, and operator context,
 * returning color-coded segments, warnings, and the final barcode string.
 */
export function resolveXtiBarcode(
  def: XtiBarcodeFormatDef,
  plu: Plu | null,
  sampleWeightKg = 1.25,
  context?: BarcodePreviewContext,
): ResolvedBarcode {
  const bfd = (def.bfd || "").trim();
  const warnings: string[] = [];
  const sym = XTI_BARCODE_SYMBOLOGIES.find((s) => s.value === def.bt);
  const symbology = sym?.label ?? `BT ${def.bt}`;

  const pluNum = plu?.key.plu ?? 1001;
  const deptId = plu?.key.did ?? 1;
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
  const operatorPayroll = (context?.operatorPayroll ?? "").trim();

  const segments: ResolvedBarcodeSegment[] = [];
  const regex = /%%([^%]+)%%/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(bfd);
  let hasExplicitChecksum = false;

  while (match !== null) {
    if (match.index > lastIndex) {
      const literal = bfd.slice(lastIndex, match.index);
      if (literal.length > 0) {
        segments.push({ token: literal, value: literal, color: "#475569" });
      }
    }

    const expr = match[1] ?? "";
    const upper = expr.toUpperCase();
    const hasPv = /!PV\b/i.test(upper);

    if (upper.includes("!CHK")) {
      hasExplicitChecksum = true;
      const prefix = segments.map((s) => s.value).join("");
      segments.push({ token: "CHK", value: computeEanCheckDigit(prefix), color: "#dc2626" });
    } else if (upper.includes("PLU_EAN")) {
      const cleanEan = plu?.ean ? plu.ean.replace(/\D/g, "") : "";
      const base = cleanEan || String(pluNum);
      segments.push({
        token: "PLU_EAN",
        value: applyXtiModifiers(base, expr),
        color: "#2563eb",
      });
    } else if (upper.includes("PLU_PLU") || /\+6\.1\b/.test(upper)) {
      segments.push({
        token: "PLU_PLU",
        value: applyXtiModifiers(String(pluNum), expr),
        color: "#1d4ed8",
      });
    } else if (
      upper.includes("TRNLN_TQ") ||
      upper.includes("TRNLN_WT") ||
      /\+10\.1\.2\b/.test(upper)
    ) {
      const formatted = applyXtiModifiers(String(quantityValue), expr);
      if (hasPv) {
        segments.push({
          token: "PV",
          value: computeInternalCheckDigit(formatted),
          color: "#db2777",
        });
      }
      segments.push({
        token: "PESO",
        value: formatted,
        color: "#059669",
      });
    } else if (upper.includes("TRNLN_TP")) {
      const formatted = applyXtiModifiers(String(totalPriceScaled), expr);
      if (hasPv) {
        segments.push({
          token: "PV",
          value: computeInternalCheckDigit(formatted),
          color: "#db2777",
        });
      }
      segments.push({
        token: "PRECIO",
        value: formatted,
        color: "#d97706",
      });
    } else if (upper.includes("TRNLN_UP") || upper.includes("TRNLN_TUP")) {
      segments.push({
        token: "P.UNIT",
        value: applyXtiModifiers(String(unitPriceScaled), expr),
        color: "#0d9488",
      });
    } else if (/\+3\.2\b/.test(upper) || upper.includes("OPR_NAME")) {
      const rawOp = operatorPayroll || String(operatorId).padStart(2, "0");
      segments.push({
        token: "OP.NOM",
        value: applyXtiModifiers(rawOp, expr),
        color: "#9333ea",
      });
    } else if (/\+3\.1\b/.test(upper) || upper.includes("OPR_OPID")) {
      segments.push({
        token: "OP.ID",
        value: applyXtiModifiers(String(operatorId), expr),
        color: "#7c3aed",
      });
    } else if (upper.includes("TRN_TTA") || upper.includes("TRN_TP")) {
      const formatted = applyXtiModifiers(String(totalPriceScaled), expr);
      if (hasPv) {
        segments.push({
          token: "PV",
          value: computeInternalCheckDigit(formatted),
          color: "#db2777",
        });
      }
      segments.push({
        token: "TRN_TTA",
        value: formatted,
        color: "#ea580c",
      });
    } else if (upper.includes("TRN_CN") || upper.includes("TRN_SEQ")) {
      segments.push({
        token: "TRN_CN",
        value: applyXtiModifiers("42", expr),
        color: "#0284c7",
      });
    } else if (upper.includes("MACH[].MIDS") || /\+8\.1\b/.test(upper)) {
      segments.push({
        token: "MIDS",
        value: applyXtiModifiers("1", expr),
        color: "#4f46e5",
      });
    } else if (upper.includes("PLU_DID") || /\+6\.2\b/.test(upper)) {
      segments.push({
        token: "DID",
        value: applyXtiModifiers(String(deptId), expr),
        color: "#0891b2",
      });
    } else {
      const fallbackLen = extractLengthFromXtiMacro(expr, 4);
      segments.push({
        token: expr,
        value: padRightSlice(0, fallbackLen),
        color: "#64748b",
      });
    }

    lastIndex = regex.lastIndex;
    match = regex.exec(bfd);
  }

  if (lastIndex < bfd.length) {
    const tail = bfd.slice(lastIndex);
    if (tail.length > 0) {
      segments.push({ token: tail, value: tail, color: "#475569" });
    }
  }

  // On XTi, fixed-length EAN/UPC/ITF-14 symbologies automatically append the Mod-10 check digit
  // when the BFD produces payloadLen digits (e.g., 12 digits for EAN-13 -> 13 digits total).
  let code = segments.map((s) => s.value).join("");
  if (
    !hasExplicitChecksum &&
    sym?.autoCheckPayloadLen &&
    code.length === sym.autoCheckPayloadLen &&
    /^\d+$/.test(code)
  ) {
    const autoChk = computeEanCheckDigit(code);
    segments.push({ token: "CHK", value: autoChk, color: "#dc2626" });
    code += autoChk;
  }

  if (!bfd) {
    warnings.push("La plantilla BFD está vacía.");
  } else if (sym?.expectedLen && code.length !== sym.expectedLen) {
    const payloadHint = sym.autoCheckPayloadLen
      ? ` (${sym.autoCheckPayloadLen} dígitos de datos + 1 verificador automático)`
      : "";
    warnings.push(
      `El código resuelto tiene ${code.length} caracteres; ${symbology} requiere ${sym.expectedLen}${payloadHint}.`,
    );
  }

  if (sym?.expectedLen && code.length > 0 && !/^\d+$/.test(code)) {
    warnings.push(`${symbology} solo admite dígitos numéricos (0–9).`);
  }

  return {
    code,
    segments,
    symbology,
    valid: warnings.length === 0 && code.length > 0,
    warnings,
  };
}

/**
 * Maps an XTi `BT` code to the underlying 1D bar encoder in `encodeBarcodeToBars`.
 * XTi `BT`: `0`=EAN-13, `1`=UPC-A, `2`=UPC-13, `3`=EAN-8, others -> Code 128B fallback.
 */
export function encodeXtiBarcodeToBars(code: string, xtiBt: number): BarcodeSvgLayout {
  let xsEquivalentBt = 7; // Code 128 fallback
  if (xtiBt === 0 || xtiBt === 2) {
    xsEquivalentBt = 3; // EAN-13
  } else if (xtiBt === 3) {
    xsEquivalentBt = 0; // EAN-8
  } else if (xtiBt === 1) {
    xsEquivalentBt = 1; // UPC-A
  }
  return encodeBarcodeToBars(code, xsEquivalentBt);
}
