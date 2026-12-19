import type {
  DepartmentMove,
  MovedKey,
  OccupiedAction,
  Plu,
  PluCollisionAction,
  ReviewDecisions,
  ReviewIssue,
  ScaleImportPreview,
} from "./types.js";

export type ReviewChoice = "leave_out" | "move_catalog" | "move_scale" | "same" | "overwrite";

/** Answer to one question of the department review. */
export interface ReviewAnswer {
  choice: ReviewChoice;
  /** Number typed by the user. Only used by the choices that move a department. */
  target: string;
  if_occupied?: OccupiedAction;
  /** By PLU number. */
  collisions?: Record<number, PluCollisionAction>;
  /** Replace what the scale has under the destination number. */
  overwrite_target?: boolean;
}

/** The answers each kind of question admits, in the order they are offered. */
export function reviewChoices(issue: ReviewIssue): ReviewChoice[] {
  switch (issue.kind) {
    case "out_of_range":
      return ["move_catalog", "leave_out"];
    case "different_content":
      return ["same", "move_scale", "move_catalog", "overwrite"];
    case "unsupported_elsewhere":
      return ["move_scale", "leave_out"];
  }
}

export function reviewChoiceMoves(choice: ReviewChoice): boolean {
  return choice === "move_catalog" || choice === "move_scale";
}

/** Reads the number a department moves to. 0 is not offered because XTi scales do not accept it. */
export function parseTargetDid(value: string): number | null {
  if (!/^\d{1,6}$/.test(value.trim())) {
    return null;
  }
  const did = Number(value.trim());
  return did >= 1 && did <= 999_999 ? did : null;
}

export function isReviewAnswered(answer: ReviewAnswer | undefined, did: number): boolean {
  if (!answer) {
    return false;
  }
  const target = parseTargetDid(answer.target);
  return !reviewChoiceMoves(answer.choice) || (target !== null && target !== did);
}

/** Turns the answers, by department number, into what the engine applies. */
export function buildReviewDecisions(answers: Record<number, ReviewAnswer>): ReviewDecisions {
  const decisions: ReviewDecisions = {
    moves: [],
    leave_out: [],
    same: [],
    scale_moves: [],
    overwrite: [],
  };
  for (const [key, answer] of Object.entries(answers)) {
    const did = Number(key);
    const target = parseTargetDid(answer.target);
    switch (answer.choice) {
      case "leave_out":
        decisions.leave_out.push(did);
        break;
      case "same":
        decisions.same.push(did);
        break;
      case "overwrite":
        decisions.overwrite.push(did);
        break;
      case "move_scale":
        if (target !== null) {
          decisions.scale_moves.push({ from_did: did, to_did: target });
        }
        break;
      case "move_catalog":
        if (target !== null) {
          const move: DepartmentMove = {
            from_did: did,
            to_did: target,
            if_occupied: answer.if_occupied ?? null,
            collisions: Object.entries(answer.collisions ?? {}).map(([plu, action]) => ({
              plu: Number(plu),
              action,
            })),
          };
          decisions.moves.push(move);
          if (answer.overwrite_target && !decisions.overwrite.includes(target)) {
            decisions.overwrite.push(target);
          }
        }
        break;
    }
  }
  return decisions;
}

const keyId = (key: { did: number; plu: number }) => `${key.did}:${key.plu}`;

/**
 * Puts the products of a file that uses old department numbers under their current ones. If the file
 * also brings the product under its current number, that row wins.
 */
export function applyMovedKeys(plus: Plu[], moved: MovedKey[]): Plu[] {
  const targets = new Map(moved.map((m) => [keyId(m.from), m.to]));
  const present = new Set(plus.map((p) => keyId(p.key)));
  return plus.flatMap((plu) => {
    const to = targets.get(keyId(plu.key));
    if (!to) {
      return [plu];
    }
    return present.has(keyId(to)) ? [] : [{ ...plu, key: to }];
  });
}

/**
 * Leaves out of a scale import the products the catalog already has under another number, and the
 * departments that only had those.
 */
export function withoutMovedProducts(
  preview: ScaleImportPreview,
  moved: MovedKey[],
): ScaleImportPreview {
  const known = new Set(moved.filter((m) => m.exists).map((m) => keyId(m.from)));
  if (known.size === 0) {
    return preview;
  }
  const oldDids = new Set(moved.filter((m) => m.exists).map((m) => m.from.did));
  const new_plus = preview.new_plus.filter((p) => !known.has(keyId(p.key)));
  const inUse = new Set([...new_plus, ...preview.conflict_plus].map((p) => p.key.did));
  const keep = (d: { did: number }) => !oldDids.has(d.did) || inUse.has(d.did);
  return {
    ...preview,
    new_plus,
    new_departments: preview.new_departments.filter(keep),
    missing_departments: preview.missing_departments.filter(keep),
  };
}
