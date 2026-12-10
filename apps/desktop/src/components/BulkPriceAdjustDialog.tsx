import { Button, Dialog } from "@openscale/ui";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";

import { INPUT_CLASS } from "../app-helpers.js";

export interface BulkPriceAdjustDialogProps {
  open: boolean;
  filteredCount: number;
  bulkMode: "percent" | "fixed_cents";
  bulkValue: string;
  isApplying: boolean;
  onChangeMode: (mode: "percent" | "fixed_cents") => void;
  onChangeValue: (value: string) => void;
  onClose: () => void;
  onSubmit: (ev: FormEvent) => void;
}

export function BulkPriceAdjustDialog({
  open,
  filteredCount,
  bulkMode,
  bulkValue,
  isApplying,
  onChangeMode,
  onChangeValue,
  onClose,
  onSubmit,
}: BulkPriceAdjustDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("catalog.bulkPrice")}
      description={t("catalog.bulkDescription", { count: filteredCount })}
      size="sm"
      closeLabel={t("common.close")}
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={isApplying}>
            {t("common.cancel")}
          </Button>
          <Button size="sm" type="submit" form="bulk-price-form" disabled={isApplying}>
            {t("common.apply")}
          </Button>
        </>
      }
    >
      <form
        id="bulk-price-form"
        onSubmit={onSubmit}
        className="grid grid-cols-1 gap-3.5 text-sm sm:grid-cols-2"
      >
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">
            {t("catalog.columns.productType")}
          </span>
          <select
            value={bulkMode}
            onChange={(ev) => onChangeMode(ev.target.value as "percent" | "fixed_cents")}
            className={INPUT_CLASS}
          >
            <option value="percent">{t("catalog.bulkModePercent")}</option>
            <option value="fixed_cents">{t("catalog.bulkModeFixed")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">
            {t("catalog.bulkValueLabel")}
          </span>
          <input
            type="number"
            step="0.5"
            required
            value={bulkValue}
            onChange={(ev) => onChangeValue(ev.target.value)}
            className={INPUT_CLASS}
          />
        </label>
      </form>
    </Dialog>
  );
}
