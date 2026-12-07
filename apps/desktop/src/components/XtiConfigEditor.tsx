import { Badge } from "@openscale/ui";
import { Lock, Search } from "lucide-react";
import { useId, useMemo, useState } from "react";

export const XTI_MACH_RO_FIELDS = new Set([
  "MID",
  "DESCC",
  "NETID",
  "GRPID",
  "ISC",
  "IPAD",
  "MIDS",
  "R76GRA",
  "CAP",
  "TS",
  "TD",
  "WFT",
  "PFPF",
  "DPPF",
  "DPSY",
  "CSY",
  "RTPR",
  "DWS",
  "BR",
  "BAPU",
  "LSBZ",
  "RZT",
  "MTC",
  "PINO",
  "MPW",
  "PAT",
  "NWMS",
  "USATP",
  "BCA",
  "RFS",
  "TLPR",
]);

export const XTI_SYS_RO_FIELDS = new Set(["DB.SCHEMA.VERSION", "XM.GENERAL.LICENCE_URL"]);

export interface XtiGuidedFieldDef {
  table: "mach" | "sys" | "lpc";
  code: string;
  label: string;
  category:
    | "Operación (MACH)"
    | "Etiquetado y Teclados (MACH)"
    | "Red y Regional (SYS)"
    | "Comportamiento y Recibo (SYS)"
    | "Impresora Local (LPC)";
  kind: "select" | "text" | "number";
  options?: Array<{ value: string; label: string }>;
  hint?: string;
}

