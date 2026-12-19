import type { Scale, ScaleDepartmentNotice } from "@openscale/client";
import { Button, ConfirmDialog, useOpenScaleTransport } from "@openscale/ui";
import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "../app-helpers.js";

interface DepartmentNoticesProps {
  notices: ScaleDepartmentNotice[];
  scales: Scale[];
  onReview: (scale: Scale) => void;
  onChanged: () => void;
  onError: (message: string) => void;
}

/** What each scale still needs about its departments. It stays until that is resolved. */
export function DepartmentNotices({
  notices,
  scales,
  onReview,
  onChanged,
  onError,
}: DepartmentNoticesProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();
  const [busyScaleId, setBusyScaleId] = useState<string | null>(null);
  const [overwriting, setOverwriting] = useState<Scale | null>(null);

  const rows = notices.flatMap((notice) => {
    const scale = scales.find((s) => s.id === notice.scale_id);
    return scale ? [{ notice, scale }] : [];
  });
  if (rows.length === 0) {
    return null;
  }

  const run = async (scale: Scale, overwrite: boolean) => {
    setBusyScaleId(scale.id);
    try {
      const report = await (overwrite
        ? transport.overwriteRefusedProducts?.(scale.id)
        : transport.deliverDepartmentMoves?.(scale.id));
      const failure = report?.offline_reason ?? report?.failures[0]?.error;
      if (failure) {
        onError(failure);
      }
    } catch (err) {
      onError(errorText(err));
    } finally {
      setBusyScaleId(null);
      setOverwriting(null);
      onChanged();
    }
  };

  return (
    <section
      aria-label={t("departmentNotices.title")}
      className="space-y-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-4"
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-700 dark:text-amber-300">
        <AlertTriangle className="h-4 w-4" />
        {t("departmentNotices.title")}
      </h3>
      {rows.map(({ notice, scale }) => {
        const { moving } = notice;
        const busy = busyScaleId === scale.id;
        return (
          <div
            key={scale.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs"
          >
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-semibold">{scale.name}</p>
              {notice.review_pending && <p>{t("departmentNotices.reviewPending")}</p>}
              {notice.excluded.map((e) => (
                <p key={e.did}>{t("departmentNotices.excluded", { did: e.did, count: e.plus })}</p>
              ))}
              {moving && (
                <p>{t("departmentNotices.moving", { count: moving.pending + moving.rejected })}</p>
              )}
              {moving?.last_error && <p className="text-destructive">{moving.last_error}</p>}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(notice.review_pending || notice.excluded.length > 0) && (
                <Button size="sm" disabled={busy} onClick={() => onReview(scale)}>
                  {t(
                    notice.review_pending
                      ? "departmentNotices.review"
                      : "departmentNotices.moveExcluded",
                  )}
                </Button>
              )}
              {moving && !notice.review_pending && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyScaleId !== null}
                  onClick={() => void run(scale, false)}
                >
                  {t(busy ? "departmentNotices.working" : "departmentNotices.retry")}
                </Button>
              )}
              {moving && moving.rejected > 0 && !notice.review_pending && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busyScaleId !== null}
                  onClick={() => setOverwriting(scale)}
                >
                  {t("departmentNotices.overwrite")}
                </Button>
              )}
            </div>
          </div>
        );
      })}
      <ConfirmDialog
        open={overwriting !== null}
        onClose={() => setOverwriting(null)}
        onConfirm={() => {
          if (overwriting) {
            void run(overwriting, true);
          }
        }}
        title={t("departmentNotices.overwriteTitle", { name: overwriting?.name ?? "" })}
        description={t("departmentNotices.overwriteDescription")}
        confirmLabel={t("departmentNotices.overwrite")}
        cancelLabel={t("common.cancel")}
        closeLabel={t("common.close")}
        isPending={busyScaleId !== null}
      />
    </section>
  );
}
