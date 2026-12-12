import type {
  Branch,
  BranchPluPrice,
  Plu,
  PluKey,
  PriceChangeItem,
  Scale,
  ScalePluSyncState,
  SyncReport,
} from "@openscale/client";
import { summarizeReportWarnings } from "@openscale/client";
import { Badge, Button, useOpenScaleTransport } from "@openscale/ui";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  DollarSign,
  Loader2,
  Percent,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  TableProperties,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

interface PriceChangeViewProps {
  plus: Plu[];
  scales: Scale[];
  branches: Branch[];
  onUpdated: (summary: string) => void;
  onError: (msg: string) => void;
}

interface QueuedChange {
  plu: Plu;
  basePrice1: number;
  basePrice2: number;
  newPrice1: string;
  newPrice2: string;
}

type ViewTab = "apply" | "matrix";

function pluKeyId(key: PluKey): string {
  return `${key.did}:${key.plu}`;
}

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function PriceChangeView({
  plus,
  scales,
  branches,
  onUpdated,
  onError,
}: PriceChangeViewProps) {
  const { t } = useTranslation();
  const transport = useOpenScaleTransport();
  const [activeSubTab, setActiveSubTab] = useState<ViewTab>("apply");
  const [search, setSearch] = useState("");
  const [matrixSearch, setMatrixSearch] = useState("");
  const [onlyDrifted, setOnlyDrifted] = useState(false);
  const [onlyOverrides, setOnlyOverrides] = useState(false);

  // Scope: "global" updates Master Catalog; otherwise a specific branch ID updates branch_plu_prices
  const [scope, setScope] = useState<string>("global");
  const [queue, setQueue] = useState<Record<string, QueuedChange>>({});
  const [selectedScaleIds, setSelectedScaleIds] = useState<Set<string>>(
    () => new Set(scales.filter((s) => s.status === "online").map((s) => s.id)),
  );
  const [sendImmediately, setSendImmediately] = useState(true);
  const [bulkPercent, setBulkPercent] = useState("5");
  const [isApplying, setIsApplying] = useState(false);
  const [isSyncingDrifted, setIsSyncingDrifted] = useState(false);

  // Per-branch price overrides + per-scale sync states + selected branch catalogs
  const [branchPrices, setBranchPrices] = useState<BranchPluPrice[]>([]);
  const [scaleSyncStates, setScaleSyncStates] = useState<ScalePluSyncState[]>([]);
  const [branchPluKeys, setBranchPluKeys] = useState<Record<string, Set<string>>>({});
  const [isLoadingMeta, setIsLoadingMeta] = useState(false);

  const loadBranchMeta = useCallback(async () => {
    setIsLoadingMeta(true);
    try {
      const [pricesRes, statesRes] = await Promise.all([
        transport.listBranchPluPrices ? transport.listBranchPluPrices(null) : Promise.resolve([]),
        transport.listScalePluSyncStates ? transport.listScalePluSyncStates() : Promise.resolve([]),
      ]);
      setBranchPrices(pricesRes);
      setScaleSyncStates(statesRes);

      if (transport.listBranchPluKeys) {
        const selectedBranches = branches.filter((b) => b.catalog_mode === "selected");
        const entries = await Promise.all(
          selectedBranches.map(async (b) => {
            try {
              const keys = await transport.listBranchPluKeys?.(b.id);
              return [b.id, new Set((keys ?? []).map(pluKeyId))] as const;
            } catch {
              return [b.id, new Set<string>()] as const;
            }
          }),
        );
        setBranchPluKeys(Object.fromEntries(entries));
      }
    } catch (err) {
      onError(String(err));
    } finally {
      setIsLoadingMeta(false);
    }
  }, [transport, branches, onError]);

  useEffect(() => {
    void loadBranchMeta();
  }, [loadBranchMeta]);

  const branchPriceMap = useMemo(() => {
    const map = new Map<string, BranchPluPrice>();
    for (const bp of branchPrices) {
      map.set(`${bp.branch_id}|${pluKeyId(bp.key)}`, bp);
    }
    return map;
  }, [branchPrices]);

  const scaleSyncMap = useMemo(() => {
    const map = new Map<string, ScalePluSyncState>();
    for (const st of scaleSyncStates) {
      map.set(`${st.scale_id}|${pluKeyId(st.key)}`, st);
    }
    return map;
  }, [scaleSyncStates]);

  const scalesByBranch = useMemo(() => {
    const map = new Map<string, Scale[]>();
    for (const scale of scales) {
      const bid = scale.branch_id ?? "__unassigned__";
      const list = map.get(bid) ?? [];
      list.push(scale);
      map.set(bid, list);
    }
    return map;
  }, [scales]);

  const isPluAssignedToBranch = useCallback(
    (branch: Branch, key: PluKey): boolean => {
      if (branch.catalog_mode === "all") {
        return true;
      }
      const allowed = branchPluKeys[branch.id];
      return allowed ? allowed.has(pluKeyId(key)) : true;
    },
    [branchPluKeys],
  );

  const getEffectiveBranchPrice = useCallback(
    (
      plu: Plu,
      branchId: string,
    ): { price1: number; price2: number; price3: number; isOverride: boolean } => {
      const ov = branchPriceMap.get(`${branchId}|${pluKeyId(plu.key)}`);
      if (ov) {
        return {
          price1: ov.price_1,
          price2: ov.price_2,
          price3: ov.price_3,
          isOverride: true,
        };
      }
      return {
        price1: plu.price_1,
        price2: plu.price_2,
        price3: plu.price_3,
        isOverride: false,
      };
    },
    [branchPriceMap],
  );

  // Compute scale drift status for a given PLU and scale
  const getScalePriceStatus = useCallback(
    (
      plu: Plu,
      scale: Scale,
      expectedP1: number,
      expectedP2: number,
      isOverride: boolean,
    ): {
      kind: "synced" | "drifted" | "unsent";
      syncedP1: number | null;
      syncedP2: number | null;
      syncedAt: string | null;
    } => {
      const st = scaleSyncMap.get(`${scale.id}|${pluKeyId(plu.key)}`);
      if (!st) {
        return { kind: "unsent", syncedP1: null, syncedP2: null, syncedAt: null };
      }
      if (st.synced_price_1 !== null) {
        const matches =
          st.synced_price_1 === expectedP1 &&
          (st.synced_price_2 === null || st.synced_price_2 === expectedP2);
        return {
          kind: matches ? "synced" : "drifted",
          syncedP1: st.synced_price_1,
          syncedP2: st.synced_price_2,
          syncedAt: st.synced_at,
        };
      }
      // Legacy checksum row from before migration 0006 (no synced_price_* stored yet)
      const legacyMatches = !isOverride && st.delta_hash === plu.delta_hash;
      return {
        kind: legacyMatches ? "synced" : "drifted",
        syncedP1: null,
        syncedP2: null,
        syncedAt: st.synced_at,
      };
    },
    [scaleSyncMap],
  );

  // Summary of drifted PLUs and scales across the store for the visibility badge
  const driftSummary = useMemo(() => {
    const driftedPluIds = new Set<string>();
    const driftedScaleIds = new Set<string>();
    for (const plu of plus) {
      const pid = pluKeyId(plu.key);
      for (const branch of branches) {
        if (!isPluAssignedToBranch(branch, plu.key)) {
          continue;
        }
        const eff = getEffectiveBranchPrice(plu, branch.id);
        const bScales = scalesByBranch.get(branch.id) ?? [];
        for (const scale of bScales) {
          const status = getScalePriceStatus(plu, scale, eff.price1, eff.price2, eff.isOverride);
          if (status.kind === "drifted") {
            driftedPluIds.add(pid);
            driftedScaleIds.add(scale.id);
          }
        }
      }
    }
    return { driftedPluIds, driftedScaleIds };
  }, [
    plus,
    branches,
    scalesByBranch,
    isPluAssignedToBranch,
    getEffectiveBranchPrice,
    getScalePriceStatus,
  ]);

  const activeBranch = useMemo(
    () => (scope === "global" ? null : (branches.find((b) => b.id === scope) ?? null)),
    [scope, branches],
  );

  const visibleScales = useMemo(
    () => (scope === "global" ? scales : scales.filter((s) => s.branch_id === scope)),
    [scales, scope],
  );

  const selectedVisibleScales = useMemo(
    () => visibleScales.filter((s) => selectedScaleIds.has(s.id)),
    [visibleScales, selectedScaleIds],
  );

  const isPartialSend =
    sendImmediately &&
    visibleScales.length > 1 &&
    selectedVisibleScales.length > 0 &&
    selectedVisibleScales.length < visibleScales.length;

  const handleScopeChange = (nextScope: string) => {
    setScope(nextScope);
    setQueue({});
    const targetScales =
      nextScope === "global" ? scales : scales.filter((s) => s.branch_id === nextScope);
    setSelectedScaleIds(
      new Set(targetScales.filter((s) => s.status === "online").map((s) => s.id)),
    );
  };

  const filteredPlus = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = !q
      ? plus
      : plus.filter(
          (p) =>
            p.description.toLowerCase().includes(q) ||
            String(p.key.plu).includes(q) ||
            (p.ean ?? "").toLowerCase().includes(q),
        );
    return list.slice(0, 80);
  }, [plus, search]);

  const matrixPlus = useMemo(() => {
    const q = matrixSearch.trim().toLowerCase();
    return plus
      .filter((p) => {
        if (
          q &&
          !p.description.toLowerCase().includes(q) &&
          !String(p.key.plu).includes(q) &&
          !(p.ean ?? "").toLowerCase().includes(q)
        ) {
          return false;
        }
        const pid = pluKeyId(p.key);
        if (onlyDrifted && !driftSummary.driftedPluIds.has(pid)) {
          return false;
        }
        if (onlyOverrides) {
          const hasOv = branches.some((b) => branchPriceMap.has(`${b.id}|${pid}`));
          if (!hasOv) {
            return false;
          }
        }
        return true;
      })
      .slice(0, 100);
  }, [plus, matrixSearch, onlyDrifted, onlyOverrides, driftSummary, branches, branchPriceMap]);

  const queueList = useMemo(() => Object.values(queue), [queue]);

  const addToQueue = (plu: Plu, overrideScope?: string) => {
    const targetScope = overrideScope ?? scope;
    const id = pluKeyId(plu.key);
    const eff =
      targetScope === "global"
        ? { price1: plu.price_1, price2: plu.price_2 }
        : getEffectiveBranchPrice(plu, targetScope);
    setQueue((prev) => {
      if (prev[id]) {
        return prev;
      }
      return {
        ...prev,
        [id]: {
          plu,
          basePrice1: eff.price1,
          basePrice2: eff.price2,
          newPrice1: (eff.price1 / 100).toFixed(2),
          newPrice2: (eff.price2 / 100).toFixed(2),
        },
      };
    });
  };

  const removeFromQueue = (id: string) => {
    setQueue((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleRevertBranchOverride = async (branch: Branch, plu: Plu) => {
    if (!transport.deleteBranchPluPrice) {
      return;
    }
    try {
      await transport.deleteBranchPluPrice(branch.id, plu.key);
      await loadBranchMeta();
      onUpdated(
        t("priceChange.messages.revertedOverride", {
          did: plu.key.did,
          plu: plu.key.plu,
          code: branch.code,
          name: branch.name,
          price: formatCents(plu.price_1),
        }),
      );
    } catch (err) {
      onError(String(err));
    }
  };

  const applyPercentToQueue = () => {
    const pct = Number.parseFloat(bulkPercent);
    if (!Number.isFinite(pct) || queueList.length === 0) {
      return;
    }
    const factor = 1 + pct / 100;
    setQueue((prev) => {
      const next: Record<string, QueuedChange> = {};
      for (const [id, item] of Object.entries(prev)) {
        const current = Number.parseFloat(item.newPrice1) || item.basePrice1 / 100;
        next[id] = {
          ...item,
          newPrice1: Math.max(0, current * factor).toFixed(2),
        };
      }
      return next;
    });
  };

  const handleApply = async () => {
    if (queueList.length === 0 || !transport.applyPriceChanges) {
      return;
    }
    const items: PriceChangeItem[] = [];
    for (const entry of queueList) {
      const p1 = Number.parseFloat(entry.newPrice1);
      const p2 = Number.parseFloat(entry.newPrice2);
      if (!Number.isFinite(p1) || p1 < 0) {
        onError(t("priceChange.messages.invalidPrice", { plu: entry.plu.key.plu }));
        return;
      }
      items.push({
        key: entry.plu.key,
        price_1: Math.round(p1 * 100),
        price_2: Number.isFinite(p2) && p2 >= 0 ? Math.round(p2 * 100) : entry.basePrice2,
        price_3: entry.plu.price_3,
      });
    }

    const targets = selectedVisibleScales.map((s) => s.id);
    const branchId = scope === "global" ? null : scope;
    const scopeLabel = activeBranch
      ? t("priceChange.scope.branchSummaryLabel", {
          code: activeBranch.code,
          name: activeBranch.name,
        })
      : t("priceChange.scope.globalSummaryLabel");

    setIsApplying(true);
    try {
      const report = await transport.applyPriceChanges(items, targets, sendImmediately, branchId);
      const okScales = report.scale_results.filter((r) => r.failed === 0).length;
      const totalSent = report.scale_results.reduce((acc, r) => acc + r.updated, 0);
      const totalFailed = report.scale_results.reduce((acc, r) => acc + r.failed, 0);
      const offlineScales = report.scale_results.filter((r) => r.aborted_offline).length;
      const rejectedCount = report.scale_results.reduce(
        (acc, r) => acc + (r.failures?.filter((f) => !f.retryable).length ?? 0),
        0,
      );
      setQueue({});
      await loadBranchMeta();
      const failDetails =
        totalFailed > 0
          ? t("priceChange.messages.failDetails", {
              failed: totalFailed,
              offlinePart:
                offlineScales > 0
                  ? t("priceChange.messages.offlinePart", { count: offlineScales })
                  : "",
              rejectedPart:
                rejectedCount > 0
                  ? t("priceChange.messages.rejectedPart", { count: rejectedCount })
                  : "",
            })
          : "";
      const partialNote =
        sendImmediately && targets.length < visibleScales.length
          ? t("priceChange.messages.partialNote", { count: visibleScales.length - targets.length })
          : "";
      onUpdated(
        sendImmediately
          ? t("priceChange.messages.appliedAndSent", {
              scope: scopeLabel,
              catalog: report.updated_catalog,
              sent: totalSent,
              ok: okScales,
              total: report.scale_results.length,
              failDetails,
              partialNote,
            }) + summarizeReportWarnings(report.scale_results)
          : t("priceChange.messages.savedOnly", {
              scope: scopeLabel,
              catalog: report.updated_catalog,
            }),
      );
    } catch (err) {
      onError(String(err));
    } finally {
      setIsApplying(false);
    }
  };

  const handleSyncDriftedScales = async () => {
    const scaleIds = Array.from(driftSummary.driftedScaleIds);
    if (scaleIds.length === 0) {
      return;
    }
    setIsSyncingDrifted(true);
    try {
      if (transport.syncScalesBatch) {
        const reports = await transport.syncScalesBatch(scaleIds, "delta", false);
        const sent = reports.reduce((acc, r) => acc + r.sent_plus, 0);
        const failed = reports.reduce((acc, r) => acc + r.failed_plus, 0);
        await loadBranchMeta();
        onUpdated(
          t("priceChange.messages.driftedSyncDone", {
            sent,
            scales: reports.length,
            failedPart:
              failed > 0 ? t("priceChange.messages.driftedSyncFailedPart", { failed }) : "",
          }) + summarizeReportWarnings(reports),
        );
      } else {
        let sent = 0;
        let failed = 0;
        const reports: SyncReport[] = [];
        for (const sid of scaleIds) {
          const r = await transport.syncScale(sid, "delta");
          sent += r.sent_plus;
          failed += r.failed_plus;
          reports.push(r);
        }
        await loadBranchMeta();
        onUpdated(
          t("priceChange.messages.driftedSyncDone", {
            sent,
            scales: scaleIds.length,
            failedPart:
              failed > 0 ? t("priceChange.messages.driftedSyncFailedPart", { failed }) : "",
          }) + summarizeReportWarnings(reports),
        );
      }
    } catch (err) {
      onError(String(err));
    } finally {
      setIsSyncingDrifted(false);
    }
  };

  const openQuickBranchEdit = (branchId: string, plu: Plu) => {
    setScope(branchId);
    const targetScales = scales.filter((s) => s.branch_id === branchId);
    setSelectedScaleIds(
      new Set(targetScales.filter((s) => s.status === "online").map((s) => s.id)),
    );
    const eff = getEffectiveBranchPrice(plu, branchId);
    const id = pluKeyId(plu.key);
    setQueue({
      [id]: {
        plu,
        basePrice1: eff.price1,
        basePrice2: eff.price2,
        newPrice1: (eff.price1 / 100).toFixed(2),
        newPrice2: (eff.price2 / 100).toFixed(2),
      },
    });
    setActiveSubTab("apply");
  };

  return (
    <div className="space-y-4">
      {/* Sub-tabs header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={activeSubTab === "apply" ? "default" : "ghost"}
            onClick={() => setActiveSubTab("apply")}
          >
            <DollarSign className="h-3.5 w-3.5" />
            {t("priceChange.tabs.apply")}
          </Button>
          <Button
            size="sm"
            variant={activeSubTab === "matrix" ? "default" : "ghost"}
            onClick={() => setActiveSubTab("matrix")}
          >
            <TableProperties className="h-3.5 w-3.5" />
            {t("priceChange.tabs.matrix")}
            {driftSummary.driftedPluIds.size > 0 && (
              <Badge variant="warning" className="ml-1">
                {t("priceChange.driftedBadge", { count: driftSummary.driftedPluIds.size })}
              </Badge>
            )}
          </Button>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            {t("priceChange.metaSummary", {
              overrides: branchPrices.length,
              driftedScales: driftSummary.driftedScaleIds.size,
            })}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={isLoadingMeta}
            onClick={() => void loadBranchMeta()}
            title={t("priceChange.refreshTitle")}
            aria-label={t("priceChange.refreshTitle")}
          >
            <RefreshCw className={isLoadingMeta ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
          </Button>
        </div>
      </div>

      {activeSubTab === "apply" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left: Quick PLU picker */}
          <div className="space-y-3 rounded-lg border border-border bg-card p-4 lg:col-span-5 2xl:col-span-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                {activeBranch
                  ? t("priceChange.picker.branchTitle", {
                      code: activeBranch.code,
                      name: activeBranch.name,
                    })
                  : t("priceChange.picker.globalTitle")}
              </h3>
              <Badge variant="default">
                {t("priceChange.picker.pluCount", { count: plus.length })}
              </Badge>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={search}
                onChange={(ev) => setSearch(ev.target.value)}
                placeholder={t("priceChange.picker.searchPlaceholder")}
                className="w-full rounded-md border border-border bg-background py-1.5 pr-3 pl-8 text-sm"
              />
            </div>
            <div className="min-h-[360px] max-h-[52vh] divide-y divide-border overflow-y-auto rounded-md border border-border lg:max-h-[calc(100vh-20rem)]">
              {filteredPlus.map((plu) => {
                const id = pluKeyId(plu.key);
                const inQueue = Boolean(queue[id]);
                const assigned = activeBranch ? isPluAssignedToBranch(activeBranch, plu.key) : true;
                const eff = activeBranch
                  ? getEffectiveBranchPrice(plu, activeBranch.id)
                  : {
                      price1: plu.price_1,
                      price2: plu.price_2,
                      price3: plu.price_3,
                      isOverride: false,
                    };
                const hasDrift = driftSummary.driftedPluIds.has(id);

                return (
                  <div
                    key={plu.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2 text-xs ${
                      assigned ? "hover:bg-muted/40" : "opacity-50"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate font-medium">
                        <span className="font-mono text-primary">{id}</span>
                        <span className="truncate">{plu.description}</span>
                        {hasDrift && (
                          <span
                            title={t("priceChange.picker.driftTooltip")}
                            className="shrink-0 text-amber-600"
                          >
                            <AlertTriangle className="h-3.5 w-3.5" />
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                        <span>
                          {activeBranch
                            ? t("priceChange.picker.branchLabel")
                            : t("priceChange.picker.globalLabel")}
                          : {formatCents(eff.price1)}
                          {eff.price2 > 0 ? ` · P2: ${formatCents(eff.price2)}` : ""}
                        </span>
                        {activeBranch && (
                          <Badge
                            variant={eff.isOverride ? "warning" : "default"}
                            className="text-[10px]"
                          >
                            {eff.isOverride
                              ? t("priceChange.picker.customBadge")
                              : t("priceChange.picker.globalLabel")}
                          </Badge>
                        )}
                        {activeBranch && eff.isOverride && (
                          <span className="text-[10px] opacity-75">
                            {t("priceChange.picker.globalParenthesis", {
                              price: formatCents(plu.price_1),
                            })}
                          </span>
                        )}
                        {!assigned && (
                          <Badge variant="default">{t("priceChange.picker.notAssigned")}</Badge>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {activeBranch && eff.isOverride && (
                        <Button
                          size="icon"
                          variant="ghost"
                          title={t("priceChange.picker.revertTooltip")}
                          aria-label={t("priceChange.picker.revertTooltip")}
                          onClick={() => void handleRevertBranchOverride(activeBranch, plu)}
                        >
                          <RotateCcw className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant={inQueue ? "secondary" : "outline"}
                        disabled={inQueue || !assigned}
                        onClick={() => addToQueue(plu)}
                      >
                        {inQueue ? t("priceChange.picker.inQueue") : t("priceChange.picker.add")}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Scope + Price Change Queue + Target Scales */}
          <div className="space-y-4 rounded-lg border border-border bg-card p-4 lg:col-span-7 2xl:col-span-8">
            {/* Scope selector */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/20 p-3 text-xs">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-primary" />
                <div>
                  <div className="font-semibold text-foreground">
                    {t("priceChange.scope.title")}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {activeBranch
                      ? t("priceChange.scope.branchHint", {
                          code: activeBranch.code,
                          name: activeBranch.name,
                        })
                      : t("priceChange.scope.globalHint")}
                  </div>
                </div>
              </div>
              <select
                aria-label={t("priceChange.scope.title")}
                value={scope}
                onChange={(ev) => handleScopeChange(ev.target.value)}
                className="rounded border border-border bg-background px-2.5 py-1.5 text-xs font-medium"
              >
                <option value="global">{t("priceChange.scope.globalOption")}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {t("priceChange.scope.branchOption", { code: b.code, name: b.name })}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <DollarSign className="h-4 w-4 text-primary" />
                <h3 className="text-sm font-semibold">
                  {t("priceChange.queue.title", { count: queueList.length })}
                </h3>
              </div>
              {queueList.length > 0 && (
                <div className="flex items-center gap-1.5 text-xs">
                  <input
                    type="number"
                    step="0.5"
                    value={bulkPercent}
                    onChange={(ev) => setBulkPercent(ev.target.value)}
                    className="w-16 rounded border border-border bg-background px-2 py-1 text-right font-mono"
                  />
                  <Button size="sm" variant="outline" onClick={applyPercentToQueue}>
                    <Percent className="h-3 w-3" /> {t("priceChange.queue.applyPercent")}
                  </Button>
                </div>
              )}
            </div>

            {queueList.length === 0 ? (
              <div className="rounded-md border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
                {t("priceChange.queue.emptyPrefix")}{" "}
                <strong className="text-foreground">
                  {activeBranch
                    ? `[${activeBranch.code}] ${activeBranch.name}`
                    : t("priceChange.queue.emptyGlobal")}
                </strong>{" "}
                {t("priceChange.queue.emptySuffix")}{" "}
                <code className="font-mono">CHANGE_PRICE (CMD 5)</code>.
              </div>
            ) : (
              <div className="min-h-[220px] max-h-[38vh] divide-y divide-border overflow-y-auto rounded-md border border-border text-xs">
                {queueList.map((entry) => {
                  const id = pluKeyId(entry.plu.key);
                  const oldVal = entry.basePrice1 / 100;
                  const newVal = Number.parseFloat(entry.newPrice1) || 0;
                  const diffPct = oldVal > 0 ? ((newVal - oldVal) / oldVal) * 100 : 0;
                  return (
                    <div key={id} className="grid grid-cols-12 items-center gap-2 px-3 py-2">
                      <div className="col-span-5 min-w-0">
                        <div className="truncate font-medium">
                          {entry.plu.key.plu} — {entry.plu.description}
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {t("priceChange.queue.previous", { price: oldVal.toFixed(2) })}{" "}
                          {diffPct !== 0 && (
                            <span className={diffPct > 0 ? "text-emerald-600" : "text-destructive"}>
                              ({diffPct > 0 ? "+" : ""}
                              {diffPct.toFixed(1)}%)
                            </span>
                          )}
                        </div>
                      </div>
                      <label className="col-span-3 flex flex-col gap-0.5">
                        <span className="text-[10px] text-muted-foreground">
                          {t("priceChange.queue.newP1")}
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          value={entry.newPrice1}
                          onChange={(ev) =>
                            setQueue((prev) => ({
                              ...prev,
                              [id]: { ...entry, newPrice1: ev.target.value },
                            }))
                          }
                          className="rounded border border-border bg-background px-2 py-1 font-mono"
                        />
                      </label>
                      <label className="col-span-3 flex flex-col gap-0.5">
                        <span className="text-[10px] text-muted-foreground">
                          {t("priceChange.queue.newP2")}
                        </span>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          value={entry.newPrice2}
                          onChange={(ev) =>
                            setQueue((prev) => ({
                              ...prev,
                              [id]: { ...entry, newPrice2: ev.target.value },
                            }))
                          }
                          className="rounded border border-border bg-background px-2 py-1 font-mono"
                        />
                      </label>
                      <div className="col-span-1 flex justify-end">
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => removeFromQueue(id)}
                          title={t("priceChange.queue.removeTooltip")}
                          aria-label={t("priceChange.queue.removeTooltip")}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Target Scales selector */}
            <div className="space-y-2.5 rounded-md border border-border bg-muted/20 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={sendImmediately}
                    onChange={(ev) => setSendImmediately(ev.target.checked)}
                    className="h-4 w-4 accent-primary"
                  />
                  <span>{t("priceChange.targets.sendImmediately")}</span>
                </label>
                {sendImmediately && visibleScales.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setSelectedScaleIds(new Set(visibleScales.map((s) => s.id)))}
                    >
                      {t("priceChange.targets.all", { count: visibleScales.length })}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setSelectedScaleIds(new Set())}
                    >
                      {t("priceChange.targets.none")}
                    </Button>
                  </div>
                )}
              </div>

              {sendImmediately && (
                <>
                  {visibleScales.length === 0 ? (
                    <div className="text-[11px] text-muted-foreground">
                      {t("priceChange.targets.noScales")}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {visibleScales.map((scale) => {
                        const checked = selectedScaleIds.has(scale.id);
                        const branch = branches.find((b) => b.id === scale.branch_id);
                        return (
                          <label
                            key={scale.id}
                            className={`flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1 ${
                              checked
                                ? "border-primary bg-primary/10 text-foreground"
                                : "border-border bg-background text-muted-foreground"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedScaleIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(scale.id)) {
                                    next.delete(scale.id);
                                  } else {
                                    next.add(scale.id);
                                  }
                                  return next;
                                })
                              }
                              className="h-3.5 w-3.5 accent-primary"
                            />
                            <span>{scale.name}</span>
                            {scope === "global" && branch && (
                              <span className="font-mono text-[10px] text-primary">
                                [{branch.code}]
                              </span>
                            )}
                            <span className="font-mono text-[10px] opacity-75">
                              {scale.ip_address}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {isPartialSend && (
                    <div className="flex items-start gap-2 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        <strong>{t("priceChange.targets.partialPrefix")}</strong>{" "}
                        {t("priceChange.targets.partialBody", {
                          selected: selectedVisibleScales.length,
                          total: visibleScales.length,
                        })}{" "}
                        <strong>{t("priceChange.targets.partialTabName")}</strong>
                        {t("priceChange.targets.partialSuffix") === "."
                          ? "."
                          : ` ${t("priceChange.targets.partialSuffix")}`}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex justify-end">
              <Button
                disabled={isApplying || queueList.length === 0}
                onClick={() => void handleApply()}
              >
                {isApplying ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                {sendImmediately
                  ? activeBranch
                    ? t("priceChange.submit.saveBranchAndSend", { code: activeBranch.code })
                    : t("priceChange.submit.saveGlobalAndSend")
                  : activeBranch
                    ? t("priceChange.submit.saveBranchOnly", { code: activeBranch.code })
                    : t("priceChange.submit.saveGlobalOnly")}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        /* Sub-tab 2: Per-branch pricing & partial-send visibility matrix */
        <div className="space-y-3 rounded-lg border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-64">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  value={matrixSearch}
                  onChange={(ev) => setMatrixSearch(ev.target.value)}
                  placeholder={t("priceChange.matrix.searchPlaceholder")}
                  className="w-full rounded-md border border-border bg-background py-1.5 pr-3 pl-8 text-xs"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={onlyDrifted}
                  onChange={(ev) => setOnlyDrifted(ev.target.checked)}
                  className="h-3.5 w-3.5 accent-primary"
                />
                <span>
                  {t("priceChange.matrix.onlyDrifted", {
                    count: driftSummary.driftedPluIds.size,
                  })}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={onlyOverrides}
                  onChange={(ev) => setOnlyOverrides(ev.target.checked)}
                  className="h-3.5 w-3.5 accent-primary"
                />
                <span>{t("priceChange.matrix.onlyOverrides")}</span>
              </label>
            </div>

            {driftSummary.driftedScaleIds.size > 0 && (
              <Button
                size="sm"
                disabled={isSyncingDrifted}
                onClick={() => void handleSyncDriftedScales()}
              >
                {isSyncingDrifted ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {t("priceChange.matrix.syncDrifted", {
                  count: driftSummary.driftedScaleIds.size,
                })}
              </Button>
            )}
          </div>

          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="min-w-[200px] px-3 py-2 font-semibold">
                    {t("priceChange.matrix.colPlu")}
                  </th>
                  <th className="min-w-[110px] px-3 py-2 font-semibold">
                    {t("priceChange.matrix.colGlobalPrice")}
                  </th>
                  {branches.map((branch) => (
                    <th key={branch.id} className="min-w-[210px] px-3 py-2 font-semibold">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-primary">[{branch.code}]</span>
                        <span>{branch.name}</span>
                      </div>
                      <div className="text-[10px] font-normal text-muted-foreground">
                        {t("priceChange.matrix.scalesCount", {
                          count: (scalesByBranch.get(branch.id) ?? []).length,
                        })}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {matrixPlus.length === 0 ? (
                  <tr>
                    <td
                      colSpan={2 + branches.length}
                      className="px-4 py-8 text-center text-muted-foreground"
                    >
                      {t("priceChange.matrix.empty")}
                    </td>
                  </tr>
                ) : (
                  matrixPlus.map((plu) => {
                    const pid = pluKeyId(plu.key);
                    return (
                      <tr key={plu.id} className="align-top hover:bg-muted/20">
                        <td className="px-3 py-2.5">
                          <div className="font-medium">
                            <span className="font-mono text-primary">{pid}</span> {plu.description}
                          </div>
                          {plu.ean && (
                            <div className="font-mono text-[10px] text-muted-foreground">
                              EAN: {plu.ean}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono">
                          <div className="font-semibold">{formatCents(plu.price_1)}</div>
                          {plu.price_2 > 0 && (
                            <div className="text-[10px] text-muted-foreground">
                              P2: {formatCents(plu.price_2)}
                            </div>
                          )}
                        </td>
                        {branches.map((branch) => {
                          const assigned = isPluAssignedToBranch(branch, plu.key);
                          if (!assigned) {
                            return (
                              <td
                                key={branch.id}
                                className="px-3 py-2.5 text-[11px] text-muted-foreground"
                              >
                                {t("priceChange.matrix.notAssigned")}
                              </td>
                            );
                          }
                          const eff = getEffectiveBranchPrice(plu, branch.id);
                          const bScales = scalesByBranch.get(branch.id) ?? [];
                          return (
                            <td key={branch.id} className="space-y-1.5 px-3 py-2.5">
                              <div className="flex items-center justify-between gap-1">
                                <div className="flex items-center gap-1.5 font-mono">
                                  <span className="font-semibold">{formatCents(eff.price1)}</span>
                                  <Badge
                                    variant={eff.isOverride ? "warning" : "default"}
                                    className="text-[10px]"
                                  >
                                    {eff.isOverride
                                      ? t("priceChange.picker.customBadge")
                                      : t("priceChange.picker.globalLabel")}
                                  </Badge>
                                </div>
                                <div className="flex items-center gap-0.5">
                                  {eff.isOverride && (
                                    <button
                                      type="button"
                                      onClick={() => void handleRevertBranchOverride(branch, plu)}
                                      title={t("priceChange.matrix.revertTitle")}
                                      aria-label={t("priceChange.matrix.revertTitle")}
                                      className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openQuickBranchEdit(branch.id, plu)}
                                    title={t("priceChange.matrix.editBranchTitle", {
                                      code: branch.code,
                                      name: branch.name,
                                    })}
                                    className="rounded px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/10"
                                  >
                                    {t("priceChange.matrix.edit")}
                                  </button>
                                </div>
                              </div>

                              {bScales.length === 0 ? (
                                <div className="text-[10px] text-muted-foreground">
                                  {t("priceChange.matrix.noScales")}
                                </div>
                              ) : (
                                <div className="space-y-1">
                                  {bScales.map((scale) => {
                                    const st = getScalePriceStatus(
                                      plu,
                                      scale,
                                      eff.price1,
                                      eff.price2,
                                      eff.isOverride,
                                    );
                                    if (st.kind === "synced") {
                                      return (
                                        <div
                                          key={scale.id}
                                          className="flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400"
                                          title={
                                            st.syncedAt
                                              ? t("priceChange.matrix.syncedAt", {
                                                  date: new Date(st.syncedAt).toLocaleString(),
                                                })
                                              : undefined
                                          }
                                        >
                                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                                          <span className="truncate">{scale.name}:</span>
                                          <span className="font-mono">
                                            {st.syncedP1 !== null
                                              ? formatCents(st.syncedP1)
                                              : formatCents(eff.price1)}
                                          </span>
                                        </div>
                                      );
                                    }
                                    if (st.kind === "drifted") {
                                      return (
                                        <div
                                          key={scale.id}
                                          className="flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-800 dark:text-amber-300"
                                          title={
                                            st.syncedAt
                                              ? t("priceChange.matrix.lastSentAt", {
                                                  date: new Date(st.syncedAt).toLocaleString(),
                                                })
                                              : undefined
                                          }
                                        >
                                          <AlertTriangle className="h-3 w-3 shrink-0" />
                                          <span className="truncate font-medium">
                                            {scale.name}:
                                          </span>
                                          <span className="font-mono">
                                            {st.syncedP1 !== null
                                              ? `${formatCents(st.syncedP1)} ≠ ${formatCents(eff.price1)}`
                                              : t("priceChange.matrix.drifted")}
                                          </span>
                                        </div>
                                      );
                                    }
                                    return (
                                      <div
                                        key={scale.id}
                                        className="flex items-center gap-1 text-[11px] text-muted-foreground"
                                      >
                                        <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/50" />
                                        <span className="truncate">{scale.name}:</span>
                                        <span>{t("priceChange.matrix.unsent")}</span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
