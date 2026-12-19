import { describe, expect, it } from "vitest";

import {
  buildScaleImportRequest,
  canImportCategory,
  importNeedsReview,
  selectImportCategories,
} from "./scale-import.js";
import {
  type BarcodeFormat,
  DEFAULT_STORE_ID,
  type Department,
  type LabelFormat,
  type Plu,
  type ScaleImportPreview,
  type StoredText,
  type Tare,
  type TaxRate,
} from "./types.js";

const META = {
  store_id: DEFAULT_STORE_ID,
  sync_version: 1,
  updated_at: "2026-01-01T00:00:00Z",
  deleted_at: null,
};

const dept = (did: number, name: string): Department => ({ id: `d-${did}`, did, name, meta: META });

function makePreview(overrides: Partial<ScaleImportPreview> = {}): ScaleImportPreview {
  return {
    scale_id: "xti-1",
    new_plus: [],
    new_departments: [],
    new_tares: [],
    new_tax_rates: [],
    new_stored_texts: [],
    new_barcode_formats: [],
    new_label_formats: [],
    conflict_plus: [],
    conflict_departments: [],
    conflict_tares: [],
    conflict_tax_rates: [],
    conflict_stored_texts: [],
    conflict_barcode_formats: [],
    conflict_label_formats: [],
    conflicts: [],
    unchanged_counts: {
      plus: 1,
      departments: 2,
      tares: 3,
      tax_rates: 4,
      stored_texts: 5,
      barcode_formats: 6,
      label_formats: 7,
    },
    unsupported_categories: [],
    missing_departments: [],
    ...overrides,
  };
}

describe("import categories per scale family", () => {
  it("imports only PLUs and departments from XTi", () => {
    expect(selectImportCategories("avery_berkel_xti")).toEqual({
      plus: true,
      departments: true,
      tares: false,
      tax_rates: false,
      stored_texts: false,
      barcode_formats: false,
      label_formats: false,
    });
  });

  it("imports every category from XS", () => {
    expect(Object.values(selectImportCategories("avery_berkel_xs")).every(Boolean)).toBe(true);
  });

  it("selects nothing when cleared or without a scale", () => {
    expect(Object.values(selectImportCategories("avery_berkel_xs", false)).some(Boolean)).toBe(
      false,
    );
    expect(canImportCategory("plus", undefined)).toBe(false);
  });
});

describe("importNeedsReview", () => {
  it("asks only for conflicts or missing departments", () => {
    expect(importNeedsReview(makePreview({ new_departments: [dept(5, "PAN")] }))).toBe(false);
    expect(importNeedsReview(makePreview({ missing_departments: [dept(5, "")] }))).toBe(true);
    expect(
      importNeedsReview(
        makePreview({
          conflicts: [{ category: "department", key: "1", label: "Depto 1", diffs: [] }],
        }),
      ),
    ).toBe(true);
  });
});

describe("buildScaleImportRequest", () => {
  const preview = makePreview({
    new_departments: [dept(5, "PAN")],
    conflict_departments: [dept(1, "CARNES"), dept(2, "LACTEOS")],
    missing_departments: [dept(77, "Departamento 77")],
    conflicts: [
      { category: "department", key: "1", label: "Depto 1", diffs: [] },
      { category: "department", key: "2", label: "Depto 2", diffs: [] },
    ],
  });

  it("keeps unresolved conflicts local and creates missing departments when asked", () => {
    const request = buildScaleImportRequest(preview, { "department::2": "scale" }, true);
    expect(request.departments.map((d) => d.did)).toEqual([5, 77, 2]);
    expect(request.kept_local_conflicts).toBe(1);
    expect(request.skipped_unchanged).toBe(28);
  });

  it("leaves missing departments out when declined", () => {
    const request = buildScaleImportRequest(preview, {}, false);
    expect(request.departments.map((d) => d.did)).toEqual([5]);
    expect(request.kept_local_conflicts).toBe(2);
  });

  it("applies the chosen scale records of every other category", () => {
    const all = makePreview({
      conflict_plus: [{ key: { did: 1, plu: 9 } } as Plu],
      conflict_tares: [{ cid: 1 } as Tare],
      conflict_tax_rates: [{ tax_id: 2 } as TaxRate],
      conflict_stored_texts: [{ text_id: 3 } as StoredText],
      conflict_barcode_formats: [{ bid: 4 } as BarcodeFormat],
      conflict_label_formats: [{ pfid: 5 } as LabelFormat],
    });
    const chosen = buildScaleImportRequest(
      all,
      {
        "plu::1:9": "scale",
        "tare::1": "scale",
        "tax_rate::2": "scale",
        "stored_text::3": "scale",
        "barcode_format::4": "scale",
        "label_format::5": "scale",
      },
      true,
    );
    const count = (r: typeof chosen) =>
      [r.plus, r.tares, r.tax_rates, r.stored_texts, r.barcode_formats, r.label_formats].map(
        (list) => list.length,
      );
    expect(count(chosen)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(count(buildScaleImportRequest(all, {}, true))).toEqual([0, 0, 0, 0, 0, 0]);
  });
});
