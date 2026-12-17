import type { Department, Plu } from "./types.js";

export interface PluDepartmentOption {
  did: number;
  name: string | null;
  count: number;
}

export interface PluFilterCriteria {
  search?: string;
  departmentDid?: number | null;
}

/**
 * Parses a select filter value ("all" or numeric DID string) into a numeric DID or null.
 */
export function parseDepartmentDidFilter(value: string): number | null {
  if (!value || value === "all") {
    return null;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Builds sorted department filter options combining defined master-table departments
 * and any department IDs (`key.did`) present on existing PLUs.
 */
export function buildPluDepartmentOptions(
  plus: readonly Plu[],
  departments: readonly Department[],
): PluDepartmentOption[] {
  const countByDid = new Map<number, number>();
  for (const plu of plus) {
    countByDid.set(plu.key.did, (countByDid.get(plu.key.did) ?? 0) + 1);
  }

  const nameByDid = new Map<number, string>();
  for (const dept of departments) {
    nameByDid.set(dept.did, dept.name);
  }

  const allDids = new Set<number>([...nameByDid.keys(), ...countByDid.keys()]);

  return Array.from(allDids)
    .sort((a, b) => a - b)
    .map((did) => ({
      did,
      name: nameByDid.get(did) ?? null,
      count: countByDid.get(did) ?? 0,
    }));
}

/**
 * Filters a PLU list by optional department ID (`key.did`) and text query
 * (matching description, PLU number, or EAN).
 */
export function filterPlus(plus: readonly Plu[], criteria: PluFilterCriteria): Plu[] {
  const q = (criteria.search ?? "").trim().toLowerCase();
  const departmentDid = criteria.departmentDid ?? null;

  if (!q && departmentDid === null) {
    return [...plus];
  }

  return plus.filter((p) => {
    if (departmentDid !== null && p.key.did !== departmentDid) {
      return false;
    }
    if (!q) {
      return true;
    }
    return (
      p.description.toLowerCase().includes(q) ||
      String(p.key.plu).includes(q) ||
      (p.ean ?? "").toLowerCase().includes(q)
    );
  });
}
