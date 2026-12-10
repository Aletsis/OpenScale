import {
  type BarcodeFormat,
  DEFAULT_STORE_ID,
  type Department,
  type Scale,
  type StoredText,
  type Tare,
  type TaxRate,
} from "@openscale/client";
import { useTranslation } from "@openscale/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/button.js";
import { DataTable } from "../components/data-table.js";
import { useOpenScaleTransport } from "../providers/OpenScaleProvider.js";

type SubTab = "departments" | "tares" | "taxes" | "texts" | "barcodes";

export interface MasterTablesViewProps {
  scales: Scale[];
  onStatus: (msg: string) => void;
}

function makeMeta() {
  return {
    store_id: DEFAULT_STORE_ID,
    sync_version: 1,
    updated_at: new Date().toISOString(),
    deleted_at: null,
  };
}

export function MasterTablesView({ scales, onStatus }: MasterTablesViewProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();
  const queryClient = useQueryClient();
  const [subTab, setSubTab] = useState<SubTab>("departments");
  const [selectedScaleId, setSelectedScaleId] = useState<string>(scales[0]?.id ?? "");

  // Inline quick-add states
  const [idInput, setIdInput] = useState("1");
  const [nameInput, setNameInput] = useState("");
  const [extraInput, setExtraInput] = useState("");

  const deptsQuery = useQuery({
    queryKey: ["departments"],
    queryFn: () => transport.listDepartments?.() ?? Promise.resolve([]),
  });
  const taresQuery = useQuery({
    queryKey: ["tares"],
    queryFn: () => transport.listTares?.() ?? Promise.resolve([]),
  });
  const taxesQuery = useQuery({
    queryKey: ["tax_rates"],
    queryFn: () => transport.listTaxRates?.() ?? Promise.resolve([]),
  });
  const textsQuery = useQuery({
    queryKey: ["stored_texts"],
    queryFn: () => transport.listStoredTexts?.() ?? Promise.resolve([]),
  });
  const barcodesQuery = useQuery({
    queryKey: ["barcode_formats"],
    queryFn: () => transport.listBarcodeFormats?.() ?? Promise.resolve([]),
  });

  const syncMutation = useMutation({
    mutationFn: (scaleId: string) =>
      transport.syncMasterTables
        ? transport.syncMasterTables(scaleId)
        : Promise.reject(new Error("syncMasterTables is not supported by this transport")),
    onSuccess: (count) => onStatus(t("masterTables.messages.synced", { count })),
    onError: (err) => onStatus(t("masterTables.messages.syncError", { error: String(err) })),
  });

  const handleSave = async () => {
    const numId = Number.parseInt(idInput, 10);
    if (!Number.isFinite(numId) || numId < 0) {
      onStatus(t("masterTables.messages.invalidId"));
      return;
    }

    if (subTab === "departments") {
      await transport.upsertDepartment?.({
        id: crypto.randomUUID(),
        did: numId,
        name: nameInput.trim(),
        meta: makeMeta(),
      });
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
    } else if (subTab === "tares") {
      await transport.upsertTare?.({
        id: crypto.randomUUID(),
        cid: numId,
        name: nameInput.trim() || t("masterTables.defaultNames.tare", { id: numId }),
        weight_grams: Math.max(0, Number.parseInt(extraInput, 10) || 0),
        meta: makeMeta(),
      });
      await queryClient.invalidateQueries({ queryKey: ["tares"] });
    } else if (subTab === "taxes") {
      const pct = Number.parseFloat(extraInput) || 0;
      await transport.upsertTaxRate?.({
        id: crypto.randomUUID(),
        tax_id: numId,
        name: nameInput.trim() || t("masterTables.defaultNames.tax", { id: numId }),
        rate_basis_points: Math.max(0, Math.round(pct * 100)),
        meta: makeMeta(),
      });
      await queryClient.invalidateQueries({ queryKey: ["tax_rates"] });
    } else if (subTab === "texts") {
      await transport.upsertStoredText?.({
        id: crypto.randomUUID(),
        category_id: 1,
        text_id: numId,
        title: nameInput.trim() || t("masterTables.defaultNames.text", { id: numId }),
        content: extraInput.trim(),
        meta: makeMeta(),
      });
      await queryClient.invalidateQueries({ queryKey: ["stored_texts"] });
    } else {
      await transport.upsertBarcodeFormat?.({
        id: crypto.randomUUID(),
        family: "avery_berkel_xs",
        bid: numId,
        name: nameInput.trim() || t("masterTables.defaultNames.barcode", { id: numId }),
        definition_json: JSON.stringify({
          bmc: 0,
          bt: 3,
          bpd: 1,
          subtype: 3,
          template: extraInput.trim() || "2NNAAAAWWWWWC",
        }),
        meta: makeMeta(),
      });
      await queryClient.invalidateQueries({ queryKey: ["barcode_formats"] });
    }

    setNameInput("");
    setExtraInput("");
    onStatus(
      t("masterTables.messages.saved", { tab: t(`masterTables.tabs.${subTab}`), id: numId }),
    );
  };

  const deptCols: ColumnDef<Department>[] = [
    { accessorKey: "did", header: t("masterTables.columns.did") },
    { accessorKey: "name", header: t("masterTables.columns.name") },
  ];
  const tareCols: ColumnDef<Tare>[] = [
    { accessorKey: "cid", header: t("masterTables.columns.cid") },
    { accessorKey: "name", header: t("masterTables.columns.name") },
    { accessorKey: "weight_grams", header: t("masterTables.columns.weightGrams") },
  ];
  const taxCols: ColumnDef<TaxRate>[] = [
    { accessorKey: "tax_id", header: t("masterTables.columns.taxId") },
    { accessorKey: "name", header: t("masterTables.columns.name") },
    {
      id: "rate",
      header: t("masterTables.columns.rate"),
      accessorFn: (row) => `${(row.rate_basis_points / 100).toFixed(2)}%`,
    },
  ];
  const textCols: ColumnDef<StoredText>[] = [
    { accessorKey: "text_id", header: t("masterTables.columns.id") },
    { accessorKey: "title", header: t("masterTables.columns.title") },
    { accessorKey: "content", header: t("masterTables.columns.content") },
  ];
  const barcodeCols: ColumnDef<BarcodeFormat>[] = [
    { accessorKey: "bid", header: t("masterTables.columns.bid") },
    { accessorKey: "name", header: t("masterTables.columns.name") },
    { accessorKey: "definition_json", header: t("masterTables.columns.definition") },
  ];

  const extraPlaceholder =
    subTab === "tares"
      ? t("masterTables.extraPlaceholder.tares")
      : subTab === "taxes"
        ? t("masterTables.extraPlaceholder.taxes")
        : subTab === "texts"
          ? t("masterTables.extraPlaceholder.texts")
          : subTab === "barcodes"
            ? t("masterTables.extraPlaceholder.barcodes")
            : "";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(["departments", "tares", "taxes", "texts", "barcodes"] as const).map((tab) => (
            <Button
              key={tab}
              size="sm"
              variant={subTab === tab ? "default" : "outline"}
              onClick={() => setSubTab(tab)}
            >
              {t(`masterTables.tabs.${tab}`)}
            </Button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label={t("masterTables.selectScale")}
            value={selectedScaleId}
            onChange={(ev) => setSelectedScaleId(ev.target.value)}
            className="rounded-md border border-border bg-card px-2 py-1 text-sm"
          >
            <option value="">{t("masterTables.selectScale")}</option>
            {scales.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.ip_address})
              </option>
            ))}
          </select>
          <Button
            size="sm"
            disabled={!selectedScaleId || syncMutation.isPending}
            onClick={() => syncMutation.mutate(selectedScaleId)}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t("masterTables.syncToScale")}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card p-3 text-sm">
        <input
          type="number"
          value={idInput}
          onChange={(ev) => setIdInput(ev.target.value)}
          placeholder={t("masterTables.idPlaceholder")}
          className="w-20 rounded-md border border-border bg-background px-2 py-1"
        />
        <input
          type="text"
          value={nameInput}
          onChange={(ev) => setNameInput(ev.target.value)}
          placeholder={t("masterTables.namePlaceholder")}
          className="min-w-44 flex-1 rounded-md border border-border bg-background px-2 py-1"
        />
        {subTab !== "departments" && (
          <input
            type="text"
            value={extraInput}
            onChange={(ev) => setExtraInput(ev.target.value)}
            placeholder={extraPlaceholder}
            className="min-w-44 flex-1 rounded-md border border-border bg-background px-2 py-1"
          />
        )}
        <Button size="sm" onClick={() => void handleSave()}>
          {t("common.save")}
        </Button>
      </div>

      {subTab === "departments" && (
        <DataTable
          columns={deptCols}
          data={deptsQuery.data ?? []}
          emptyMessage={t("common.noData")}
        />
      )}
      {subTab === "tares" && (
        <DataTable
          columns={tareCols}
          data={taresQuery.data ?? []}
          emptyMessage={t("common.noData")}
        />
      )}
      {subTab === "taxes" && (
        <DataTable
          columns={taxCols}
          data={taxesQuery.data ?? []}
          emptyMessage={t("common.noData")}
        />
      )}
      {subTab === "texts" && (
        <DataTable
          columns={textCols}
          data={textsQuery.data ?? []}
          emptyMessage={t("common.noData")}
        />
      )}
      {subTab === "barcodes" && (
        <DataTable
          columns={barcodeCols}
          data={barcodesQuery.data ?? []}
          emptyMessage={t("common.noData")}
        />
      )}
    </div>
  );
}
