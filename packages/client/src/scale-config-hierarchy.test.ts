import { describe, expect, it } from "vitest";
import { DEFAULT_BANKS_748 } from "./scale-banks-748.js";
import {
  type ScaleConfigProfile,
  countBlockOverrides,
  makeBranchDepartmentTargetId,
  matchesConfigSourceFilter,
  parseBranchDepartmentTargetId,
  resolveParentBaselineForScope,
  resolveScaleConfig,
} from "./scale-config-hierarchy.js";
import { DEFAULT_MACHINE_DEFAULTS } from "./scale-machine-defaults.js";
import { DEFAULT_NETWORK_DEFAULTS } from "./scale-network-defaults.js";
import type { Branch, Department } from "./types.js";

const BRANCH_A: Branch = {
  id: "branch-a",
  code: "NOR",
  name: "Norte",
  address: null,
  notes: null,
  catalog_mode: "all",
  meta: {
    store_id: "store-1",
    sync_version: 1,
    updated_at: "2026-01-01T00:00:00Z",
    deleted_at: null,
  },
};

const DEPT_MEAT: Department = {
  id: "dept-meat",
  did: 1,
  name: "Carnicería",
  meta: {
    store_id: "store-1",
    sync_version: 1,
    updated_at: "2026-01-01T00:00:00Z",
    deleted_at: null,
  },
};

function makeProfile(
  scope: string,
  targetId: string,
  overrides: string[],
  opts?: {
    machine?: Partial<typeof DEFAULT_MACHINE_DEFAULTS>;
    network?: Partial<typeof DEFAULT_NETWORK_DEFAULTS>;
    banks?: typeof DEFAULT_BANKS_748;
  },
): ScaleConfigProfile {
  return {
    id: `prof-${scope}-${targetId}`,
    store_id: "store-1",
    scope,
    target_id: targetId,
    family: "avery_berkel_xs",
    machine_params_json: opts?.machine ? JSON.stringify(opts.machine) : null,
    network_params_json: opts?.network ? JSON.stringify(opts.network) : null,
    banks_748_json: opts?.banks ? JSON.stringify(opts.banks) : null,
    overrides_json: JSON.stringify(overrides),
    updated_at: "2026-01-01T00:00:00Z",
  };
}

