import {
  type LcdFrameDto,
  type MachineParametersWireDto,
  type NetworkParametersWireDto,
  type Scale,
  type ScaleFamily,
  type ScaleSettings748,
  type ServiceWeightReading,
  type XtiAssetInfoDto,
  type XtiDiagnosticsDto,
  type XtiOperatorRoleDto,
  type XtiRebootType,
  decode1BppBitmapToRgba,
  normalizeMachineDefaults,
  normalizeNetworkDefaults,
} from "@openscale/client";
import { Badge, Button, useOpenScaleTransport } from "@openscale/ui";
import {
  Cpu,
  Download,
  Monitor,
  Power,
  Printer,
  RefreshCw,
  Scale as ScaleIcon,
  Send,
  Shield,
  Wrench,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ScaleBanksEditor } from "./ScaleBanksEditor.js";
import { ScaleMachineDefaultsEditor } from "./ScaleMachineDefaultsEditor.js";
import { ScaleNetworkDefaultsEditor } from "./ScaleNetworkDefaultsEditor.js";
import { XtiConfigEditor } from "./XtiConfigEditor.js";

type MachineParametersDto = MachineParametersWireDto;
type NetworkParametersDto = NetworkParametersWireDto;

interface ServiceConsoleViewProps {
  scales: Scale[];
  onStatus: (msg: string) => void;
}

