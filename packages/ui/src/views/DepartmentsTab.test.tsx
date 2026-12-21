import type { Department, OpenScaleTransport, Scale } from "@openscale/client";
import { initOpenScaleI18n } from "@openscale/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { OpenScaleProvider } from "../providers/OpenScaleProvider.js";
import { DepartmentsTab } from "./DepartmentsTab.js";
import {
  analyzeDepartmentName,
  didFitsFamily,
  validateDepartmentInput,
} from "./department-validation.js";

beforeAll(() => {
  initOpenScaleI18n("en");
});

const baseMeta = {
  store_id: "00000000-0000-0000-0000-000000000001",
  sync_version: 1,
  updated_at: "2026-12-21T00:00:00Z",
  deleted_at: null,
};

const xsScale: Scale = {
  id: "scale-xs-1",
  branch_id: null,
  department_id: null,
  group_id: null,
  name: "XS Deli",
  family: "avery_berkel_xs",
  ip_address: "192.168.8.120",
  data_port: 3001,
  service_port: 28822,
  serial_number: null,
  mac_address: null,
  firmware_version: null,
  protocol_version: null,
  model: "XS200",
  status: "online",
  last_seen_at: null,
  meta: baseMeta,
};

const xtiScale: Scale = {
  ...xsScale,
  id: "scale-xti-1",
  name: "XTi Butcher",
  family: "avery_berkel_xti",
  ip_address: "192.168.9.115",
  data_port: 3002,
  service_port: null,
  model: "XTi200",
};

function renderWithProviders(transport: OpenScaleTransport, ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <OpenScaleProvider transport={transport}>{ui}</OpenScaleProvider>
    </QueryClientProvider>,
  );
}

function makeTransport(overrides: Partial<OpenScaleTransport> = {}): OpenScaleTransport {
  return {
    discoverScales: vi.fn().mockResolvedValue([]),
    listScales: vi.fn().mockResolvedValue([]),
    upsertScale: vi.fn().mockResolvedValue(xsScale),
    deleteScale: vi.fn().mockResolvedValue(true),
    checkScaleHealth: vi.fn().mockResolvedValue({}),
    checkAllScalesHealth: vi.fn().mockResolvedValue([]),
    listPlus: vi.fn().mockResolvedValue([]),
    getPlu: vi.fn().mockResolvedValue(null),
    upsertPlu: vi.fn().mockResolvedValue({}),
    deletePlu: vi.fn().mockResolvedValue(true),
    importFromScale: vi.fn().mockResolvedValue(0),
    previewImportFromScale: vi.fn().mockResolvedValue({}),
    applyScaleImport: vi.fn().mockResolvedValue({}),
    syncScale: vi.fn().mockResolvedValue({}),
    listDepartments: vi.fn().mockResolvedValue([]),
    upsertDepartment: vi.fn().mockImplementation(async (d: Department) => d),
    subscribe: vi.fn().mockReturnValue(() => {}),
    ...overrides,
  };
}

describe("department-validation", () => {
  it("validates DID ranges, CP1252 truncation preview, and MEID limits across fleets", () => {
    expect(didFitsFamily(0, "avery_berkel_xs")).toBe(true);
    expect(didFitsFamily(100, "avery_berkel_xs")).toBe(false);
    expect(didFitsFamily(0, "avery_berkel_xti")).toBe(false);
    expect(didFitsFamily(150, "avery_berkel_xti")).toBe(true);

    const preview = analyzeDepartmentName("CARNICERIA Y SALCHICHONERIA 🥩");
    expect(preview.truncatedForXs).toBe(true);
    expect(preview.hasNonCp1252).toBe(true);
    expect(preview.xsPreview).toBe("CARNICERIA Y SALCHIC");

    const xtiZero = validateDepartmentInput(0, "General", "", [xtiScale]);
    expect(xtiZero.errors).toContain("did_zero_xti_only");

    const xsOver = validateDepartmentInput(120, "Gourmet", "", [xsScale]);
    expect(xsOver.errors).toContain("did_over_99_xs_only");

    const mixedWarn = validateDepartmentInput(
      150,
      "DEPARTAMENTO MUY LARGO PARA XS",
      "x".repeat(257),
      [xsScale, xtiScale],
    );
    expect(mixedWarn.errors).toContain("meid_over_256_bytes");
    expect(mixedWarn.warnings).toContain("did_xti_only_warning");
    expect(mixedWarn.warnings).toContain("xs_name_truncated_warning");
  });
});

