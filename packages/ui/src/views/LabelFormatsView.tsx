import {
  DEFAULT_STORE_ID,
  type LabelFieldModel,
  type LabelFormatModel,
  type Scale,
  modelToLabelFormat,
} from "@openscale/client";
import { useTranslation } from "@openscale/i18n";
import type { ColumnDef } from "@tanstack/react-table";
import { Copy, Download, FileCode2, Save } from "lucide-react";
import { useState } from "react";

import { Badge } from "../components/badge.js";
import { Button } from "../components/button.js";
import { DataTable } from "../components/data-table.js";
import { useOpenScaleTransport } from "../providers/OpenScaleProvider.js";

type LabelFieldDto = LabelFieldModel;
type LabelFormatDto = LabelFormatModel;

export interface LabelFormatsViewProps {
  scales: Scale[];
  onStatus: (msg: string) => void;
}

export function LabelFormatsView({ scales, onStatus }: LabelFormatsViewProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();
  const xsScales = scales.filter((s) => s.family === "avery_berkel_xs");
  const [host, setHost] = useState<string>(xsScales[0]?.ip_address ?? "192.168.9.113");
  const [pfid, setPfid] = useState("1");
  const [targetHost, setTargetHost] = useState<string>(xsScales[0]?.ip_address ?? "192.168.9.113");
  const [targetPfid, setTargetPfid] = useState("98");
  const [label, setLabel] = useState<LabelFormatDto | null>(null);

  const handleRead = async () => {
    try {
      if (!transport.xsReadLabelFormat) {
        throw new Error("xsReadLabelFormat is not supported by this transport");
      }
      const rec = await transport.xsReadLabelFormat(host, Number.parseInt(pfid, 10) || 0, null);
      setLabel(rec);
      onStatus(t("labels.rawInspector.readDone", { pfid: rec.pfid, count: rec.fields.length }));
    } catch (err) {
      onStatus(t("labels.rawInspector.readError", { error: String(err) }));
    }
  };

  const handleClone = async () => {
    if (!label) {
      return;
    }
    try {
      if (!transport.xsWriteLabelFormat) {
        throw new Error("xsWriteLabelFormat is not supported by this transport");
      }
      const cloned: LabelFormatDto = {
        ...label,
        pfid: Number.parseInt(targetPfid, 10) || label.pfid,
      };
      await transport.xsWriteLabelFormat(targetHost, cloned, null);
      onStatus(
        t("labels.rawInspector.clonedDone", {
          from: label.pfid,
          host: targetHost,
          to: cloned.pfid,
        }),
      );
    } catch (err) {
      onStatus(t("labels.rawInspector.cloneError", { error: String(err) }));
    }
  };

  const handleBackupJson = () => {
    if (!label) {
      return;
    }
    const blob = new Blob([JSON.stringify(label, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `label-pfid-${label.pfid}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveToCatalog = async () => {
    if (!label) {
      return;
    }
    try {
      if (!transport.upsertLabelFormat) {
        throw new Error("upsertLabelFormat is not supported by this transport");
      }
      const domainFmt = modelToLabelFormat(label, DEFAULT_STORE_ID, null);
      const saved = await transport.upsertLabelFormat(domainFmt);
      onStatus(t("labels.rawInspector.savedToCatalog", { pfid: saved.pfid }));
    } catch (err) {
      onStatus(t("labels.rawInspector.saveCatalogError", { error: String(err) }));
    }
  };

  const fieldCols: ColumnDef<LabelFieldDto>[] = [
    { accessorKey: "slot", header: t("labels.rawInspector.colSlot") },
    { accessorKey: "field_type", header: t("labels.rawInspector.colFt") },
    {
      id: "coords",
      header: t("labels.rawInspector.colCoords"),
      accessorFn: (f) => `${f.x1},${f.y1} → ${f.x2},${f.y2}`,
    },
    { accessorKey: "orientation", header: t("labels.rawInspector.colRot") },
    { accessorKey: "font", header: t("labels.rawInspector.colFont") },
    { accessorKey: "dsr", header: t("labels.rawInspector.colDsr") },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card p-3 text-sm">
        <FileCode2 className="h-4 w-4 text-primary" />
        <input
          type="text"
          value={host}
          onChange={(ev) => setHost(ev.target.value)}
          placeholder={t("labels.rawInspector.sourceIpPlaceholder")}
          className="w-40 rounded border border-border bg-background px-2 py-1"
        />
        <input
          type="number"
          min={0}
          max={99}
          value={pfid}
          onChange={(ev) => setPfid(ev.target.value)}
          className="w-20 rounded border border-border bg-background px-2 py-1"
          placeholder="PFID"
        />
        <Button size="sm" onClick={() => void handleRead()}>
          {t("labels.rawInspector.readPfid")}
        </Button>
        {label && (
          <>
            <Button size="sm" variant="outline" onClick={handleBackupJson}>
              <Download className="h-3.5 w-3.5" /> {t("labels.rawInspector.backupJson")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void handleSaveToCatalog()}>
              <Save className="h-3.5 w-3.5" /> {t("labels.rawInspector.saveToCatalog")}
            </Button>
          </>
        )}
      </div>

      {label && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={label.active ? "success" : "default"}>
                PFID {label.pfid} (
                {label.active ? t("labels.active") : t("labels.rawInspector.emptyStatus")})
              </Badge>
              <span>{t("labels.rawInspector.nameLabel", { name: label.name || "—" })}</span>
              <span>
                {t("labels.rawInspector.widthLabel", {
                  width: (label.width_hundredths_mm / 100).toFixed(1),
                })}
              </span>
              <span>{t("labels.rawInspector.fieldsLabel", { count: label.fields.length })}</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={targetHost}
                onChange={(ev) => setTargetHost(ev.target.value)}
                placeholder={t("labels.rawInspector.targetIpPlaceholder")}
                className="w-36 rounded border border-border bg-background px-2 py-1"
              />
              <input
                type="number"
                min={0}
                max={99}
                value={targetPfid}
                onChange={(ev) => setTargetPfid(ev.target.value)}
                className="w-16 rounded border border-border bg-background px-2 py-1"
              />
              <Button size="sm" variant="secondary" onClick={() => void handleClone()}>
                <Copy className="h-3.5 w-3.5" /> {t("labels.rawInspector.clone")}
              </Button>
            </div>
          </div>

          <DataTable columns={fieldCols} data={label.fields} emptyMessage={t("common.noData")} />
        </>
      )}
    </div>
  );
}