describe("scale-config-hierarchy", () => {
  it("resolves cascade Global -> Branch -> Global Department -> Individual per block independently", () => {
    const scale = {
      id: "scale-1",
      name: "XS Carnicería 1",
      family: "avery_berkel_xs" as const,
      branch_id: BRANCH_A.id,
      department_id: DEPT_MEAT.id,
    };

    const profiles: ScaleConfigProfile[] = [
      makeProfile("global", "global", [], {
        machine: { ...DEFAULT_MACHINE_DEFAULTS, print_mode: 0, self_service_mode: false },
        network: {
          ...DEFAULT_NETWORK_DEFAULTS,
          operator_role_id: 9,
          scale_report_header: "GLOBAL",
        },
        banks: { ...DEFAULT_BANKS_748, bank1: "1111111111111111" },
      }),
      makeProfile("branch", BRANCH_A.id, ["net:scale_report_header", "banks_748"], {
        network: { scale_report_header: "SUCURSAL NORTE" },
        banks: { ...DEFAULT_BANKS_748, bank1: "2222222222222222" },
      }),
      makeProfile("department", DEPT_MEAT.id, ["print_mode", "self_service_mode"], {
        machine: { print_mode: 2, self_service_mode: true },
      }),
      makeProfile("scale", scale.id, ["print_mode"], {
        machine: { print_mode: 1 },
      }),
    ];

    const resolved = resolveScaleConfig(scale, profiles, {
      departmentTemplateScope: "global",
      branches: [BRANCH_A],
      departments: [DEPT_MEAT],
    });

    // Machine: print_mode overridden by scale, self_service_mode inherited from department
    expect(resolved.machine.print_mode).toBe(1);
    expect(resolved.machine.self_service_mode).toBe(true);
    expect(resolved.machineFieldSources.print_mode).toBe("scale");
    expect(resolved.machineFieldSources.self_service_mode).toBe("department");
    expect(resolved.blocks.machine.effectiveSource).toBe("scale");
    expect(resolved.blocks.machine.overrideCount).toBe(1);

    // Network: overridden by branch only
    expect(resolved.network.scale_report_header).toBe("SUCURSAL NORTE");
    expect(resolved.network.operator_role_id).toBe(9);
    expect(resolved.networkFieldSources.scale_report_header).toBe("branch");
    expect(resolved.networkFieldSources.operator_role_id).toBe("global");
    expect(resolved.blocks.network.effectiveSource).toBe("branch");

    // Banks #748: overridden by branch
    expect(resolved.banks.bank1).toBe("2222222222222222");
    expect(resolved.banksSource).toBe("branch");
    expect(resolved.blocks.banks.effectiveSource).toBe("branch");

    // Filter checks
    expect(matchesConfigSourceFilter(resolved, "scale")).toBe(true);
    expect(matchesConfigSourceFilter(resolved, "branch")).toBe(true);
    expect(matchesConfigSourceFilter(resolved, "department")).toBe(false); // machine was superseded by scale
    expect(matchesConfigSourceFilter(resolved, "global")).toBe(false);
  });

  it("supports branch_department mode when configured in app settings", () => {
    const scale = {
      id: "scale-2",
      name: "XS Carnicería Norte",
      family: "avery_berkel_xs" as const,
      branch_id: BRANCH_A.id,
      department_id: DEPT_MEAT.id,
    };

    const bdTarget = makeBranchDepartmentTargetId(BRANCH_A.id, DEPT_MEAT.id);
    expect(parseBranchDepartmentTargetId(bdTarget)).toEqual({
      branchId: BRANCH_A.id,
      departmentId: DEPT_MEAT.id,
    });

    const profiles: ScaleConfigProfile[] = [
      makeProfile("global", "global", [], {
        machine: { ...DEFAULT_MACHINE_DEFAULTS, print_mode: 0 },
      }),
      makeProfile("department", DEPT_MEAT.id, ["print_mode"], {
        machine: { print_mode: 1 },
      }),
      makeProfile("branch_department", bdTarget, ["print_mode"], {
        machine: { print_mode: 2 },
      }),
    ];

    // In "branch" mode, branch_department applies and global department is ignored
    const resolvedBranchMode = resolveScaleConfig(scale, profiles, {
      departmentTemplateScope: "branch",
      branches: [BRANCH_A],
      departments: [DEPT_MEAT],
    });
    expect(resolvedBranchMode.machine.print_mode).toBe(2);
    expect(resolvedBranchMode.blocks.machine.effectiveSource).toBe("branch_department");
    expect(matchesConfigSourceFilter(resolvedBranchMode, "department")).toBe(true);

    // In "global" mode, global department applies
    const resolvedGlobalMode = resolveScaleConfig(scale, profiles, {
      departmentTemplateScope: "global",
      branches: [BRANCH_A],
      departments: [DEPT_MEAT],
    });
    expect(resolvedGlobalMode.machine.print_mode).toBe(1);
    expect(resolvedGlobalMode.blocks.machine.effectiveSource).toBe("department");
  });

  it("computes parent baseline properly for branch_department and scale scopes", () => {
    const profiles: ScaleConfigProfile[] = [
      makeProfile("global", "global", [], {
        machine: { ...DEFAULT_MACHINE_DEFAULTS, print_mode: 0, label_print_speed: 60 },
      }),
      makeProfile("branch", BRANCH_A.id, ["label_print_speed"], {
        machine: { label_print_speed: 80 },
      }),
      makeProfile("department", DEPT_MEAT.id, ["print_mode"], {
        machine: { print_mode: 2 },
      }),
    ];

    const bdParent = resolveParentBaselineForScope(
      "branch_department",
      { family: "avery_berkel_xs", branchId: BRANCH_A.id, departmentId: DEPT_MEAT.id },
      profiles,
      { departmentTemplateScope: "branch", branches: [BRANCH_A], departments: [DEPT_MEAT] },
    );
    expect(bdParent.machine.label_print_speed).toBe(80);
    expect(bdParent.machineFieldSources.label_print_speed).toBe("branch");

    const scaleParent = resolveParentBaselineForScope(
      "scale",
      {
        family: "avery_berkel_xs",
        scale: {
          id: "scale-1",
          name: "XS 1",
          family: "avery_berkel_xs",
          branch_id: BRANCH_A.id,
          department_id: DEPT_MEAT.id,
        },
      },
      profiles,
      { departmentTemplateScope: "global", branches: [BRANCH_A], departments: [DEPT_MEAT] },
    );
    expect(scaleParent.machine.label_print_speed).toBe(80);
    expect(scaleParent.machine.print_mode).toBe(2);
    expect(
      countBlockOverrides(new Set(["print_mode", "net:operator_role_id", "banks_748"])),
    ).toEqual({
      machine: 1,
      network: 1,
      banks: 1,
    });
  });
});
