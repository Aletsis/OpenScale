import type { SyncJobItemRecord } from "@openscale/client";
import { Badge, Button, DataTable } from "@openscale/ui";
import type { ColumnDef } from "@tanstack/react-table";
import { History, RefreshCw, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { SyncHistoryEntry } from "../app-helpers.js";

export interface SyncHistoryViewProps {
  syncHistory: SyncHistoryEntry[];
  syncHistoryColumns: ColumnDef<SyncHistoryEntry>[];
  pendingSyncItems: SyncJobItemRecord[];
  isRetrying: boolean;
  isDismissing: boolean;
  getScaleLabel: (scaleId: string) => string;
  onClearHistory: () => void;
  onRetryScale: (scaleId: string, includeRejected: boolean) => void;
  onDismissItem: (itemId: string) => void;
}

export function SyncHistoryView({
  syncHistory,
  syncHistoryColumns,
  pendingSyncItems,
  isRetrying,
  isDismissing,
  getScaleLabel,
  onClearHistory,
  onRetryScale,
  onDismissItem,
}: SyncHistoryViewProps) {
  const { t } = useTranslation();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{t("syncHistory.title")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("syncHistory.subtitle")}</p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={onClearHistory}
          disabled={syncHistory.length === 0}
        >
          <Trash2 className="h-3.5 w-3.5" />
          {t("syncHistory.clear")}
        </Button>
      </div>

      {pendingSyncItems.length > 0 && (
        <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">
                Cola de envíos pendientes y rechazos ({pendingSyncItems.length})
              </h3>
              <p className="text-xs text-muted-foreground">
                Los fallos de red se reintentan automáticamente cuando la báscula vuelve a estar en
                línea. Los rechazos de protocolo requieren revisión manual.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={isRetrying}
              onClick={() => {
                const uniqueScales = Array.from(new Set(pendingSyncItems.map((i) => i.scale_id)));
                for (const sid of uniqueScales) {
                  onRetryScale(sid, true);
                }
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reintentar todo
            </Button>
          </div>

          <div className="min-h-[14rem] max-h-[40vh] divide-y divide-border overflow-y-auto rounded-md border border-border bg-background">
            {pendingSyncItems.map((item) => {
              const isRejected = item.status === "rejected" || !item.retryable;
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{getScaleLabel(item.scale_id)}</span>
                      <Badge variant="default" className="font-mono text-[10px]">
                        {item.entity_type.toUpperCase()} {item.entity_key} ({item.action})
                      </Badge>
                      <Badge variant={isRejected ? "danger" : "warning"}>
                        {isRejected
                          ? "Rechazado por báscula"
                          : "Pendiente (auto-reintento al reconectar)"}
                      </Badge>
                      {item.retry_count > 0 && (
                        <span className="text-[11px] text-muted-foreground">
                          {item.retry_count} reintento(s)
                        </span>
                      )}
                    </div>
                    {item.error_message && (
                      <p className="truncate text-[11px] text-destructive">{item.error_message}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isRetrying}
                      onClick={() => onRetryScale(item.scale_id, true)}
                    >
                      <RefreshCw className="h-3 w-3" />
                      Reintentar
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={isDismissing}
                      onClick={() => onDismissItem(item.id)}
                      title="Descartar de la cola"
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <DataTable
        columns={syncHistoryColumns}
        data={syncHistory}
        emptyMessage={t("common.noData")}
        emptyDescription={t("syncHistory.emptyHint")}
        emptyIcon={<History className="h-8 w-8" />}
        sortable
      />
    </>
  );
}
