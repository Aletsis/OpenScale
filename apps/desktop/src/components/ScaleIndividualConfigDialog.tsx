import {
  type Branch,
  DEFAULT_BANKS_748,
  type Department,
  type DepartmentTemplateScope,
  type MachineDefaultKey,
  type MachineParametersWireDto,
  type NetworkDefaultKey,
  type NetworkParametersWireDto,
  type Scale,
  type ScaleConfigProfile,
  type ScaleSettings748,
  type XtiLocalPrinterConfigDto,
  type XtiMachineParamsDto,
  type XtiNetworkParamsDto,
  configSourceBadgeVariant,
  countBlockOverrides,
  normalizeMachineDefaults,
  normalizeNetworkDefaults,
  parseProfileOverrides,
  resolveParentBaselineForScope,
} from "@openscale/client";
import { Badge, Button, Dialog } from "@openscale/ui";
import { invoke } from "@tauri-apps/api/core";
import { Building2, Download, Layers, Loader2, RotateCcw, Save, Send, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { ScaleBanksEditor } from "./ScaleBanksEditor.js";
import { ScaleMachineDefaultsEditor } from "./ScaleMachineDefaultsEditor.js";
import { ScaleNetworkDefaultsEditor } from "./ScaleNetworkDefaultsEditor.js";
import {
  DEFAULT_GLOBAL_MACHINE_PARAMS,
  DEFAULT_GLOBAL_NETWORK_PARAMS,
  type GlobalMachineParamsConfig,
  type GlobalNetworkParamsConfig,
} from "./ScaleSettingsView.js";
import { XtiConfigEditor } from "./XtiConfigEditor.js";

interface ScaleIndividualConfigDialogProps {
  open: boolean;
  scale: Scale | null;
  branches: Branch[];
  departments: Department[];
  storeId: string;
  onClose: () => void;
  onStatus: (msg: string) => void;
  onSaved?: () => void;
}

export function ScaleIndividualConfigDialog({
  open,
  scale,
  branches,
  departments,
  storeId,
  onClose,
  onStatus,
  onSaved,
}: ScaleIndividualConfigDialogProps) {
  const [tab, setTab] = useState<"machine" | "network" | "banks">("machine");
  const [profileId, setProfileId] = useState<string>(() => crypto.randomUUID());
  const [hasStoredProfile, setHasStoredProfile] = useState(false);

  const [inheritedParams, setInheritedParams] = useState<GlobalMachineParamsConfig>(
    DEFAULT_GLOBAL_MACHINE_PARAMS,
  );
  const [inheritedNetParams, setInheritedNetParams] = useState<GlobalNetworkParamsConfig>(
    DEFAULT_GLOBAL_NETWORK_PARAMS,
  );
  const [inheritedBanks, setInheritedBanks] = useState<ScaleSettings748>(DEFAULT_BANKS_748);
  const [inheritedSources, setInheritedSources] = useState<{
    machine: {
      label: string;
      detail: string;
      source: "default" | "global" | "branch" | "department" | "branch_department" | "scale";
    };
    network: {
      label: string;
      detail: string;
      source: "default" | "global" | "branch" | "department" | "branch_department" | "scale";
    };
    banks: {
      label: string;
      detail: string;
      source: "default" | "global" | "branch" | "department" | "branch_department" | "scale";
    };
  }>({
    machine: { label: "Global", detail: "Global", source: "global" },
    network: { label: "Global", detail: "Global", source: "global" },
    banks: { label: "Global", detail: "Global", source: "global" },
  });

  const [localParams, setLocalParams] = useState<GlobalMachineParamsConfig>(
    DEFAULT_GLOBAL_MACHINE_PARAMS,
  );
  const [localNetParams, setLocalNetParams] = useState<GlobalNetworkParamsConfig>(
    DEFAULT_GLOBAL_NETWORK_PARAMS,
  );
  const [localBanks, setLocalBanks] = useState<ScaleSettings748>(DEFAULT_BANKS_748);
  const [overrides, setOverrides] = useState<Set<string>>(new Set());
  const [liveRawParams, setLiveRawParams] = useState<number[] | null>(null);
  const [liveRawNetwork, setLiveRawNetwork] = useState<{
    raw_network: number[];
    raw_audit: number[];
  } | null>(null);
  const [xtiMach, setXtiMach] = useState<Record<string, string>>({});
  const [xtiSys, setXtiSys] = useState<Record<string, string>>({});
  const [xtiLpc, setXtiLpc] = useState<Record<string, string>>({});
  const [isBusy, setIsBusy] = useState(false);

  const isXti = scale?.family === "avery_berkel_xti";

  const scaleBranch = useMemo(
    () => (scale?.branch_id ? (branches.find((b) => b.id === scale.branch_id) ?? null) : null),
    [scale, branches],
  );
  const scaleDepartment = useMemo(
    () =>
      scale?.department_id ? (departments.find((d) => d.id === scale.department_id) ?? null) : null,
    [scale, departments],
  );

  useEffect(() => {
    if (!open || !scale) {
      return;
    }
    const load = async () => {
      try {
        const [allProfiles, generalRaw] = await Promise.all([
          invoke<ScaleConfigProfile[]>("list_scale_config_profiles", {
            family: scale.family,
          }),
          invoke<string | null>("get_app_setting", { key: "general" }),
        ]);

        let departmentTemplateScope: DepartmentTemplateScope = "global";
        if (generalRaw) {
          try {
            const parsed = JSON.parse(generalRaw) as { department_template_scope?: string };
            if (parsed.department_template_scope === "branch") {
              departmentTemplateScope = "branch";
            }
          } catch {
            // ignore
          }
        }

        const parent = resolveParentBaselineForScope(
          "scale",
          { family: scale.family, scale },
          allProfiles,
          { departmentTemplateScope, branches, departments },
        );

        setInheritedParams(parent.machine);
        setInheritedNetParams(parent.network);
        setInheritedBanks(parent.banks);
        setInheritedSources({
          machine: {
            label: parent.blocks.machine.sourceLabel,
            detail: parent.blocks.machine.sourceDetail,
            source: parent.blocks.machine.effectiveSource,
          },
          network: {
            label: parent.blocks.network.sourceLabel,
            detail: parent.blocks.network.sourceDetail,
            source: parent.blocks.network.effectiveSource,
          },
          banks: {
            label: parent.blocks.banks.sourceLabel,
            detail: parent.blocks.banks.sourceDetail,
            source: parent.blocks.banks.effectiveSource,
          },
        });

        const sProf = allProfiles.find(
          (p) => p.scope === "scale" && p.target_id === scale.id && p.family === scale.family,
        );

        if (scale.family === "avery_berkel_xti") {
          const parseRec = (raw?: string | null): Record<string, string> => {
            if (!raw) return {};
            try {
              return JSON.parse(raw) as Record<string, string>;
            } catch {
              return {};
            }
          };
          const gProf = allProfiles.find(
            (p) => p.scope === "global" && p.target_id === "global" && p.family === scale.family,
          );
          const bProf = scale.branch_id
            ? allProfiles.find(
                (p) =>
                  p.scope === "branch" &&
                  p.target_id === scale.branch_id &&
                  p.family === scale.family,
              )
            : undefined;
          setProfileId(sProf?.id ?? crypto.randomUUID());
          setHasStoredProfile(Boolean(sProf));
          setXtiMach({
            ...parseRec(gProf?.machine_params_json),
            ...parseRec(bProf?.machine_params_json),
            ...parseRec(sProf?.machine_params_json),
          });
          setXtiSys({
            ...parseRec(gProf?.network_params_json),
            ...parseRec(bProf?.network_params_json),
            ...parseRec(sProf?.network_params_json),
          });
          setXtiLpc({
            ...parseRec(gProf?.printer_params_json),
            ...parseRec(bProf?.printer_params_json),
            ...parseRec(sProf?.printer_params_json),
          });
          setOverrides(sProf ? parseProfileOverrides(sProf) : new Set());
          return;
        }

        if (sProf) {
          setProfileId(sProf.id);
          setHasStoredProfile(true);
          const ov = parseProfileOverrides(sProf);
          setOverrides(ov);

          const sParams = sProf.machine_params_json
            ? (JSON.parse(sProf.machine_params_json) as Partial<GlobalMachineParamsConfig>)
            : {};
          const sNetParams = sProf.network_params_json
            ? (JSON.parse(sProf.network_params_json) as Partial<GlobalNetworkParamsConfig>)
            : {};

          const mergedMachine: GlobalMachineParamsConfig = { ...parent.machine };
          for (const key of Object.keys(DEFAULT_GLOBAL_MACHINE_PARAMS) as MachineDefaultKey[]) {
            if (ov.has(key) && sParams[key] !== undefined) {
              (mergedMachine as unknown as Record<string, unknown>)[key] = sParams[key];
            }
          }
          setLocalParams(normalizeMachineDefaults(mergedMachine));

          const mergedNetwork: GlobalNetworkParamsConfig = { ...parent.network };
          for (const key of Object.keys(DEFAULT_GLOBAL_NETWORK_PARAMS) as NetworkDefaultKey[]) {
            if (ov.has(`net:${key}`) && sNetParams[key] !== undefined) {
              (mergedNetwork as unknown as Record<string, unknown>)[key] = sNetParams[key];
            }
          }
          setLocalNetParams(normalizeNetworkDefaults(mergedNetwork));

          setLocalBanks(
            ov.has("banks_748") && sProf.banks_748_json
              ? (JSON.parse(sProf.banks_748_json) as ScaleSettings748)
              : parent.banks,
          );
        } else {
          setProfileId(crypto.randomUUID());
          setHasStoredProfile(false);
          setOverrides(new Set());
          setLocalParams(parent.machine);
          setLocalNetParams(parent.network);
          setLocalBanks(parent.banks);
        }
      } catch {
        // Ignore load errors
      }
    };
    void load();
  }, [open, scale, branches, departments]);

  const overrideCounts = useMemo(() => countBlockOverrides(overrides), [overrides]);

  const setParam = <K extends keyof GlobalMachineParamsConfig>(
    key: K,
    val: GlobalMachineParamsConfig[K],
  ) => {
    setLocalParams((prev) => ({ ...prev, [key]: val }));
    setOverrides((prev) => new Set(prev).add(key));
  };

  const resetParamToInherited = <K extends keyof GlobalMachineParamsConfig>(key: K) => {
    setLocalParams((prev) => ({ ...prev, [key]: inheritedParams[key] }));
    setOverrides((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };

  const setNetParam = <K extends keyof GlobalNetworkParamsConfig>(
    key: K,
    val: GlobalNetworkParamsConfig[K],
  ) => {
    setLocalNetParams((prev) => ({ ...prev, [key]: val }));
    setOverrides((prev) => new Set(prev).add(`net:${key}`));
  };

  const resetNetParamToInherited = <K extends keyof GlobalNetworkParamsConfig>(key: K) => {
    setLocalNetParams((prev) => ({ ...prev, [key]: inheritedNetParams[key] }));
    setOverrides((prev) => {
      const next = new Set(prev);
      next.delete(`net:${key}`);
      return next;
    });
  };

  const resetCurrentTabToInherited = () => {
    if (tab === "machine") {
      setLocalParams(inheritedParams);
      setOverrides((prev) => {
        const next = new Set<string>();
        for (const k of prev) {
          if (k === "banks_748" || k.startsWith("net:")) next.add(k);
        }
        return next;
      });
    } else if (tab === "network") {
      setLocalNetParams(inheritedNetParams);
      setOverrides((prev) => {
        const next = new Set<string>();
        for (const k of prev) {
          if (!k.startsWith("net:")) next.add(k);
        }
        return next;
      });
    } else {
      setLocalBanks(inheritedBanks);
      setOverrides((prev) => {
        const next = new Set(prev);
        next.delete("banks_748");
        return next;
      });
    }
  };

  const handleReadLive = async () => {
    if (!scale) return;
    setIsBusy(true);
    try {
      if (isXti) {
        const [m, s, lpcList] = await Promise.all([
          invoke<XtiMachineParamsDto>("xti_read_machine_params", {
            host: scale.ip_address,
            port: scale.data_port,
            machineId: null,
          }),
          invoke<XtiNetworkParamsDto>("xti_read_network_params", {
            host: scale.ip_address,
            port: scale.data_port,
          }),
          invoke<XtiLocalPrinterConfigDto[]>("xti_list_local_printers", {
            host: scale.ip_address,
            port: scale.data_port,
          }),
        ]);
        setXtiMach(m.fields);
        setXtiSys(s.fields);
        setXtiLpc(lpcList[0]?.fields ?? {});
        onStatus(`Configuración XTi leída en vivo desde ${scale.name}.`);
        return;
      }

      const liveM = await invoke<MachineParametersWireDto>("xs_read_machine_params", {
        host: scale.ip_address,
        port: scale.data_port,
      });
      setLiveRawParams(liveM.raw);
      const { raw: _raw, trace_code: _traceCode, ...wireFields } = liveM;
      setLocalParams((prev) => normalizeMachineDefaults({ ...prev, ...wireFields }));

      const liveNet = await invoke<NetworkParametersWireDto>("xs_read_network_params", {
        host: scale.ip_address,
        port: scale.data_port,
      });
      setLiveRawNetwork({ raw_network: liveNet.raw_network, raw_audit: liveNet.raw_audit });
      const { raw_network: _rn, raw_audit: _ra, ...netWireFields } = liveNet;
      setLocalNetParams((prev) => normalizeNetworkDefaults({ ...prev, ...netWireFields }));

      const liveB = await invoke<ScaleSettings748>("xs_service_read_settings", {
        host: scale.ip_address,
        port: scale.service_port,
      });
      setLocalBanks(liveB);
      onStatus(`Configuración leída en vivo desde ${scale.name}.`);
    } catch (err) {
      onStatus(`Error al leer configuración de ${scale.name}: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!scale) return;
    setIsBusy(true);
    try {
      if (isXti) {
        await invoke("save_scale_config_profile", {
          profile: {
            id: profileId,
            store_id: storeId,
            scope: "scale",
            target_id: scale.id,
            family: scale.family,
            machine_params_json: JSON.stringify(xtiMach),
            network_params_json: JSON.stringify(xtiSys),
            printer_params_json: JSON.stringify(xtiLpc),
            banks_748_json: null,
            overrides_json: JSON.stringify(Array.from(overrides)),
            updated_at: new Date().toISOString(),
          } satisfies ScaleConfigProfile,
        });
        setHasStoredProfile(true);
        onSaved?.();
        onStatus(`Perfil individual XTi de ${scale.name} guardado.`);
        return;
      }

      if (overrides.size === 0 && hasStoredProfile) {
        await invoke("delete_scale_config_profile", {
          scope: "scale",
          targetId: scale.id,
          family: scale.family,
        });
        setHasStoredProfile(false);
        onSaved?.();
        onStatus(`${scale.name} ahora hereda 100% de su plantilla.`);
        return;
      }

      await invoke("save_scale_config_profile", {
        profile: {
          id: profileId,
          store_id: storeId,
          scope: "scale",
          target_id: scale.id,
          family: scale.family,
          machine_params_json: JSON.stringify(localParams),
          network_params_json: JSON.stringify(localNetParams),
          banks_748_json: JSON.stringify(localBanks),
          overrides_json: JSON.stringify(Array.from(overrides)),
          updated_at: new Date().toISOString(),
        } satisfies ScaleConfigProfile,
      });
      setHasStoredProfile(true);
      onSaved?.();
      onStatus(
        `Perfil individual de ${scale.name} guardado (${overrides.size} ajuste(s) propio(s)).`,
      );
    } catch (err) {
      onStatus(`Error al guardar perfil individual: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeleteIndividualProfile = async () => {
    if (!scale || !hasStoredProfile) return;
    setIsBusy(true);
    try {
      await invoke("delete_scale_config_profile", {
        scope: "scale",
        targetId: scale.id,
        family: scale.family,
      });
      setHasStoredProfile(false);
      setOverrides(new Set());
      setLocalParams(inheritedParams);
      setLocalNetParams(inheritedNetParams);
      setLocalBanks(inheritedBanks);
      onSaved?.();
      onStatus(`Perfil individual eliminado. ${scale.name} vuelve a heredar de su plantilla.`);
    } catch (err) {
      onStatus(`Error al eliminar perfil individual: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSendToScale = async () => {
    if (!scale) return;
    setIsBusy(true);
    try {
      if (isXti) {
        if (Object.keys(xtiMach).length > 0) {
          const updatedM = await invoke<XtiMachineParamsDto>("xti_write_machine_params", {
            host: scale.ip_address,
            port: scale.data_port,
            machineId: xtiMach.MID ?? null,
            patch: xtiMach,
          });
          setXtiMach(updatedM.fields);
        }
        if (Object.keys(xtiSys).length > 0) {
          const updatedS = await invoke<XtiNetworkParamsDto>("xti_write_network_params", {
            host: scale.ip_address,
            port: scale.data_port,
            patch: xtiSys,
          });
          setXtiSys(updatedS.fields);
        }
        if (Object.keys(xtiLpc).length > 0) {
          const pid = Number(xtiLpc.PID || "1") || 1;
          const updatedL = await invoke<XtiLocalPrinterConfigDto>("xti_write_local_printer", {
            host: scale.ip_address,
            port: scale.data_port,
            printerId: pid,
            patch: xtiLpc,
          });
          setXtiLpc(updatedL.fields);
        }
        await handleSaveProfile();
        onStatus(`Configuración XTi enviada correctamente a ${scale.name} (${scale.ip_address}).`);
        return;
      }

      const raw =
        liveRawParams ??
        (
          await invoke<MachineParametersWireDto>("xs_read_machine_params", {
            host: scale.ip_address,
            port: scale.data_port,
          })
        ).raw;

      await invoke("xs_write_machine_params", {
        host: scale.ip_address,
        port: scale.data_port,
        params: { ...localParams, raw },
      });

      const rawNet =
        liveRawNetwork ??
        (await invoke<NetworkParametersWireDto>("xs_read_network_params", {
          host: scale.ip_address,
          port: scale.data_port,
        }));

      await invoke("xs_write_network_params", {
        host: scale.ip_address,
        port: scale.data_port,
        params: {
          ...localNetParams,
          raw_network: rawNet.raw_network,
          raw_audit: rawNet.raw_audit,
        },
      });

      if (tab === "banks" || overrides.has("banks_748")) {
        await invoke("xs_service_write_settings", {
          host: scale.ip_address,
          port: scale.service_port,
          settings: localBanks,
        });
      }
      await handleSaveProfile();
      onStatus(`Configuración enviada correctamente a ${scale.name} (${scale.ip_address}).`);
    } catch (err) {
      onStatus(`Error al enviar configuración a ${scale.name}: ${String(err)}`);
    } finally {
      setIsBusy(false);
    }
  };

  const activeBlockOverrideCount =
    tab === "machine"
      ? overrideCounts.machine
      : tab === "network"
        ? overrideCounts.network
        : overrideCounts.banks;

  return (
    <Dialog
      open={open && scale !== null}
      onClose={onClose}
      title={scale ? `Configuración Individual — ${scale.name}` : "Configuración Individual"}
      description={
        scale
          ? `${scale.ip_address} · S/N ${scale.serial_number ?? "—"} · Hereda de Global → Sucursal → Departamento salvo ajustes propios.`
          : ""
      }
      size="lg"
      closeLabel="Cerrar"
      footer={
        <>
          {hasStoredProfile && (
            <Button
              size="sm"
              variant="ghost"
              className="mr-auto text-destructive hover:text-destructive"
              disabled={isBusy}
              onClick={() => void handleDeleteIndividualProfile()}
            >
              <Trash2 className="h-3.5 w-3.5" /> Quitar ajustes individuales
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={isBusy}
            onClick={() => void handleReadLive()}
          >
            <Download className="h-3.5 w-3.5" /> Leer de báscula
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={isBusy}
            onClick={() => void handleSaveProfile()}
          >
            <Save className="h-3.5 w-3.5" /> Guardar perfil
          </Button>
          <Button size="sm" disabled={isBusy} onClick={() => void handleSendToScale()}>
            {isBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            Guardar y Enviar a Báscula
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Inheritance context bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="default" className="gap-1">
              <Building2 className="h-3 w-3" />
              {scaleBranch ? `[${scaleBranch.code}] ${scaleBranch.name}` : "Sin sucursal"}
            </Badge>
            <Badge variant="default" className="gap-1">
              <Layers className="h-3 w-3" />
              {scaleDepartment
                ? `DID ${scaleDepartment.did} — ${scaleDepartment.name}`
                : "Sin departamento"}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant={
                overrideCounts.machine > 0
                  ? "warning"
                  : configSourceBadgeVariant(inheritedSources.machine.source)
              }
              title={`CMD 24 heredado de: ${inheritedSources.machine.detail}`}
            >
              24:{" "}
              {overrideCounts.machine > 0
                ? `Individual (${overrideCounts.machine})`
                : inheritedSources.machine.label}
            </Badge>
            <Badge
              variant={
                overrideCounts.network > 0
                  ? "warning"
                  : configSourceBadgeVariant(inheritedSources.network.source)
              }
              title={`Red CMD 86 heredado de: ${inheritedSources.network.detail}`}
            >
              86:{" "}
              {overrideCounts.network > 0
                ? `Individual (${overrideCounts.network})`
                : inheritedSources.network.label}
            </Badge>
            <Badge
              variant={
                overrideCounts.banks > 0
                  ? "warning"
                  : configSourceBadgeVariant(inheritedSources.banks.source)
              }
              title={`Bancos #748 heredado de: ${inheritedSources.banks.detail}`}
            >
              #748: {overrideCounts.banks > 0 ? "Individual" : inheritedSources.banks.label}
            </Badge>
          </div>
        </div>

        {isXti ? (
          <XtiConfigEditor
            machFields={xtiMach}
            sysFields={xtiSys}
            lpcFields={xtiLpc}
            onChangeMach={(k, v) => {
              setXtiMach((prev) => ({ ...prev, [k]: v }));
              setOverrides((prev) => new Set(prev).add(`mach:${k}`));
            }}
            onChangeSys={(k, v) => {
              setXtiSys((prev) => ({ ...prev, [k]: v }));
              setOverrides((prev) => new Set(prev).add(`sys:${k}`));
            }}
            onChangeLpc={(k, v) => {
              setXtiLpc((prev) => ({ ...prev, [k]: v }));
              setOverrides((prev) => new Set(prev).add(`lpc:${k}`));
            }}
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant={tab === "machine" ? "default" : "outline"}
                  onClick={() => setTab("machine")}
                >
                  Parámetros (CMD 24)
                </Button>
                <Button
                  size="sm"
                  variant={tab === "network" ? "default" : "outline"}
                  onClick={() => setTab("network")}
                >
                  Parámetros de Red (CMD 86)
                </Button>
                <Button
                  size="sm"
                  variant={tab === "banks" ? "default" : "outline"}
                  onClick={() => setTab("banks")}
                >
                  Bancos #748 (MxBusiness)
                </Button>
              </div>
              {activeBlockOverrideCount > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={resetCurrentTabToInherited}
                  title="Restablecer este bloque para volver a heredar de su plantilla"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Heredar este bloque
                </Button>
              )}
            </div>

            {tab === "machine" ? (
              <ScaleMachineDefaultsEditor
                value={localParams}
                baseline={inheritedParams}
                overrides={overrides}
                onChange={(key, val) => setParam(key, val)}
                onResetOverride={(key) => resetParamToInherited(key)}
                compact
              />
            ) : tab === "network" ? (
              <ScaleNetworkDefaultsEditor
                value={localNetParams}
                baseline={inheritedNetParams}
                overrides={overrides}
                overridePrefix="net:"
                onChange={(key, val) => setNetParam(key, val)}
                onResetOverride={(key) => resetNetParamToInherited(key)}
                compact
              />
            ) : (
              <ScaleBanksEditor
                value={localBanks}
                baseline={inheritedBanks}
                onChange={(next) => {
                  setLocalBanks(next);
                  setOverrides((prev) => new Set(prev).add("banks_748"));
                }}
              />
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
