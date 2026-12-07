import { DEFAULT_BANKS_748, type ScaleSettings748 } from "./scale-banks-748.js";
import {
  DEFAULT_MACHINE_DEFAULTS,
  type MachineDefaultKey,
  type MachineDefaultsConfig,
  normalizeMachineDefaults,
} from "./scale-machine-defaults.js";
import {
  DEFAULT_NETWORK_DEFAULTS,
  type NetworkDefaultKey,
  type NetworkDefaultsConfig,
  normalizeNetworkDefaults,
} from "./scale-network-defaults.js";
import type { Branch, Department, Scale } from "./types.js";

/** Controls whether department templates are shared across all branches or scoped per branch+department. */
export type DepartmentTemplateScope = "global" | "branch";

export type ScaleConfigScope = "global" | "branch" | "department" | "branch_department" | "scale";

export type EffectiveConfigSource = "default" | ScaleConfigScope;

export type ScaleConfigBlock = "machine" | "network" | "banks";

export interface ScaleConfigProfile {
  id: string;
  store_id: string;
  scope: string;
  target_id: string;
  family: string;
  machine_params_json: string | null;
  network_params_json: string | null;
  printer_params_json?: string | null;
  banks_748_json: string | null;
  overrides_json: string;
  updated_at: string;
}

export interface ConfigLayerContribution {
  scope: EffectiveConfigSource;
  label: string;
  overrideCount: number;
}

export interface BlockResolutionSummary {
  effectiveSource: EffectiveConfigSource;
  overrideCount: number;
  sourceLabel: string;
  sourceDetail: string;
  layers: ConfigLayerContribution[];
}

export interface ResolvedScaleConfig {
  machine: MachineDefaultsConfig;
  network: NetworkDefaultsConfig;
  banks: ScaleSettings748;
  machineFieldSources: Record<MachineDefaultKey, EffectiveConfigSource>;
  networkFieldSources: Record<NetworkDefaultKey, EffectiveConfigSource>;
  banksSource: EffectiveConfigSource;
  blocks: Record<ScaleConfigBlock, BlockResolutionSummary>;
  overallSource: EffectiveConfigSource;
}

export interface ResolveConfigOptions {
  departmentTemplateScope: DepartmentTemplateScope;
  branches?: readonly Branch[];
  departments?: readonly Department[];
}

const MACHINE_KEYS = Object.keys(DEFAULT_MACHINE_DEFAULTS) as MachineDefaultKey[];
const NETWORK_KEYS = Object.keys(DEFAULT_NETWORK_DEFAULTS) as NetworkDefaultKey[];

const SOURCE_RANK: Record<EffectiveConfigSource, number> = {
  default: 0,
  global: 1,
  branch: 2,
  department: 3,
  branch_department: 3,
  scale: 4,
};

export function makeBranchDepartmentTargetId(branchId: string, departmentId: string): string {
  return `${branchId}:${departmentId}`;
}

export function parseBranchDepartmentTargetId(
  targetId: string,
): { branchId: string; departmentId: string } | null {
  const idx = targetId.indexOf(":");
  if (idx <= 0 || idx === targetId.length - 1) return null;
  return {
    branchId: targetId.slice(0, idx),
    departmentId: targetId.slice(idx + 1),
  };
}

export function parseProfileOverrides(profile: ScaleConfigProfile | null | undefined): Set<string> {
  if (!profile?.overrides_json) return new Set();
  try {
    const parsed = JSON.parse(profile.overrides_json) as unknown;
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === "string"));
    }
  } catch {
    // ignore malformed json
  }
  return new Set();
}

export function countBlockOverrides(overrides: ReadonlySet<string>): {
  machine: number;
  network: number;
  banks: number;
} {
  let machine = 0;
  let network = 0;
  let banks = 0;
  for (const key of overrides) {
    if (key === "banks_748") {
      banks = 1;
    } else if (key.startsWith("net:")) {
      network += 1;
    } else if (key in DEFAULT_MACHINE_DEFAULTS) {
      machine += 1;
    }
  }
  return { machine, network, banks };
}

