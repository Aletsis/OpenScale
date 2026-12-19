import {
  type DepartmentContent,
  type DepartmentMovePreview,
  type MoveDeliveryReport,
  type MovedPlu,
  type PluCollisionAction,
  type ReviewAnswer,
  type ReviewChoice,
  type ReviewIssue,
  type Scale,
  type ScaleDepartmentReview,
  type ScaleFamily,
  type ScaleReviewPlan,
  type ScaleReviewResult,
  buildReviewDecisions,
  isReviewAnswered,
  parseTargetDid,
  reviewChoiceMoves,
  reviewChoices,
} from "@openscale/client";
import { Button, Dialog, useOpenScaleTransport } from "@openscale/ui";
import { AlertTriangle, CheckCircle2, Clock, Loader2, ShieldCheck } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText, legacyZeroTarget } from "../app-helpers.js";

type Step = "loading" | "questions" | "summary" | "applying" | "done";

interface DepartmentReviewDialogProps {
  scale: Scale | null;
  scales: Scale[];
  onClose: () => void;
  /**
   * The review ended: nothing to ask, or the answers were applied. With `unfinished`, the scale
   * still has steps to carry out and cannot be imported from yet.
   */
  onCompleted: (scale: Scale, unfinished: boolean) => void;
  /** The catalog or a scale changed. */
  onChanged: () => void;
}

interface DeliveryRow {
  scale_id: string;
  report?: MoveDeliveryReport;
  error?: string;
}

const FAMILY_LABEL: Record<ScaleFamily, string> = {
  avery_berkel_xs: "XS",
  avery_berkel_xti: "XTi",
};

const BOX = "rounded-md border p-3 text-xs";
const WARNING_BOX = `${BOX} border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300`;

function price(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function departmentLabel(did: number, name: string | null | undefined): string {
  return name ? `${did} ${name}` : String(did);
}

function Busy({ children }: { children: ReactNode }) {
  return (
    <output className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
      <span>{children}</span>
    </output>
  );
}

function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className={`${BOX} border-destructive/40 bg-destructive/10 text-destructive break-words`}
    >
      {children}
    </div>
  );
}

