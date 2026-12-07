import { describe, expect, it } from "vitest";

import {
  DEFAULT_NETWORK_DEFAULTS,
  NETWORK_DEFAULT_FIELDS,
  NETWORK_DEFAULT_TABS,
  clampNetworkDefaultNumber,
  diffNetworkDefaults,
  normalizeNetworkDefaults,
} from "./scale-network-defaults.js";

describe("scale-network-defaults catalog", () => {
  it("covers all 24 MXBusiness SYSDEFAULTS fields with unique keys and codes", () => {
    expect(NETWORK_DEFAULT_FIELDS).toHaveLength(24);

    const keys = new Set(NETWORK_DEFAULT_FIELDS.map((f) => f.key));
    const codes = new Set(NETWORK_DEFAULT_FIELDS.map((f) => f.code));
    expect(keys.size).toBe(24);
    expect(codes.size).toBe(24);

    const defaultKeys = Object.keys(DEFAULT_NETWORK_DEFAULTS);
    expect(defaultKeys).toHaveLength(24);
    for (const field of NETWORK_DEFAULT_FIELDS) {
      expect(field.key in DEFAULT_NETWORK_DEFAULTS).toBe(true);
    }
  });

  it("maps every field to a valid tab and group in NETWORK_DEFAULT_TABS", () => {
    const validPairs = new Set<string>();
    for (const tab of NETWORK_DEFAULT_TABS) {
      for (const grp of tab.groups) {
        validPairs.add(`${tab.id}:${grp.id}`);
      }
    }
    for (const field of NETWORK_DEFAULT_FIELDS) {
      expect(validPairs.has(`${field.tab}:${field.group}`)).toBe(true);
    }
  });

  it("normalizes partial/null configs and diffs changes accurately", () => {
    expect(normalizeNetworkDefaults(null)).toEqual(DEFAULT_NETWORK_DEFAULTS);

    const normalized = normalizeNetworkDefaults({
      max_manual_tare: 5000,
      scale_report_header: "SUCURSAL CENTRO",
      operator_role_id: 5,
    });
    expect(normalized.max_manual_tare).toBe(5000);
    expect(normalized.scale_report_header).toBe("SUCURSAL CENTRO");
    expect(normalized.operator_role_id).toBe(5);
    expect(normalized.report_config_item_totals).toBe(true);
    expect(normalized.promo_barcode_format_id).toBe(1);

    const diffs = diffNetworkDefaults(DEFAULT_NETWORK_DEFAULTS, normalized);
    expect(diffs).toHaveLength(3);
    expect(diffs.map((d) => d.field.code).sort()).toEqual(["MMT", "ORID", "SRH"]);
  });

  it("clamps numeric inputs to MXBusiness field bounds", () => {
    const bid = NETWORK_DEFAULT_FIELDS.find((f) => f.code === "BIDPPB");
    expect(bid).toBeDefined();
    if (!bid) return;
    expect(clampNetworkDefaultNumber(bid, 0)).toBe(1);
    expect(clampNetworkDefaultNumber(bid, 99)).toBe(32);
    expect(clampNetworkDefaultNumber(bid, Number.NaN)).toBe(1);
    expect(clampNetworkDefaultNumber(bid, 12.9)).toBe(12);

    const unbounded = { ...bid, min: undefined, max: undefined };
    expect(clampNetworkDefaultNumber(unbounded, Number.NaN)).toBe(0);
    expect(clampNetworkDefaultNumber(unbounded, 42)).toBe(42);
  });
});
