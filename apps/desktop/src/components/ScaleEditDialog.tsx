import type { Branch, Department, Scale } from "@openscale/client";
import { Button, Dialog } from "@openscale/ui";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

interface ScaleEditDialogProps {
  open: boolean;
  scale: Scale | null;
  branches: Branch[];
  departments: Department[];
  onClose: () => void;
  onSave: (updated: Scale) => Promise<void>;
}

const INPUT_CLASS =
  "w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground transition-colors placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

export function ScaleEditDialog({
  open,
  scale,
  branches,
  departments,
  onClose,
  onSave,
}: ScaleEditDialogProps) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [branchId, setBranchId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [ipAddress, setIpAddress] = useState("");
  const [dataPort, setDataPort] = useState("3001");
  const [servicePort, setServicePort] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!scale) {
      return;
    }
    setName(scale.name);
    setBranchId(scale.branch_id ?? branches[0]?.id ?? "");
    setDepartmentId(scale.department_id ?? "");
    setIpAddress(scale.ip_address);
    setDataPort(String(scale.data_port));
    setServicePort(scale.service_port ? String(scale.service_port) : "");
  }, [scale, branches]);

  const selectedDept = departments.find((d) => d.id === departmentId) ?? null;
  const isDepartmentCompatible = (did: number) => {
    if (!scale) {
      return true;
    }
    return scale.family === "avery_berkel_xs" ? did >= 0 && did <= 99 : did >= 1 && did <= 999_999;
  };
  const selectedDeptIncompatible =
    selectedDept !== null && !isDepartmentCompatible(selectedDept.did);

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!scale || !name.trim() || !ipAddress.trim() || selectedDeptIncompatible) {
      return;
    }
    setIsSaving(true);
    try {
      const parsedDataPort = Number.parseInt(dataPort, 10) || scale.data_port;
      const parsedServicePort = servicePort.trim()
        ? Number.parseInt(servicePort, 10) || null
        : null;
      await onSave({
        ...scale,
        name: name.trim(),
        branch_id: branchId || null,
        department_id: departmentId || null,
        ip_address: ipAddress.trim(),
        data_port: parsedDataPort,
        service_port: parsedServicePort,
        meta: {
          ...scale.meta,
          sync_version: scale.meta.sync_version + 1,
          updated_at: new Date().toISOString(),
        },
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog
      open={open && scale !== null}
      onClose={onClose}
      title={
        scale
          ? t("scales.editDialog.titleWithName", { name: scale.name })
          : t("scales.editDialog.title")
      }
      description={t("scales.editDialog.description")}
      size="md"
      closeLabel={t("common.close")}
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose} disabled={isSaving}>
            {t("common.cancel")}
          </Button>
          <Button
            size="sm"
            type="submit"
            form="edit-scale-form"
            disabled={isSaving || selectedDeptIncompatible}
          >
            {t("scales.editDialog.saveChanges")}
          </Button>
        </>
      }
    >
      <form
        id="edit-scale-form"
        onSubmit={(ev) => void handleSubmit(ev)}
        className="grid grid-cols-1 gap-3.5 text-sm sm:grid-cols-2"
      >
        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs font-medium text-muted-foreground">
            {t("scales.editDialog.name")}
          </span>
          <input
            type="text"
            required
            value={name}
            onChange={(ev) => setName(ev.target.value)}
            className={INPUT_CLASS}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">
            {t("scales.editDialog.branch")}
          </span>
          <select
            value={branchId}
            onChange={(ev) => setBranchId(ev.target.value)}
            className={INPUT_CLASS}
          >
            <option value="">{t("scales.editDialog.noBranch")}</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                [{b.code}] {b.name}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">
            {t("scales.editDialog.department")}
          </span>
          <select
            value={departmentId}
            onChange={(ev) => setDepartmentId(ev.target.value)}
            className={INPUT_CLASS}
          >
            <option value="">{t("scales.editDialog.noDepartment")}</option>
            {departments.map((d) => {
              const compatible = isDepartmentCompatible(d.did);
              return (
                <option key={d.id} value={d.id} disabled={!compatible}>
                  DID {d.did} — {d.name}
                  {!compatible ? ` (${t("scales.editDialog.departmentIncompatible")})` : ""}
                </option>
              );
            })}
          </select>
          {selectedDeptIncompatible && (
            <span className="text-xs text-destructive">
              {t("scales.editDialog.departmentIncompatibleWarning")}
            </span>
          )}
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">
            {t("scales.editDialog.ipAddress")}
          </span>
          <input
            type="text"
            required
            value={ipAddress}
            onChange={(ev) => setIpAddress(ev.target.value)}
            className={INPUT_CLASS}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">
            {t("scales.editDialog.dataPort")}
          </span>
          <input
            type="number"
            required
            min={1}
            max={65535}
            value={dataPort}
            onChange={(ev) => setDataPort(ev.target.value)}
            className={INPUT_CLASS}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">
            {t("scales.editDialog.servicePort")}
          </span>
          <input
            type="number"
            min={1}
            max={65535}
            value={servicePort}
            onChange={(ev) => setServicePort(ev.target.value)}
            placeholder="28822"
            className={INPUT_CLASS}
          />
        </label>

        <div className="flex flex-col justify-center gap-0.5 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
          <span className="text-muted-foreground">
            {t("scales.editDialog.serial")}{" "}
            <strong className="font-mono text-foreground">{scale?.serial_number ?? "—"}</strong>
          </span>
          <span className="text-muted-foreground">
            {t("scales.editDialog.mac")}{" "}
            <strong className="font-mono text-foreground">{scale?.mac_address ?? "—"}</strong>
          </span>
        </div>
      </form>
    </Dialog>
  );
}
