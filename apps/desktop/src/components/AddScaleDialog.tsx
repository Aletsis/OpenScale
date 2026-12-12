import type { DiscoveredScale, Scale } from "@openscale/client";
import { Button, Dialog } from "@openscale/ui";
import { AlertTriangle, Loader2, Plus, Radar } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { INPUT_CLASS, isScaleRegistered } from "../app-helpers.js";

interface AddScaleDialogProps {
  open: boolean;
  existingScales: Scale[];
  isDiscovering: boolean;
  onClose: () => void;
  onProbe: (ipAddress: string, dataPort: number) => Promise<DiscoveredScale | null>;
  onAdd: (discovered: DiscoveredScale) => Promise<void>;
  onDiscover: () => void;
}

const IPV4_REGEX =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

function isValidIpAddress(value: string): boolean {
  if (IPV4_REGEX.test(value)) {
    return true;
  }
  // Allow IPv6 literals (contain ':' and only hex digits / colons / dots)
  return value.includes(":") && /^[0-9a-fA-F:.]+$/.test(value);
}

export function AddScaleDialog({
  open,
  existingScales,
  isDiscovering,
  onClose,
  onProbe,
  onAdd,
  onDiscover,
}: AddScaleDialogProps) {
  const { t } = useTranslation();
  const [ipAddress, setIpAddress] = useState("");
  const [dataPort, setDataPort] = useState("3001");
  const [isValidating, setIsValidating] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setIpAddress("");
      setDataPort("3001");
      setWarning(null);
      setIsValidating(false);
    }
  }, [open]);

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    const trimmedIp = ipAddress.trim();
    const parsedPort = Number.parseInt(dataPort.trim(), 10);

    if (!trimmedIp || !isValidIpAddress(trimmedIp)) {
      setWarning(t("scales.addDialog.invalidIp"));
      return;
    }

    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setWarning(t("scales.addDialog.invalidPort"));
      return;
    }

    const alreadyAtEndpoint = existingScales.some(
      (scale) => scale.ip_address.trim() === trimmedIp && scale.data_port === parsedPort,
    );
    if (alreadyAtEndpoint) {
      setWarning(t("scales.addDialog.alreadyRegistered", { ip: trimmedIp, port: parsedPort }));
      return;
    }

    setWarning(null);
    setIsValidating(true);
    try {
      const discovered = await onProbe(trimmedIp, parsedPort);
      if (!discovered) {
        setWarning(t("scales.addDialog.notFound", { ip: trimmedIp, port: parsedPort }));
        return;
      }

      if (isScaleRegistered(discovered, existingScales)) {
        setWarning(
          t("scales.addDialog.alreadyRegisteredIdentity", {
            ip: discovered.ip_address,
            port: discovered.data_port,
          }),
        );
        return;
      }

      await onAdd(discovered);
      onClose();
    } catch (err) {
      setWarning(String(err));
    } finally {
      setIsValidating(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={isValidating ? () => {} : onClose}
      title={t("scales.addDialog.title")}
      description={t("scales.addDialog.description")}
      size="md"
      closeLabel={t("common.close")}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button
            size="sm"
            variant="outline"
            type="button"
            onClick={onDiscover}
            disabled={isDiscovering || isValidating}
          >
            <Radar className={isDiscovering ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            {isDiscovering ? t("scales.discovering") : t("scales.discover")}
          </Button>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              type="button"
              onClick={onClose}
              disabled={isValidating}
            >
              {t("common.cancel")}
            </Button>
            <Button
              size="sm"
              type="submit"
              form="add-scale-form"
              disabled={isValidating || isDiscovering}
            >
              {isValidating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              {isValidating ? t("scales.addDialog.validating") : t("scales.addDialog.add")}
            </Button>
          </div>
        </div>
      }
    >
      <form
        id="add-scale-form"
        onSubmit={(ev) => void handleSubmit(ev)}
        className="space-y-4 text-sm"
      >
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="text-xs font-medium text-muted-foreground">
              {t("scales.addDialog.ipAddress")}
            </span>
            <input
              type="text"
              required
              value={ipAddress}
              onChange={(ev) => {
                setIpAddress(ev.target.value);
                if (warning) {
                  setWarning(null);
                }
              }}
              placeholder="192.168.1.100"
              disabled={isValidating}
              className={INPUT_CLASS}
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">
              {t("scales.addDialog.port")}
            </span>
            <input
              type="number"
              required
              min={1}
              max={65535}
              value={dataPort}
              onChange={(ev) => {
                setDataPort(ev.target.value);
                if (warning) {
                  setWarning(null);
                }
              }}
              placeholder="3001"
              disabled={isValidating}
              className={INPUT_CLASS}
            />
          </label>
        </div>

        <p className="text-xs text-muted-foreground">{t("scales.addDialog.portHint")}</p>

        {warning && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>{warning}</span>
          </div>
        )}
      </form>
    </Dialog>
  );
}
