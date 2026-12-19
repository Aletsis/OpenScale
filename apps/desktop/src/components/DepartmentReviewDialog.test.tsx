import type {
  DepartmentMovePreview,
  OpenScaleTransport,
  ReviewDecisions,
  ReviewIssue,
  Scale,
  ScaleDepartmentReview,
  ScaleReviewPlan,
} from "@openscale/client";
import { initOpenScaleI18n } from "@openscale/i18n";
import { OpenScaleProvider } from "@openscale/ui";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DepartmentReviewDialog } from "./DepartmentReviewDialog.js";

initOpenScaleI18n("en");

const scale = { id: "xti", name: "Counter", family: "avery_berkel_xti" } as Scale;

const zero: ReviewIssue = {
  did: 0,
  kind: "out_of_range",
  catalog: { did: 0, name: "GROCERY", plus: 2 },
  scale: null,
  families: ["avery_berkel_xti"],
  acknowledged: false,
  suggested_did: 5,
};

function setup(
  review: Partial<ScaleDepartmentReview>,
  plan: (decisions: ReviewDecisions) => Partial<ScaleReviewPlan> = () => ({}),
) {
  const transport = {
    reviewScaleDepartments: vi.fn(async () => ({
      scale_id: "xti",
      pending: true,
      read_error: null,
      issues: [zero],
      scale_departments: [],
      ...review,
    })),
    planScaleReview: vi.fn(async (_id: string, decisions: ReviewDecisions) => ({
      catalog: null,
      clashes: [],
      undecided: [],
      ready: true,
      ...plan(decisions),
    })),
    applyScaleReview: vi.fn(async () => ({
      moves: null,
      scale_backup_id: null,
      imported_plus: 0,
    })),
    listDepartmentNotices: vi.fn(async () => [
      {
        scale_id: "xti",
        review_pending: false,
        excluded: [],
        moving: { scale_id: "xti", pending: 1, rejected: 0, last_error: null },
      },
    ]),
    deliverDepartmentMoves: vi.fn(async (scale_id: string) => ({
      scale_id,
      written_plus: 2,
      deleted_plus: 2,
      remaining: 0,
      offline_reason: null,
      failures: [],
      warnings: [],
    })),
  };
  const onClose = vi.fn();
  const onCompleted = vi.fn();
  render(
    <OpenScaleProvider transport={transport as unknown as OpenScaleTransport}>
      <DepartmentReviewDialog
        scale={scale}
        scales={[scale]}
        onClose={onClose}
        onCompleted={onCompleted}
        onChanged={() => undefined}
      />
    </OpenScaleProvider>,
  );
  return { transport, onClose, onCompleted };
}

function movePlan(decisions: ReviewDecisions, overrides: Partial<DepartmentMovePreview> = {}) {
  return {
    catalog: {
      fingerprint: "fp",
      ready: true,
      moves: decisions.moves.map((m) => ({
        from_did: m.from_did,
        from_name: "GROCERY",
        to_did: m.to_did,
        to_name: null,
        occupied: false,
        existing_plus: 0,
        moved_plus: 2,
        removed_plus: [],
        collisions: [],
        unreachable_families: [],
        ...overrides,
      })),
      scales: [{ scale_id: "xti", name: "Counter", copies: 2 }],
      affected_keyboards: 0,
    },
  };
}

const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

async function applyWhenReady() {
  await waitFor(() => expect(button("Apply").disabled).toBe(false));
  fireEvent.click(button("Apply"));
  await screen.findByRole("button", { name: "Finish" });
}

async function moveZero() {
  fireEvent.click(await screen.findByLabelText("Move the OpenScale department to another number"));
  fireEvent.click(button("Continue"));
}

