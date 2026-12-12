import {
  type KeyboardDesignModel,
  type KeyboardPageModel,
  computeKeyRects,
  createKeyboardDesign,
  getKeyboardCapabilityProfile,
  getKeyboardOperation,
  getOverlayCanvasBounds,
} from "@openscale/client";
import { Badge, Button, Dialog } from "@openscale/ui";
import { AlertTriangle, Check, Keyboard, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

export const KTY_XS_STANDARD = 54;
export const KTY_XS_TK = 55;

export interface OperatorKeyAssignmentInfo {
  operator_id: number;
  name: string;
  payroll_number: string;
  key_keyboard_type: number | null;
  key_position: number | null;
}

export interface OperatorKeyPickerDialogProps {
  open: boolean;
  onClose: () => void;
  targetOperator: OperatorKeyAssignmentInfo | null;
  allOperators: OperatorKeyAssignmentInfo[];
  savedDesigns: KeyboardDesignModel[];
  onAssign: (
    operatorId: number,
    keyboardType: number,
    keyPosition: number,
    unassignOperatorIds: number[],
  ) => void;
  onUnassign: (operatorId: number) => void;
}

function getOperatorShortLabel(op: OperatorKeyAssignmentInfo): string {
  const name = op.name.trim();
  if (name) return name;
  const payroll = op.payroll_number.trim();
  if (payroll) return payroll;
  return `Op. ${op.operator_id}`;
}

function getDesignKeyboardType(design: KeyboardDesignModel): number {
  return design.keyboardType || getKeyboardCapabilityProfile(design.capabilityId).keyboardType;
}

export function OperatorKeyPickerDialog({
  open,
  onClose,
  targetOperator,
  allOperators,
  savedDesigns,
  onAssign,
  onUnassign,
}: OperatorKeyPickerDialogProps) {
  const { t, i18n } = useTranslation();
  const isEs = i18n.language.startsWith("es");

  const [keyboardType, setKeyboardType] = useState<number>(KTY_XS_STANDARD);
  const [selectedPosition, setSelectedPosition] = useState<number | null>(null);
  const [selectedDesignId, setSelectedDesignId] = useState<string>("");
  const [hoveredKeyId, setHoveredKeyId] = useState<number | null>(null);
  const [replaceConflict, setReplaceConflict] = useState<boolean>(true);

  const matchingDesigns = useMemo(
    () => savedDesigns.filter((d) => getDesignKeyboardType(d) === keyboardType),
    [savedDesigns, keyboardType],
  );

  useEffect(() => {
    if (!open || !targetOperator) return;
    const initialKty = targetOperator.key_keyboard_type === KTY_XS_TK ? KTY_XS_TK : KTY_XS_STANDARD;
    setKeyboardType(initialKty);
    setSelectedPosition(
      targetOperator.key_keyboard_type === initialKty ? targetOperator.key_position : null,
    );
    setHoveredKeyId(null);
    setReplaceConflict(true);

    const firstDesign = savedDesigns.find((d) => getDesignKeyboardType(d) === initialKty);
    setSelectedDesignId(firstDesign?.id ?? "");
  }, [open, targetOperator, savedDesigns]);

  const handleKeyboardTypeChange = (nextKty: number) => {
    setKeyboardType(nextKty);
    if (targetOperator && targetOperator.key_keyboard_type === nextKty) {
      setSelectedPosition(targetOperator.key_position);
    } else {
      setSelectedPosition(null);
    }
    setHoveredKeyId(null);
    const firstDesign = savedDesigns.find((d) => getDesignKeyboardType(d) === nextKty);
    setSelectedDesignId(firstDesign?.id ?? "");
  };

  const capabilityId = keyboardType === KTY_XS_TK ? "xs_9100_tk" : "xs_9100_58key";
  const maxKeyPos = keyboardType === KTY_XS_TK ? 104 : 58;

  const capability = useMemo(() => getKeyboardCapabilityProfile(capabilityId), [capabilityId]);

  const activeDesign = useMemo(
    () => matchingDesigns.find((d) => d.id === selectedDesignId) ?? null,
    [matchingDesigns, selectedDesignId],
  );

  const keyboardPage: KeyboardPageModel = useMemo(() => {
    if (activeDesign?.keyboards[0]) {
      return activeDesign.keyboards[0];
    }
    const base = createKeyboardDesign(capabilityId, capability.variantName, 1);
    return base.keyboards[0] as KeyboardPageModel;
  }, [activeDesign, capabilityId, capability.variantName]);

  const canvasBounds = useMemo(
    () => getOverlayCanvasBounds(keyboardPage, capability),
    [keyboardPage, capability],
  );

  const keyRects = useMemo(
    () => computeKeyRects(keyboardPage, capability),
    [keyboardPage, capability],
  );

  const keyMap = useMemo(
    () => new Map(keyboardPage.keys.map((k) => [k.id, k])),
    [keyboardPage.keys],
  );

  const operatorsByKeyPos = useMemo(() => {
    const map = new Map<number, OperatorKeyAssignmentInfo[]>();
    for (const op of allOperators) {
      if (op.key_keyboard_type === keyboardType && op.key_position !== null) {
        const list = map.get(op.key_position) ?? [];
        list.push(op);
        map.set(op.key_position, list);
      }
    }
    return map;
  }, [allOperators, keyboardType]);

  const assignedCountForType = useMemo(() => {
    let count = 0;
    for (const op of allOperators) {
      if (op.key_keyboard_type === keyboardType && op.key_position !== null) {
        count += 1;
      }
    }
    return count;
  }, [allOperators, keyboardType]);

  // Fit canvas cleanly within the xl dialog
  const targetWidthPx = keyboardType === KTY_XS_TK ? 760 : 920;
  const pxScale = targetWidthPx / Math.max(1, canvasBounds.width);
  const canvasWidthPx = Math.round(canvasBounds.width * pxScale);
  const canvasHeightPx = Math.round(canvasBounds.height * pxScale);

  const inspectedKeyId = hoveredKeyId ?? selectedPosition;
  const inspectedKey = inspectedKeyId !== null ? keyMap.get(inspectedKeyId) : undefined;
  const inspectedOps = inspectedKeyId !== null ? (operatorsByKeyPos.get(inspectedKeyId) ?? []) : [];

  const selectedConflicts = useMemo(() => {
    if (selectedPosition === null || !targetOperator) return [];
    return (operatorsByKeyPos.get(selectedPosition) ?? []).filter(
      (op) => op.operator_id !== targetOperator.operator_id,
    );
  }, [selectedPosition, targetOperator, operatorsByKeyPos]);

  const handleConfirm = () => {
    if (!targetOperator || selectedPosition === null) return;
    const toUnassign = replaceConflict ? selectedConflicts.map((op) => op.operator_id) : [];
    onAssign(targetOperator.operator_id, keyboardType, selectedPosition, toUnassign);
    onClose();
  };

  if (!targetOperator) {
    return null;
  }

  const targetOpLabel = getOperatorShortLabel(targetOperator);
  const targetOpCode = String(targetOperator.operator_id).padStart(2, "0");

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title={t("operators.keyPicker.title", {
        op: targetOpCode,
        name: targetOpLabel,
      })}
      description={t("operators.keyPicker.description")}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div>
            {targetOperator.key_position !== null && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  onUnassign(targetOperator.operator_id);
                  onClose();
                }}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t("operators.keyPicker.unassign")}
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={onClose}>
              {t("operators.keyPicker.cancel")}
            </Button>
            <Button size="sm" onClick={handleConfirm} disabled={selectedPosition === null}>
              <Check className="h-3.5 w-3.5" />
              {selectedPosition !== null
                ? t("operators.keyPicker.confirmWithKey", {
                    kty:
                      keyboardType === KTY_XS_TK
                        ? t("operators.table.keyXsTk")
                        : t("operators.table.keyXs58"),
                    key: selectedPosition,
                  })
                : t("operators.keyPicker.confirm")}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        {/* Top controls: keyboard type switcher + optional saved design reference + stats */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 p-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {t("operators.keyPicker.keyboardTypeLabel")}
            </span>
            <div className="inline-flex rounded-md border border-border bg-background p-0.5">
              <button
                type="button"
                onClick={() => handleKeyboardTypeChange(KTY_XS_STANDARD)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  keyboardType === KTY_XS_STANDARD
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("operators.keyPicker.xs58Tab")}
              </button>
              <button
                type="button"
                onClick={() => handleKeyboardTypeChange(KTY_XS_TK)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  keyboardType === KTY_XS_TK
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t("operators.keyPicker.xsTkTab")}
              </button>
            </div>

            <Badge variant="default" className="text-[11px]">
              <Keyboard className="mr-1 h-3 w-3" />
              {t("operators.keyPicker.assignedCount", {
                assigned: assignedCountForType,
                total: maxKeyPos,
              })}
            </Badge>
          </div>

          <label className="flex items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              {t("operators.keyPicker.referenceDesignLabel")}
            </span>
            <select
              value={selectedDesignId}
              onChange={(ev) => setSelectedDesignId(ev.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1 text-xs text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/30"
            >
              <option value="">{t("operators.keyPicker.baseLayoutOption")}</option>
              {matchingDesigns.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-xs border border-slate-300 bg-white" />
            {t("operators.keyPicker.legendAvailable")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-xs border-2 border-primary bg-primary/15" />
            {t("operators.keyPicker.legendSelected")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-xs border border-emerald-500 bg-emerald-100" />
            {t("operators.keyPicker.legendOtherOperator")}
          </span>
          {activeDesign && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-xs border border-violet-400 bg-violet-100" />
              {t("operators.keyPicker.legendDesignKey")}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-xs border border-slate-300 bg-slate-200" />
            {t("operators.keyPicker.legendDisabled")}
          </span>
        </div>

        {/* Interactive Keyboard Screen */}
        <div className="flex justify-center overflow-auto rounded-lg border border-border bg-muted/40 p-4">
          <div
            className="relative shrink-0 rounded bg-white shadow-md select-none"
            style={{
              width: `${canvasWidthPx}px`,
              height: `${canvasHeightPx}px`,
            }}
          >
            {/* Physical Overlay Outline SVG */}
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
              viewBox={`0 0 ${canvasBounds.width} ${canvasBounds.height}`}
            >
              <polygon
                points={capability.outlinePoints.map((p) => `${p.x},${p.y}`).join(" ")}
                fill="none"
                stroke="#334155"
                strokeWidth={Math.max(1, capability.outlineThickness)}
              />
            </svg>

            {/* Keys */}
            {keyRects.map((rect) => {
              const key = keyMap.get(rect.keyId);
              if (!key) return null;

              const isDisabled = !key.enabled || key.id > maxKeyPos;
              const assignedOps = operatorsByKeyPos.get(key.id) ?? [];
              const otherOps = assignedOps.filter(
                (op) => op.operator_id !== targetOperator.operator_id,
              );
              const isCurrentOpAssigned = assignedOps.some(
                (op) => op.operator_id === targetOperator.operator_id,
              );
              const isSelected = selectedPosition === key.id;

              const designOp =
                activeDesign && key.operationId !== 0
                  ? getKeyboardOperation(key.operationId)
                  : undefined;
              const designLabel =
                activeDesign && key.operationId !== 0
                  ? key.mainText.trim() ||
                    (isEs ? designOp?.nameEs : designOp?.name) ||
                    `Op ${key.operationId}`
                  : "";

              let keyClassName =
                "border-slate-300 bg-white text-slate-700 hover:z-10 hover:border-primary hover:bg-primary/5";
              if (isDisabled) {
                keyClassName = "cursor-not-allowed border-slate-300 bg-slate-200/80 text-slate-400";
              } else if (isSelected && otherOps.length > 0) {
                keyClassName =
                  "z-20 border-amber-500 bg-amber-100 text-amber-950 ring-2 ring-primary ring-offset-1";
              } else if (isSelected) {
                keyClassName =
                  "z-20 border-primary bg-primary/15 text-primary ring-2 ring-primary ring-offset-1";
              } else if (otherOps.length > 0) {
                keyClassName =
                  "border-emerald-500/80 bg-emerald-100/90 text-emerald-950 hover:z-10 hover:ring-2 hover:ring-emerald-500/60";
              } else if (isCurrentOpAssigned) {
                keyClassName =
                  "border-sky-400 bg-sky-100/80 text-sky-950 hover:z-10 hover:ring-2 hover:ring-primary/60";
              } else if (designLabel) {
                keyClassName =
                  "border-violet-400/80 bg-violet-100/75 text-violet-950 hover:z-10 hover:ring-2 hover:ring-primary/60";
              }

              const primaryOtherOp = otherOps[0];

              return (
                <button
                  key={key.id}
                  type="button"
                  disabled={isDisabled}
                  onMouseEnter={() => setHoveredKeyId(key.id)}
                  onMouseLeave={() => setHoveredKeyId((prev) => (prev === key.id ? null : prev))}
                  onClick={() => {
                    if (isDisabled) return;
                    setSelectedPosition(key.id);
                  }}
                  onDoubleClick={() => {
                    if (isDisabled || otherOps.length > 0) return;
                    onAssign(targetOperator.operator_id, keyboardType, key.id, []);
                    onClose();
                  }}
                  title={
                    isDisabled
                      ? key.mainText || `#${key.id}`
                      : otherOps.length > 0
                        ? `#${key.id} — ${otherOps.map((op) => `Op. #${String(op.operator_id).padStart(2, "0")} ${getOperatorShortLabel(op)}`).join(", ")}`
                        : designLabel
                          ? `#${key.id} — ${designLabel}`
                          : `#${key.id}`
                  }
                  className={`absolute box-border flex flex-col items-center justify-center overflow-hidden border p-0.5 text-center transition-all focus-visible:z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${keyClassName}`}
                  style={{
                    left: `${rect.x * pxScale}px`,
                    top: `${rect.y * pxScale}px`,
                    width: `${rect.width * pxScale}px`,
                    height: `${rect.height * pxScale}px`,
                  }}
                >
                  {/* Top-left key position number */}
                  <span className="pointer-events-none absolute left-0.5 top-0 font-mono text-[8px] font-semibold leading-tight opacity-70">
                    {key.id}
                  </span>

                  {/* Top-right QWERTY letter if any */}
                  {key.letter1 && (
                    <span className="pointer-events-none absolute right-0.5 top-0 text-[8px] font-bold leading-tight opacity-60">
                      {key.letter1}
                    </span>
                  )}

                  {/* Center label */}
                  {isDisabled ? (
                    <span className="truncate px-1 text-[9px] font-medium opacity-75">
                      {key.mainText || "—"}
                    </span>
                  ) : isSelected ? (
                    <div className="mt-1.5 flex w-full flex-col items-center overflow-hidden px-0.5">
                      <span className="font-mono text-[9px] font-bold leading-tight">
                        Op.{targetOpCode}
                      </span>
                      <span className="w-full truncate text-[8px] leading-tight opacity-85">
                        {targetOpLabel}
                      </span>
                    </div>
                  ) : primaryOtherOp ? (
                    <div className="mt-1.5 flex w-full flex-col items-center overflow-hidden px-0.5">
                      <span className="font-mono text-[9px] font-bold leading-tight">
                        Op.{String(primaryOtherOp.operator_id).padStart(2, "0")}
                        {otherOps.length > 1 ? `+${otherOps.length - 1}` : ""}
                      </span>
                      <span className="w-full truncate text-[8px] leading-tight opacity-85">
                        {getOperatorShortLabel(primaryOtherOp)}
                      </span>
                    </div>
                  ) : isCurrentOpAssigned ? (
                    <div className="mt-1.5 flex w-full flex-col items-center overflow-hidden px-0.5">
                      <span className="font-mono text-[9px] font-semibold leading-tight">
                        Op.{targetOpCode}
                      </span>
                      <span className="w-full truncate text-[8px] leading-tight opacity-75">
                        {targetOpLabel}
                      </span>
                    </div>
                  ) : designLabel ? (
                    <div className="mt-1.5 flex w-full flex-col items-center overflow-hidden px-0.5">
                      <span className="w-full truncate text-[8px] font-medium leading-tight">
                        {designLabel}
                      </span>
                      {key.pluNumber && (
                        <span className="font-mono text-[7px] opacity-70">#{key.pluNumber}</span>
                      )}
                    </div>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* Conflict warning when selected key belongs to another operator */}
        {selectedPosition !== null && selectedConflicts.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                {t("operators.keyPicker.conflictWarning", {
                  key: selectedPosition,
                  operators: selectedConflicts
                    .map(
                      (op) =>
                        `Op. #${String(op.operator_id).padStart(2, "0")} (${getOperatorShortLabel(op)})`,
                    )
                    .join(", "),
                })}
              </span>
            </div>
            <label className="flex items-center gap-1.5 font-medium">
              <input
                type="checkbox"
                checked={replaceConflict}
                onChange={(ev) => setReplaceConflict(ev.target.checked)}
                className="h-3.5 w-3.5 rounded border-amber-600 accent-amber-600"
              />
              {t("operators.keyPicker.replacePrevious")}
            </label>
          </div>
        )}

        {/* Live inspection bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/25 px-3 py-2 text-xs text-muted-foreground">
          {inspectedKeyId !== null && inspectedKey ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default" className="font-mono text-[11px]">
                #{inspectedKeyId}
                {inspectedKey.letter1 ? ` (${inspectedKey.letter1})` : ""}
              </Badge>
              {inspectedOps.length > 0 ? (
                <span className="text-foreground">
                  {t("operators.keyPicker.statusAssignedTo", {
                    operators: inspectedOps
                      .map(
                        (op) =>
                          `Op. #${String(op.operator_id).padStart(2, "0")} (${getOperatorShortLabel(op)})`,
                      )
                      .join(", "),
                  })}
                </span>
              ) : activeDesign && inspectedKey.operationId !== 0 ? (
                <span className="text-foreground">
                  {t("operators.keyPicker.statusInDesign", {
                    label:
                      inspectedKey.mainText.trim() ||
                      (isEs
                        ? getKeyboardOperation(inspectedKey.operationId)?.nameEs
                        : getKeyboardOperation(inspectedKey.operationId)?.name) ||
                      `Op. ${inspectedKey.operationId}`,
                  })}
                </span>
              ) : (
                <span>{t("operators.keyPicker.statusAvailable")}</span>
              )}
            </div>
          ) : (
            <span>{t("operators.keyPicker.clickHint")}</span>
          )}
          <span className="text-[11px] opacity-80">{t("operators.keyPicker.doubleClickHint")}</span>
        </div>
      </div>
    </Dialog>
  );
}