describe("DepartmentsTab", () => {
  it("edits preserving persisted UUID and picks MEID from XTi media picker", async () => {
    const existing: Department = {
      id: "dept-existing-uuid",
      did: 5,
      name: "Dairy",
      media_id: "2",
      meta: baseMeta,
    };
    const upsertDepartment = vi.fn().mockImplementation(async (d: Department) => d);
    const listScaleMediaAssets = vi.fn().mockResolvedValue([
      {
        media_id: 9,
        name: "Cheese Icon",
        mime_type: "image/png",
        data_base64: "iVBORw0KGgo=",
      },
    ]);
    const onStatus = vi.fn();

    renderWithProviders(
      makeTransport({
        listDepartments: vi.fn().mockResolvedValue([existing]),
        upsertDepartment,
        listScaleMediaAssets,
      }),
      <DepartmentsTab scales={[xsScale, xtiScale]} onStatus={onStatus} />,
    );

    const editBtn = await screen.findByLabelText("Edit department 5");
    fireEvent.click(editBtn);

    // DID input is locked while editing
    expect(screen.getByRole("spinbutton")).toBeDisabled();

    // Open XTi media picker and pick media #9
    fireEvent.click(screen.getByRole("button", { name: /browse media/i }));
    const mediaBtn = await screen.findByText(/#9 Cheese Icon/i);
    fireEvent.click(mediaBtn);

    fireEvent.change(screen.getByPlaceholderText("Name / Title"), {
      target: { value: "Fine Dairy" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => expect(upsertDepartment).toHaveBeenCalledTimes(1));
    expect(upsertDepartment).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "dept-existing-uuid",
        did: 5,
        name: "Fine Dairy",
        media_id: "9",
      }),
    );
  });

  it("blocks deletion when PLUs exist and requires confirmation when scales are assigned", async () => {
    const deptBlocked: Department = {
      id: "d-1",
      did: 1,
      name: "Butcher",
      media_id: null,
      meta: baseMeta,
    };
    const deptAssigned: Department = {
      id: "d-2",
      did: 2,
      name: "Bakery",
      media_id: null,
      meta: baseMeta,
    };
    const inspectDepartmentDependencies = vi
      .fn()
      .mockResolvedValueOnce({
        did: 1,
        plu_count: 14,
        keyboard_key_count: 2,
        assigned_scales: [],
        config_profile_count: 0,
        has_exclusions: false,
      })
      .mockResolvedValueOnce({
        did: 2,
        plu_count: 0,
        keyboard_key_count: 0,
        assigned_scales: [
          { id: xtiScale.id, name: xtiScale.name, ip_address: xtiScale.ip_address },
        ],
        config_profile_count: 1,
        has_exclusions: false,
      });
    const deleteDepartment = vi
      .fn()
      .mockResolvedValue({ did: 2, unassigned_scales: 1, deleted_profiles: 1 });
    const onMoveDepartment = vi.fn();

    renderWithProviders(
      makeTransport({
        listDepartments: vi.fn().mockResolvedValue([deptBlocked, deptAssigned]),
        inspectDepartmentDependencies,
        deleteDepartment,
      }),
      <DepartmentsTab scales={[xtiScale]} onStatus={vi.fn()} onMoveDepartment={onMoveDepartment} />,
    );

    // 1. Blocked department (14 PLUs, 2 keys)
    fireEvent.click(await screen.findByLabelText("Delete department 1"));
    await screen.findByText(/referenced by 14 active PLU/i);
    expect(screen.getByRole("button", { name: /^delete department$/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /move department/i }));
    expect(onMoveDepartment).toHaveBeenCalledWith(1);

    // 2. Assigned scale department requires confirmation checkbox
    fireEvent.click(screen.getByLabelText("Delete department 2"));
    await screen.findByText(/assigned to 1 scale/i);
    const confirmBtn = screen.getByRole("button", { name: /^delete department$/i });
    expect(confirmBtn).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(deleteDepartment).toHaveBeenCalledWith(2, true));
  });

  it("runs dedicated department sync dialog and renders skipped DIDs", async () => {
    const syncDepartmentsToScales = vi.fn().mockResolvedValue({
      total_departments: 2,
      scale_results: [
        {
          scale_id: xsScale.id,
          scale_name: xsScale.name,
          sent: 1,
          deleted: 0,
          skipped_out_of_range: [150],
          failed: 0,
          warnings: [],
          error: null,
        },
      ],
    });

    renderWithProviders(
      makeTransport({ syncDepartmentsToScales }),
      <DepartmentsTab scales={[xsScale, xtiScale]} onStatus={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /sync departments/i }));
    fireEvent.click(screen.getByRole("button", { name: /sync now/i }));

    await waitFor(() =>
      expect(syncDepartmentsToScales).toHaveBeenCalledWith([xsScale.id, xtiScale.id], false),
    );
    await screen.findByText(/Skipped out-of-range DIDs: 150/i);
  });
});
