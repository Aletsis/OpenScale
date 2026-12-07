import { describe, expect, it } from "vitest";

import {
  DEFAULT_MACHINE_DEFAULTS,
  MACHINE_DEFAULT_FIELDS,
  MACHINE_DEFAULT_TABS,
  clampMachineDefaultNumber,
  diffMachineDefaults,
  normalizeMachineDefaults,
} from "./scale-machine-defaults.js";

describe("scale-machine-defaults catalog", () => {
  it("covers all 66 MXBusiness MACHDEFAULTS fields with unique keys and codes", () => {
    expect(MACHINE_DEFAULT_FIELDS).toHaveLength(66);

    const keys = new Set(MACHINE_DEFAULT_FIELDS.map((f) => f.key));
    const codes = new Set(MACHINE_DEFAULT_FIELDS.map((f) => f.code));
    expect(keys.size).toBe(66);
    expect(codes.size).toBe(66);

    const defaultKeys = Object.keys(DEFAULT_MACHINE_DEFAULTS);
    expect(defaultKeys).toHaveLength(66);
    for (const field of MACHINE_DEFAULT_FIELDS) {
      expect(field.key in DEFAULT_MACHINE_DEFAULTS).toBe(true);
    }
  });

  it("maps every field to a valid tab and group in MACHINE_DEFAULT_TABS", () => {
    const validPairs = new Set<string>();
    for (const tab of MACHINE_DEFAULT_TABS) {
      for (const grp of tab.groups) {
        validPairs.add(`${tab.id}:${grp.id}`);
      }
    }
    for (const field of MACHINE_DEFAULT_FIELDS) {
      expect(validPairs.has(`${field.tab}:${field.group}`)).toBe(true);
    }
  });

  it("normalizes partial legacy configs and diffs changes accurately", () => {
    const normalized = normalizeMachineDefaults({ print_mode: 2, label_print_speed: 65 });
    expect(normalized.print_mode).toBe(2);
    expect(normalized.label_print_speed).toBe(65);
    expect(normalized.receipt_barcode_height).toBe(20);
    expect(normalized.machine_message_category_id).toBe(14);

    const diffs = diffMachineDefaults(DEFAULT_MACHINE_DEFAULTS, normalized);
    expect(diffs).toHaveLength(2);
    expect(diffs.map((d) => d.field.code).sort()).toEqual(["LPS", "PTM"]);
  });

  it("clamps numeric inputs to MXBusiness field bounds", () => {
    const rbh = MACHINE_DEFAULT_FIELDS.find((f) => f.code === "RBH");
    expect(rbh).toBeDefined();
    if (!rbh) return;
    expect(clampMachineDefaultNumber(rbh, 2)).toBe(5);
    expect(clampMachineDefaultNumber(rbh, 99)).toBe(20);
    expect(clampMachineDefaultNumber(rbh, Number.NaN)).toBe(5);
    expect(clampMachineDefaultNumber(rbh, 15.8)).toBe(15);
  });
});
