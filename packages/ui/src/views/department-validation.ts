import type { Scale, ScaleFamily } from "@openscale/client";

export const XS_MAX_DID = 99;
export const XTI_MIN_DID = 1;
export const XTI_MAX_DID = 999_999;
export const XS_DEPT_NAME_MAX_BYTES = 20;
export const XTI_DEPT_NAME_MAX_BYTES = 250;
export const XTI_MEID_MAX_BYTES = 256;

export type FleetDepartmentMode = "empty" | "xs" | "xti" | "mixed";

export interface FleetFamiliesInfo {
  hasXs: boolean;
  hasXti: boolean;
  mode: FleetDepartmentMode;
}

export function getFleetFamilies(scales: Scale[]): FleetFamiliesInfo {
  let hasXs = false;
  let hasXti = false;
  for (const s of scales) {
    if (s.family === "avery_berkel_xs") {
      hasXs = true;
    } else if (s.family === "avery_berkel_xti") {
      hasXti = true;
    }
  }
  const mode: FleetDepartmentMode =
    hasXs && hasXti ? "mixed" : hasXs ? "xs" : hasXti ? "xti" : "empty";
  return { hasXs, hasXti, mode };
}

export function didFitsFamily(did: number, family: ScaleFamily): boolean {
  if (!Number.isInteger(did) || did < 0) {
    return false;
  }
  if (family === "avery_berkel_xs") {
    return did >= 0 && did <= XS_MAX_DID;
  }
  return did >= XTI_MIN_DID && did <= XTI_MAX_DID;
}

/** Windows-1252 extra code points in the 0x80..=0x9F range. */
const CP1252_EXTRA = new Set<number>([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x017e, 0x0178,
]);

function isCp1252Char(codePoint: number): boolean {
  return (
    codePoint <= 0x7f || (codePoint >= 0xa0 && codePoint <= 0xff) || CP1252_EXTRA.has(codePoint)
  );
}

export interface DepartmentNamePreview {
  utf8Bytes: number;
  cp1252Bytes: number;
  hasNonCp1252: boolean;
  truncatedForXs: boolean;
  xsPreview: string;
}

/**
 * Computes UTF-8 byte length, Windows-1252 compatibility, and the exact 20-byte truncated
 * representation that an Avery Berkel XS scale will store.
 */
export function analyzeDepartmentName(name: string): DepartmentNamePreview {
  const utf8Bytes = new TextEncoder().encode(name).length;
  let cp1252Bytes = 0;
  let hasNonCp1252 = false;
  let xsPreview = "";

  for (const ch of name) {
    const cp = ch.codePointAt(0) ?? 0;
    const valid = isCp1252Char(cp);
    if (!valid) {
      hasNonCp1252 = true;
    }
    cp1252Bytes += 1;
    if (xsPreview.length < XS_DEPT_NAME_MAX_BYTES) {
      xsPreview += valid ? ch : "?";
    }
  }

  return {
    utf8Bytes,
    cp1252Bytes,
    hasNonCp1252,
    truncatedForXs: cp1252Bytes > XS_DEPT_NAME_MAX_BYTES,
    xsPreview,
  };
}

export type DepartmentValidationIssueCode =
  | "invalid_did"
  | "did_over_max"
  | "did_zero_xti_only"
  | "did_over_99_xs_only"
  | "empty_name"
  | "name_over_250_bytes"
  | "meid_over_256_bytes"
  | "did_xs_only_warning"
  | "did_xti_only_warning"
  | "xs_name_truncated_warning"
  | "xs_non_cp1252_warning";

export interface DepartmentValidationResult {
  errors: DepartmentValidationIssueCode[];
  warnings: DepartmentValidationIssueCode[];
  nameAnalysis: DepartmentNamePreview;
  fleet: FleetFamiliesInfo;
}

export function validateDepartmentInput(
  did: number,
  name: string,
  mediaId: string,
  scales: Scale[],
): DepartmentValidationResult {
  const fleet = getFleetFamilies(scales);
  const trimmedName = name.trim();
  const trimmedMeid = mediaId.trim();
  const nameAnalysis = analyzeDepartmentName(trimmedName);
  const errors: DepartmentValidationIssueCode[] = [];
  const warnings: DepartmentValidationIssueCode[] = [];

  if (!Number.isInteger(did) || did < 0) {
    errors.push("invalid_did");
  } else if (did > XTI_MAX_DID) {
    errors.push("did_over_max");
  } else if (fleet.mode === "xti" && did === 0) {
    errors.push("did_zero_xti_only");
  } else if (fleet.mode === "xs" && did > XS_MAX_DID) {
    errors.push("did_over_99_xs_only");
  } else if (fleet.mode === "mixed") {
    if (did === 0) {
      warnings.push("did_xs_only_warning");
    } else if (did > XS_MAX_DID) {
      warnings.push("did_xti_only_warning");
    }
  }

  if (trimmedName.length === 0) {
    errors.push("empty_name");
  } else if (nameAnalysis.utf8Bytes > XTI_DEPT_NAME_MAX_BYTES) {
    errors.push("name_over_250_bytes");
  }

  if (fleet.hasXs && trimmedName.length > 0) {
    if (nameAnalysis.truncatedForXs) {
      warnings.push("xs_name_truncated_warning");
    }
    if (nameAnalysis.hasNonCp1252) {
      warnings.push("xs_non_cp1252_warning");
    }
  }

  const meidBytes = new TextEncoder().encode(trimmedMeid).length;
  if (meidBytes > XTI_MEID_MAX_BYTES) {
    errors.push("meid_over_256_bytes");
  }

  return { errors, warnings, nameAnalysis, fleet };
}
