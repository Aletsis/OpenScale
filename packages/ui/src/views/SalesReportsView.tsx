import {
  type PluTotals,
  type Scale,
  type ScaleSalesReport,
  buildPrintableSalesReportHtml,
  exportSalesReportToXlsxBuffer,
  serializeSalesReportToCsv,
} from "@openscale/client";
import { useTranslation } from "@openscale/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { BarChart3, Download, Printer } from "lucide-react";
import { useMemo, useState } from "react";

import { Badge } from "../components/badge.js";
import { Button } from "../components/button.js";
import { DataTable } from "../components/data-table.js";
import { useOpenScaleTransport } from "../providers/OpenScaleProvider.js";

export interface SalesReportsViewProps {
  scales: Scale[];
  onStatus: (msg: string) => void;
}

function downloadBlob(data: BlobPart, filename: string, mimeType: string) {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function SalesReportsView({ scales, onStatus }: SalesReportsViewProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();
  const queryClient = useQueryClient();
  const [selectedScaleId, setSelectedScaleId] = useState<string>(scales[0]?.id ?? "");
  const [period, setPeriod] = useState<number>(0);
  const [activeReport, setActiveReport] = useState<ScaleSalesReport | null>(null);

  const snapshotsQuery = useQuery({
    queryKey: ["sales_snapshots", selectedScaleId],
    queryFn: () => transport.listSalesSnapshots?.(selectedScaleId || null) ?? Promise.resolve([]),
  });

  const captureMutation = useMutation({
    mutationFn: () =>
      transport.captureSalesSnapshot
        ? transport.captureSalesSnapshot(selectedScaleId, period)
        : Promise.reject(new Error("captureSalesSnapshot is not supported by this transport")),
    onSuccess: async (report) => {
      setActiveReport(report);
      await queryClient.invalidateQueries({ queryKey: ["sales_snapshots"] });
      onStatus(
        t("reports.messages.captured", {
          count: report.plu_totals.length,
          period: report.period,
        }),
      );
    },
    onError: (err) => onStatus(t("reports.messages.captureError", { error: String(err) })),
  });

  const topPluBars = useMemo(() => {
    if (!activeReport) {
      return [];
    }
    const sorted = [...activeReport.plu_totals]
      .sort((a, b) => b.counter_sales + b.prepack_sales - (a.counter_sales + a.prepack_sales))
      .slice(0, 8);
    const maxVal = Math.max(1, ...sorted.map((p) => p.counter_sales + p.prepack_sales));
    return sorted.map((p) => ({
      label: `${p.key.did}:${p.key.plu}`,
      totalCents: p.counter_sales + p.prepack_sales,
      pct: Math.round(((p.counter_sales + p.prepack_sales) / maxVal) * 100),
    }));
  }, [activeReport]);

  const pluTotalCols: ColumnDef<PluTotals>[] = [
    {
      id: "key",
      header: t("reports.columns.didPlu"),
      accessorFn: (r) => `${r.key.did}:${r.key.plu}`,
    },
    { accessorKey: "transactions", header: t("reports.columns.tx") },
    {
      id: "counter",
      header: t("reports.columns.counter"),
      accessorFn: (r) => `$${(r.counter_sales / 100).toFixed(2)}`,
    },
    {
      id: "prepack",
      header: t("reports.columns.prepack"),
      accessorFn: (r) => `$${(r.prepack_sales / 100).toFixed(2)}`,
    },
    { accessorKey: "counter_quantity", header: t("reports.columns.quantity") },
  ];

  const scaleName =
    scales.find((s) => s.id === selectedScaleId)?.name ?? t("reports.defaultScaleName");

  const handlePrintPdf = () => {
    if (!activeReport) {
      return;
    }
    const html = buildPrintableSalesReportHtml(activeReport, scaleName);
    const win = window.open("", "_blank");
    if (win) {
      win.document.write(html);
      win.document.close();
      win.print();
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t("reports.selectScale")}
            value={selectedScaleId}
            onChange={(ev) => setSelectedScaleId(ev.target.value)}
            className="rounded-md border border-border bg-card px-2 py-1.5 text-sm"
          >
            <option value="">{t("reports.selectScale")}</option>
            {scales.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.ip_address})
              </option>
            ))}
          </select>
          <select
            value={period}
            onChange={(ev) => setPeriod(Number(ev.target.value))}
            className="rounded-md border border-border bg-card px-2 py-1.5 text-sm"
          >
            <option value={0}>{t("reports.periodCurrent")}</option>
            <option value={1}>{t("reports.periodPrevious")}</option>
          </select>
          <Button
            size="sm"
            disabled={!selectedScaleId || captureMutation.isPending}
            onClick={() => captureMutation.mutate()}
          >
            <BarChart3 className="h-4 w-4" />
            {t("reports.captureSnapshot")}
          </Button>
        </div>

        {activeReport && (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                downloadBlob(
                  serializeSalesReportToCsv(activeReport),
                  "openscale-sales.csv",
                  "text/csv;charset=utf-8",
                )
              }
            >
              <Download className="h-4 w-4" />
              CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                downloadBlob(
                  exportSalesReportToXlsxBuffer(activeReport).buffer as ArrayBuffer,
                  "openscale-sales.xlsx",
                  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
              }
            >
              <Download className="h-4 w-4" />
              Excel
            </Button>
            <Button size="sm" variant="outline" onClick={handlePrintPdf}>
              <Printer className="h-4 w-4" />
              PDF
            </Button>
          </div>
        )}
      </div>

      {activeReport && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-md border border-border bg-card p-3">
              <p className="text-xs text-muted-foreground">{t("reports.stats.grossTotal")}</p>
              <p className="text-lg font-bold">
                ${((activeReport.grand_totals?.gross_total ?? 0) / 100).toFixed(2)}
              </p>
            </div>
            <div className="rounded-md border border-border bg-card p-3">
              <p className="text-xs text-muted-foreground">{t("reports.stats.counterSales")}</p>
              <p className="text-lg font-bold">
                ${((activeReport.grand_totals?.counter_sales ?? 0) / 100).toFixed(2)}
              </p>
            </div>
            <div className="rounded-md border border-border bg-card p-3">
              <p className="text-xs text-muted-foreground">{t("reports.stats.prepackSales")}</p>
              <p className="text-lg font-bold">
                ${((activeReport.grand_totals?.prepack_sales ?? 0) / 100).toFixed(2)}
              </p>
            </div>
            <div className="rounded-md border border-border bg-card p-3">
              <p className="text-xs text-muted-foreground">{t("reports.stats.transactions")}</p>
              <p className="text-lg font-bold">{activeReport.grand_totals?.transactions ?? 0}</p>
            </div>
          </div>

          {topPluBars.length > 0 && (
            <div className="space-y-2 rounded-md border border-border bg-card p-4">
              <h3 className="text-sm font-medium">{t("reports.topPlusTitle")}</h3>
              <div className="space-y-2">
                {topPluBars.map((bar) => (
                  <div key={bar.label} className="flex items-center gap-3 text-xs">
                    <span className="w-16 font-mono">{bar.label}</span>
                    <div className="h-4 flex-1 overflow-hidden rounded bg-muted">
                      <div
                        className="h-full bg-primary"
                        style={{ width: `${Math.max(2, bar.pct)}%` }}
                      />
                    </div>
                    <span className="w-20 text-right font-medium">
                      ${(bar.totalCents / 100).toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <DataTable
            columns={pluTotalCols}
            data={activeReport.plu_totals}
            emptyMessage={t("common.noData")}
          />
        </>
      )}

      <section className="space-y-2">
        <h3 className="text-sm font-medium text-muted-foreground">
          {t("reports.snapshotHistory")}
        </h3>
        <div className="flex flex-wrap gap-2">
          {(snapshotsQuery.data ?? []).map((snap) => (
            <Button
              key={snap.id}
              size="sm"
              variant="outline"
              onClick={() => {
                try {
                  setActiveReport(JSON.parse(snap.payload_json) as ScaleSalesReport);
                } catch {
                  onStatus(t("reports.messages.parseError"));
                }
              }}
            >
              <Badge variant="default">P{snap.period}</Badge>
              <span>{new Date(snap.captured_at).toLocaleString()}</span>
            </Button>
          ))}
        </div>
      </section>
    </div>
  );
}
