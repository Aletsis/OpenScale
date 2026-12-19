import type {
  ImportCategory,
  ImportConflict,
  ImportSelection,
  ScaleFamily,
  ScaleImportApplyRequest,
  ScaleImportPreview,
} from "./types.js";

export type ImportResolution = "local" | "scale";

const ALL_FAMILIES: readonly ScaleFamily[] = ["avery_berkel_xs", "avery_berkel_xti"];
const XS_ONLY: readonly ScaleFamily[] = ["avery_berkel_xs"];

/** Scale families each category can be imported from. */
export const IMPORT_CATEGORY_FAMILIES: Record<keyof ImportSelection, readonly ScaleFamily[]> = {
  plus: ALL_FAMILIES,
  departments: ALL_FAMILIES,
  tares: XS_ONLY,
  tax_rates: XS_ONLY,
  stored_texts: XS_ONLY,
  barcode_formats: XS_ONLY,
  label_formats: XS_ONLY,
};

export function canImportCategory(
  key: keyof ImportSelection,
  family: ScaleFamily | undefined,
): boolean {
  return family !== undefined && IMPORT_CATEGORY_FAMILIES[key].includes(family);
}

/** Selects every category the family supports, or none of them. */
export function selectImportCategories(
  family: ScaleFamily | undefined,
  selected = true,
): ImportSelection {
  const pick = (key: keyof ImportSelection) => selected && canImportCategory(key, family);
  return {
    plus: pick("plus"),
    departments: pick("departments"),
    tares: pick("tares"),
    tax_rates: pick("tax_rates"),
    stored_texts: pick("stored_texts"),
    barcode_formats: pick("barcode_formats"),
    label_formats: pick("label_formats"),
  };
}

export function importConflictId(conflict: Pick<ImportConflict, "category" | "key">): string {
  return `${conflict.category}::${conflict.key}`;
}

/** Whether the user must decide something before the preview can be applied. */
export function importNeedsReview(preview: ScaleImportPreview): boolean {
  return preview.conflicts.length > 0 || preview.missing_departments.length > 0;
}

/**
 * Builds the import to apply from the reviewed preview. Conflicts without a resolution keep the
 * local record.
 */
export function buildScaleImportRequest(
  preview: ScaleImportPreview,
  resolutions: Record<string, ImportResolution>,
  createMissingDepartments: boolean,
): ScaleImportApplyRequest {
  const useScale = (category: ImportCategory, key: string | number) =>
    resolutions[importConflictId({ category, key: String(key) })] === "scale";
  const counts = preview.unchanged_counts;

  return {
    scale_id: preview.scale_id,
    plus: [
      ...preview.new_plus,
      ...preview.conflict_plus.filter((p) => useScale("plu", `${p.key.did}:${p.key.plu}`)),
    ],
    departments: [
      ...preview.new_departments,
      ...(createMissingDepartments ? preview.missing_departments : []),
      ...preview.conflict_departments.filter((d) => useScale("department", d.did)),
    ],
    tares: [...preview.new_tares, ...preview.conflict_tares.filter((t) => useScale("tare", t.cid))],
    tax_rates: [
      ...preview.new_tax_rates,
      ...preview.conflict_tax_rates.filter((t) => useScale("tax_rate", t.tax_id)),
    ],
    stored_texts: [
      ...preview.new_stored_texts,
      ...preview.conflict_stored_texts.filter((t) => useScale("stored_text", t.text_id)),
    ],
    barcode_formats: [
      ...preview.new_barcode_formats,
      ...preview.conflict_barcode_formats.filter((b) => useScale("barcode_format", b.bid)),
    ],
    label_formats: [
      ...preview.new_label_formats,
      ...preview.conflict_label_formats.filter((l) => useScale("label_format", l.pfid)),
    ],
    kept_local_conflicts: preview.conflicts.filter(
      (c) => resolutions[importConflictId(c)] !== "scale",
    ).length,
    skipped_unchanged:
      counts.plus +
      counts.departments +
      counts.tares +
      counts.tax_rates +
      counts.stored_texts +
      counts.barcode_formats +
      counts.label_formats,
  };
}
