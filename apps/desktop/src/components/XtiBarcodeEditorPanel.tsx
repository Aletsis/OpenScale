import type { BarcodeFormat, Scale } from "@openscale/client";
import { Badge, Button } from "@openscale/ui";
import { invoke } from "@tauri-apps/api/core";
import { Barcode, Download, Loader2, Plus, Save, Send, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

const DEFAULT_STORE_ID = "01900000-0000-7000-8000-000000000001";

interface XtiBarcodeDef {
  family: "avery_berkel_xti";
  bt: number;
  bpd: number;
  bfd: string;
}

interface XtiBarcodePreset {
  label: string;
  bid: number;
  bt: number;
  bpd: number;
  bfd: string;
}

const XTI_MXBUSINESS_PRESETS: XtiBarcodePreset[] = [
  {
    label: "Label 4 Art, 5 Precio, Verificador (MXBusiness #1)",
    bid: 1,
    bt: 2,
    bpd: 1,
    bfd: "02%%+.PLU_EAN!X2,4!T4!AR,4,0%%%%+.TRNLN_TP!T5!AR,5,0!FB!PV%%",
  },
  {
    label: "Label 4 Art, 5 Precio, Sin Verificador (MXBusiness #2)",
    bid: 2,
    bt: 2,
    bpd: 1,
    bfd: "02%%+.PLU_EAN!X2,4!T4!AR,4,0%%0%%+.TRNLN_TP!T5!AR,5,0!FB%%",
  },
  {
    label: "Label 5 Art, 5 Precio, Sin Verificador (MXBusiness #3)",
    bid: 3,
    bt: 2,
    bpd: 1,
    bfd: "02%%+.PLU_EAN!X2,5!T5!AR,5,0%%%%+.TRNLN_TP!T5!AR,5,0!FB%%",
  },
  {
    label: "Label 5 Art, 5 Peso (g), Sin Verificador (MXBusiness #4)",
    bid: 4,
    bt: 2,
    bpd: 1,
    bfd: "20%%+.PLU_EAN!X2,5!T5!AR,5,0%%%%+.TRNLN_WT!T5!AR,5,0!FB%%",
  },
  {
    label: "EAN-13 Estándar 12 dígitos + Checksum",
    bid: 5,
    bt: 2,
    bpd: 1,
    bfd: "%%+.PLU_EAN!X0,12!T12!AR,12,0%%",
  },
  {
    label: "Recibo Subtotal (5 Precio)",
    bid: 9,
    bt: 2,
    bpd: 1,
    bfd: "29%%+.TRN_SEQ!T5!AR,5,0%%%%+.TRN_TP!T5!AR,5,0!FB%%",
  },
];

const XTI_BARCODE_TYPES: Array<{ value: number; label: string }> = [
  { value: 0, label: "0 — Ninguno" },
  { value: 1, label: "1 — EAN-8" },
  { value: 2, label: "2 — EAN-13" },
  { value: 3, label: "3 — UPC-A" },
  { value: 5, label: "5 — Code 128" },
  { value: 6, label: "6 — EAN-128 / GS1-128" },
  { value: 7, label: "7 — ITF-14" },
  { value: 12, label: "12 — GS1 DataBar" },
  { value: 16, label: "16 — QR Code" },
];

function parseXtiBarcodeDef(raw: string): XtiBarcodeDef {
  try {
    const parsed = JSON.parse(raw) as Partial<XtiBarcodeDef>;
    return {
      family: "avery_berkel_xti",
      bt: typeof parsed.bt === "number" ? parsed.bt : 2,
      bpd: parsed.bpd === 10 || parsed.bpd === 100 ? parsed.bpd : 1,
      bfd: typeof parsed.bfd === "string" ? parsed.bfd : "",
    };
  } catch {
    return { family: "avery_berkel_xti", bt: 2, bpd: 1, bfd: raw };
  }
}

interface XtiBarcodeEditorPanelProps {
  scales: Scale[];
  onStatus: (msg: string) => void;
}

export function XtiBarcodeEditorPanel({ scales, onStatus }: XtiBarcodeEditorPanelProps) {
  const xtiScales = useMemo(
    () => scales.filter((s) => s.family === "avery_berkel_xti"),
    [scales],
  );
  const [formats, setFormats] = useState<BarcodeFormat[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [bid, setBid] = useState<number>(1);
  const [name, setName] = useState<string>("Label 4 Art, 5 Precio");
  const [bt, setBt] = useState<number>(2);
  const [bpd, setBpd] = useState<number>(1);
  const [bfd, setBfd] = useState<string>(XTI_MXBUSINESS_PRESETS[0]?.bfd ?? "");
  const [targetScaleId, setTargetScaleId] = useState<string>(xtiScales[0]?.id ?? "");
  const [isBusy, setIsBusy] = useState(false);

  const loadFormats = useCallback(async () => {
    try {
      const list = await invoke<BarcodeFormat[]>("list_barcode_formats", {
        family: "avery_berkel_xti",
      });
      setFormats(list);
    } catch (err) {
      onStatus(`Error cargando códigos de barras XTi: ${String(err)}`);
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

  const selectFormat = (fmt: BarcodeFormat) => {
    const def = parseXtiBarcodeDef(fmt.definition_json);
    setSelectedId(fmt.id);
    setBid(fmt.bid);
    setName(fmt.name);
    setBt(def.bt);
    setBpd(def.bpd);
    setBfd(def.bfd);
  };

  const buildBarcodeRecord = (): BarcodeFormat => ({
    id: selectedId ?? crypto.randomUUID(),
    family: "avery_berkel_xti",
    bid: Math.max(1, Math.min(32, bid)),
    name: name.trim() || `XTi BCODE ${bid}`,
    definition_json: JSON.stringify({
      family: "avery_berkel_xti",
      bt,
      bpd,
      bfd,
    } satisfies XtiBarcodeDef),
    meta: {
      store_id: DEFAULT_STORE_ID,
      sync_version: 1,
      updated_at: new Date().toISOString(),
      deleted_at: null,
    },
  });

  const handleSave = async () => {
    setIsBusy(true);
    try {
      const saved = await invoke<BarcodeFormat>("upsert_barcode_format", {
        fmt: buildBarcodeRecord(),
      });
      setSelectedId(saved.id);
      await loadFormats();
      onStatus(`Formato XTi BCODE #${saved.bid} guardado en catálogo local.`);
    } catch (err) {
      onStatus(`Error guardando BCODE XTi: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleReadFromScale = async () => {
    if (!targetScaleId) return;
    setIsBusy(true);
    try {
      const remote = await invoke<BarcodeFormat[]>("scale_list_barcode_formats", {
        scaleId: targetScaleId,
      });
      for (const fmt of remote) {
        await invoke("upsert_barcode_format", { fmt });
      }
      await loadFormats();
      if (remote[0]) selectFormat(remote[0]);
      onStatus(`${remote.length} formato(s) BCODE importados desde la báscula XTi.`);
    } catch (err) {
      onStatus(`Error leyendo BCODE desde XTi: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSendToScale = async () => {
    if (!targetScaleId) return;
    setIsBusy(true);
    try {
      const rec = buildBarcodeRecord();
      await invoke("upsert_barcode_format", { fmt: rec });
      await invoke("scale_write_barcode_format", { scaleId: targetScaleId, fmt: rec });
      await loadFormats();
      onStatus(`BCODE #${rec.bid} enviado correctamente a la báscula XTi.`);
    } catch (err) {
      onStatus(`Error enviando BCODE a XTi: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="space-y-3 rounded-md border border-border bg-card p-3.5 lg:col-span-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <Barcode className="h-4 w-4 text-primary" /> Catálogo XTi (`BCODE`)
          </h3>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSelectedId(null);
              const nextBid = Math.min(
                32,
                formats.reduce((max, f) => Math.max(max, f.bid), 0) + 1,
              );
              setBid(nextBid);
              setName(`Formato XTi #${nextBid}`);
              setBt(2);
              setBpd(1);
              setBfd(XTI_MXBUSINESS_PRESETS[0]?.bfd ?? "");
            }}
          >
            <Plus className="h-3.5 w-3.5" /> Nuevo
          </Button>
        </div>

        <div className="max-h-72 divide-y divide-border overflow-y-auto rounded border border-border">
          {formats.length === 0 ? (
            <p className="p-3 text-xs text-muted-foreground">
              Sin formatos XTi guardados. Carga un preset MXBusiness o lee desde una báscula XTi.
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
                <span>
                  <span className="font-mono text-primary">#{f.bid}</span> {f.name}
                </span>
                <Badge variant="default">XTi</Badge>
              </button>
            ))
          )}
        </div>

        <div className="space-y-2 border-t border-border pt-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5 text-amber-500" /> Presets oficiales MXBusiness
          </p>
          <select
            defaultValue=""
            onChange={(ev) => {
              const preset = XTI_MXBUSINESS_PRESETS[Number(ev.target.value)];
              if (!preset) return;
              setSelectedId(null);
              setBid(preset.bid);
              setName(preset.label);
              setBt(preset.bt);
              setBpd(preset.bpd);
              setBfd(preset.bfd);
              ev.target.value = "";
            }}
            className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
          >
            <option value="">— Seleccionar preset XTi —</option>
            {XTI_MXBUSINESS_PRESETS.map((p, idx) => (
              <option key={p.bid} value={idx}>
                BID #{p.bid} — {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="space-y-4 rounded-md border border-border bg-card p-4 lg:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Editor de Plantilla `BFD` (XTi / XTRA)</h3>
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

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="block space-y-1 text-xs">
            <span className="font-medium">BID (1–32)</span>
            <input
              type="number"
              min={1}
              max={32}
              value={bid}
              onChange={(ev) => setBid(Number(ev.target.value) || 1)}
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </label>
          <label className="block space-y-1 text-xs md:col-span-2">
            <span className="font-medium">Descripción (`DESC`)</span>
            <input
              type="text"
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
            />
          </label>
          <label className="block space-y-1 text-xs md:col-span-2">
            <span className="font-medium">Tipo de código (`BT`)</span>
            <select
              value={bt}
              onChange={(ev) => setBt(Number(ev.target.value))}
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
            >
              {XTI_BARCODE_TYPES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-medium">Divisor de precio (`BPD`)</span>
            <select
              value={bpd}
              onChange={(ev) => setBpd(Number(ev.target.value))}
              className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs"
            >
              <option value={1}>1 (centavos)</option>
              <option value={10}>10 (décimas)</option>
              <option value={100}>100 (unidades)</option>
            </select>
          </label>
        </div>

        <label className="block space-y-1 text-xs">
          <span className="font-medium">Expresión de formato (`BFD`)</span>
          <textarea
            rows={4}
            value={bfd}
            onChange={(ev) => setBfd(ev.target.value)}
            placeholder="02%%+.PLU_EAN!X2,4!T4!AR,4,0%%%%+.TRNLN_TP!T5!AR,5,0!FB!PV%%"
            className="w-full rounded-md border border-border bg-background p-2.5 font-mono text-xs"
          />
          <p className="text-[11px] text-muted-foreground">
            Tokens comunes XTi: <code>PLU_EAN</code> (artículo), <code>TRNLN_TP</code> (precio
            total), <code>TRNLN_WT</code> (peso), <code>TRN_SEQ</code> (secuencia de recibo),{" "}
            <code>!PV</code> (dígito verificador de precio).
          </p>
        </label>
      </div>
    </div>
  );
}