export const XTI_GUIDED_FIELDS: XtiGuidedFieldDef[] = [
  // Operación (MACH)
  {
    table: "mach",
    code: "DESC",
    label: "Descripción de máquina",
    category: "Operación (MACH)",
    kind: "text",
  },
  {
    table: "mach",
    code: "DID",
    label: "Departamento predeterminado (DID >= 1)",
    category: "Operación (MACH)",
    kind: "number",
  },
  {
    table: "mach",
    code: "USAGE",
    label: "Uso de la máquina",
    category: "Operación (MACH)",
    kind: "select",
    options: [
      { value: "1", label: "1 — Solo Recibo" },
      { value: "2", label: "2 — Solo Etiqueta" },
      { value: "3", label: "3 — Recibo y Etiqueta" },
    ],
  },
  {
    table: "mach",
    code: "PTM",
    label: "Modo de impresión (Schema 5.1)",
    category: "Operación (MACH)",
    kind: "select",
    options: [
      { value: "0", label: "0 — Bajo demanda" },
      { value: "1", label: "1 — Inmediato" },
      { value: "2", label: "2 — Pre-envasado" },
    ],
  },
  {
    table: "mach",
    code: "MLM",
    label: "Modo etiqueta / recibo (Schema 5.1)",
    category: "Operación (MACH)",
    kind: "select",
    options: [
      { value: "0", label: "0 — Modo recibo" },
      { value: "1", label: "1 — Etiqueta con operador" },
      { value: "2", label: "2 — Etiqueta sin operador" },
      { value: "3", label: "3 — Etiqueta de suma" },
      { value: "4", label: "4 — Modo stock" },
      { value: "5", label: "5 — Recibo almacenado" },
      { value: "6", label: "6 — Autoservicio" },
    ],
  },
  {
    table: "mach",
    code: "MOID",
    label: "ID Modo de operación (Schema 5.3+)",
    category: "Operación (MACH)",
    kind: "number",
    hint: "Solo aplicable en firmwares XTi 5.3+",
  },
  {
    table: "mach",
    code: "RPM",
    label: "Modo impresión de recibo",
    category: "Operación (MACH)",
    kind: "select",
    options: [
      { value: "0", label: "0 — Sin recibo" },
      { value: "1", label: "1 — Recibo simple" },
      { value: "2", label: "2 — Duplicar recibo" },
      { value: "3", label: "3 — Recibo y talón" },
    ],
  },
  {
    table: "mach",
    code: "FT",
    label: "Tara forzosa",
    category: "Operación (MACH)",
    kind: "select",
    options: [
      { value: "0", label: "0 — Sin restricciones" },
      { value: "1", label: "1 — Siempre requerida" },
      { value: "2", label: "2 — Manual no sobrescribible" },
    ],
  },
  {
    table: "mach",
    code: "DAL",
    label: "Alarma de cajón",
    category: "Operación (MACH)",
    kind: "select",
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    table: "mach",
    code: "OSLM",
    label: "Modo de etiqueta en una fase",
    category: "Operación (MACH)",
    kind: "select",
    options: [
      { value: "0", label: "0 — No" },
      { value: "1", label: "1 — Sí" },
    ],
  },

  // Etiquetado y Teclados (MACH)
  {
    table: "mach",
    code: "BIDLD",
    label: "Formato código de barras por defecto (BID 0–32)",
    category: "Etiquetado y Teclados (MACH)",
    kind: "number",
  },
  {
    table: "mach",
    code: "PFIDDP1",
    label: "Formato de etiqueta por defecto (PFID)",
    category: "Etiquetado y Teclados (MACH)",
    kind: "number",
  },
  {
    table: "mach",
    code: "PFIDR",
    label: "Formato de recibo por defecto (PFID)",
    category: "Etiquetado y Teclados (MACH)",
    kind: "number",
  },
  {
    table: "mach",
    code: "KIDP",
    label: "ID Teclado de Productos (KIDP)",
    category: "Etiquetado y Teclados (MACH)",
    kind: "number",
  },
  {
    table: "mach",
    code: "KIDO",
    label: "ID Teclado de Operadores (KIDO)",
    category: "Etiquetado y Teclados (MACH)",
    kind: "number",
  },

  // Red y Regional (SYS)
  {
    table: "sys",
    code: "XM.REGIONAL.COUNTRY",
    label: "País regional",
    category: "Red y Regional (SYS)",
    kind: "text",
  },
  {
    table: "sys",
    code: "XM.REGIONAL.LANGUAGE",
    label: "Idioma regional",
    category: "Red y Regional (SYS)",
    kind: "text",
  },
  {
    table: "sys",
    code: "XM.GENERAL.DATE_FORMAT_STR",
    label: "Formato de fecha (ej. dd/MM/yyyy)",
    category: "Red y Regional (SYS)",
    kind: "text",
  },
  {
    table: "sys",
    code: "XM.NETWORK.HOST_PORT",
    label: "Puerto de datos TCP (Host Port)",
    category: "Red y Regional (SYS)",
    kind: "number",
  },

  // Comportamiento y Recibo (SYS)
  {
    table: "sys",
    code: "XM.GENERAL.BLEEP_BEHIND_ZERO",
    label: "Pitido por debajo de cero",
    category: "Comportamiento y Recibo (SYS)",
    kind: "select",
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    table: "sys",
    code: "XM.GENERAL.LEADING_ZERO_SUPPRESSION",
    label: "Supresión de ceros a la izquierda",
    category: "Comportamiento y Recibo (SYS)",
    kind: "select",
    options: [
      { value: "0", label: "0 — No suprimir" },
      { value: "1", label: "1 — Suprimir" },
    ],
  },
  {
    table: "sys",
    code: "XM.GENERAL.AUTO_RECALL_TIMEOUT",
    label: "Tiempo acceso automático PLU (décimas de seg.)",
    category: "Comportamiento y Recibo (SYS)",
    kind: "number",
  },
  {
    table: "sys",
    code: "XM.GENERAL.RECEIPT_BARCODE_ON",
    label: "Código de barras en recibo",
    category: "Comportamiento y Recibo (SYS)",
    kind: "select",
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    table: "sys",
    code: "XM.GENERAL.RECEIPT_BARCODE",
    label: "ID código de barras de recibo (1–32)",
    category: "Comportamiento y Recibo (SYS)",
    kind: "number",
  },
  {
    table: "sys",
    code: "XM.GENERAL.RECEIPT_TAX_PRINTING",
    label: "Impresión de impuestos en recibo",
    category: "Comportamiento y Recibo (SYS)",
    kind: "select",
    options: [
      { value: "0", label: "0 — Ninguno" },
      { value: "1", label: "1 — Impuestos totales" },
      { value: "2", label: "2 — Individualizados" },
    ],
  },
  {
    table: "sys",
    code: "XM.GENERAL.SPEAKER_VOLUME",
    label: "Volumen de altavoz",
    category: "Comportamiento y Recibo (SYS)",
    kind: "number",
  },

  // Impresora Local (LPC)
  {
    table: "lpc",
    code: "LDT",
    label: "Detección de etiqueta (sensor)",
    category: "Impresora Local (LPC)",
    kind: "select",
    options: [
      { value: "0", label: "0 — Desactivado" },
      { value: "1", label: "1 — Activado" },
    ],
  },
  {
    table: "lpc",
    code: "LTYCSM",
    label: "Tipo de papel / etiqueta",
    category: "Impresora Local (LPC)",
    kind: "select",
    options: [
      { value: "0", label: "0 — Etiqueta separada (die-cut)" },
      { value: "1", label: "1 — Papel continuo" },
    ],
  },
];

interface XtiConfigEditorProps {
  machFields: Record<string, string>;
  sysFields: Record<string, string>;
  lpcFields: Record<string, string>;
  onChangeMach: (key: string, value: string) => void;
  onChangeSys: (key: string, value: string) => void;
  onChangeLpc: (key: string, value: string) => void;
  readOnly?: boolean;
}