export function formatConfigSourceShort(source: EffectiveConfigSource): string {
  switch (source) {
    case "default":
      return "Predet.";
    case "global":
      return "Global";
    case "branch":
      return "Sucursal";
    case "department":
      return "Depto.";
    case "branch_department":
      return "Suc.+Depto.";
    case "scale":
      return "Individual";
  }
}

export function configSourceBadgeVariant(
  source: EffectiveConfigSource,
): "default" | "success" | "warning" {
  switch (source) {
    case "scale":
      return "warning";
    case "department":
    case "branch_department":
      return "success";
    case "branch":
    case "global":
    case "default":
      return "default";
  }
}

function safeParseJson<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function findProfile(
  profiles: readonly ScaleConfigProfile[],
  scope: ScaleConfigScope,
  targetId: string,
  family: string,
): ScaleConfigProfile | undefined {
  return profiles.find((p) => p.scope === scope && p.target_id === targetId && p.family === family);
}

interface LayerSpec {
  scope: ScaleConfigScope;
  profile: ScaleConfigProfile;
  entityLabel: string;
}

function resolveFromLayers(layers: readonly LayerSpec[]): ResolvedScaleConfig {
  const machine: MachineDefaultsConfig = { ...DEFAULT_MACHINE_DEFAULTS };
  const network: NetworkDefaultsConfig = { ...DEFAULT_NETWORK_DEFAULTS };
  let banks: ScaleSettings748 = { ...DEFAULT_BANKS_748 };

  const machineFieldSources = {} as Record<MachineDefaultKey, EffectiveConfigSource>;
  for (const key of MACHINE_KEYS) {
    machineFieldSources[key] = "default";
  }
  const networkFieldSources = {} as Record<NetworkDefaultKey, EffectiveConfigSource>;
  for (const key of NETWORK_KEYS) {
    networkFieldSources[key] = "default";
  }
  let banksSource: EffectiveConfigSource = "default";

  const machineLayers: ConfigLayerContribution[] = [];
  const networkLayers: ConfigLayerContribution[] = [];
  const banksLayers: ConfigLayerContribution[] = [];

  for (const layer of layers) {
    const { scope, profile, entityLabel } = layer;
    const rawMachine = safeParseJson<Partial<MachineDefaultsConfig>>(profile.machine_params_json);
    const rawNetwork = safeParseJson<Partial<NetworkDefaultsConfig>>(profile.network_params_json);
    const rawBanks = safeParseJson<ScaleSettings748>(profile.banks_748_json);

    if (scope === "global") {
      if (rawMachine) {
        const normalized = normalizeMachineDefaults(rawMachine);
        for (const key of MACHINE_KEYS) {
          (machine as unknown as Record<string, unknown>)[key] = normalized[key];
          machineFieldSources[key] = "global";
        }
        machineLayers.push({ scope: "global", label: entityLabel, overrideCount: 0 });
      }
      if (rawNetwork) {
        const normalized = normalizeNetworkDefaults(rawNetwork);
        for (const key of NETWORK_KEYS) {
          (network as unknown as Record<string, unknown>)[key] = normalized[key];
          networkFieldSources[key] = "global";
        }
        networkLayers.push({ scope: "global", label: entityLabel, overrideCount: 0 });
      }
      if (rawBanks) {
        banks = { ...rawBanks };
        banksSource = "global";
        banksLayers.push({ scope: "global", label: entityLabel, overrideCount: 0 });
      }
      continue;
    }

    const overrides = parseProfileOverrides(profile);

    // Machine block overrides
    if (rawMachine) {
      let appliedMachine = 0;
      for (const key of MACHINE_KEYS) {
        if (overrides.has(key) && rawMachine[key] !== undefined) {
          (machine as unknown as Record<string, unknown>)[key] = rawMachine[key];
          machineFieldSources[key] = scope;
          appliedMachine += 1;
        }
      }
      if (appliedMachine > 0) {
        machineLayers.push({ scope, label: entityLabel, overrideCount: appliedMachine });
      }
    }

    // Network block overrides
    if (rawNetwork) {
      let appliedNetwork = 0;
      for (const key of NETWORK_KEYS) {
        if (overrides.has(`net:${key}`) && rawNetwork[key] !== undefined) {
          (network as unknown as Record<string, unknown>)[key] = rawNetwork[key];
          networkFieldSources[key] = scope;
          appliedNetwork += 1;
        }
      }
      if (appliedNetwork > 0) {
        networkLayers.push({ scope, label: entityLabel, overrideCount: appliedNetwork });
      }
    }

    // Banks #748 block override
    if (overrides.has("banks_748") && rawBanks) {
      banks = { ...rawBanks };
      banksSource = scope;
      banksLayers.push({ scope, label: entityLabel, overrideCount: 1 });
    }
  }

  const buildSummary = (blockLayers: ConfigLayerContribution[]): BlockResolutionSummary => {
    const top = blockLayers[blockLayers.length - 1];
    if (!top) {
      return {
        effectiveSource: "default",
        overrideCount: 0,
        sourceLabel: formatConfigSourceShort("default"),
        sourceDetail: "Valores de fábrica",
        layers: [],
      };
    }
    const detail =
      top.overrideCount > 0 && top.scope !== "global"
        ? `${top.label} (${top.overrideCount} ajuste${top.overrideCount === 1 ? "" : "s"})`
        : top.label;
    return {
      effectiveSource: top.scope,
      overrideCount: top.overrideCount,
      sourceLabel: formatConfigSourceShort(top.scope),
      sourceDetail: detail,
      layers: blockLayers,
    };
  };

  const blocks: Record<ScaleConfigBlock, BlockResolutionSummary> = {
    machine: buildSummary(machineLayers),
    network: buildSummary(networkLayers),
    banks: buildSummary(banksLayers),
  };

  let overallSource: EffectiveConfigSource = "default";
  for (const block of [blocks.machine, blocks.network, blocks.banks]) {
    if (SOURCE_RANK[block.effectiveSource] > SOURCE_RANK[overallSource]) {
      overallSource = block.effectiveSource;
    }
  }

  return {
    machine: normalizeMachineDefaults(machine),
    network: normalizeNetworkDefaults(network),
    banks,
    machineFieldSources,
    networkFieldSources,
    banksSource,
    blocks,
    overallSource,
  };
}

