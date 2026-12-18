import "@testing-library/jest-dom/vitest";
import type {
  LabelFormatModel,
  OpenScaleTransport,
  Scale,
  ScaleSalesReport,
} from "@openscale/client";
import { initOpenScaleI18n } from "@openscale/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { OpenScaleProvider } from "../providers/OpenScaleProvider.js";
import { LabelFormatsView } from "./LabelFormatsView.js";
import { MasterTablesView } from "./MasterTablesView.js";
import { SalesReportsView } from "./SalesReportsView.js";

beforeAll(() => {
  initOpenScaleI18n("en");
});

const sampleScale: Scale = {
  id: "scale-1",
  group_id: null,
  name: "XS 01",
  family: "avery_berkel_xs",
  ip_address: "192.168.9.113",
  data_port: 3001,
  service_port: 28822,
  serial_number: "22320310",
  model: "XS200",
  firmware_version: "APP. v4.1.7.0",
  mac_address: null,
  status: "online",
  last_seen_at: null,
  meta: {
    store_id: "default-store",
    sync_version: 1,
    updated_at: "2026-12-01T00:00:00Z",
    deleted_at: null,
  },
};

function createBaseTransport(overrides: Partial<OpenScaleTransport> = {}): OpenScaleTransport {
  return {
    discoverScales: vi.fn().mockResolvedValue([]),
    listScales: vi.fn().mockResolvedValue([sampleScale]),
    upsertScale: vi.fn().mockResolvedValue(sampleScale),
    deleteScale: vi.fn().mockResolvedValue(true),
    checkScaleHealth: vi.fn(),
    checkAllScalesHealth: vi.fn().mockResolvedValue([]),
    listPlus: vi.fn().mockResolvedValue([]),
    getPlu: vi.fn().mockResolvedValue(null),
    upsertPlu: vi.fn(),
    deletePlu: vi.fn().mockResolvedValue(true),
    importFromScale: vi.fn().mockResolvedValue(0),
    previewImportFromScale: vi.fn(),
    applyScaleImport: vi.fn(),
    syncScale: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    ...overrides,
  } as unknown as OpenScaleTransport;
}

function renderWithProviders(transport: OpenScaleTransport, ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <OpenScaleProvider transport={transport}>{ui}</OpenScaleProvider>
    </QueryClientProvider>,
  );
}