export function XtiConfigEditor({
  machFields,
  sysFields,
  lpcFields,
  onChangeMach,
  onChangeSys,
  onChangeLpc,
  readOnly = false,
}: XtiConfigEditorProps) {
  const idPrefix = useId();
  const [mode, setMode] = useState<"guided" | "advanced">("guided");
  const [advTable, setAdvTable] = useState<"mach" | "sys" | "lpc">("mach");
  const [search, setSearch] = useState("");

  const categories = useMemo(() => {
    const map = new Map<string, XtiGuidedFieldDef[]>();
    for (const f of XTI_GUIDED_FIELDS) {
      const list = map.get(f.category) ?? [];
      list.push(f);
      map.set(f.category, list);
    }
    return Array.from(map.entries());
  }, []);

  const advEntries = useMemo(() => {
    const src = advTable === "mach" ? machFields : advTable === "sys" ? sysFields : lpcFields;
    const q = search.trim().toLowerCase();
    return Object.entries(src)
      .filter(([k, v]) => !q || k.toLowerCase().includes(q) || v.toLowerCase().includes(q))
      .sort(([a], [b]) => a.localeCompare(b));
  }, [advTable, machFields, sysFields, lpcFields, search]);

  const getValue = (table: "mach" | "sys" | "lpc", code: string) => {
    if (table === "mach") return machFields[code] ?? "";
    if (table === "sys") return sysFields[code] ?? "";
    return lpcFields[code] ?? "";
  };

  const setValue = (table: "mach" | "sys" | "lpc", code: string, value: string) => {
    if (table === "mach") onChangeMach(code, value);
    else if (table === "sys") onChangeSys(code, value);
    else onChangeLpc(code, value);
  };

  const isFieldReadOnly = (table: "mach" | "sys" | "lpc", code: string) => {
    if (readOnly) return true;
    if (table === "mach") return XTI_MACH_RO_FIELDS.has(code);
    if (table === "sys") return XTI_SYS_RO_FIELDS.has(code);
    return code === "PID";
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2 dark:border-slate-700">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMode("guided")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === "guided"
                ? "bg-blue-600 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            Vista guiada (XTi)
          </button>
          <button
            type="button"
            onClick={() => setMode("advanced")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              mode === "advanced"
                ? "bg-blue-600 text-white"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            Avanzado (todos los campos)
          </button>
        </div>
        <div className="flex items-center gap-1.5 text-xs text-slate-500">
          <Badge variant="default">MACH: {Object.keys(machFields).length}</Badge>
          <Badge variant="default">SYS: {Object.keys(sysFields).length}</Badge>
          <Badge variant="default">LPC: {Object.keys(lpcFields).length}</Badge>
        </div>
      </div>

      {mode === "guided" ? (
        <div className="space-y-5">
          {categories.map(([category, fields]) => (
            <div
              key={category}
              className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900"
            >
              <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                {category}
              </h4>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {fields.map((field) => {
                  const val = getValue(field.table, field.code);
                  const ro = isFieldReadOnly(field.table, field.code);
                  const inputId = `${idPrefix}-${field.table}-${field.code}`;
                  return (
                    <div key={`${field.table}:${field.code}`} className="space-y-1">
                      <label htmlFor={inputId} className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                          {field.label}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">{field.code}</span>
                      </label>
                      {field.kind === "select" && field.options ? (
                        <select
                          id={inputId}
                          disabled={ro}
                          value={val}
                          onChange={(e) => setValue(field.table, field.code, e.target.value)}
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                        >
                          <option value="">— Sin definir / heredar —</option>
                          {field.options.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id={inputId}
                          type={field.kind === "number" ? "number" : "text"}
                          disabled={ro}
                          value={val}
                          placeholder="—"
                          onChange={(e) => setValue(field.table, field.code, e.target.value)}
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                        />
                      )}
                      {field.hint && <p className="text-[11px] text-slate-400">{field.hint}</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {(["mach", "sys", "lpc"] as const).map((tbl) => (
              <button
                key={tbl}
                type="button"
                onClick={() => setAdvTable(tbl)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium uppercase ${
                  advTable === tbl
                    ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                {tbl}
              </button>
            ))}
            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filtrar clave o valor (ej. XM.GENERAL, BIDLD, PTM)..."
                className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
          </div>

          {advEntries.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700">
              No hay campos cargados para <span className="font-mono uppercase">{advTable}</span>.
              Usa &ldquo;Leer desde báscula&rdquo; o edita campos en la vista guiada.
            </div>
          ) : (
            <div className="max-h-[420px] overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 text-[11px] uppercase text-slate-500 dark:bg-slate-800">
                  <tr>
                    <th className="px-3 py-2">Clave</th>
                    <th className="w-20 px-2 py-2 text-center">Modo</th>
                    <th className="px-3 py-2">Valor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {advEntries.map(([k, v]) => {
                    const ro = isFieldReadOnly(advTable, k);
                    return (
                      <tr key={k} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-1.5 font-mono text-[11px] text-slate-700 dark:text-slate-200">
                          {k}
                        </td>
                        <td className="px-2 py-1.5 text-center">
                          {ro ? (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                              <Lock className="h-2.5 w-2.5" /> RO
                            </span>
                          ) : (
                            <span className="inline-flex rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                              RW
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-1">
                          <input
                            type="text"
                            disabled={ro}
                            value={v}
                            onChange={(e) => setValue(advTable, k, e.target.value)}
                            className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 disabled:bg-slate-100 disabled:text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