export function DepartmentReviewDialog({
  scale,
  scales,
  onClose,
  onCompleted,
  onChanged,
}: DepartmentReviewDialogProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();
  const [step, setStep] = useState<Step>("loading");
  const [review, setReview] = useState<ScaleDepartmentReview | null>(null);
  const [answers, setAnswers] = useState<Record<number, ReviewAnswer>>({});
  const [plan, setPlan] = useState<ScaleReviewPlan | null>(null);
  const [isPlanning, setIsPlanning] = useState(false);
  const [result, setResult] = useState<ScaleReviewResult | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  // The app polls its scales, so the callbacks and the scale change identity all the time.
  const latest = useRef({ scale, onCompleted });
  latest.current = { scale, onCompleted };
  const scaleId = scale?.id ?? null;
  const request = useRef(0);

  const load = useCallback(async () => {
    if (!scaleId || !transport.reviewScaleDepartments) {
      return;
    }
    const current = ++request.current;
    setStep("loading");
    setError(null);
    setPlan(null);
    setResult(null);
    setDeliveries([]);
    try {
      const next = await transport.reviewScaleDepartments(scaleId, true);
      if (request.current !== current) {
        return;
      }
      const open = next.issues.filter((i) => !i.acknowledged);
      if (next.pending && !next.read_error && open.length === 0) {
        // Only departments already left out: the scale just has to stop waiting.
        if (next.issues.length > 0) {
          await transport.applyScaleReview?.(scaleId, {
            decisions: buildReviewDecisions({}),
            fingerprint: null,
          });
        }
        if (request.current === current && latest.current.scale) {
          latest.current.onCompleted(latest.current.scale, false);
        }
        return;
      }
      setReview(next);
      setAnswers(
        Object.fromEntries(
          next.issues
            .filter((i) => i.acknowledged)
            .map((i) => [i.did, { choice: "leave_out", target: String(i.suggested_did ?? "") }]),
        ),
      );
      setStep("questions");
    } catch (err) {
      if (request.current === current) {
        setReview(null);
        setError(errorText(err));
        setStep("questions");
      }
    }
  }, [scaleId, transport]);

  useEffect(() => {
    void load();
    return () => {
      request.current++;
    };
  }, [load]);

  const decisions = useMemo(() => buildReviewDecisions(answers), [answers]);

  // The summary follows every decision taken in it.
  useEffect(() => {
    if (step !== "summary" || !scaleId || !transport.planScaleReview) {
      return;
    }
    let cancelled = false;
    setIsPlanning(true);
    const timer = window.setTimeout(() => {
      transport
        .planScaleReview?.(scaleId, decisions)
        .then((next) => {
          if (!cancelled) {
            setPlan(next);
            setError(null);
          }
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setPlan(null);
            setError(errorText(err));
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsPlanning(false);
          }
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [step, scaleId, decisions, transport]);

  if (!scale) {
    return null;
  }

  const issues = review?.issues ?? [];
  const allAnswered =
    issues.length > 0 && issues.every((i) => isReviewAnswered(answers[i.did], i.did));
  const scaleName = (id: string) => scales.find((s) => s.id === id)?.name ?? id;

  const updateAnswer = (did: number, change: Partial<ReviewAnswer>) =>
    setAnswers((prev) => {
      const current = prev[did];
      return current ? { ...prev, [did]: { ...current, ...change } } : prev;
    });

  const choose = (issue: ReviewIssue, choice: ReviewChoice) =>
    setAnswers((prev) => {
      const legacy = issue.did === 0 && choice === "move_catalog" ? legacyZeroTarget() : null;
      return {
        ...prev,
        [issue.did]: {
          choice,
          target: prev[issue.did]?.target || String(legacy ?? issue.suggested_did ?? ""),
        },
      };
    });

  const deliver = async (ids: string[]) => {
    setDeliveries(ids.map((scale_id) => ({ scale_id })));
    await Promise.all(
      ids.map(async (scale_id) => {
        let row: DeliveryRow;
        try {
          row = { scale_id, report: await transport.deliverDepartmentMoves?.(scale_id) };
        } catch (err) {
          row = { scale_id, error: errorText(err) };
        }
        setDeliveries((prev) => prev.map((d) => (d.scale_id === scale_id ? row : d)));
      }),
    );
  };

  const handleApply = async () => {
    if (!transport.applyScaleReview) {
      return;
    }
    setError(null);
    setStep("applying");
    try {
      const applied = await transport.applyScaleReview(scale.id, {
        decisions,
        fingerprint: plan?.catalog?.fingerprint ?? null,
      });
      setResult(applied);
    } catch (err) {
      setError(errorText(err));
      setStep("summary");
      return;
    }
    try {
      const notices = (await transport.listDepartmentNotices?.()) ?? [];
      await deliver(notices.filter((n) => n.moving).map((n) => n.scale_id));
    } catch (err) {
      // The decisions are saved; whatever is left stays in the notice of each scale.
      setError(errorText(err));
    }
    setStep("done");
    onChanged();
  };

  const close = () => {
    if (step === "applying") {
      return;
    }
    if (step === "done") {
      const own = deliveries.find((d) => d.scale_id === scale.id);
      onCompleted(scale, Boolean(own && (own.error || own.report?.remaining)));
    } else {
      onClose();
    }
  };

  const content = (c: DepartmentContent | null) =>
    c
      ? `${departmentLabel(c.did, c.name)} (${t("departmentReview.products", { count: c.plus })})`
      : "";

  const question = (issue: ReviewIssue) => {
    const families = issue.families.map((f) => FAMILY_LABEL[f]).join(" / ");
    switch (issue.kind) {
      case "out_of_range":
        return t("departmentReview.question.outOfRange", {
          department: content(issue.catalog),
          families,
        });
      case "different_content":
        return t("departmentReview.question.differentContent", {
          did: issue.did,
          catalog: content(issue.catalog),
          scale: content(issue.scale),
        });
      case "unsupported_elsewhere":
        return t("departmentReview.question.unsupportedElsewhere", {
          department: content(issue.scale),
          families,
        });
    }
  };

  const choiceHint = (issue: ReviewIssue, choice: ReviewChoice) => {
    const plus = (issue.kind === "out_of_range" ? issue.catalog?.plus : issue.scale?.plus) ?? 0;
    return t(`departmentReview.hint.${choice}`, {
      count: plus,
      families: issue.families.map((f) => FAMILY_LABEL[f]).join(" / "),
    });
  };

  const renderQuestions = () => (
    <div className="space-y-3">
      {review?.read_error && (
        <ErrorBox>
          {t(
            review.pending
              ? "departmentReview.readErrorPending"
              : "departmentReview.readErrorOptional",
            { error: review.read_error },
          )}
        </ErrorBox>
      )}
      {review && !review.read_error && issues.length === 0 && (
        <p className="py-4 text-sm text-muted-foreground">{t("departmentReview.nothing")}</p>
      )}
      {issues.map((issue) => {
        const answer = answers[issue.did];
        const invalid =
          answer && reviewChoiceMoves(answer.choice) && !isReviewAnswered(answer, issue.did);
        return (
          <fieldset
            key={`${issue.kind}-${issue.did}`}
            className="space-y-2 rounded-md border border-border p-3"
          >
            <legend className="sr-only">{question(issue)}</legend>
            <p className="text-sm font-medium" aria-hidden="true">
              {question(issue)}
            </p>
            {reviewChoices(issue).map((choice) => {
              const selected = answer?.choice === choice;
              return (
                <div key={choice} className="flex items-start gap-2 text-xs">
                  <input
                    id={`review-${issue.did}-${choice}`}
                    type="radio"
                    name={`review-${issue.did}`}
                    checked={selected}
                    onChange={() => choose(issue, choice)}
                    className="mt-0.5 h-4 w-4 accent-primary"
                  />
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor={`review-${issue.did}-${choice}`}
                      className="cursor-pointer font-medium"
                    >
                      {t(`departmentReview.choice.${choice}`)}
                    </label>
                    <p className="text-muted-foreground">{choiceHint(issue, choice)}</p>
                    {selected && answer && reviewChoiceMoves(choice) && (
                      <label className="mt-1.5 flex flex-wrap items-center gap-2">
                        {t("departmentReview.newNumber")}
                        <input
                          type="number"
                          min={1}
                          value={answer.target}
                          aria-invalid={invalid}
                          onChange={(ev) =>
                            // Earlier decisions were about another destination.
                            setAnswers((prev) => ({
                              ...prev,
                              [issue.did]: { choice, target: ev.target.value },
                            }))
                          }
                          className="w-28 rounded border border-border bg-background px-2 py-1 font-mono aria-invalid:border-destructive"
                        />
                        {invalid && (
                          <span className="text-destructive">
                            {t("departmentReview.invalidNumber")}
                          </span>
                        )}
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </fieldset>
        );
      })}
    </div>
  );

  const setCollision = (move: DepartmentMovePreview, plus: number[], action: PluCollisionAction) =>
    setAnswers((prev) => {
      const current = prev[move.from_did];
      if (!current) {
        return prev;
      }
      const collisions = { ...current.collisions };
      for (const plu of plus) {
        collisions[plu] = action;
      }
      return { ...prev, [move.from_did]: { ...current, collisions } };
    });

  const productLine = (plu: MovedPlu) =>
    `${plu.key.did}:${plu.key.plu} ${plu.description} · ${price(plu.price_1)}`;

  const renderCollisions = (move: DepartmentMovePreview) => {
    const answered = answers[move.from_did]?.collisions ?? {};
    const all = move.collisions.map((c) => c.incoming.key.plu);
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium">
            {t("departmentReview.collisions", { count: move.collisions.length })}
          </p>
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCollision(move, all, { type: "keep_existing" })}
            >
              {t("departmentReview.keepAll")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCollision(move, all, { type: "replace_existing" })}
            >
              {t("departmentReview.replaceAll")}
            </Button>
          </div>
        </div>
        <div className="max-h-56 space-y-1.5 overflow-y-auto">
          {move.collisions.map((c) => {
            const plu = c.incoming.key.plu;
            const action = answered[plu] ?? c.action;
            return (
              <div
                key={plu}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-border p-2"
              >
                <div className="min-w-0">
                  <div>
                    {t("departmentReview.incoming")}: {productLine(c.incoming)}
                  </div>
                  <div className="text-muted-foreground">
                    {t("departmentReview.existing")}: {productLine(c.existing)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label={t("departmentReview.collisionAction", { plu })}
                    value={action?.type ?? ""}
                    onChange={(ev) => {
                      const type = ev.target.value;
                      if (type === "renumber") {
                        setCollision(move, [plu], { type, plu: 0 });
                      } else if (type === "keep_existing" || type === "replace_existing") {
                        setCollision(move, [plu], { type });
                      }
                    }}
                    className="rounded border border-border bg-background px-2 py-1"
                  >
                    <option value="" disabled>
                      {t("departmentReview.choose")}
                    </option>
                    <option value="keep_existing">{t("departmentReview.keepExisting")}</option>
                    <option value="replace_existing">
                      {t("departmentReview.replaceExisting")}
                    </option>
                    <option value="renumber">{t("departmentReview.renumber")}</option>
                  </select>
                  {action?.type === "renumber" && (
                    <input
                      type="number"
                      min={1}
                      aria-label={t("departmentReview.newPlu", { plu })}
                      value={action.plu || ""}
                      onChange={(ev) =>
                        setCollision(move, [plu], {
                          type: "renumber",
                          plu: Math.max(0, Math.trunc(Number(ev.target.value)) || 0),
                        })
                      }
                      className="w-28 rounded border border-border bg-background px-2 py-1 font-mono"
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderMove = (move: DepartmentMovePreview) => (
    <section key={move.from_did} className="space-y-2 rounded-md border border-border p-3 text-xs">
      <p className="text-sm font-medium">
        {t("departmentReview.moveTitle", {
          from: departmentLabel(move.from_did, move.from_name),
          to: move.to_did,
          count: move.moved_plus,
        })}
      </p>
      {move.occupied && (
        <fieldset className="space-y-1.5">
          <legend className="pb-1">
            {t("departmentReview.occupied", {
              department: departmentLabel(move.to_did, move.to_name),
              products: t("departmentReview.products", { count: move.existing_plus }),
            })}
          </legend>
          {(["merge", "replace"] as const).map((option) => (
            <label key={option} className="flex items-start gap-2">
              <input
                type="radio"
                name={`occupied-${move.from_did}`}
                checked={answers[move.from_did]?.if_occupied === option}
                onChange={() =>
                  updateAnswer(move.from_did, { if_occupied: option, collisions: {} })
                }
                className="mt-0.5 h-4 w-4 accent-primary"
              />
              <span>
                <span className="font-medium">{t(`departmentReview.${option}`)}</span>{" "}
                <span className="text-muted-foreground">{t(`departmentReview.${option}Hint`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {move.collisions.length > 0 && renderCollisions(move)}
      {move.unreachable_families.length > 0 && (
        <p className="text-amber-700 dark:text-amber-300">
          {t("departmentReview.unreachable", {
            did: move.to_did,
            families: move.unreachable_families.map((f) => FAMILY_LABEL[f]).join(" / "),
          })}
        </p>
      )}
      {move.removed_plus.length > 0 && (
        <details className="text-destructive">
          <summary className="cursor-pointer font-medium">
            {t("departmentReview.removed", { count: move.removed_plus.length })}
          </summary>
          <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto">
            {move.removed_plus.map((plu) => (
              <li key={`${plu.key.did}:${plu.key.plu}`}>{productLine(plu)}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );

  const renderSummary = () => (
    <div className="space-y-3">
      {!plan && isPlanning && <Busy>{t("departmentReview.planning")}</Busy>}
      {plan?.catalog?.moves.map(renderMove)}
      {issues
        .filter((i) => answers[i.did] && answers[i.did]?.choice !== "move_catalog")
        .map((issue) => {
          const answer = answers[issue.did] as ReviewAnswer;
          const department =
            answer.choice === "move_scale"
              ? content(issue.scale)
              : content(issue.catalog ?? issue.scale);
          return (
            <p
              key={`${issue.kind}-${issue.did}`}
              className="rounded-md border border-border p-3 text-xs"
            >
              {t(`departmentReview.summary.${answer.choice}`, {
                department,
                scale: scale.name,
                target: parseTargetDid(answer.target) ?? "",
                families: issue.families.map((f) => FAMILY_LABEL[f]).join(" / "),
              })}
            </p>
          );
        })}
      {decisions.moves
        .filter(
          (m) =>
            plan?.clashes.some((c) => c.did === m.to_did) || answers[m.from_did]?.overwrite_target,
        )
        .map((m) => (
          <label key={m.to_did} className={`flex items-start gap-2 ${WARNING_BOX}`}>
            <input
              type="checkbox"
              checked={Boolean(answers[m.from_did]?.overwrite_target)}
              onChange={(ev) => updateAnswer(m.from_did, { overwrite_target: ev.target.checked })}
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <span>
              {t("departmentReview.clash", {
                scale: scale.name,
                department: content(
                  review?.scale_departments.find((d) => d.did === m.to_did) ?? null,
                ),
              })}
            </span>
          </label>
        ))}
      {plan?.catalog && (
        <div className={`space-y-1 ${WARNING_BOX}`}>
          <p>{t("departmentReview.wholeStore")}</p>
          <p>{t("departmentReview.barcodes")}</p>
          {plan.catalog.scales.length > 0 && (
            <p>
              {t("departmentReview.affectedScales", {
                scales: plan.catalog.scales.map((s) => s.name).join(", "),
              })}
            </p>
          )}
          {plan.catalog.affected_keyboards > 0 && (
            <p>{t("departmentReview.keyboards", { count: plan.catalog.affected_keyboards })}</p>
          )}
        </div>
      )}
      {(plan?.catalog || decisions.overwrite.length > 0) && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="h-4 w-4 shrink-0" />
          {t(
            decisions.overwrite.length > 0
              ? "departmentReview.scaleBackupNote"
              : "departmentReview.backupNote",
          )}
        </p>
      )}
      {plan && !plan.ready && !isPlanning && (
        <p className="text-xs font-medium text-destructive">{t("departmentReview.notReady")}</p>
      )}
    </div>
  );

  const deliveryState = (row: DeliveryRow) => {
    const { report } = row;
    if (row.error) {
      return { icon: <AlertTriangle className="h-4 w-4 text-destructive" />, text: row.error };
    }
    if (!report) {
      return {
        icon: <Loader2 className="h-4 w-4 animate-spin" />,
        text: t("departmentReview.delivery.sending"),
      };
    }
    if (report.offline_reason) {
      return {
        icon: <Clock className="h-4 w-4 text-amber-600" />,
        text: t("departmentReview.delivery.offline", { count: report.remaining }),
      };
    }
    if (report.remaining > 0) {
      return {
        icon: <AlertTriangle className="h-4 w-4 text-destructive" />,
        text: report.failures[0]?.error ?? t("departmentReview.delivery.incomplete"),
      };
    }
    return {
      icon: <CheckCircle2 className="h-4 w-4 text-emerald-600" />,
      text: t("departmentReview.delivery.done", {
        written: report.written_plus,
        deleted: report.deleted_plus,
      }),
    };
  };

  const renderDeliveries = () =>
    deliveries.length > 0 && (
      <ul className="divide-y divide-border rounded-md border border-border text-xs">
        {deliveries.map((row) => {
          const state = deliveryState(row);
          return (
            <li key={row.scale_id} className="flex items-start gap-2 p-2.5">
              <span className="shrink-0">{state.icon}</span>
              <div className="min-w-0">
                <span className="font-medium">{scaleName(row.scale_id)}</span>: {state.text}
                {row.report?.warnings.map((warning) => (
                  <p key={warning} className="text-muted-foreground">
                    {warning}
                  </p>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    );

  const renderFooter = () => {
    if (step === "questions") {
      return (
        <>
          <Button size="sm" variant="ghost" onClick={close}>
            {t(review?.pending ? "departmentReview.later" : "common.close")}
          </Button>
          {!review || review.read_error ? (
            <Button size="sm" variant="outline" onClick={() => void load()}>
              {t("departmentReview.retryRead")}
            </Button>
          ) : null}
          {issues.length > 0 && !(review?.pending && review.read_error) && (
            <Button
              size="sm"
              disabled={!allAnswered}
              onClick={() => {
                setPlan(null);
                setError(null);
                setStep("summary");
              }}
            >
              {t("departmentReview.continue")}
            </Button>
          )}
        </>
      );
    }
    if (step === "summary") {
      return (
        <>
          <Button size="sm" variant="ghost" onClick={() => setStep("questions")}>
            {t("departmentReview.back")}
          </Button>
          <Button
            size="sm"
            disabled={!plan?.ready || isPlanning}
            onClick={() => void handleApply()}
          >
            {t("departmentReview.apply")}
          </Button>
        </>
      );
    }
    if (step === "done") {
      return (
        <Button size="sm" onClick={close}>
          {t("departmentReview.finish")}
        </Button>
      );
    }
    return null;
  };

  return (
    <Dialog
      open
      onClose={close}
      title={t("departmentReview.title", { name: scale.name })}
      description={
        step === "applying" || step === "done"
          ? undefined
          : t(
              review?.pending === false
                ? "departmentReview.descriptionLater"
                : "departmentReview.description",
            )
      }
      size="xl"
      closeLabel={t("common.close")}
      footer={renderFooter()}
    >
      <div className="space-y-3">
        {error && <ErrorBox>{error}</ErrorBox>}
        {step === "loading" && <Busy>{t("departmentReview.reading", { name: scale.name })}</Busy>}
        {step === "questions" && renderQuestions()}
        {step === "summary" && renderSummary()}
        {step === "applying" && (
          <>
            <Busy>
              {t(result ? "departmentReview.sendingToScales" : "departmentReview.applying")}
            </Busy>
            {renderDeliveries()}
          </>
        )}
        {step === "done" && (
          <>
            <p className="flex items-center gap-2 text-sm">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              {t("departmentReview.applied")}
            </p>
            {renderDeliveries()}
            {deliveries.some((d) => d.error || (d.report?.remaining ?? 0) > 0) && (
              <p className="text-xs text-muted-foreground">{t("departmentReview.pendingNote")}</p>
            )}
            {(result?.moves?.updated_keyboards ?? 0) > 0 && (
              <p className="text-xs text-muted-foreground">
                {t("departmentReview.keyboards", { count: result?.moves?.updated_keyboards })}
              </p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
