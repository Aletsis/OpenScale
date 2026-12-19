import { describe, expect, it } from "vitest";

import {
  type ReviewAnswer,
  applyMovedKeys,
  buildReviewDecisions,
  isReviewAnswered,
  parseTargetDid,
  withoutMovedProducts,
} from "./department-review.js";
import type { Department, MovedKey, Plu, ScaleImportPreview } from "./types.js";

const plu = (did: number, number: number, description = "") =>
  ({ key: { did, plu: number }, description }) as Plu;
const moved = (from: [number, number], to: [number, number], exists = true): MovedKey => ({
  from: { did: from[0], plu: from[1] },
  to: { did: to[0], plu: to[1] },
  exists,
});

describe("department review answers", () => {
  it("accepts only whole numbers from 1", () => {
    expect(["5", " 12 ", "0", "", "-3", "1.5", "1e2", "1000000"].map(parseTargetDid)).toEqual([
      5,
      12,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("needs a different number only when something moves", () => {
    const answer = (choice: ReviewAnswer["choice"], target = ""): ReviewAnswer => ({
      choice,
      target,
    });
    expect(isReviewAnswered(undefined, 1)).toBe(false);
    expect(isReviewAnswered(answer("leave_out"), 1)).toBe(true);
    expect(isReviewAnswered(answer("move_scale"), 1)).toBe(false);
    expect(isReviewAnswered(answer("move_catalog", "1"), 1)).toBe(false);
    expect(isReviewAnswered(answer("move_catalog", "2"), 1)).toBe(true);
  });

  it("turns each answer into its decision", () => {
    expect(
      buildReviewDecisions({
        0: {
          choice: "move_catalog",
          target: "5",
          if_occupied: "merge",
          collisions: { 100: { type: "renumber", plu: 900 } },
          overwrite_target: true,
        },
        1: { choice: "same", target: "" },
        2: { choice: "overwrite", target: "" },
        3: { choice: "move_scale", target: "30" },
        200: { choice: "leave_out", target: "7" },
      }),
    ).toEqual({
      moves: [
        {
          from_did: 0,
          to_did: 5,
          if_occupied: "merge",
          collisions: [{ plu: 100, action: { type: "renumber", plu: 900 } }],
        },
      ],
      same: [1],
      overwrite: [5, 2],
      scale_moves: [{ from_did: 3, to_did: 30 }],
      leave_out: [200],
    });
  });
});

describe("products under an old department number", () => {
  it("moves the rows of a file, and the row under the current number wins", () => {
    const rows = [plu(0, 100, "old"), plu(5, 100, "current"), plu(0, 200), plu(3, 1)];
    const result = applyMovedKeys(rows, [moved([0, 100], [5, 100]), moved([0, 200], [5, 200])]);
    expect(result.map((p) => [p.key.did, p.key.plu, p.description])).toEqual([
      [5, 100, "current"],
      [5, 200, ""],
      [3, 1, ""],
    ]);
  });

  it("leaves known products and their emptied department out of a scale import", () => {
    const dept = (did: number) => ({ did }) as Department;
    const preview = {
      new_plus: [plu(0, 100), plu(0, 999), plu(7, 1), plu(8, 1)],
      conflict_plus: [],
      new_departments: [dept(0), dept(7), dept(8)],
      missing_departments: [],
    } as unknown as ScaleImportPreview;

    const result = withoutMovedProducts(preview, [
      moved([0, 100], [5, 100]),
      moved([0, 999], [5, 999], false),
      moved([7, 1], [9, 1]),
    ]);
    expect(result.new_plus.map((p) => p.key)).toEqual([
      { did: 0, plu: 999 },
      { did: 8, plu: 1 },
    ]);
    expect(result.new_departments.map((d) => d.did)).toEqual([0, 8]);
    expect(withoutMovedProducts(preview, [])).toBe(preview);
  });
});
