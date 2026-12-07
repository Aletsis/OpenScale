import type {
  Branch,
  Scale,
  ScaleConfigProfile,
  XtiLocalPrinterConfigDto,
  XtiMachineParamsDto,
  XtiNetworkParamsDto,
} from "@openscale/client";
import { Badge, Button } from "@openscale/ui";
import { invoke } from "@tauri-apps/api/core";
import { Download, Loader2, Save, Send } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { XtiConfigEditor } from "./XtiConfigEditor.js";

interface XtiProfileSettingsPanelProps {
  scales: Scale[];
  branches: Branch[];
  storeId: string;
  onStatus: (msg: string) => void;
  onProfilesChanged?: () => void;
}

export function XtiProfileSettingsPanel({
  scales,
  branches,
  storeId,
  onStatus,
  onProfilesChanged,
}: XtiProfileSettingsPanelProps) {
  const [scope, setScope] = useState<"global" | "branch">("global");
  const [branchId, setBranchId] = useState<string>(branches[0]?.id ?? "");
  const [profiles, setProfiles] = useState<ScaleConfigProfile[]>([]);
  const [profileId, setProfileId] = useState<string>(() => crypto.randomUUID());
  const [xtiMach, setXtiMach] = useState<Record<string, string>>({});
  const [xtiSys, setXtiSys] = useState<Record<string, string>>({});
  const [xtiLpc, setXtiLpc] = useState<Record<string, string>>({});
  const [selectedSourceScaleId, setSelectedSourceScaleId] = useState<string>("");
  const [isBusy, setIsBusy] = useState(false);

  const xtiScales = useMemo(() => scales.filter((s) => s.family === "avery_berkel_xti"), [scales]);

  const targetScales = useMemo(() => {
    if (scope === "global") return xtiScales;
    return xtiScales.filter((s) => s.branch_id === branchId);
  }, [xtiScales, scope, branchId]);

  const targetId = scope === "global" ? "global" : branchId;

  const loadProfiles = useCallback(async () => {
    try {
      const list = await invoke<ScaleConfigProfile[]>("list_scale_config_profiles", {
        family: "avery_berkel_xti",
      });
      setProfiles(list);
    } catch (err) {
      onStatus(`Error cargando perfiles XTi: ${String(err)}`);
    }
  }, [onStatus]);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  useEffect(() => {
    if (!selectedSourceScaleId && xtiScales[0]) {
      setSelectedSourceScaleId(xtiScales[0].id);
    }
  }, [xtiScales, selectedSourceScaleId]);

  useEffect(() => {
    const parseRec = (raw?: string | null): Record<string, string> => {
      if (!raw) return {};
      try {
        return JSON.parse(raw) as Record<string, string>;
      } catch {
        return {};
      }
    };
    const existing = profiles.find(
      (p) => p.scope === scope && p.target_id === targetId && p.family === "avery_berkel_xti",
    );
    setProfileId(existing?.id ?? crypto.randomUUID());
    setXtiMach(parseRec(existing?.machine_params_json));
    setXtiSys(parseRec(existing?.network_params_json));
    setXtiLpc(parseRec(existing?.printer_params_json));
  }, [profiles, scope, targetId]);

  const handleSave = async () => {
    if (scope === "branch" && !branchId) return;
    setIsBusy(true);
    try {
      await invoke("save_scale_config_profile", {
        profile: {
          id: profileId,
          store_id: storeId,
          scope,
          target_id: targetId,
          family: "avery_berkel_xti",
          machine_params_json: JSON.stringify(xtiMach),
          network_params_json: JSON.stringify(xtiSys),
          printer_params_json: JSON.stringify(xtiLpc),
          banks_748_json: null,
          overrides_json: "[]",
          updated_at: new Date().toISOString(),
        } satisfies ScaleConfigProfile,
      });
      await loadProfiles();
      onProfilesChanged?.();
      onStatus(`Plantilla XTi (${scope === "global" ? "Global" : "Sucursal"}) guardada.`);
    } catch (err) {
      onStatus(`Error guardando plantilla XTi: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleReadFromScale = async () => {
    const src = xtiScales.find((s) => s.id === selectedSourceScaleId);
    if (!src) return;
    setIsBusy(true);
    try {
      const [m, s, lpcList] = await Promise.all([
        invoke<XtiMachineParamsDto>("xti_read_machine_params", {
          host: src.ip_address,
          port: src.data_port,
          machineId: null,
        }),
        invoke<XtiNetworkParamsDto>("xti_read_network_params", {
          host: src.ip_address,
          port: src.data_port,
        }),
        invoke<XtiLocalPrinterConfigDto[]>("xti_list_local_printers", {
          host: src.ip_address,
          port: src.data_port,
        }),
      ]);
      setXtiMach(m.fields);
      setXtiSys(s.fields);
      setXtiLpc(lpcList[0]?.fields ?? {});
      onStatus(`Plantilla XTi cargada desde ${src.name} (${src.ip_address}).`);
    } catch (err) {
      onStatus(`Error leyendo báscula XTi ${src.name}: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeployToScales = async () => {
    if (targetScales.length === 0) return;
    setIsBusy(true);
    let ok = 0;
    let failed = 0;
    try {
      for (const s of targetScales) {
        try {
          if (Object.keys(xtiMach).length > 0) {
            await invoke("xti_write_machine_params", {
              host: s.ip_address,
              port: s.data_port,
              machineId: null,
              patch: xtiMach,
            });
          }
          if (Object.keys(xtiSys).length > 0) {
            await invoke("xti_write_network_params", {
              host: s.ip_address,
              port: s.data_port,
              patch: xtiSys,
            });
          }
          if (Object.keys(xtiLpc).length > 0) {
            await invoke("xti_write_local_printer", {
              host: s.ip_address,
              port: s.data_port,
              printerId: Number(xtiLpc.PID || "1") || 1,
              patch: xtiLpc,
            });
          }
          ok += 1;
        } catch {
          failed += 1;
        }
      }
      onStatus(
        `Plantilla XTi aplicada: ${ok} báscula(s) actualizadas${failed > 0 ? `, ${failed} con error` : ""}.`,
      );
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="default">Familia XTi / XTRA (TCP 3002)</Badge>
          <Button
            size="sm"
            variant={scope === "global" ? "default" : "outline"}
            onClick={() => setScope("global")}
          >
            Global XTi
          </Button>
          <Button
            size="sm"
            variant={scope === "branch" ? "default" : "outline"}
            onClick={() => setScope("branch")}
          >
            Por Sucursal
          </Button>
          {scope === "branch" && (
            <select
              value={branchId}
              onChange={(ev) => setBranchId(ev.target.value)}
              className="rounded-md border border-border bg-background px-2 py-1 text-xs"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  [{b.code}] {b.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {xtiScales.length > 0 && (
            <>
              <select
                value={selectedSourceScaleId}
                onChange={(ev) => setSelectedSourceScaleId(ev.target.value)}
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
            </>
          )}
          <Button size="sm" disabled={isBusy} onClick={() => void handleSave()}>
            {isBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Guardar plantilla XTi
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isBusy || targetScales.length === 0}
            onClick={() => void handleDeployToScales()}
          >
            <Send className="h-3.5 w-3.5" /> Enviar a {targetScales.length} XTi
          </Button>
        </div>
      </div>

      <XtiConfigEditor
        machFields={xtiMach}
        sysFields={xtiSys}
        lpcFields={xtiLpc}
        onChangeMach={(k, v) => setXtiMach((prev) => ({ ...prev, [k]: v }))}
        onChangeSys={(k, v) => setXtiSys((prev) => ({ ...prev, [k]: v }))}
        onChangeLpc={(k, v) => setXtiLpc((prev) => ({ ...prev, [k]: v }))}
      />
    </div>
  );
}