/**
 * Resolves the effective configuration (CMD 24, CMD 86, Banks #748) and per-block
 * source tracking for a specific scale following the cascade:
 *   Global -> Branch -> Department (global or branch+department) -> Individual Scale
 */
export function resolveScaleConfig(
  scale: Pick<Scale, "id" | "name" | "family" | "branch_id" | "department_id">,
  profiles: readonly ScaleConfigProfile[],
  options: ResolveConfigOptions,
): ResolvedScaleConfig {
  const layers: LayerSpec[] = [];

  const globalProf = findProfile(profiles, "global", "global", scale.family);
  if (globalProf) {
    layers.push({ scope: "global", profile: globalProf, entityLabel: "Global" });
  }

  if (scale.branch_id) {
    const branchProf = findProfile(profiles, "branch", scale.branch_id, scale.family);
    if (branchProf) {
      const branch = options.branches?.find((b) => b.id === scale.branch_id);
      const label = branch ? `Sucursal: ${branch.name}` : "Sucursal";
      layers.push({ scope: "branch", profile: branchProf, entityLabel: label });
    }
  }

  if (scale.department_id) {
    const dept = options.departments?.find((d) => d.id === scale.department_id);
    if (options.departmentTemplateScope === "branch") {
      if (scale.branch_id) {
        const targetId = makeBranchDepartmentTargetId(scale.branch_id, scale.department_id);
        const bdProf = findProfile(profiles, "branch_department", targetId, scale.family);
        if (bdProf) {
          const branch = options.branches?.find((b) => b.id === scale.branch_id);
          const label =
            branch && dept
              ? `${branch.code} · ${dept.name}`
              : dept
                ? `Depto: ${dept.name}`
                : "Sucursal + Depto";
          layers.push({ scope: "branch_department", profile: bdProf, entityLabel: label });
        }
      }
    } else {
      const deptProf = findProfile(profiles, "department", scale.department_id, scale.family);
      if (deptProf) {
        const label = dept ? `Depto: ${dept.name}` : "Departamento";
        layers.push({ scope: "department", profile: deptProf, entityLabel: label });
      }
    }
  }

  const scaleProf = findProfile(profiles, "scale", scale.id, scale.family);
  if (scaleProf) {
    layers.push({
      scope: "scale",
      profile: scaleProf,
      entityLabel: `Individual (${scale.name})`,
    });
  }

  return resolveFromLayers(layers);
}