describe("@openscale/ui shared views", () => {
  it("LabelFormatsView reads, backs up, clones, and reports errors", async () => {
    const sampleLabel: LabelFormatModel = {
      pfid: 1,
      orientation: 0,
      active: true,
      name: "Standard 60x40",
      width_hundredths_mm: 6000,
      height_tenths_mm: 400,
      raw: [],
      fields: [
        {
          slot: 1,
          field_type: 1,
          style: 48,
          x1: 10,
          y1: 20,
          x2: 200,
          y2: 60,
          orientation: 0,
          font: "2",
          dsr: 0,
        },
      ],
    };

    const xsReadLabelFormat = vi.fn().mockResolvedValue(sampleLabel);
    const xsWriteLabelFormat = vi.fn().mockResolvedValue(undefined);
    const upsertLabelFormat = vi.fn().mockImplementation(async (fmt) => fmt);
    const onStatus = vi.fn();

    const createObjectURL = vi.fn().mockReturnValue("blob:label");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });

    const transport = createBaseTransport({
      xsReadLabelFormat,
      xsWriteLabelFormat,
      upsertLabelFormat,
    });
    renderWithProviders(transport, <LabelFormatsView scales={[sampleScale]} onStatus={onStatus} />);

    // Read PFID
    const pfidInput = screen.getByPlaceholderText("PFID");
    fireEvent.change(pfidInput, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: /read pfid/i }));

    await waitFor(() => {
      expect(xsReadLabelFormat).toHaveBeenCalledWith("192.168.9.113", 1, null);
      expect(screen.getByText(/PFID 1/)).toBeInTheDocument();
    });

    // Backup JSON
    fireEvent.click(screen.getByRole("button", { name: /backup json/i }));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:label");

    // Save to local catalog
    fireEvent.click(screen.getByRole("button", { name: /save to catalog/i }));
    await waitFor(() => {
      expect(upsertLabelFormat).toHaveBeenCalledWith(
        expect.objectContaining({
          family: "avery_berkel_xs",
          pfid: 1,
          name: "Standard 60x40",
        }),
      );
      expect(onStatus).toHaveBeenCalledWith(expect.stringContaining("Saved PFID 1"));
    });

    // Clone to target
    fireEvent.click(screen.getByRole("button", { name: /clone/i }));
    await waitFor(() => {
      expect(xsWriteLabelFormat).toHaveBeenCalledWith(
        "192.168.9.113",
        expect.objectContaining({ pfid: 98 }),
        null,
      );
    });

    // Error handling when transport lacks methods
    const unsupportedOnStatus = vi.fn();
    renderWithProviders(
      createBaseTransport(),
      <LabelFormatsView scales={[]} onStatus={unsupportedOnStatus} />,
    );
    const readButtons = screen.getAllByRole("button", { name: /read pfid/i });
    const lastReadBtn = readButtons[readButtons.length - 1];
    if (lastReadBtn) {
      fireEvent.click(lastReadBtn);
    }
    await waitFor(() => {
      expect(unsupportedOnStatus).toHaveBeenCalledWith(
        expect.stringContaining("xsReadLabelFormat is not supported"),
      );
    });

    vi.unstubAllGlobals();
  });

  it("MasterTablesView switches tabs, saves entries, validates ID, and syncs to scale", async () => {
    const upsertDepartment = vi.fn().mockResolvedValue({});
    const upsertTare = vi.fn().mockResolvedValue({});
    const upsertTaxRate = vi.fn().mockResolvedValue({});
    const upsertStoredText = vi.fn().mockResolvedValue({});
    const upsertBarcodeFormat = vi.fn().mockResolvedValue({});
    const syncMasterTables = vi.fn().mockResolvedValue(12);
    const onStatus = vi.fn();

    const transport = createBaseTransport({
      listDepartments: vi
        .fn()
        .mockResolvedValue([{ id: "d1", did: 1, name: "Produce", meta: sampleScale.meta }]),
      listTares: vi.fn().mockResolvedValue([]),
      listTaxRates: vi
        .fn()
        .mockResolvedValue([
          { id: "t1", tax_id: 1, name: "IVA", rate_basis_points: 1600, meta: sampleScale.meta },
        ]),
      listStoredTexts: vi.fn().mockResolvedValue([]),
      listBarcodeFormats: vi.fn().mockResolvedValue([]),
      upsertDepartment,
      upsertTare,
      upsertTaxRate,
      upsertStoredText,
      upsertBarcodeFormat,
      syncMasterTables,
    });

    renderWithProviders(transport, <MasterTablesView scales={[sampleScale]} onStatus={onStatus} />);

    // Invalid ID check
    const idInput = screen.getByRole("spinbutton");
    fireEvent.change(idInput, { target: { value: "-1" } });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    expect(upsertDepartment).not.toHaveBeenCalled();

    // Save department
    fireEvent.change(idInput, { target: { value: "2" } });
    const nameInput = screen.getByPlaceholderText(/name/i);
    fireEvent.change(nameInput, { target: { value: "Bakery" } });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await waitFor(() => expect(upsertDepartment).toHaveBeenCalledTimes(1));

    // Switch to Tares and save
    fireEvent.click(screen.getByRole("button", { name: /tares/i }));
    fireEvent.change(idInput, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await waitFor(() => expect(upsertTare).toHaveBeenCalledTimes(1));

    // Switch to Taxes and save
    fireEvent.click(screen.getByRole("button", { name: /tax/i }));
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await waitFor(() => expect(upsertTaxRate).toHaveBeenCalledTimes(1));

    // Switch to Stored Texts and save
    fireEvent.click(screen.getByRole("button", { name: /text/i }));
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await waitFor(() => expect(upsertStoredText).toHaveBeenCalledTimes(1));

    // Switch to Barcodes and save
    fireEvent.click(screen.getByRole("button", { name: /barcode/i }));
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await waitFor(() => expect(upsertBarcodeFormat).toHaveBeenCalledTimes(1));

    // Sync to scale
    fireEvent.click(screen.getByRole("button", { name: /sync to scale/i }));
    await waitFor(() => expect(syncMasterTables).toHaveBeenCalledWith("scale-1"));
  });

  it("SalesReportsView captures snapshots, renders charts, exports CSV/Excel/PDF, and loads history", async () => {
    const sampleReport: ScaleSalesReport = {
      scale_id: "scale-1",
      period: 0,
      captured_at: "2026-12-01T12:00:00Z",
      grand_totals: {
        period: 0,
        gross_total: 12500,
        counter_sales: 10000,
        prepack_sales: 2500,
        transactions: 15,
        last_cleared_at: null,
      },
      dept_totals: [
        {
          period: 0,
          did: 1,
          counter_sales: 10000,
          prepack_sales: 2500,
          transactions: 15,
          last_cleared_at: null,
        },
      ],
      plu_totals: [
        {
          period: 0,
          key: { did: 1, plu: 100 },
          transactions: 10,
          counter_sales: 8000,
          counter_quantity: 5,
          counter_transactions: 10,
          prepack_sales: 1000,
          prepack_quantity: 1,
          last_cleared_at: null,
        },
        {
          period: 0,
          key: { did: 1, plu: 200 },
          transactions: 5,
          counter_sales: 2000,
          counter_quantity: 2,
          counter_transactions: 5,
          prepack_sales: 1500,
          prepack_quantity: 1,
          last_cleared_at: null,
        },
      ],
    };

    const captureSalesSnapshot = vi.fn().mockResolvedValue(sampleReport);
    const listSalesSnapshots = vi.fn().mockResolvedValue([
      {
        id: "snap-1",
        scale_id: "scale-1",
        period: 0,
        captured_at: "2026-12-01T12:00:00Z",
        payload_json: JSON.stringify(sampleReport),
      },
      {
        id: "snap-bad",
        scale_id: "scale-1",
        period: 1,
        captured_at: "2026-12-01T11:00:00Z",
        payload_json: "{invalid",
      },
    ]);
    const onStatus = vi.fn();

    const createObjectURL = vi.fn().mockReturnValue("blob:sales");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });
    const printMock = vi.fn();
    const writeMock = vi.fn();
    const closeMock = vi.fn();
    const openSpy = vi.spyOn(window, "open").mockReturnValue({
      document: { write: writeMock, close: closeMock },
      print: printMock,
    } as unknown as Window);

    const transport = createBaseTransport({ captureSalesSnapshot, listSalesSnapshots });
    renderWithProviders(transport, <SalesReportsView scales={[sampleScale]} onStatus={onStatus} />);

    // Capture snapshot
    fireEvent.click(screen.getByRole("button", { name: /capture/i }));
    await waitFor(() => {
      expect(captureSalesSnapshot).toHaveBeenCalledWith("scale-1", 0);
      expect(screen.getByText("$125.00")).toBeInTheDocument();
    });

    // Export CSV, Excel, PDF
    fireEvent.click(screen.getByRole("button", { name: /CSV/i }));
    fireEvent.click(screen.getByRole("button", { name: /Excel/i }));
    fireEvent.click(screen.getByRole("button", { name: /PDF/i }));
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(printMock).toHaveBeenCalledTimes(1);

    // Click snapshot history items (valid and invalid JSON)
    await waitFor(() => expect(screen.getByText("P0")).toBeInTheDocument());
    fireEvent.click(screen.getByText("P0"));
    fireEvent.click(screen.getByText("P1"));
    expect(onStatus).toHaveBeenCalled();

    vi.unstubAllGlobals();
  });
});
