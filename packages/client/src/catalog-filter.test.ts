import { describe, expect, it } from "vitest";

import {
  buildPluDepartmentOptions,
  filterPlus,
  parseDepartmentDidFilter,
} from "./catalog-filter.js";
import { DEFAULT_STORE_ID, type Department, type Plu } from "./types.js";

const META = {
  store_id: DEFAULT_STORE_ID,
  sync_version: 1,
  updated_at: "2026-01-01T00:00:00Z",
  deleted_at: null,
};

function makePlu(did: number, plu: number, description: string, ean: string | null = null): Plu {
  return {
    id: `plu-${did}-${plu}`,
    key: { did, plu },
    description,
    button_text: null,
    price_1: 1000,
    price_2: 0,
    price_3: 0,
    product_type: "by_weight",
    ean,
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
    delta_hash: "hash",
    meta: META,
  };
}

function makeDept(did: number, name: string): Department {
  return {
    id: `dept-${did}`,
    did,
    name,
    meta: META,
  };
}

describe("parseDepartmentDidFilter", () => {
  it("returns null for 'all', empty, negative, or non-integer values", () => {
    expect(parseDepartmentDidFilter("all")).toBeNull();
    expect(parseDepartmentDidFilter("")).toBeNull();
    expect(parseDepartmentDidFilter("-1")).toBeNull();
    expect(parseDepartmentDidFilter("1.5")).toBeNull();
    expect(parseDepartmentDidFilter("abc")).toBeNull();
  });

  it("returns numeric DID for valid non-negative integer strings", () => {
    expect(parseDepartmentDidFilter("0")).toBe(0);
    expect(parseDepartmentDidFilter("1")).toBe(1);
    expect(parseDepartmentDidFilter("42")).toBe(42);
  });
});

describe("buildPluDepartmentOptions", () => {
  it("combines master-table departments and orphan PLU DIDs sorted ascending with counts", () => {
    const departments = [makeDept(3, "Salchichonería"), makeDept(1, "Carnicería")];
    const plus = [makePlu(1, 100, "Bistec"), makePlu(1, 101, "Pollo"), makePlu(2, 200, "Manzana")];

    expect(buildPluDepartmentOptions(plus, departments)).toEqual([
      { did: 1, name: "Carnicería", count: 2 },
      { did: 2, name: null, count: 1 },
      { did: 3, name: "Salchichonería", count: 0 },
    ]);
  });

  it("returns an empty list when there are no departments and no PLUs", () => {
    expect(buildPluDepartmentOptions([], [])).toEqual([]);
  });
});

describe("filterPlus", () => {
  const plus = [
    makePlu(1, 100, "Pollo Fresco", "2000100000001"),
    makePlu(1, 101, "Bistec de Res", "2000101000002"),
    makePlu(2, 200, "Manzana Roja", "2000200000003"),
    makePlu(2, 201, "Pollo Asado", null),
  ];

  it("returns all PLUs when no filters are active", () => {
    expect(filterPlus(plus, {})).toHaveLength(4);
    expect(filterPlus(plus, { search: "   ", departmentDid: null })).toHaveLength(4);
  });

  it("filters by department DID only", () => {
    const result = filterPlus(plus, { departmentDid: 1 });
    expect(result.map((p) => p.key.plu)).toEqual([100, 101]);
  });

  it("filters by search query across description, PLU number, and EAN", () => {
    expect(filterPlus(plus, { search: "pollo" }).map((p) => p.key.plu)).toEqual([100, 201]);
    expect(filterPlus(plus, { search: "200" }).map((p) => p.key.plu)).toEqual([100, 101, 200]);
    expect(filterPlus(plus, { search: "2000200000003" }).map((p) => p.key.plu)).toEqual([200]);
  });

  it("combines department DID and search query", () => {
    const result = filterPlus(plus, { departmentDid: 2, search: "pollo" });
    expect(result.map((p) => p.key.plu)).toEqual([201]);
  });

  it("returns empty array when department has no matching PLUs", () => {
    expect(filterPlus(plus, { departmentDid: 99 })).toEqual([]);
  });
});
