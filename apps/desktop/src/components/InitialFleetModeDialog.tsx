import type { CatalogFleetMode } from "@openscale/client";
import { Button, Dialog } from "@openscale/ui";
import { Check, Layers, Scale } from "lucide-react";
import { useState } from "react";

interface InitialFleetModeDialogProps {
  open: boolean;
  isSaving: boolean;
  initialMode?: CatalogFleetMode;
  onConfirm: (mode: CatalogFleetMode) => Promise<void> | void;
}

const MODE_OPTIONS: Array<{
  mode: CatalogFleetMode;
  title: string;
  subtitle: string;
  details: string[];
}> = [
  {
    mode: "xs_only",
    title: "Solo básculas XS (M-Series)",
    subtitle: "Catálogo optimizado exclusivamente para básculas Avery Berkel XS.",
    details: [
      "Departamentos 0–99, PLU de hasta 13 dígitos y EAN numérico.",
      "3 precios (P1/P2/P3), 7 tipos de producto, taras por tabla (CID 0–39) y 6 áreas de texto.",
      "Oculta campos exclusivos de XTi para mantener el formulario simple.",
    ],
  },
  {
    mode: "xti_only",
    title: "Solo básculas XTi (XTRA)",
    subtitle: "Catálogo optimizado exclusivamente para básculas Avery Berkel XTi.",
    details: [
      "Departamentos 1–999,999, PLU de hasta 14 dígitos, EAN de texto y SKU.",
      "2 precios (P1/P2FS), 12 áreas de texto, botón táctil (DBT), tara directa (CTV) y 3 fechas.",
      "Oculta campos exclusivos de XS para evitar ruido innecesario.",
    ],
  },
  {
    mode: "mixed",
    title: "Catálogo Mixto (XS + XTi)",
    subtitle: "Un solo catálogo maestro compatible con ambas familias en la misma tienda.",
    details: [
      "Muestra todos los campos con etiquetas «Solo XS» / «Solo XTi» y avisos de compatibilidad.",
      "Resuelve taras automáticamente entre tabla CID (XS) y gramos CTV (XTi).",
      "Recomendado si planeas operar o migrar entre ambas familias.",
    ],
  },
];

export function InitialFleetModeDialog({
  open,
  isSaving,
  initialMode = "mixed",
  onConfirm,
}: InitialFleetModeDialogProps) {
  const [selected, setSelected] = useState<CatalogFleetMode>(initialMode);

  return (
    <Dialog
      open={open}
      onClose={() => {
        // Explicit selection required on first run when no scales exist yet.
      }}
      title="Configuración inicial de familia de básculas"
      description="Elige con qué familia de básculas comenzarás a trabajar. Al registrar básculas en el sistema, el modo se ajustará automáticamente según las familias activas en tu tienda."
      size="lg"
      footer={
        <Button
          size="sm"
          disabled={isSaving}
          onClick={() => {
            void onConfirm(selected);
          }}
        >
          {isSaving ? "Guardando..." : "Continuar con este modo"}
        </Button>
      }
    >
      <div className="space-y-3">
        {MODE_OPTIONS.map((opt) => {
          const active = selected === opt.mode;
          return (
            <button
              key={opt.mode}
              type="button"
              onClick={() => setSelected(opt.mode)}
              className={`w-full rounded-lg border p-3.5 text-left transition-colors ${
                active
                  ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                  : "border-border bg-card hover:border-primary/40 hover:bg-muted/30"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${
                      active
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {opt.mode === "mixed" ? (
                      <Layers className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Scale className="h-4 w-4" aria-hidden="true" />
                    )}
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-foreground">{opt.title}</div>
                    <div className="text-xs text-muted-foreground">{opt.subtitle}</div>
                    <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                      {opt.details.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </div>
                </div>
                {active && (
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </Dialog>
  );
}
