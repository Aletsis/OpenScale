import {
  BANK_748_FIELDS,
  type BankFieldSpec,
  type ScaleSettings748,
  readBankFieldValue,
} from "./scale-banks-748.js";
import type { EffectiveConfigSource, ResolvedScaleConfig } from "./scale-config-hierarchy.js";
import {
  MACHINE_DEFAULT_FIELDS,
  type MachineDefaultFieldSpec,
  type MachineParametersWireDto,
} from "./scale-machine-defaults.js";
import {
  NETWORK_DEFAULT_FIELDS,
  type NetworkDefaultFieldSpec,
  type NetworkParametersWireDto,
} from "./scale-network-defaults.js";

export type ConfigAuditBlock = "machine" | "network" | "banks";

export interface ConfigFieldDiff {
  block: ConfigAuditBlock;
  key: string;
  code: string;
  label: string;
  expectedValue: string;
  actualValue: string;
  source: EffectiveConfigSource;
  isCalibration?: boolean;
}

function formatBoolean(value: boolean): string {
  return value ? "Sí" : "No";
}

function formatMachineValue(spec: MachineDefaultFieldSpec, value: number | boolean): string {
  if (typeof value === "boolean") {
    return formatBoolean(value);
  }
  if (spec.options) {
    const match = spec.options.find((opt) => opt.value === value);
    if (match) {
      return `${value} — ${match.label}`;
    }
  }
  return spec.unit ? `${value} ${spec.unit}` : String(value);
}

function formatNetworkValue(
  spec: NetworkDefaultFieldSpec,
  value: number | boolean | string,
): string {
  if (typeof value === "boolean") {
    return formatBoolean(value);
  }
  if (typeof value === "string") {
    return value.trim().length > 0 ? value : "(vacío)";
  }
  if (spec.options) {
    const match = spec.options.find((opt) => opt.value === value);
    if (match) {
      return `${value} — ${match.label}`;
    }
  }
  return spec.unit ? `${value} ${spec.unit}` : String(value);
}

function formatBankValue(spec: BankFieldSpec, value: string): string {
  if (spec.options) {
    const match = spec.options.find((opt) => opt.value === value);
    if (match) {
      return match.label;
    }
  }
  return value;
}

/**
 * Compares the resolved expected `CMD=24` Machine Parameters against a live scale readout.
 * Only evaluates fields present on the wire (`wireOffset !== null`) and avoids false positives
 * on composite fields whose child value is ignored by the scale when its parent mode is disabled.
 */
export function diffMachineConfigForAudit(
  resolved: ResolvedScaleConfig,
  live: MachineParametersWireDto,
): ConfigFieldDiff[] {
  const diffs: ConfigFieldDiff[] = [];
  const exp = resolved.machine;

  for (const spec of MACHINE_DEFAULT_FIELDS) {
    if (spec.wireOffset === null) {
      continue;
    }

    // Composite wire fields where child value is unused when parent switch is off
    if (
      spec.key === "header_media_id" &&
      exp.header_logo_source_control === 1 &&
      live.header_logo_source_control === 1
    ) {
      continue;
    }
    if (
      spec.key === "footer_media_id" &&
      exp.footer_logo_source_control === 1 &&
      live.footer_logo_source_control === 1
    ) {
      continue;
    }
    if (spec.key === "duplicate_label_count" && !exp.duplicate_label && !live.duplicate_label) {
      continue;
    }
    if (
      spec.key === "display_media_id" &&
      exp.display_logo_type === 0 &&
      live.display_logo_type === 0
    ) {
      continue;
    }

    const expectedVal = exp[spec.key];
    const actualVal = live[spec.key];
    if (actualVal === undefined || expectedVal === actualVal) {
      continue;
    }

    diffs.push({
      block: "machine",
      key: spec.key,
      code: spec.code,
      label: spec.label,
      expectedValue: formatMachineValue(spec, expectedVal),
      actualValue: formatMachineValue(spec, actualVal),
      source: resolved.machineFieldSources[spec.key] ?? "default",
    });
  }

  return diffs;
}

/**
 * Compares the resolved expected `CMD=86 / CMD=71 / CMD=126` Network Parameters against a live scale readout.
 */
export function diffNetworkConfigForAudit(
  resolved: ResolvedScaleConfig,
  live: NetworkParametersWireDto,
): ConfigFieldDiff[] {
  const diffs: ConfigFieldDiff[] = [];
  const exp = resolved.network;

  for (const spec of NETWORK_DEFAULT_FIELDS) {
    if (
      spec.key === "promo_label_format_id" &&
      exp.promo_print_format_control === 0 &&
      live.promo_print_format_control === 0
    ) {
      continue;
    }
    if (
      spec.key === "promo_barcode_format_id" &&
      exp.promo_barcode_control === 0 &&
      live.promo_barcode_control === 0
    ) {
      continue;
    }

    const expectedVal = exp[spec.key];
    const actualVal = live[spec.key];
    if (actualVal === undefined) {
      continue;
    }

    const equal =
      typeof expectedVal === "string" && typeof actualVal === "string"
        ? expectedVal.trim() === actualVal.trim()
        : expectedVal === actualVal;

    if (equal) {
      continue;
    }

    diffs.push({
      block: "network",
      key: spec.key,
      code: spec.code,
      label: spec.label,
      expectedValue: formatNetworkValue(spec, expectedVal),
      actualValue: formatNetworkValue(spec, actualVal),
      source: resolved.networkFieldSources[spec.key] ?? "default",
    });
  }

  return diffs;
}

/**
 * Compares the resolved expected `#748 Scale Settings` (4 banks × 16 digits) against a live readout.
 * Calibration/read-only metrology fields are tagged with `isCalibration: true`.
 */
export function diffBanks748ConfigForAudit(
  resolved: ResolvedScaleConfig,
  live: ScaleSettings748,
): ConfigFieldDiff[] {
  const diffs: ConfigFieldDiff[] = [];

  for (const spec of BANK_748_FIELDS) {
    const expectedVal = readBankFieldValue(resolved.banks, spec);
    const actualVal = readBankFieldValue(live, spec);
    if (expectedVal === actualVal) {
      continue;
    }

    diffs.push({
      block: "banks",
      key: spec.id,
      code: spec.code,
      label: spec.label,
      expectedValue: formatBankValue(spec, expectedVal),
      actualValue: formatBankValue(spec, actualVal),
      source: resolved.banksSource,
      isCalibration: spec.risk === "calibration",
    });
  }

  return diffs;
}
