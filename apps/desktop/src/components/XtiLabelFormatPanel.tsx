import type { LabelFormat, Scale } from "@openscale/client";
import { Badge, Button } from "@openscale/ui";
import { invoke } from "@tauri-apps/api/core";
import { Download, FileDown, FileUp, Loader2, Plus, Save, Send } from "lucide-react";
import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

const DEFAULT_STORE_ID = "01900000-0000-7000-8000-000000000001";

interface XtiLabelDef {
  family: "avery_berkel_xti";
  ft2: number;
  gap: number;
  clobfile: string;
  xml: string;
}

const SAMPLE_XTI_AWX = `<?xml version="1.0" encoding="utf-8"?>
<SCALE_LABEL name="Etiqueta XTi Estándar" units="0.1mm" receipt_design="false" valid_label="true" label_id="1">
  <STATIONERY continous="false" name="5800 x 4000">
    <ROLL_WIDTH>5800</ROLL_WIDTH>
    <LABEL_HEIGHT>4000</LABEL_HEIGHT>
    <MARGIN_LEFT>100</MARGIN_LEFT>
    <MARGIN_RIGHT>0</MARGIN_RIGHT>
    <GAP>200</GAP>
  </STATIONERY>
  <SECTIONS>
    <SECTION id="0" x1="0" y1="0" x2="5800" y2="4000" />
  </SECTIONS>
  <FIELDS />
</SCALE_LABEL>`;

function parseXtiLabelDef(fmt: LabelFormat): XtiLabelDef {
  try {
    const parsed = JSON.parse(fmt.definition_json) as Partial<XtiLabelDef>;
    return {
      family: "avery_berkel_xti",
      ft2: typeof parsed.ft2 === "number" ? parsed.ft2 : 0,
      gap: typeof parsed.gap === "number" ? parsed.gap : 0,
      clobfile: parsed.clobfile || `label_${fmt.pfid}.awx`,
      xml: parsed.xml ?? fmt.raw_xml ?? "",
    };
  } catch {
    return {
      family: "avery_berkel_xti",
      ft2: 0,
      gap: 0,
      clobfile: `label_${fmt.pfid}.awx`,
      xml: fmt.raw_xml ?? fmt.definition_json,
    };
  }
}

function extractXmlTagNumber(xml: string, tag: string): number | null {
  const m = new RegExp(`<${tag}>\\s*(\\d+)\\s*</${tag}>`, "i").exec(xml);
  return m?.[1] ? Number(m[1]) : null;
}

function extractXmlAttr(xml: string, attr: string): string | null {
  const m = new RegExp(`${attr}="([^"]*)"`, "i").exec(xml);
  return m?.[1] ?? null;
}

interface XtiLabelFormatPanelProps {
  scales: Scale[];
  onStatus: (msg: string) => void;
}

