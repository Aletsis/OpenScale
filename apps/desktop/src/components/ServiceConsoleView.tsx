import {
  type MachineParametersWireDto,
  type NetworkParametersWireDto,
  type Scale,
  type ScaleSettings748,
  decode1BppBitmapToRgba,
  normalizeMachineDefaults,
  normalizeNetworkDefaults,
} from "@openscale/client";
import { Badge, Button } from "@openscale/ui";
import { invoke } from "@tauri-apps/api/core";
import { Monitor, Power, Printer, RefreshCw, Scale as ScaleIcon, Wrench } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ScaleBanksEditor } from "./ScaleBanksEditor.js";
import { ScaleMachineDefaultsEditor } from "./ScaleMachineDefaultsEditor.js";
import { ScaleNetworkDefaultsEditor } from "./ScaleNetworkDefaultsEditor.js";

interface ServiceWeightReading {
  raw: string;
  weight_display: string;
  status: string;
}

interface LcdFrameDto {
  width: number;
  height: number;
  bitmap: number[];
  captured_at: string;
}

type MachineParametersDto = MachineParametersWireDto;
type NetworkParametersDto = NetworkParametersWireDto;

interface ServiceConsoleViewProps {
  scales: Scale[];
  onStatus: (msg: string) => void;
}

export function ServiceConsoleView({ scales, onStatus }: ServiceConsoleViewProps) {
  const { t } = useTranslation();
  const xsScales = scales.filter((s) => s.family === "avery_berkel_xs");
  const [host, setHost] = useState<string>(xsScales[0]?.ip_address ?? "192.168.9.113");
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
        const reading = await invoke<ServiceWeightReading>("xs_service_read_weight", {
          host,
          port: null,
        });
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
  }, [liveWeight, host]);

  useEffect(() => {
    if (!liveLcd) {
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const frame = await invoke<LcdFrameDto>("xs_service_read_lcd", {
          host,
          port: null,
        });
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
  }, [liveLcd, host]);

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
          {xsScales.map((s) => (
            <option key={s.id} value={s.ip_address}>
              {s.name} ({s.ip_address})
            </option>
          ))}
          {!xsScales.some((s) => s.ip_address === host) && <option value={host}>{host}</option>}
        </select>
        <input
          type="text"
          value={host}
          onChange={(ev) => setHost(ev.target.value)}
          placeholder={t("service.hostPlaceholder")}
          className="w-44 rounded-md border border-border bg-background px-2 py-1 text-sm"
        />
        <Badge variant="default">{t("service.portsBadge")}</Badge>
      </div>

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
                    const reading = await invoke<ServiceWeightReading>("xs_service_read_weight", {
                      host,
                      port: null,
                    });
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
                  const res = await invoke<string>("xs_service_balance", { host, port: null });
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
                  const res = await invoke<string>("xs_service_action", {
                    host,
                    port: null,
                    action: "print_test",
                  });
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
                  await invoke("xs_service_action", { host, port: null, action: "cash_drawer" });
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
                  await invoke("xs_service_action", { host, port: null, action: "reboot" });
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
                    const frame = await invoke<LcdFrameDto>("xs_service_read_lcd", {
                      host,
                      port: null,
                    });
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
                  const res = await invoke<string>("xs_service_send_key", {
                    host,
                    port: null,
                    scanCode: code,
                    keyState,
                  });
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
                  const cfg = await invoke<ScaleSettings748>("xs_service_read_settings", {
                    host,
                    port: null,
                  });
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
                    await invoke("xs_service_write_settings", {
                      host,
                      port: null,
                      settings: settings748,
                    });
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
                  const params = await invoke<MachineParametersDto>("xs_read_machine_params", {
                    host,
                    port: null,
                  });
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
                    await invoke("xs_write_machine_params", {
                      host,
                      port: null,
                      params: machineParams,
                    });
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
                  const params = await invoke<NetworkParametersDto>("xs_read_network_params", {
                    host,
                    port: null,
                  });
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
                    await invoke("xs_write_network_params", {
                      host,
                      port: null,
                      params: networkParams,
                    });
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
                    const lines = await invoke<string[]>("xs_service_read_diag_log", {
                      host,
                      port: null,
                      logType: kind,
                    });
                    setDiagLog(lines);
                    onStatus(t("service.messages.diagLogsLoaded", { count: lines.length, kind }));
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
    </div>
  );
}