describe("DepartmentReviewDialog", () => {
  beforeEach(() => {
    // Node's own localStorage hides the one jsdom provides.
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("continues by itself when there is nothing to ask", async () => {
    const { onCompleted, transport } = setup({ issues: [] });
    await waitFor(() => expect(onCompleted).toHaveBeenCalledWith(scale, false));
    expect(transport.applyScaleReview).not.toHaveBeenCalled();
  });

  it("preselects nothing, and closing applies nothing", async () => {
    const { onClose, transport } = setup({});
    await screen.findByText(/GROCERY/, { selector: "p" });
    expect(screen.getAllByRole("radio").some((r) => (r as HTMLInputElement).checked)).toBe(false);
    expect(button("Continue").disabled).toBe(true);
    fireEvent.click(button("Resolve later"));
    expect(onClose).toHaveBeenCalled();
    expect(transport.applyScaleReview).not.toHaveBeenCalled();
  });

  it("leaves a department out", async () => {
    const { transport, onCompleted } = setup({});
    fireEvent.click(await screen.findByLabelText("Do not move it"));
    fireEvent.click(button("Continue"));
    await applyWhenReady();
    expect(transport.applyScaleReview).toHaveBeenCalledWith("xti", {
      decisions: { moves: [], leave_out: [0], same: [], scale_moves: [], overwrite: [] },
      fingerprint: null,
    });
    fireEvent.click(button("Finish"));
    expect(onCompleted).toHaveBeenCalledWith(scale, false);
  });

  it("moves to a free number and sends it to the scales", async () => {
    const { transport } = setup({}, (d) => movePlan(d));
    await moveZero();
    await applyWhenReady();
    expect(transport.applyScaleReview).toHaveBeenCalledWith(
      "xti",
      expect.objectContaining({
        fingerprint: "fp",
        decisions: expect.objectContaining({
          moves: [{ from_did: 0, to_did: 5, if_occupied: null, collisions: [] }],
        }),
      }),
    );
    expect(transport.deliverDepartmentMoves).toHaveBeenCalledWith("xti");
    expect(screen.getByText(/2 products written and 2 deleted/)).toBeTruthy();
  });

  it("proposes the number the old sync option used", async () => {
    window.localStorage.setItem(
      "openscale.sync.zeroDept.v1",
      JSON.stringify({ mode: "remap", targetDid: 9 }),
    );
    setup({});
    fireEvent.click(
      await screen.findByLabelText("Move the OpenScale department to another number"),
    );
    expect((screen.getByLabelText(/New number/) as HTMLInputElement).value).toBe("9");
  });

  it("asks how to merge, product by product", async () => {
    const product = (did: number, description: string) => ({
      key: { did, plu: 100 },
      description,
      price_1: 1000,
    });
    const { transport } = setup({}, (d) => ({
      ...movePlan(d, {
        occupied: true,
        to_name: "BREAD",
        collisions:
          d.moves[0]?.if_occupied === "merge"
            ? [{ incoming: product(0, "SALT"), existing: product(5, "ROLL"), action: null }]
            : [],
      }),
      ready: (d.moves[0]?.collisions.length ?? 0) > 0,
    }));
    await moveZero();
    fireEvent.click(await screen.findByLabelText(/^Merge/));
    const select = await screen.findByLabelText("What to do with PLU 100");
    expect(button("Apply").disabled).toBe(true);
    fireEvent.change(select, { target: { value: "replace_existing" } });
    await applyWhenReady();
    const [, request] = transport.applyScaleReview.mock.calls[0] as unknown as [
      string,
      { decisions: ReviewDecisions },
    ];
    expect(request.decisions.moves[0]).toMatchObject({
      if_occupied: "merge",
      collisions: [{ plu: 100, action: { type: "replace_existing" } }],
    });
  });

  it("shows what replacing a department deletes", async () => {
    setup({}, (d) => ({
      ...movePlan(d, {
        occupied: true,
        to_name: "BREAD",
        removed_plus:
          d.moves[0]?.if_occupied === "replace"
            ? [{ key: { did: 5, plu: 100 }, description: "ROLL", price_1: 1000 }]
            : [],
      }),
      ready: d.moves[0]?.if_occupied === "replace",
    }));
    await moveZero();
    fireEvent.click(await screen.findByLabelText(/^Replace\./));
    await screen.findByText("1 product will be deleted from the catalog");
    await applyWhenReady();
  });

  it("overwrites on the scale only after the box is checked", async () => {
    const meat = { did: 5, name: "MEAT", plus: 3 };
    const { transport } = setup({ scale_departments: [meat] }, (d) => {
      const accepted = d.overwrite.includes(5);
      return { ...movePlan(d), clashes: accepted ? [] : [meat], ready: accepted };
    });
    await moveZero();
    const box = await screen.findByRole("checkbox", { name: /already has 5 MEAT/ });
    expect(button("Apply").disabled).toBe(true);
    fireEvent.click(box);
    await applyWhenReady();
    expect(transport.applyScaleReview).toHaveBeenCalledWith(
      "xti",
      expect.objectContaining({ decisions: expect.objectContaining({ overwrite: [5] }) }),
    );
  });

  it("does not let a new scale continue while it cannot be read", async () => {
    setup({ read_error: "timeout" });
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(button("Read again")).toBeTruthy();
  });

  it("keeps the answers when applying fails", async () => {
    const { transport } = setup({});
    transport.applyScaleReview.mockRejectedValueOnce(new Error("backup failed"));
    fireEvent.click(await screen.findByLabelText("Do not move it"));
    fireEvent.click(button("Continue"));
    await waitFor(() => expect(button("Apply").disabled).toBe(false));
    fireEvent.click(button("Apply"));
    expect((await screen.findByRole("alert")).textContent).toContain("backup failed");
    expect(transport.deliverDepartmentMoves).not.toHaveBeenCalled();
  });
});
