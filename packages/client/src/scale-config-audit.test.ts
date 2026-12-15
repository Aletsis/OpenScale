import { describe, expect, it } from "vitest";

import { BANK_748_FIELDS, DEFAULT_BANKS_748, writeBankFieldValue } from "./scale-banks-748.js";
import {
  diffBanks748ConfigForAudit,
  diffMachineConfigForAudit,
  diffNetworkConfigForAudit,
} from "./scale-config-audit.js";
import { resolveScaleConfig } from "./scale-config-hierarchy.js";
import {
  DEFAULT_MACHINE_DEFAULTS,
  type MachineParametersWireDto,
} from "./scale-machine-defaults.js";
import {
  DEFAULT_NETWORK_DEFAULTS,
  type NetworkParametersWireDto,
} from "./scale-network-defaults.js";

const BASE_SCALE = {
  id: "scale-1",
  name: "Carnicería 1",
  family: "avery_berkel_xs" as const,
  branch_id: null,
  department_id: null,
};

describe("scale-config-audit", () => {
  it("reports zero diffs when machine, network, and banks match resolved config", () => {
    const resolved = resolveScaleConfig(BASE_SCALE, [], {
      departmentTemplateScope: "global",
    });

    const liveMachine: MachineParametersWireDto = {
      ...DEFAULT_MACHINE_DEFAULTS,
      raw: new Array(80).fill(0),
    };
    const liveNetwork: NetworkParametersWireDto = {
      ...DEFAULT_NETWORK_DEFAULTS,
      raw_network: new Array(21).fill(0),
      raw_audit: new Array(4).fill(0),
    };

    expect(diffMachineConfigForAudit(resolved, liveMachine)).toEqual([]);
    expect(diffNetworkConfigForAudit(resolved, liveNetwork)).toEqual([]);
    expect(diffBanks748ConfigForAudit(resolved, DEFAULT_BANKS_748)).toEqual([]);
  });

  it("ignores non-wire and inactive composite machine fields", () => {
    const resolved = resolveScaleConfig(
      BASE_SCALE,
      [
        {
          id: "prof-global",
          store_id: "store-1",
          scope: "global",
          target_id: "global",
          family: "avery_berkel_xs",
          machine_params_json: JSON.stringify({
            ...DEFAULT_MACHINE_DEFAULTS,
            keyboard_design_dedicated_id: 5, // wireOffset === null
            department_id: 5, // real wire difference (CMD 40 / 121)
            advert_id: 4, // real wire difference (CMD 44)
            duplicate_label: false,
            duplicate_label_count: 3, // inactive when duplicate_label === false
            print_mode: 2, // real wire difference
          }),
          network_params_json: null,
          banks_748_json: null,
          overrides_json: "[]",
          updated_at: "2026-01-01T00:00:00Z",
        },
      ],
      { departmentTemplateScope: "global" },
    );

    const liveMachine: MachineParametersWireDto = {
      ...DEFAULT_MACHINE_DEFAULTS,
      keyboard_design_dedicated_id: 0,
      department_id: 1,
      advert_id: 0,
      duplicate_label: false,
      duplicate_label_count: 0,
      print_mode: 0,
      raw: new Array(80).fill(0),
    };

    const diffs = diffMachineConfigForAudit(resolved, liveMachine);
    expect(diffs).toHaveLength(3);
    expect(diffs.map((d) => d.key)).toEqual(["department_id", "advert_id", "print_mode"]);
    expect(diffs[0]?.source).toBe("global");
    expect(diffs[1]?.source).toBe("global");
    expect(diffs[2]?.source).toBe("global");
  });

  it("detects network parameter differences and ignores inactive promo IDs", () => {
    const resolved = resolveScaleConfig(
      BASE_SCALE,
      [
        {
          id: "prof-global",
          store_id: "store-1",
          scope: "global",
          target_id: "global",
          family: "avery_berkel_xs",
          machine_params_json: null,
          network_params_json: JSON.stringify({
            ...DEFAULT_NETWORK_DEFAULTS,
            promo_print_format_control: 0,
            promo_label_format_id: 12,
            operator_inactivity_timeout: 15,
            scale_report_header: "TIENDA CENTRO",
          }),
          banks_748_json: null,
          overrides_json: "[]",
          updated_at: "2026-01-01T00:00:00Z",
        },
      ],
      { departmentTemplateScope: "global" },
    );

    const liveNetwork: NetworkParametersWireDto = {
      ...DEFAULT_NETWORK_DEFAULTS,
      promo_print_format_control: 0,
      promo_label_format_id: 0,
      operator_inactivity_timeout: 5,
      scale_report_header: "TIENDA CENTRO   ",
      raw_network: new Array(21).fill(0),
      raw_audit: new Array(4).fill(0),
    };

    const diffs = diffNetworkConfigForAudit(resolved, liveNetwork);
    expect(diffs).toHaveLength(1);
    expect(diffs[0]?.key).toBe("operator_inactivity_timeout");
    expect(diffs[0]?.expectedValue).toContain("15");
    expect(diffs[0]?.actualValue).toContain("5");
  });

  it("detects banks #748 changes and tags calibration fields", () => {
    const resolved = resolveScaleConfig(BASE_SCALE, [], {
      departmentTemplateScope: "global",
    });

    const capField = BANK_748_FIELDS.find((f) => f.id === "b1_capf");
    const mwcField = BANK_748_FIELDS.find((f) => f.id === "b1_mwc");
    if (!capField || !mwcField) {
      throw new Error("Expected bank #748 fields to be defined");
    }

    let liveBanks = writeBankFieldValue(DEFAULT_BANKS_748, capField, "7");
    liveBanks = writeBankFieldValue(liveBanks, mwcField, "2");

    const diffs = diffBanks748ConfigForAudit(resolved, liveBanks);
    expect(diffs).toHaveLength(2);

    const capDiff = diffs.find((d) => d.key === "b1_capf");
    const mwcDiff = diffs.find((d) => d.key === "b1_mwc");
    expect(capDiff?.isCalibration).toBe(true);
    expect(mwcDiff?.isCalibration).toBe(false);
  });
});