export function XtiLabelFormatPanel({ scales, onStatus }: XtiLabelFormatPanelProps) {
  const xtiScales = useMemo(
    () => scales.filter((s) => s.family === "avery_berkel_xti"),
    [scales],
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [formats, setFormats] = useState<LabelFormat[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pfid, setPfid] = useState<number>(1);
  const [name, setName] = useState<string>("Etiqueta XTi Estándar");
  const [ft2, setFt2] = useState<number>(0);
  const [gap, setGap] = useState<number>(200);
  const [clobfile, setClobfile] = useState<string>("label_1.awx");
  const [xml, setXml] = useState<string>(SAMPLE_XTI_AWX);
  const [targetScaleId, setTargetScaleId] = useState<string>(xtiScales[0]?.id ?? "");
  const [isBusy, setIsBusy] = useState(false);

  const loadFormats = useCallback(async () => {
    try {
      const list = await invoke<LabelFormat[]>("list_label_formats", {
        family: "avery_berkel_xti",
      });
      setFormats(list);
    } catch (err) {
      onStatus(`Error cargando etiquetas XTi: ${String(err)}`);
    }
  }, [onStatus]);

  useEffect(() => {
    void loadFormats();
  }, [loadFormats]);

  useEffect(() => {
    if (!targetScaleId && xtiScales[0]) {
      setTargetScaleId(xtiScales[0].id);
    }
  }, [xtiScales, targetScaleId]);

  const selectFormat = (fmt: LabelFormat) => {
    const def = parseXtiLabelDef(fmt);
    setSelectedId(fmt.id);
    setPfid(fmt.pfid);
    setName(fmt.name);
    setFt2(def.ft2);
    setGap(def.gap);
    setClobfile(def.clobfile);
    setXml(def.xml);
  };

  const buildLabelRecord = (): LabelFormat => {
    const safePfid = Math.max(1, Math.min(120, pfid));
    const safeFile = clobfile.trim() || `label_${safePfid}.awx`;
    const rollW = extractXmlTagNumber(xml, "ROLL_WIDTH");
    const labelH = extractXmlTagNumber(xml, "LABEL_HEIGHT");
    const widthTenths = rollW ? (rollW > 2000 ? Math.round(rollW / 10) : rollW) : 580;
    const heightTenths = labelH ? (labelH > 2000 ? Math.round(labelH / 10) : labelH) : 400;
    return {
      id: selectedId ?? crypto.randomUUID(),
      family: "avery_berkel_xti",
      pfid: safePfid,
      name: name.trim() || `XTi Label ${safePfid}`,
      width_tenths_mm: widthTenths,
      height_tenths_mm: heightTenths,
      definition_json: JSON.stringify({
        family: "avery_berkel_xti",
        ft2,
        gap,
        clobfile: safeFile,
        xml,
      } satisfies XtiLabelDef),
      raw_binary: null,
      raw_xml: xml,
      meta: {
        store_id: DEFAULT_STORE_ID,
        sync_version: 1,
        updated_at: new Date().toISOString(),
        deleted_at: null,
      },
    };
  };

  const handleImportAwx = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      setXml(content);
      setClobfile(file.name);
      const parsedName = extractXmlAttr(content, "name");
      if (parsedName) setName(parsedName);
      const parsedId = extractXmlAttr(content, "label_id");
      if (parsedId && Number(parsedId) >= 1 && Number(parsedId) <= 120) {
        setPfid(Number(parsedId));
      }
      const parsedGap = extractXmlTagNumber(content, "GAP");
      if (parsedGap !== null) setGap(parsedGap);
      onStatus(`Archivo .awx cargado: ${file.name} (${content.length} bytes).`);
    } finally {
      ev.target.value = "";
    }
  };

  const handleExportAwx = () => {
    const blob = new Blob([xml], { type: "application/xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = clobfile.trim() || `label_${pfid}.awx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSave = async () => {
    setIsBusy(true);
    try {
      const saved = await invoke<LabelFormat>("upsert_label_format", {
        fmt: buildLabelRecord(),
      });
      setSelectedId(saved.id);
      await loadFormats();
      onStatus(`Etiqueta XTi PFID #${saved.pfid} guardada en catálogo local.`);
    } catch (err) {
      onStatus(`Error guardando etiqueta XTi: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleReadFromScale = async () => {
    if (!targetScaleId) return;
    setIsBusy(true);
    try {
      const remote = await invoke<LabelFormat[]>("scale_list_label_formats", {
        scaleId: targetScaleId,
      });
      for (const fmt of remote) {
        await invoke("upsert_label_format", { fmt });
      }
      await loadFormats();
      if (remote[0]) selectFormat(remote[0]);
      onStatus(`${remote.length} etiqueta(s) LFMT importadas desde la báscula XTi.`);
    } catch (err) {
      onStatus(`Error leyendo LFMT desde XTi: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSendToScale = async () => {
    if (!targetScaleId) return;
    setIsBusy(true);
    try {
      const rec = buildLabelRecord();
      await invoke("upsert_label_format", { fmt: rec });
      await invoke("scale_write_label_format", { scaleId: targetScaleId, fmt: rec });
      await loadFormats();
      onStatus(`Etiqueta XTi LFMT #${rec.pfid} enviada correctamente.`);
    } catch (err) {
      onStatus(`Error enviando LFMT a XTi: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="space-y-3 rounded-md border border-border bg-card p-3.5 lg:col-span-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Etiquetas XTi (`LFMT` / `.awx`)</h3>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSelectedId(null);
              const nextPfid = Math.min(
                120,
                formats.reduce((max, f) => Math.max(max, f.pfid), 0) + 1,
              );
              setPfid(nextPfid);
              setName(`Etiqueta XTi #${nextPfid}`);
              setFt2(0);
              setGap(200);
              setClobfile(`label_${nextPfid}.awx`);
              setXml(SAMPLE_XTI_AWX);
            }}
          >
            <Plus className="h-3.5 w-3.5" /> Nueva
          </Button>
        </div>

        <div className="max-h-80 divide-y divide-border overflow-y-auto rounded border border-border">
          {formats.length === 0 ? (
            <p className="p-3 text-xs text-muted-foreground">
              Sin etiquetas XTi guardadas. Importa un archivo <code>.awx</code> de MXBusiness o lee
              desde una báscula XTi.
            </p>
          ) : (
            formats.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => selectFormat(f)}
                className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-muted/60 ${
                  selectedId === f.id ? "bg-primary/10 font-semibold" : ""
                }`}
              >
                <div>
                  <span className="font-mono text-primary">PFID #{f.pfid}</span> {f.name}
                  <div className="text-[10px] text-muted-foreground">
                    {(f.width_tenths_mm / 10).toFixed(1)} × {(f.height_tenths_mm / 10).toFixed(1)}{" "}
                    mm
                  </div>
                </div>
                <Badge variant="default">AWX</Badge>
              </button>
            ))
          )}
        </div>
      </div>

      <div className="space-y-4 rounded-md border border-border bg-card p-4 lg:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".awx,.xml"
              className="hidden"
              onChange={(ev) => void handleImportAwx(ev)}
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
            >
              <FileUp className="h-3.5 w-3.5" /> Importar .awx
            </Button>
            <Button size="sm" variant="outline" onClick={handleExportAwx}>
              <FileDown className="h-3.5 w-3.5" /> Exportar .awx
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {xtiScales.length > 0 && (
              <>
                <select
                  value={targetScaleId}
                  onChange={(ev) => setTargetScaleId(ev.target.value)}
                  className="rounded-md border border-border bg-background px-2 py-1 text-xs"
                >
                  {xtiScales.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.ip_address})
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isBusy}
                  onClick={() => void handleReadFromScale()}
                >
                  <Download className="h-3.5 w-3.5" /> Leer de XTi
                </Button>
                <Button size="sm" disabled={isBusy} onClick={() => void handleSendToScale()}>
                  <Send className="h-3.5 w-3.5" /> Enviar a XTi
                </Button>
              </>
            )}
            <Button size="sm" variant="outline" disabled={isBusy} onClick={() => void handleSave()}>
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Guardar
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <label className="block space-y-1 text-xs">
            <span className="font-medium">PFID (1–120)</span>
            <input
              type="number"
              min={1}
              max={120}
              value={pfid}
              onChange={(ev) => setPfid(Number(ev.target.value) || 1)}
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </label>
          <label className="block space-y-1 text-xs md:col-span-2">
            <span className="font-medium">Nombre</span>
            <input
              type="text"
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-medium">GAP (0.01 mm)</span>
            <input
              type="number"
              min={0}
              value={gap}
              onChange={(ev) => setGap(Number(ev.target.value) || 0)}
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-medium">FT2</span>
            <input
              type="number"
              min={0}
              max={999}
              value={ft2}
              onChange={(ev) => setFt2(Number(ev.target.value) || 0)}
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </label>
          <label className="block space-y-1 text-xs md:col-span-3">
            <span className="font-medium">Nombre de archivo (`CLOBFILE`)</span>
            <input
              type="text"
              value={clobfile}
              onChange={(ev) => setClobfile(ev.target.value)}
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs"
            />
          </label>
        </div>

        <label className="block space-y-1 text-xs">
          <span className="font-medium">XML `&lt;SCALE_LABEL&gt;` (`CLOB`)</span>
          <textarea
            rows={14}
            value={xml}
            onChange={(ev) => setXml(ev.target.value)}
            className="w-full rounded-md border border-border bg-background p-2.5 font-mono text-[11px]"
          />
        </label>
      </div>
    </div>
  );
}
