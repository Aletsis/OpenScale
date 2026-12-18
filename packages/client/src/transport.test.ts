import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpWsTransport } from "./transport.js";
import type { Plu, Scale, ScaleEvent } from "./types.js";

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("HttpWsTransport", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("strips trailing slashes and attaches API key and Bearer headers", async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockJsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    const transport = new HttpWsTransport({
      baseUrl: "http://127.0.0.1:8080///",
      apiKey: "osk_test_123",
      bearerToken: "jwt_abc",
    });

    const scales = await transport.listScales();
    expect(scales).toEqual([]);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:8080/api/v1/scales",
      expect.objectContaining({
        headers: expect.objectContaining({
          "Content-Type": "application/json",
          "X-API-Key": "osk_test_123",
          Authorization: "Bearer jwt_abc",
        }),
      }),
    );
  });

  it("calls discoverScales, upsertScale, listPlus, getPlu, upsertPlu, and deletePlu", async () => {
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
        store_id: "store-1",
        sync_version: 1,
        updated_at: "2026-11-22T00:00:00Z",
        deleted_at: null,
      },
    };
    const samplePlu: Plu = {
      id: "plu-1",
      key: { did: 1, plu: 100 },
      description: "POLLO FRESCO",
      button_text: null,
      price_1: 4500,
      price_2: 0,
      price_3: 0,
      product_type: "by_weight",
      ean: "2000100000000",
      sku: null,
      group_id: 0,
      barcode_format_id: 1,
      label_format_id: 1,
      tare_id: 0,
      tare_grams: null,
      date_offset_1: 5,
      date_print_control_1: 1,
      date_offset_2: 0,
      date_print_control_2: 0,
      tax_rate_id_1: 0,
      tax_rate_id_2: 0,
      text_areas: [],
      delta_hash: "abc",
      meta: sampleScale.meta,
    };

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockJsonResponse([]))
      .mockResolvedValueOnce(mockJsonResponse(sampleScale))
      .mockResolvedValueOnce(mockJsonResponse(null))
      .mockResolvedValueOnce(mockJsonResponse([samplePlu]))
      .mockResolvedValueOnce(mockJsonResponse(samplePlu))
      .mockResolvedValueOnce(mockJsonResponse(samplePlu))
      .mockResolvedValueOnce(mockJsonResponse(null));
    vi.stubGlobal("fetch", fetchMock);

    const transport = new HttpWsTransport({ baseUrl: "http://localhost:8080" });

    expect(await transport.discoverScales()).toEqual([]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://localhost:8080/api/v1/scales/discover",
      expect.objectContaining({ method: "POST" }),
    );

    expect(await transport.upsertScale(sampleScale)).toEqual(sampleScale);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://localhost:8080/api/v1/scales/scale-1",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(sampleScale) }),
    );

    expect(await transport.deleteScale("scale-1")).toBe(true);
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "http://localhost:8080/api/v1/scales/scale-1",
      expect.objectContaining({ method: "DELETE" }),
    );

    expect(await transport.listPlus()).toEqual([samplePlu]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      "http://localhost:8080/api/v1/plus",
      expect.objectContaining({
        headers: { "Content-Type": "application/json" },
      }),
    );

    expect(await transport.getPlu({ did: 1, plu: 100 })).toEqual(samplePlu);
    expect(fetchMock).toHaveBeenNthCalledWith(
      5,
      "http://localhost:8080/api/v1/plus/1/100",
      expect.objectContaining({
        headers: { "Content-Type": "application/json" },
      }),
    );

    expect(await transport.upsertPlu(samplePlu)).toEqual(samplePlu);
    expect(fetchMock).toHaveBeenNthCalledWith(
      6,
      "http://localhost:8080/api/v1/plus/1/100",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(samplePlu) }),
    );

    expect(await transport.deletePlu({ did: 1, plu: 100 })).toBe(true);
    expect(fetchMock).toHaveBeenNthCalledWith(
      7,
      "http://localhost:8080/api/v1/plus/1/100",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("calls importFromScale, previewImportFromScale, applyScaleImport, and syncScale endpoints", async () => {
    const report = {
      scale_id: "scale-1",
      mode: "delta" as const,
      total_catalog_plus: 10,
      sent_plus: 2,
      skipped_unchanged: 8,
      failed_plus: 0,
    };
    const selection = {
      plus: true,
      departments: true,
      tares: false,
      tax_rates: false,
      stored_texts: false,
      barcode_formats: false,
      label_formats: false,
    };
    const preview = {
      scale_id: "scale-1",
      scale_name: "XS 01",
      previewed_at: "2026-11-23T22:00:00Z",
      plus: [],
      departments: [],
      tares: [],
      tax_rates: [],
      stored_texts: [],
      barcode_formats: [],
      label_formats: [],
      warnings: [],
    };
    const applyRequest = {
      scale_id: "scale-1",
      plus: [],
      departments: [],
      tares: [],
      tax_rates: [],
      stored_texts: [],
      barcode_formats: [],
      label_formats: [],
      kept_local_conflicts: 0,
      skipped_unchanged: 0,
    };
    const applyResult = {
      scale_id: "scale-1",
      imported_plus: 0,
      imported_departments: 0,
      imported_tares: 0,
      imported_tax_rates: 0,
      imported_stored_texts: 0,
      imported_barcode_formats: 0,
      imported_label_formats: 0,
      total_imported: 0,
      kept_local_conflicts: 0,
      skipped_unchanged: 0,
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockJsonResponse(740))
      .mockResolvedValueOnce(mockJsonResponse(preview))
      .mockResolvedValueOnce(mockJsonResponse(applyResult))
      .mockResolvedValueOnce(mockJsonResponse(report));
    vi.stubGlobal("fetch", fetchMock);

    const transport = new HttpWsTransport({ baseUrl: "http://localhost:8080" });
    expect(await transport.importFromScale("scale-1")).toBe(740);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://localhost:8080/api/v1/scales/scale-1/import",
      expect.objectContaining({ method: "POST" }),
    );

    expect(await transport.previewImportFromScale("scale-1", selection)).toEqual(preview);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://localhost:8080/api/v1/scales/scale-1/import/preview",
      expect.objectContaining({ method: "POST", body: JSON.stringify(selection) }),
    );

    expect(await transport.applyScaleImport(applyRequest)).toEqual(applyResult);
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "http://localhost:8080/api/v1/scales/scale-1/import/apply",
      expect.objectContaining({ method: "POST", body: JSON.stringify(applyRequest) }),
    );

    expect(await transport.syncScale("scale-1", "delta")).toEqual(report);
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      "http://localhost:8080/api/v1/scales/scale-1/sync",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ mode: "delta" }) }),
    );
  });

  it("calls checkScaleHealth and checkAllScalesHealth endpoints", async () => {
    const result = {
      scale_id: "scale-1",
      previous_status: "online" as const,
      status: "offline" as const,
      last_seen_at: "2026-11-23T22:00:00Z",
      checked_at: "2026-11-23T22:01:00Z",
      error: "Connection timed out",
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockJsonResponse(result))
      .mockResolvedValueOnce(mockJsonResponse([result]));
    vi.stubGlobal("fetch", fetchMock);

    const transport = new HttpWsTransport({ baseUrl: "http://localhost:8080" });
    expect(await transport.checkScaleHealth("scale-1")).toEqual(result);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://localhost:8080/api/v1/scales/scale-1/health",
      expect.objectContaining({ method: "POST" }),
    );
    expect(await transport.checkAllScalesHealth()).toEqual([result]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://localhost:8080/api/v1/scales/health",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("throws a descriptive error when API responds with non-OK status", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("Forbidden", { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);

    const transport = new HttpWsTransport({ baseUrl: "http://localhost:8080" });
    await expect(transport.listScales()).rejects.toThrow("OpenScale API error (403): Forbidden");
  });

  it("subscribes to WebSocket events, ignores malformed frames, and closes on unsubscribe", () => {
    const wsState: { onMessage?: (ev: { data: string }) => void } = {};
    const closeSpy = vi.fn();
    let constructedUrl = "";

    class FakeWebSocket {
      constructor(url: string) {
        constructedUrl = url;
      }
      addEventListener(type: string, handler: (ev: { data: string }) => void) {
        if (type === "message") {
          wsState.onMessage = handler;
        }
      }
      close() {
        closeSpy();
      }
    }

    vi.stubGlobal("WebSocket", FakeWebSocket);

    const transport = new HttpWsTransport({ baseUrl: "https://scales.local" });
    const received: ScaleEvent[] = [];
    const unsubscribe = transport.subscribe((ev) => received.push(ev));

    expect(constructedUrl).toBe("wss://scales.local/api/v1/ws");

    const event: ScaleEvent = {
      type: "connection_changed",
      scale_id: "scale-1",
      state: "connected",
    };
    wsState.onMessage?.({ data: JSON.stringify(event) });
    wsState.onMessage?.({ data: "{invalid json" });

    expect(received).toEqual([event]);

    unsubscribe();
    expect(closeSpy).toHaveBeenCalledTimes(1);

    const wsTransport = new HttpWsTransport({ baseUrl: "wss://http-gateway.local" });
    const unsub2 = wsTransport.subscribe(() => {});
    expect(constructedUrl).toBe("wss://http-gateway.local/api/v1/ws");
    unsub2();
  });

  it("handles 204 No Content and covers branches, settings, master tables, operators, sync, and hardware endpoints", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockJsonResponse([])) // listBranches
      .mockResolvedValueOnce(new Response(null, { status: 204 })) // setAppSetting
      .mockResolvedValueOnce(mockJsonResponse([])) // listBarcodeFormats(family)
      .mockResolvedValueOnce(mockJsonResponse([])) // listBranchOperators
      .mockResolvedValueOnce(mockJsonResponse([])) // syncScalesBatch
      .mockResolvedValueOnce(mockJsonResponse({ updated_catalog: 1, scale_results: [] })) // applyPriceChanges
      .mockResolvedValueOnce(
        mockJsonResponse({ raw: "W+00.500", weight_display: "0.500 kg", status: "stable" }),
      ) // xsServiceReadWeight
      .mockResolvedValueOnce(new Response(null, { status: 204 })) // xtiRebootScale
      .mockResolvedValueOnce(
        mockJsonResponse({ file_name: "app.log", total_lines: 0, entries: [] }),
      ); // readLogEntries
    vi.stubGlobal("fetch", fetchMock);

    const transport = new HttpWsTransport({ baseUrl: "http://localhost:8080" });

    expect(await transport.listBranches()).toEqual([]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://localhost:8080/api/v1/branches",
      expect.any(Object),
    );

    await expect(transport.setAppSetting("theme", '"dark"')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "http://localhost:8080/api/v1/settings/theme",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ value_json: '"dark"' }) }),
    );

    expect(await transport.listBarcodeFormats("avery_berkel_xs")).toEqual([]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      "http://localhost:8080/api/v1/master-tables/barcode-formats?family=avery_berkel_xs",
      expect.any(Object),
    );

    expect(await transport.listBranchOperators("branch-1")).toEqual([]);
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      "http://localhost:8080/api/v1/branches/branch-1/operators",
      expect.any(Object),
    );

    expect(await transport.syncScalesBatch(["scale-1"], "delta", true, { mode: "skip" })).toEqual(
      [],
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      5,
      "http://localhost:8080/api/v1/sync/batch",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          scale_ids: ["scale-1"],
          mode: "delta",
          include_deletes: true,
          zero_dept_policy: { mode: "skip" },
        }),
      }),
    );

    await transport.applyPriceChanges(
      [{ key: { did: 1, plu: 10 }, price_1: 500 }],
      ["scale-1"],
      true,
      "branch-1",
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      6,
      "http://localhost:8080/api/v1/catalog/price-changes",
      expect.objectContaining({ method: "POST" }),
    );

    const weight = await transport.xsServiceReadWeight("192.168.1.50", 28822);
    expect(weight.weight_display).toBe("0.500 kg");
    expect(fetchMock).toHaveBeenNthCalledWith(
      7,
      "http://localhost:8080/api/v1/hardware/xs/service/weight?host=192.168.1.50&port=28822",
      expect.any(Object),
    );

    await expect(transport.xtiRebootScale("192.168.1.60", "warm", 3002)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenNthCalledWith(
      8,
      "http://localhost:8080/api/v1/hardware/xti/reboot",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ host: "192.168.1.60", port: 3002, reboot_type: "warm" }),
      }),
    );

    await transport.readLogEntries("app.log", 200, "WARN");
    expect(fetchMock).toHaveBeenNthCalledWith(
      9,
      "http://localhost:8080/api/v1/system/logs/entries?file_name=app.log&max_lines=200&level_filter=WARN",
      expect.any(Object),
    );
  });

  it("reconnects WebSocket with exponential backoff on close and cancels on unsubscribe", () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];

    class FakeSocket {
      listeners: Record<string, Array<(ev?: unknown) => void>> = {};
      closed = false;
      constructor(public readonly url: string) {
        sockets.push(this);
      }
      addEventListener(type: string, handler: (ev?: unknown) => void) {
        this.listeners[type] ??= [];
        this.listeners[type].push(handler);
      }
      emit(type: string, ev?: unknown) {
        for (const fn of this.listeners[type] ?? []) {
          fn(ev);
        }
      }
      close() {
        this.closed = true;
      }
    }

    vi.stubGlobal("WebSocket", FakeSocket);

    const transport = new HttpWsTransport({
      baseUrl: "http://localhost:8080",
      wsReconnectBaseMs: 100,
      wsReconnectMaxMs: 500,
    });

    const unsubscribe = transport.subscribe(() => {});
    expect(sockets).toHaveLength(1);

    // First unexpected disconnect -> reconnects after 100ms
    sockets[0]?.emit("close");
    vi.advanceTimersByTime(99);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);

    // Second disconnect without opening -> backoff doubles to 200ms
    sockets[1]?.emit("close");
    vi.advanceTimersByTime(199);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);

    // Opening resets backoff to 100ms
    sockets[2]?.emit("open");
    sockets[2]?.emit("close");
    vi.advanceTimersByTime(100);
    expect(sockets).toHaveLength(4);

    // Unsubscribing closes active socket and prevents further reconnects
    unsubscribe();
    expect(sockets[3]?.closed).toBe(true);
    sockets[3]?.emit("close");
    vi.advanceTimersByTime(10_000);
    expect(sockets).toHaveLength(4);

    vi.useRealTimers();
  });

  it("caps WebSocket reconnect delay at wsReconnectMaxMs and clears pending timer on unsubscribe", () => {
    vi.useFakeTimers();
    const sockets: Array<{
      listeners: Record<string, Array<(ev?: unknown) => void>>;
      closed: boolean;
      emit: (type: string, ev?: unknown) => void;
    }> = [];

    class FakeSocket {
      listeners: Record<string, Array<(ev?: unknown) => void>> = {};
      closed = false;
      constructor(public readonly url: string) {
        sockets.push(this);
      }
      addEventListener(type: string, handler: (ev?: unknown) => void) {
        this.listeners[type] ??= [];
        this.listeners[type].push(handler);
      }
      emit(type: string, ev?: unknown) {
        for (const fn of this.listeners[type] ?? []) {
          fn(ev);
        }
      }
      close() {
        this.closed = true;
      }
    }

    vi.stubGlobal("WebSocket", FakeSocket);

    const transport = new HttpWsTransport({
      baseUrl: "http://localhost:8080",
      wsReconnectBaseMs: 100,
      wsReconnectMaxMs: 250,
    });

    const unsubscribe = transport.subscribe(() => {});
    expect(sockets).toHaveLength(1);

    // 1st close: 100ms
    sockets[0]?.emit("close");
    vi.advanceTimersByTime(100);
    expect(sockets).toHaveLength(2);

    // 2nd close: 200ms
    sockets[1]?.emit("close");
    vi.advanceTimersByTime(200);
    expect(sockets).toHaveLength(3);

    // 3rd close: capped at 250ms (not 400ms)
    sockets[2]?.emit("close");
    vi.advanceTimersByTime(249);
    expect(sockets).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(4);

    // Unsubscribe while reconnect timer is pending cancels reconnection
    sockets[3]?.emit("close");
    unsubscribe();
    vi.advanceTimersByTime(10_000);
    expect(sockets).toHaveLength(4);

    vi.useRealTimers();
  });

  it("covers branches, settings, config profiles, and PLU price endpoints", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => mockJsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const transport = new HttpWsTransport({ baseUrl: "http://localhost:8080" });

    await transport.listScaleConfigProfiles();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/config-profiles",
      expect.any(Object),
    );

    await transport.listScaleConfigProfiles("avery_berkel_xs");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/config-profiles?family=avery_berkel_xs",
      expect.any(Object),
    );

    const profile = { scope: "global", target_id: "default", family: "avery_berkel_xs" } as never;
    await transport.saveScaleConfigProfile(profile);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/config-profiles",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(profile) }),
    );

    expect(await transport.deleteScaleConfigProfile("branch", "b/1", "avery_berkel_xs")).toBe(true);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/config-profiles/branch/b%2F1/avery_berkel_xs",
      expect.objectContaining({ method: "DELETE" }),
    );

    await transport.getAppSetting("ui/theme");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/settings/ui%2Ftheme",
      expect.any(Object),
    );

    const branch = { id: "br/1", name: "Main" } as never;
    await transport.upsertBranch(branch);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/br%2F1",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(branch) }),
    );

    expect(await transport.deleteBranch("br/1")).toBe(true);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/br%2F1",
      expect.objectContaining({ method: "DELETE" }),
    );

    await transport.listBranchPluKeys("br-1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/br-1/plu-keys",
      expect.any(Object),
    );

    await transport.setBranchPluKeys("br-1", [{ did: 1, plu: 10 }]);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/br-1/plu-keys",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ keys: [{ did: 1, plu: 10 }] }),
      }),
    );

    await transport.listBranchPluPrices();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/plu-prices",
      expect.any(Object),
    );

    await transport.listBranchPluPrices("br-1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/plu-prices?branch_id=br-1",
      expect.any(Object),
    );

    await transport.setBranchPluPrice("br-1", { did: 2, plu: 50 }, 100, 200, 300);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/br-1/plu-prices/2/50",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ price_1: 100, price_2: 200, price_3: 300 }),
      }),
    );

    expect(await transport.deleteBranchPluPrice("br-1", { did: 2, plu: 50 })).toBe(true);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/br-1/plu-prices/2/50",
      expect.objectContaining({ method: "DELETE" }),
    );

    await transport.listScalePluSyncStates();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/plu-sync-states",
      expect.any(Object),
    );
  });

  it("covers master tables, barcodes, labels, and operators endpoints", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => mockJsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const transport = new HttpWsTransport({ baseUrl: "http://localhost:8080" });

    await transport.listDepartments();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/departments",
      expect.any(Object),
    );

    const dept = { did: 3, name: "Deli" } as never;
    await transport.upsertDepartment(dept);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/departments/3",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(dept) }),
    );

    await transport.listTares();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/tares",
      expect.any(Object),
    );

    const tare = { cid: 4, weight_grams: 15 } as never;
    await transport.upsertTare(tare);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/tares/4",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(tare) }),
    );

    await transport.listTaxRates();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/tax-rates",
      expect.any(Object),
    );

    const tax = { tax_id: 2, rate_basis_points: 1600 } as never;
    await transport.upsertTaxRate(tax);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/tax-rates/2",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(tax) }),
    );

    await transport.listStoredTexts();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/stored-texts",
      expect.any(Object),
    );

    const text = { text_id: 7, content: "Keep cold" } as never;
    await transport.upsertStoredText(text);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/stored-texts/7",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(text) }),
    );

    const bcFmt = { bid: 5, name: "EAN13" } as never;
    await transport.upsertBarcodeFormat(bcFmt);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/barcode-formats/5",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(bcFmt) }),
    );

    await transport.scaleListBarcodeFormats("sc/1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc%2F1/barcode-formats",
      expect.any(Object),
    );

    await transport.scaleWriteBarcodeFormat("sc-1", bcFmt);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/barcode-formats/5",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(bcFmt) }),
    );

    await transport.scaleDeployBarcodeFormat(bcFmt, ["sc-1"], true);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/barcode-formats/deploy",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ fmt: bcFmt, scale_ids: ["sc-1"], set_as_default: true }),
      }),
    );

    await transport.listLabelFormats("avery_berkel_xti");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/label-formats?family=avery_berkel_xti",
      expect.any(Object),
    );

    const lblFmt = { id: "lbl/1", name: "Standard" } as never;
    await transport.upsertLabelFormat(lblFmt);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/label-formats/lbl%2F1",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(lblFmt) }),
    );

    await transport.deleteLabelFormat("lbl/1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/master-tables/label-formats/lbl%2F1",
      expect.objectContaining({ method: "DELETE" }),
    );

    await transport.scaleListLabelFormats("sc-1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/label-formats",
      expect.any(Object),
    );

    await transport.scaleWriteLabelFormat("sc-1", lblFmt);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/label-formats/lbl%2F1",
      expect.objectContaining({ method: "PUT", body: JSON.stringify(lblFmt) }),
    );

    await transport.syncMasterTables("sc-1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/master-tables/sync",
      expect.objectContaining({ method: "POST" }),
    );

    const ops = [{ operator_id: 1, name: "Ana" }] as never;
    await transport.upsertBranchOperatorsBatch("br-1", ops);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/br-1/operators",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ operators: ops }) }),
    );

    expect(await transport.deleteBranchOperator("br-1", 1)).toBe(true);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/br-1/operators/1",
      expect.objectContaining({ method: "DELETE" }),
    );

    await transport.copyBranchOperators("br-1", "br-2");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/br-1/operators/copy",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ to_branch_id: "br-2" }) }),
    );

    await transport.importOperatorsFromScale("sc-1", "br-1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/operators/import",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ branch_id: "br-1" }) }),
    );

    await transport.syncBranchOperators("br-1", ["sc-1"]);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/br-1/operators/sync",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          scale_ids: ["sc-1"],
          operator_ids: null,
          only_configured: false,
          sync_keys: false,
        }),
      }),
    );

    await transport.syncBranchOperators("br-1", null, [1, 2], true, true);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/branches/br-1/operators/sync",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          scale_ids: null,
          operator_ids: [1, 2],
          only_configured: true,
          sync_keys: true,
        }),
      }),
    );
  });

  it("covers sales, scale identity, sync jobs, keyboard deploy, and system endpoints", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => mockJsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const transport = new HttpWsTransport({ baseUrl: "http://localhost:8080" });

    await transport.listSalesSnapshots("sc-1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/sales/snapshots?scale_id=sc-1",
      expect.any(Object),
    );

    await transport.captureSalesSnapshot("sc-1", 1);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/sales/capture",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ period: 1 }) }),
    );

    await transport.discoverScalesWithIdentity();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/discover-with-identity",
      expect.objectContaining({ method: "POST" }),
    );

    await transport.probeScale("192.168.1.50", 3001);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/probe",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ ip_address: "192.168.1.50", data_port: 3001 }),
      }),
    );

    await transport.reassignScaleIp("sc-1", "192.168.1.99");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/ip",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ new_ip: "192.168.1.99" }) }),
    );

    await transport.swapScaleIps("sc-1", "sc-2");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/swap-ips",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ scale_a_id: "sc-1", scale_b_id: "sc-2" }),
      }),
    );

    await transport.auditScalePlus("sc-1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/audit-plus",
      expect.objectContaining({ method: "POST" }),
    );

    await transport.previewDeltaSync("sc-1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/sync/preview",
      expect.any(Object),
    );

    await transport.previewDeltaSync("sc-1", { mode: "remap", target_did: 5 });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/sync/preview?zero_dept_mode=remap&target_did=5",
      expect.any(Object),
    );

    await transport.syncScaleWithOptions("sc-1", "full", true, { mode: "skip" });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/sync",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          mode: "full",
          include_deletes: true,
          zero_dept_policy: { mode: "skip" },
        }),
      }),
    );

    await transport.listSyncJobs(25);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/sync/jobs?limit=25",
      expect.any(Object),
    );

    await transport.listPendingSyncItems("sc-1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/sync/pending-items?scale_id=sc-1",
      expect.any(Object),
    );

    await transport.retryScalePendingSync("sc-1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/sync/retry-pending",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ include_rejected: false }),
      }),
    );

    await transport.retryScalePendingSync("sc-1", true);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/scales/sc-1/sync/retry-pending",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ include_rejected: true }),
      }),
    );

    expect(await transport.dismissSyncItem("item/1")).toBe(true);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/sync/pending-items/item%2F1/dismiss",
      expect.objectContaining({ method: "POST" }),
    );

    await transport.applyPriceChanges(
      [{ key: { did: 1, plu: 10 }, price_1: 500 }],
      ["sc-1"],
      false,
    );
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/catalog/price-changes",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          items: [{ key: { did: 1, plu: 10 }, price_1: 500 }],
          target_scale_ids: ["sc-1"],
          send_immediately: false,
          branch_id: null,
        }),
      }),
    );

    const target = { scale_id: "sc-1" } as never;
    const payload = { xml: "<kb/>" } as never;
    await transport.deployKeyboardDesign(target, payload);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/keyboards/deploy",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ target, payload }),
      }),
    );

    await transport.getInstallInfo();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/system/install-info",
      expect.any(Object),
    );

    await transport.checkVersionTransition("0.26.0");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/system/version-transition",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ candidate_version: "0.26.0" }),
      }),
    );

    await transport.getLogInfo();
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/system/logs",
      expect.any(Object),
    );

    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    await transport.openExternalUrl("https://openscale.dev");
    expect(openSpy).toHaveBeenCalledWith("https://openscale.dev", "_blank", "noopener,noreferrer");
  });

  it("covers XS and XTi hardware configuration, raw labels, and diagnostics endpoints", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => mockJsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const transport = new HttpWsTransport({ baseUrl: "http://localhost:8080" });

    // XS endpoints
    await transport.xsReadMachineParams("10.0.0.1", 3001);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/machine-params?host=10.0.0.1&port=3001",
      expect.any(Object),
    );

    const xsMachine = { a: 1 } as never;
    await transport.xsWriteMachineParams("10.0.0.1", xsMachine);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/machine-params",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ host: "10.0.0.1", port: null, params: xsMachine }),
      }),
    );

    await transport.xsReadNetworkParams("10.0.0.1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/network-params?host=10.0.0.1",
      expect.any(Object),
    );

    const xsNet = { ip: "10.0.0.1" } as never;
    await transport.xsWriteNetworkParams("10.0.0.1", xsNet, 3001);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/network-params",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ host: "10.0.0.1", port: 3001, params: xsNet }),
      }),
    );

    await transport.xsListLabelFormats("10.0.0.1", 3001);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/label-formats?host=10.0.0.1&port=3001",
      expect.any(Object),
    );

    await transport.xsReadLabelFormat("10.0.0.1", 5, 3001);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/label-formats/5?host=10.0.0.1&port=3001",
      expect.any(Object),
    );

    const lblRec = { pfid: 5 } as never;
    await transport.xsWriteLabelFormat("10.0.0.1", lblRec);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/label-formats",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ host: "10.0.0.1", port: null, record: lblRec }),
      }),
    );

    await transport.xsServiceBalance("10.0.0.1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/service/balance",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ host: "10.0.0.1", port: null }),
      }),
    );

    await transport.xsServiceReadSettings("10.0.0.1", 28822);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/service/settings?host=10.0.0.1&port=28822",
      expect.any(Object),
    );

    const settings748 = { banks: [] } as never;
    await transport.xsServiceWriteSettings("10.0.0.1", settings748);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/service/settings",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ host: "10.0.0.1", port: null, settings: settings748 }),
      }),
    );

    await transport.xsServiceReadLcd("10.0.0.1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/service/lcd?host=10.0.0.1",
      expect.any(Object),
    );

    await transport.xsServiceSendKey("10.0.0.1", 42);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/service/key",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ host: "10.0.0.1", port: null, scan_code: 42, key_state: null }),
      }),
    );

    await transport.xsServiceSendKey("10.0.0.1", 42, 1, 28822);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/service/key",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ host: "10.0.0.1", port: 28822, scan_code: 42, key_state: 1 }),
      }),
    );

    await transport.xsServiceReadDiagLog("10.0.0.1", "error", 28822);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/service/diag-log?host=10.0.0.1&port=28822&log_type=error",
      expect.any(Object),
    );

    await transport.xsServiceAction("10.0.0.1", "zero");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xs/service/action",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ host: "10.0.0.1", port: null, action: "zero" }),
      }),
    );

    // XTi endpoints
    await transport.xtiReadMachineParams("10.0.0.2", 3002, "M1");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xti/machine-params?host=10.0.0.2&port=3002&machine_id=M1",
      expect.any(Object),
    );

    await transport.xtiWriteMachineParams("10.0.0.2", { k: "v" });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xti/machine-params",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({
          host: "10.0.0.2",
          port: null,
          machine_id: null,
          patch: { k: "v" },
        }),
      }),
    );

    await transport.xtiReadNetworkParams("10.0.0.2", 3002);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xti/network-params?host=10.0.0.2&port=3002",
      expect.any(Object),
    );

    await transport.xtiWriteNetworkParams("10.0.0.2", { ip: "10.0.0.2" });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xti/network-params",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ host: "10.0.0.2", port: null, patch: { ip: "10.0.0.2" } }),
      }),
    );

    await transport.xtiListLocalPrinters("10.0.0.2");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xti/local-printers?host=10.0.0.2",
      expect.any(Object),
    );

    await transport.xtiWriteLocalPrinter("10.0.0.2", 1, { mode: "label" });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xti/local-printers/1",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ host: "10.0.0.2", port: null, patch: { mode: "label" } }),
      }),
    );

    await transport.xtiListPrinters("10.0.0.2", 3002);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xti/printers?host=10.0.0.2&port=3002",
      expect.any(Object),
    );

    await transport.xtiReadAssetInfo("10.0.0.2");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xti/asset-info?host=10.0.0.2",
      expect.any(Object),
    );

    await transport.xtiReadDiagnostics("10.0.0.2");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xti/diagnostics?host=10.0.0.2",
      expect.any(Object),
    );

    await transport.xtiListOperatorRoles("10.0.0.2", 3002);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xti/operator-roles?host=10.0.0.2&port=3002",
      expect.any(Object),
    );

    await transport.xtiRebootScale("10.0.0.2", "cold");
    expect(fetchMock).toHaveBeenLastCalledWith(
      "http://localhost:8080/api/v1/hardware/xti/reboot",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ host: "10.0.0.2", port: null, reboot_type: "cold" }),
      }),
    );
  });
});