/**
 * Resolves the inherited parent baseline when editing a template at a given scope:
 * - `global`: factory defaults
 * - `branch`: Global
 * - `department` (global mode): Global
 * - `branch_department` (branch mode): Global -> Branch
 * - `scale`: Global -> Branch -> Department
 */
export function resolveParentBaselineForScope(
  scope: ScaleConfigScope,
  params: {
    family: string;
    branchId?: string | null;
    departmentId?: string | null;
    scale?: Pick<Scale, "id" | "name" | "family" | "branch_id" | "department_id"> | null;
  },
  profiles: readonly ScaleConfigProfile[],
  options: ResolveConfigOptions,
): ResolvedScaleConfig {
  if (scope === "global") {
    return resolveFromLayers([]);
  }

  const layers: LayerSpec[] = [];
  const globalProf = findProfile(profiles, "global", "global", params.family);
  if (globalProf) {
    layers.push({ scope: "global", profile: globalProf, entityLabel: "Global" });
  }

  if (scope === "branch" || scope === "department") {
    return resolveFromLayers(layers);
  }

  const branchId = params.scale?.branch_id ?? params.branchId ?? null;
  if (branchId) {
    const branchProf = findProfile(profiles, "branch", branchId, params.family);
    if (branchProf) {
      const branch = options.branches?.find((b) => b.id === branchId);
      layers.push({
        scope: "branch",
        profile: branchProf,
        entityLabel: branch ? `Sucursal: ${branch.name}` : "Sucursal",
      });
    }
  }

  if (scope === "branch_department") {
    return resolveFromLayers(layers);
  }

  // scope === "scale"
  const departmentId = params.scale?.department_id ?? params.departmentId ?? null;
  if (departmentId) {
    const dept = options.departments?.find((d) => d.id === departmentId);
    if (options.departmentTemplateScope === "branch") {
      if (branchId) {
        const targetId = makeBranchDepartmentTargetId(branchId, departmentId);
        const bdProf = findProfile(profiles, "branch_department", targetId, params.family);
        if (bdProf) {
          const branch = options.branches?.find((b) => b.id === branchId);
          layers.push({
            scope: "branch_department",
            profile: bdProf,
            entityLabel:
              branch && dept
                ? `${branch.code} · ${dept.name}`
                : dept
                  ? `Depto: ${dept.name}`
                  : "Sucursal + Depto",
          });
        }
      }
    } else {
      const deptProf = findProfile(profiles, "department", departmentId, params.family);
      if (deptProf) {
        layers.push({
          scope: "department",
          profile: deptProf,
          entityLabel: dept ? `Depto: ${dept.name}` : "Departamento",
        });
      }
    }
  }

  return resolveFromLayers(layers);
}

/**
 * Checks whether a scale matches a high-level source filter (used in UI tracking tables).
 * Matches if ANY of the 3 blocks (or `overallSource`) matches the filter.
 */
export function matchesConfigSourceFilter(
  resolved: ResolvedScaleConfig,
  filter: "all" | "global" | "branch" | "department" | "scale",
): boolean {
  if (filter === "all") return true;
  const blockSources = [
    resolved.blocks.machine.effectiveSource,
    resolved.blocks.network.effectiveSource,
    resolved.blocks.banks.effectiveSource,
  ];
  if (filter === "department") {
    return blockSources.some((s) => s === "department" || s === "branch_department");
  }
  if (filter === "global") {
    return blockSources.every((s) => s === "global" || s === "default");
  }
  return blockSources.includes(filter);
}