export function ServiceConsoleView({ scales, onStatus }: ServiceConsoleViewProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();
  const [host, setHost] = useState<string>(scales[0]?.ip_address ?? "192.168.9.113");
  const matchedScale = scales.find((s) => s.ip_address === host) ?? null;
  const [manualFamily, setManualFamily] = useState<ScaleFamily>(
    scales[0]?.family ?? "avery_berkel_xs",
  );
  const activeFamily: ScaleFamily = matchedScale?.family ?? manualFamily;
  const isXti = activeFamily === "avery_berkel_xti";

  // XTi live state (TCP 3002)
  const [xtiAsset, setXtiAsset] = useState<XtiAssetInfoDto | null>(null);
  const [xtiDiag, setXtiDiag] = useState<XtiDiagnosticsDto | null>(null);
  const [xtiRoles, setXtiRoles] = useState<XtiOperatorRoleDto[]>([]);
  const [xtiMach, setXtiMach] = useState<Record<string, string>>({});
  const [xtiSys, setXtiSys] = useState<Record<string, string>>({});
  const [xtiLpc, setXtiLpc] = useState<Record<string, string>>({});
  const [xtiDirtyMach, setXtiDirtyMach] = useState<Record<string, string>>({});
  const [xtiDirtySys, setXtiDirtySys] = useState<Record<string, string>>({});
  const [xtiDirtyLpc, setXtiDirtyLpc] = useState<Record<string, string>>({});

  // XS live state (TCP 28822 + 3001)
  const [weight, setWeight] = useState<ServiceWeightReading | null>(null);
  const [settings748, setSettings748] = useState<ScaleSettings748 | null>(null);
  const [settings748Baseline, setSettings748Baseline] = useState<ScaleSettings748 | null>(null);
  const [machineParams, setMachineParams] = useState<MachineParametersDto | null>(null);
  const [networkParams, setNetworkParams] = useState<NetworkParametersDto | null>(null);
  const [diagLog, setDiagLog] = useState<string[]>([]);
  const [scanCode, setScanCode] = useState("1");
  const [keyMode, setKeyMode] = useState<"tap" | "down" | "up">("tap");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [lcdFrame, setLcdFrame] = useState<LcdFrameDto | null>(null);
  const [liveWeight, setLiveWeight] = useState(false);
  const [liveLcd, setLiveLcd] = useState(false);
  const [weightError, setWeightError] = useState<string | null>(null);
  const [lcdError, setLcdError] = useState<string | null>(null);

  useEffect(() => {
    if (!lcdFrame || !canvasRef.current) {
      return;
    }
    const canvas = canvasRef.current;
    canvas.width = lcdFrame.width;
    canvas.height = lcdFrame.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    const rgba = decode1BppBitmapToRgba(lcdFrame.bitmap, lcdFrame.width, lcdFrame.height);
    const img = new ImageData(new Uint8ClampedArray(rgba), lcdFrame.width, lcdFrame.height);
    ctx.putImageData(img, 0, 0);
  }, [lcdFrame]);

  useEffect(() => {
    if (!liveWeight) {
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        if (!transport.xsServiceReadWeight) {
          throw new Error("xsServiceReadWeight is not supported by this transport");
        }
        const reading = await transport.xsServiceReadWeight(host, null);
        if (!cancelled) {
          setWeight(reading);
          setWeightError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setWeightError(String(err));
          setLiveWeight(false);
        }
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 600);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [liveWeight, host, transport]);

  useEffect(() => {
    if (!liveLcd) {
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        if (!transport.xsServiceReadLcd) {
          throw new Error("xsServiceReadLcd is not supported by this transport");
        }
        const frame = await transport.xsServiceReadLcd(host, null);
        if (!cancelled) {
          setLcdFrame(frame);
          setLcdError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setLcdError(String(err));
          setLiveLcd(false);
        }
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [liveLcd, host, transport]);

  const runSafe = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      onStatus(t("service.messages.serviceError", { error: String(err) }));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card p-3">
        <Wrench className="h-4 w-4 text-primary" />
        <select
          aria-label={t("service.hostSelectAria")}
          value={host}
          onChange={(ev) => setHost(ev.target.value)}
          className="rounded-md border border-border bg-background px-2 py-1 text-sm"
        >
          {scales.map((s) => (
            <option key={s.id} value={s.ip_address}>
              [{s.family === "avery_berkel_xti" ? "XTi" : "XS"}] {s.name} ({s.ip_address})
            </option>
          ))}
          {!scales.some((s) => s.ip_address === host) && <option value={host}>{host}</option>}
        </select>
        <input
          type="text"
          value={host}
          onChange={(ev) => setHost(ev.target.value)}
          placeholder={t("service.hostPlaceholder")}
          className="w-44 rounded-md border border-border bg-background px-2 py-1 text-sm"
        />
        {!matchedScale && (
          <select
            aria-label="Familia de báscula"
            value={manualFamily}
            onChange={(ev) => setManualFamily(ev.target.value as ScaleFamily)}
            className="rounded-md border border-border bg-background px-2 py-1 text-xs"
          >
            <option value="avery_berkel_xs">XS / M-Series</option>
            <option value="avery_berkel_xti">XTi / XTRA</option>
          </select>
        )}
        <Badge variant="default">
          {isXti ? "XTi · XtraDataPort TCP 3002" : t("service.portsBadge")}
        </Badge>
      </div>

      {isXti ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-3 rounded-md border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <Cpu className="h-4 w-4" /> Inventario y Diagnóstico (XTi TCP 3002)
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void runSafe(async () => {
                        if (!transport.xtiReadAssetInfo) {
                          throw new Error("xtiReadAssetInfo is not supported by this transport");
                        }
                        const info = await transport.xtiReadAssetInfo(
                          host,
                          matchedScale?.data_port ?? null,
                        );
                        setXtiAsset(info);
                        onStatus(
                          `ASSET leído desde ${host} (${Object.keys(info.fields).length} campos)`,
                        );
                      })
                    }
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Asset
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void runSafe(async () => {
                        if (!transport.xtiReadDiagnostics) {
                          throw new Error("xtiReadDiagnostics is not supported by this transport");
                        }
                        const diag = await transport.xtiReadDiagnostics(
                          host,
                          matchedScale?.data_port ?? null,
                        );
                        setXtiDiag(diag);
                        onStatus(`DIAG leído desde ${host}`);
                      })
                    }
                  >
                    Diagnóstico
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void runSafe(async () => {
                        if (!transport.xtiListOperatorRoles) {
                          throw new Error(
                            "xtiListOperatorRoles is not supported by this transport",
                          );
                        }
                        const roles = await transport.xtiListOperatorRoles(
                          host,
                          matchedScale?.data_port ?? null,
                        );
                        setXtiRoles(roles);
                        onStatus(`${roles.length} roles de operador leídos desde ${host}`);
                      })
                    }
                  >
                    <Shield className="h-3.5 w-3.5" /> Roles (ORL)
                  </Button>
                </div>
              </div>

              {xtiAsset && (
                <div className="max-h-44 overflow-y-auto rounded bg-muted p-2.5 font-mono text-[11px]">
                  {Object.keys(xtiAsset.fields).length > 0 ? (
                    Object.entries(xtiAsset.fields).map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2">
                        <span className="text-muted-foreground">{k}:</span>
                        <span>{v}</span>
                      </div>
                    ))
                  ) : (
                    <pre className="whitespace-pre-wrap">{xtiAsset.raw_xml}</pre>
                  )}
                </div>
              )}

              {xtiDiag && (
                <div className="rounded bg-muted p-2.5 font-mono text-[11px]">
                  {Object.entries(xtiDiag.fields).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2">
                      <span className="text-muted-foreground">{k}:</span>
                      <span>{v}</span>
                    </div>
                  ))}
                </div>
              )}

              {xtiRoles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {xtiRoles.map((r) => (
                    <Badge key={r.role_id} variant="default">
                      ORID {r.role_id}: {r.description}
                    </Badge>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3 rounded-md border border-border bg-card p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Power className="h-4 w-4 text-destructive" /> Control Remoto XTi (`REB:WRITE`)
              </h3>
              <p className="text-xs text-muted-foreground">
                Las básculas XTi no utilizan el puerto de servicio XS (`28822`). Todo el
                mantenimiento, reinicio y lectura de parámetros opera sobre `XtraDataPort` TCP
                `3002`.
              </p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["warm", "Reinicio en caliente (Warm)"],
                    ["cold", "Reinicio completo (Cold)"],
                  ] as Array<[XtiRebootType, string]>
                ).map(([rt, label]) => (
                  <Button
                    key={rt}
                    size="sm"
                    variant={rt === "cold" ? "destructive" : "outline"}
                    onClick={() =>
                      void runSafe(async () => {
                        await transport.xtiRebootScale?.(host, rt, matchedScale?.data_port ?? null);
                        onStatus(`Comando REB (${rt}) enviado a ${host}`);
                      })
                    }
                  >
                    <Power className="h-3.5 w-3.5" /> {label}
                  </Button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-3 rounded-md border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                Configuración en vivo XTi (`MACH` / `SYS` / `LPC`)
              </h3>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void runSafe(async () => {
                      const port = matchedScale?.data_port ?? null;
                      if (
                        !transport.xtiReadMachineParams ||
                        !transport.xtiReadNetworkParams ||
                        !transport.xtiListLocalPrinters
                      ) {
                        throw new Error("XTi config read is not supported by this transport");
                      }
                      const [m, s, lpcList] = await Promise.all([
                        transport.xtiReadMachineParams(host, port, null),
                        transport.xtiReadNetworkParams(host, port),
                        transport.xtiListLocalPrinters(host, port),
                      ]);
                      setXtiMach(m.fields);
                      setXtiSys(s.fields);
                      setXtiLpc(lpcList[0]?.fields ?? {});
                      setXtiDirtyMach({});
                      setXtiDirtySys({});
                      setXtiDirtyLpc({});
                      onStatus(
                        `Configuración XTi leída desde ${host} (MACH=${Object.keys(m.fields).length}, SYS=${Object.keys(s.fields).length})`,
                      );
                    })
                  }
                >
                  <Download className="h-3.5 w-3.5" /> Leer desde báscula
                </Button>
                <Button
                  size="sm"
                  disabled={
                    Object.keys(xtiDirtyMach).length === 0 &&
                    Object.keys(xtiDirtySys).length === 0 &&
                    Object.keys(xtiDirtyLpc).length === 0
                  }
                  onClick={() =>
                    void runSafe(async () => {
                      const port = matchedScale?.data_port ?? null;
                      if (Object.keys(xtiDirtyMach).length > 0 && transport.xtiWriteMachineParams) {
                        const updated = await transport.xtiWriteMachineParams(
                          host,
                          xtiDirtyMach,
                          port,
                          xtiMach.MID ?? null,
                        );
                        setXtiMach(updated.fields);
                        setXtiDirtyMach({});
                      }
                      if (Object.keys(xtiDirtySys).length > 0 && transport.xtiWriteNetworkParams) {
                        const updated = await transport.xtiWriteNetworkParams(
                          host,
                          xtiDirtySys,
                          port,
                        );
                        setXtiSys(updated.fields);
                        setXtiDirtySys({});
                      }
                      if (Object.keys(xtiDirtyLpc).length > 0 && transport.xtiWriteLocalPrinter) {
                        const pid = Number(xtiLpc.PID || "1") || 1;
                        const updated = await transport.xtiWriteLocalPrinter(
                          host,
                          pid,
                          xtiDirtyLpc,
                          port,
                        );
                        setXtiLpc(updated.fields);
                        setXtiDirtyLpc({});
                      }
                      onStatus(`Cambios aplicados en XTi ${host}`);
                    })
                  }
                >
                  <Send className="h-3.5 w-3.5" /> Aplicar cambios en XTi
                </Button>
              </div>
            </div>
            <XtiConfigEditor
              machFields={xtiMach}
              sysFields={xtiSys}
              lpcFields={xtiLpc}
              onChangeMach={(k, v) => {
                setXtiMach((prev) => ({ ...prev, [k]: v }));
                setXtiDirtyMach((prev) => ({ ...prev, [k]: v }));
              }}
              onChangeSys={(k, v) => {
                setXtiSys((prev) => ({ ...prev, [k]: v }));
                setXtiDirtySys((prev) => ({ ...prev, [k]: v }));
              }}
              onChangeLpc={(k, v) => {
                setXtiLpc((prev) => ({ ...prev, [k]: v }));
                setXtiDirtyLpc((prev) => ({ ...prev, [k]: v }));
              }}
            />
          </div>
        </div>
      ) : (
        <>
          {/* Live Weight + Hardware Actions */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-3 rounded-md border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <ScaleIcon className="h-4 w-4" /> {t("service.weight.title")}
                </h3>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    variant={liveWeight ? "destructive" : "default"}
                    onClick={() => setLiveWeight((v) => !v)}
                  >
                    {liveWeight ? t("service.weight.stopLive") : t("service.weight.startLive")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void runSafe(async () => {
                        if (!transport.xsServiceReadWeight) {
                          throw new Error("xsServiceReadWeight is not supported by this transport");
                        }
                        const reading = await transport.xsServiceReadWeight(host, null);
                        setWeight(reading);
                        setWeightError(null);
                      })
                    }
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> {t("service.weight.read")}
                  </Button>
                </div>
              </div>
              {weightError && <p className="text-xs text-destructive">{weightError}</p>}
              <div className="rounded bg-muted p-3 font-mono text-2xl font-bold">
                {weight ? `${weight.weight_display} kg` : "— . — — —"}
                {weight?.status && (
                  <span className="ml-3 text-xs font-normal text-muted-foreground">
                    ({weight.status})
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void runSafe(async () => {
                      const res = (await transport.xsServiceBalance?.(host, null)) ?? "";
                      onStatus(t("service.messages.balanceResult", { result: res }));
                    })
                  }
                >
                  {t("service.weight.balanceZero")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void runSafe(async () => {
                      const res =
                        (await transport.xsServiceAction?.(host, "print_test", null)) ?? "";
                      onStatus(
                        res
                          ? t("service.messages.testPrintSentWithResult", { result: res })
                          : t("service.messages.testPrintSent"),
                      );
                    })
                  }
                >
                  <Printer className="h-3.5 w-3.5" /> {t("service.weight.testPrint")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void runSafe(async () => {
                      await transport.xsServiceAction?.(host, "cash_drawer", null);
                      onStatus(t("service.messages.cashDrawerSent"));
                    })
                  }
                >
                  {t("service.weight.cashDrawer")}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() =>
                    void runSafe(async () => {
                      await transport.xsServiceAction?.(host, "reboot", null);
                      onStatus(t("service.messages.rebootSent"));
                    })
                  }
                >
                  <Power className="h-3.5 w-3.5" /> {t("service.weight.reboot")}
                </Button>
              </div>
            </div>

            {/* Live LCD Mirror + Remote Keypad */}
            <div className="space-y-3 rounded-md border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <Monitor className="h-4 w-4" /> {t("service.lcd.title")}
                </h3>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    variant={liveLcd ? "destructive" : "default"}
                    onClick={() => setLiveLcd((v) => !v)}
                  >
                    {liveLcd ? t("service.lcd.stopMirror") : t("service.lcd.liveMirror")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void runSafe(async () => {
                        if (!transport.xsServiceReadLcd) {
                          throw new Error("xsServiceReadLcd is not supported by this transport");
                        }
                        const frame = await transport.xsServiceReadLcd(host, null);
                        setLcdFrame(frame);
                        setLcdError(null);
                      })
                    }
                  >
                    {t("service.lcd.capture")}
                  </Button>
                </div>
              </div>
              {lcdError && <p className="text-xs text-destructive">{lcdError}</p>}
              <canvas
                ref={canvasRef}
                width={320}
                height={128}
                className="w-full max-w-[320px] rounded border border-border bg-lime-100"
              />
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <input
                  type="number"
                  min={0}
                  max={255}
                  value={scanCode}
                  onChange={(ev) => setScanCode(ev.target.value)}
                  className="w-24 rounded-md border border-border bg-background px-2 py-1"
                  placeholder={t("service.lcd.scanCodePlaceholder")}
                />
                <select
                  aria-label={t("service.lcd.keyModeAria")}
                  value={keyMode}
                  onChange={(ev) => setKeyMode(ev.target.value as "tap" | "down" | "up")}
                  className="rounded-md border border-border bg-background px-2 py-1 text-sm"
                >
                  <option value="tap">{t("service.lcd.modeTap")}</option>
                  <option value="down">{t("service.lcd.modeDown")}</option>
                  <option value="up">{t("service.lcd.modeUp")}</option>
                </select>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void runSafe(async () => {
                      const code = Number.parseInt(scanCode, 10);
                      if (Number.isNaN(code) || code < 0 || code > 255) {
                        onStatus(t("service.messages.invalidScanCode"));
                        return;
                      }
                      const keyState = keyMode === "tap" ? null : keyMode === "down" ? 1 : 0;
                      const res =
                        (await transport.xsServiceSendKey?.(host, code, keyState, null)) ?? "";
                      onStatus(
                        res
                          ? t("service.messages.keystrokeSentWithResult", {
                              code,
                              mode: keyMode,
                              result: res,
                            })
                          : t("service.messages.keystrokeSent", { code, mode: keyMode }),
                      );
                    })
                  }
                >
                  {t("service.lcd.sendKeystroke")}
                </Button>
              </div>
            </div>
          </div>

          {/* #748 Scale Settings */}
          <div className="space-y-3 rounded-md border border-border bg-card p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t("service.banks748.title")}</h3>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void runSafe(async () => {
                      if (!transport.xsServiceReadSettings) {
                        throw new Error("xsServiceReadSettings is not supported by this transport");
                      }
                      const cfg = await transport.xsServiceReadSettings(host, null);
                      setSettings748(cfg);
                      setSettings748Baseline(cfg);
                      onStatus(t("service.messages.banks748Loaded"));
                    })
                  }
                >
                  {t("service.banks748.read")}
                </Button>
                {settings748 && (
                  <Button
                    size="sm"
                    onClick={() =>
                      void runSafe(async () => {
                        await transport.xsServiceWriteSettings?.(host, settings748, null);
                        setSettings748Baseline(settings748);
                        onStatus(t("service.messages.banks748Saved"));
                      })
                    }
                  >
                    {t("service.banks748.write")}
                  </Button>
                )}
              </div>
            </div>
            {settings748 && (
              <ScaleBanksEditor
                value={settings748}
                baseline={settings748Baseline}
                onChange={setSettings748}
              />
            )}
          </div>

          {/* MACHINE_PARAMETERS (80 B safe editor) */}
          <div className="space-y-3 rounded-md border border-border bg-card p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t("service.machineParams.title")}</h3>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void runSafe(async () => {
                      if (!transport.xsReadMachineParams) {
                        throw new Error("xsReadMachineParams is not supported by this transport");
                      }
                      const params = await transport.xsReadMachineParams(host, null);
                      setMachineParams({
                        ...normalizeMachineDefaults(params),
                        raw: params.raw,
                        trace_code: params.trace_code,
                      });
                      onStatus(t("service.messages.machineParamsLoaded"));
                    })
                  }
                >
                  {t("service.machineParams.read")}
                </Button>
                {machineParams && (
                  <Button
                    size="sm"
                    onClick={() =>
                      void runSafe(async () => {
                        await transport.xsWriteMachineParams?.(host, machineParams, null);
                        onStatus(t("service.messages.machineParamsSaved"));
                      })
                    }
                  >
                    {t("service.machineParams.write")}
                  </Button>
                )}
              </div>
            </div>
            {machineParams && (
              <ScaleMachineDefaultsEditor
                value={machineParams}
                onChange={(key, nextVal) =>
                  setMachineParams((prev) => (prev ? { ...prev, [key]: nextVal } : prev))
                }
              />
            )}
          </div>

          {/* NETWORK_PARAMETERS (CMD 86 + 71 + 126) */}
          <div className="space-y-3 rounded-md border border-border bg-card p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t("service.networkParams.title")}</h3>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void runSafe(async () => {
                      if (!transport.xsReadNetworkParams) {
                        throw new Error("xsReadNetworkParams is not supported by this transport");
                      }
                      const params = await transport.xsReadNetworkParams(host, null);
                      setNetworkParams({
                        ...normalizeNetworkDefaults(params),
                        raw_network: params.raw_network,
                        raw_audit: params.raw_audit,
                      });
                      onStatus(t("service.messages.networkParamsLoaded"));
                    })
                  }
                >
                  {t("service.networkParams.read")}
                </Button>
                {networkParams && (
                  <Button
                    size="sm"
                    onClick={() =>
                      void runSafe(async () => {
                        await transport.xsWriteNetworkParams?.(host, networkParams, null);
                        onStatus(t("service.messages.networkParamsSaved"));
                      })
                    }
                  >
                    {t("service.networkParams.write")}
                  </Button>
                )}
              </div>
            </div>
            {networkParams && (
              <ScaleNetworkDefaultsEditor
                value={networkParams}
                onChange={(key, nextVal) =>
                  setNetworkParams((prev) => (prev ? { ...prev, [key]: nextVal } : prev))
                }
              />
            )}
          </div>

          {/* Diagnostic Logs */}
          <div className="space-y-2 rounded-md border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{t("service.diagLogs.title")}</h3>
              <div className="flex gap-1.5">
                {(["SYSTEM", "COMMS", "KEYBOARD"] as const).map((kind) => (
                  <Button
                    key={kind}
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      void runSafe(async () => {
                        const lines =
                          (await transport.xsServiceReadDiagLog?.(host, kind, null)) ?? [];
                        setDiagLog(lines);
                        onStatus(
                          t("service.messages.diagLogsLoaded", { count: lines.length, kind }),
                        );
                      })
                    }
                  >
                    {kind}
                  </Button>
                ))}
              </div>
            </div>
            {diagLog.length > 0 && (
              <pre className="max-h-48 overflow-auto rounded bg-muted p-3 text-xs lg:max-h-[35vh]">
                {diagLog.join("\n")}
              </pre>
            )}
          </div>
        </>
      )}
    </div>
  );
}
