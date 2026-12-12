import type { ReleaseCheckResult } from "@openscale/client";
import { Button } from "@openscale/ui";
import {
  Archive,
  ArrowUpCircle,
  BarChart3,
  Barcode,
  Database,
  DollarSign,
  FileCode2,
  Globe,
  History,
  Keyboard,
  Layers,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Scale as ScaleIcon,
  Settings,
  Sun,
  Users,
  Wrench,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Tab } from "../app-helpers.js";

export interface AppSidebarProps {
  activeTab: Tab;
  onSelectTab: (tab: Tab) => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  scalesCount: number;
  offlineScalesCount: number;
  plusCount: number;
  pendingSyncCount: number;
  syncHistoryCount: number;
  currentAppVersion: string;
  hasUpdateAvailable: boolean;
  releaseCheck: ReleaseCheckResult | null;
  isCheckingRelease: boolean;
  onOpenReleaseDialog: () => void;
  onManualReleaseCheck: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  onToggleLanguage: () => void;
}

export function AppSidebar({
  activeTab,
  onSelectTab,
  sidebarCollapsed,
  onToggleSidebar,
  scalesCount,
  offlineScalesCount,
  plusCount,
  pendingSyncCount,
  syncHistoryCount,
  currentAppVersion,
  hasUpdateAvailable,
  releaseCheck,
  isCheckingRelease,
  onOpenReleaseDialog,
  onManualReleaseCheck,
  darkMode,
  onToggleTheme,
  onToggleLanguage,
}: AppSidebarProps) {
  const { t, i18n } = useTranslation();

  return (
    <aside
      className={`flex shrink-0 flex-col border-r border-border bg-card transition-[width,padding] duration-200 ${
        sidebarCollapsed ? "w-16 p-2" : "w-56 p-3 lg:w-64 lg:p-4"
      }`}
    >
      <div
        className={`mb-5 flex items-center ${
          sidebarCollapsed ? "flex-col gap-2" : "justify-between gap-2 px-1"
        }`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <ScaleIcon className="h-5 w-5" />
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <h1 className="text-base font-bold tracking-tight leading-tight">{t("app.name")}</h1>
              <p className="truncate text-[11px] text-muted-foreground" title={t("app.tagline")}>
                {t("app.tagline")}
              </p>
            </div>
          )}
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 w-7 shrink-0 p-0 text-muted-foreground hover:text-foreground"
          onClick={onToggleSidebar}
          aria-label={sidebarCollapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
          title={sidebarCollapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </Button>
      </div>

      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
        <Button
          variant={activeTab === "scales" ? "default" : "ghost"}
          className={sidebarCollapsed ? "relative justify-center px-0" : "justify-between"}
          onClick={() => onSelectTab("scales")}
          title={sidebarCollapsed ? `${t("nav.scales")} (${scalesCount})` : undefined}
          aria-label={t("nav.scales")}
        >
          <span className="flex min-w-0 items-center gap-2">
            <ScaleIcon className="h-4 w-4 shrink-0" />
            {!sidebarCollapsed && <span className="truncate">{t("nav.scales")}</span>}
          </span>
          {sidebarCollapsed ? (
            offlineScalesCount > 0 && (
              <span
                className="absolute top-1.5 right-1.5 inline-flex h-2 w-2 rounded-full bg-destructive"
                title={`${offlineScalesCount} ${t("scales.stats.offline").toLowerCase()}`}
              />
            )
          ) : (
            <span className="flex shrink-0 items-center gap-1.5">
              {offlineScalesCount > 0 && (
                <span
                  className="inline-flex h-2 w-2 rounded-full bg-destructive"
                  title={`${offlineScalesCount} ${t("scales.stats.offline").toLowerCase()}`}
                />
              )}
              <span
                className={
                  activeTab === "scales"
                    ? "rounded-full bg-primary-foreground/20 px-2 py-0.5 text-[11px] font-semibold tabular-nums"
                    : "rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground tabular-nums"
                }
              >
                {scalesCount}
              </span>
            </span>
          )}
        </Button>
        <Button
          variant={activeTab === "catalog" ? "default" : "ghost"}
          className={sidebarCollapsed ? "justify-center px-0" : "justify-between"}
          onClick={() => onSelectTab("catalog")}
          title={sidebarCollapsed ? `${t("nav.catalog")} (${plusCount})` : undefined}
          aria-label={t("nav.catalog")}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Database className="h-4 w-4 shrink-0" />
            {!sidebarCollapsed && <span className="truncate">{t("nav.catalog")}</span>}
          </span>
          {!sidebarCollapsed && (
            <span
              className={
                activeTab === "catalog"
                  ? "shrink-0 rounded-full bg-primary-foreground/20 px-2 py-0.5 text-[11px] font-semibold tabular-nums"
                  : "shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground tabular-nums"
              }
            >
              {plusCount}
            </span>
          )}
        </Button>
        <Button
          variant={activeTab === "priceChange" ? "default" : "ghost"}
          className={sidebarCollapsed ? "justify-center px-0" : "justify-start"}
          onClick={() => onSelectTab("priceChange")}
          title={sidebarCollapsed ? t("nav.priceChange") : undefined}
          aria-label={t("nav.priceChange")}
        >
          <DollarSign className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span className="truncate">{t("nav.priceChange")}</span>}
        </Button>
        <Button
          variant={activeTab === "sync" ? "default" : "ghost"}
          className={sidebarCollapsed ? "relative justify-center px-0" : "justify-between"}
          onClick={() => onSelectTab("sync")}
          title={
            sidebarCollapsed
              ? `${t("nav.sync")} (${pendingSyncCount > 0 ? `${pendingSyncCount}!` : syncHistoryCount})`
              : undefined
          }
          aria-label={t("nav.sync")}
        >
          <span className="flex min-w-0 items-center gap-2">
            <History className="h-4 w-4 shrink-0" />
            {!sidebarCollapsed && <span className="truncate">{t("nav.sync")}</span>}
          </span>
          {sidebarCollapsed ? (
            pendingSyncCount > 0 && (
              <span className="absolute top-1.5 right-1.5 inline-flex h-2 w-2 rounded-full bg-amber-500" />
            )
          ) : (
            <span
              className={
                pendingSyncCount > 0
                  ? "shrink-0 rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-600 tabular-nums dark:text-amber-400"
                  : activeTab === "sync"
                    ? "shrink-0 rounded-full bg-primary-foreground/20 px-2 py-0.5 text-[11px] font-semibold tabular-nums"
                    : "shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground tabular-nums"
              }
              title={
                pendingSyncCount > 0
                  ? `${pendingSyncCount} envío(s) pendiente(s) o rechazado(s)`
                  : undefined
              }
            >
              {pendingSyncCount > 0 ? `${pendingSyncCount}!` : syncHistoryCount}
            </span>
          )}
        </Button>
        <Button
          variant={activeTab === "operators" ? "default" : "ghost"}
          className={sidebarCollapsed ? "justify-center px-0" : "justify-start"}
          onClick={() => onSelectTab("operators")}
          title={sidebarCollapsed ? t("nav.operators") : undefined}
          aria-label={t("nav.operators")}
        >
          <Users className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span className="truncate">{t("nav.operators")}</span>}
        </Button>
        <Button
          variant={activeTab === "masterTables" ? "default" : "ghost"}
          className={sidebarCollapsed ? "justify-center px-0" : "justify-start"}
          onClick={() => onSelectTab("masterTables")}
          title={sidebarCollapsed ? t("nav.masterTables") : undefined}
          aria-label={t("nav.masterTables")}
        >
          <Layers className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span className="truncate">{t("nav.masterTables")}</span>}
        </Button>
        <Button
          variant={activeTab === "reports" ? "default" : "ghost"}
          className={sidebarCollapsed ? "justify-center px-0" : "justify-start"}
          onClick={() => onSelectTab("reports")}
          title={sidebarCollapsed ? t("nav.reports") : undefined}
          aria-label={t("nav.reports")}
        >
          <BarChart3 className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span className="truncate">{t("nav.reports")}</span>}
        </Button>
        <Button
          variant={activeTab === "service" ? "default" : "ghost"}
          className={sidebarCollapsed ? "justify-center px-0" : "justify-start"}
          onClick={() => onSelectTab("service")}
          title={sidebarCollapsed ? t("nav.service") : undefined}
          aria-label={t("nav.service")}
        >
          <Wrench className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span className="truncate">{t("nav.service")}</span>}
        </Button>
        <Button
          variant={activeTab === "barcodes" ? "default" : "ghost"}
          className={sidebarCollapsed ? "justify-center px-0" : "justify-start"}
          onClick={() => onSelectTab("barcodes")}
          title={sidebarCollapsed ? t("nav.barcodes") : undefined}
          aria-label={t("nav.barcodes")}
        >
          <Barcode className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span className="truncate">{t("nav.barcodes")}</span>}
        </Button>
        <Button
          variant={activeTab === "labels" ? "default" : "ghost"}
          className={sidebarCollapsed ? "justify-center px-0" : "justify-start"}
          onClick={() => onSelectTab("labels")}
          title={sidebarCollapsed ? t("nav.labels") : undefined}
          aria-label={t("nav.labels")}
        >
          <FileCode2 className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span className="truncate">{t("nav.labels")}</span>}
        </Button>
        <Button
          variant={activeTab === "keyboards" ? "default" : "ghost"}
          className={sidebarCollapsed ? "justify-center px-0" : "justify-start"}
          onClick={() => onSelectTab("keyboards")}
          title={sidebarCollapsed ? t("nav.keyboards") : undefined}
          aria-label={t("nav.keyboards")}
        >
          <Keyboard className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span className="truncate">{t("nav.keyboards")}</span>}
        </Button>
        <Button
          variant={activeTab === "settings" ? "default" : "ghost"}
          className={sidebarCollapsed ? "justify-center px-0" : "justify-start"}
          onClick={() => onSelectTab("settings")}
          title={sidebarCollapsed ? t("nav.settings") : undefined}
          aria-label={t("nav.settings")}
        >
          <Settings className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span className="truncate">{t("nav.settings")}</span>}
        </Button>
        <Button
          variant={activeTab === "backups" ? "default" : "ghost"}
          className={sidebarCollapsed ? "justify-center px-0" : "justify-start"}
          onClick={() => onSelectTab("backups")}
          title={sidebarCollapsed ? t("nav.backups") : undefined}
          aria-label={t("nav.backups")}
        >
          <Archive className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span className="truncate">{t("nav.backups")}</span>}
        </Button>
      </nav>

      <div className="mt-auto space-y-2 border-t border-border pt-3">
        {!sidebarCollapsed && (
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="font-mono text-[11px] text-muted-foreground">
              v{currentAppVersion}
            </span>
            {hasUpdateAvailable && releaseCheck ? (
              <Button
                size="sm"
                variant="default"
                className="h-6 gap-1 px-2 text-[11px]"
                onClick={onOpenReleaseDialog}
                title={t("updates.bannerTitle", { latest: releaseCheck.latestVersion })}
              >
                <ArrowUpCircle className="h-3 w-3" />
                {t("updates.availableShort", { version: releaseCheck.latestVersion })}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground"
                onClick={onManualReleaseCheck}
                disabled={isCheckingRelease}
                title={t("updates.checkNow")}
                aria-label={t("updates.checkNow")}
              >
                <RefreshCw className={`h-3 w-3 ${isCheckingRelease ? "animate-spin" : ""}`} />
              </Button>
            )}
          </div>
        )}
        <div
          className={
            sidebarCollapsed ? "flex flex-col items-center gap-1.5" : "flex items-center gap-2"
          }
        >
          {sidebarCollapsed && hasUpdateAvailable && releaseCheck && (
            <Button
              size="sm"
              variant="default"
              className="h-8 w-8 p-0"
              onClick={onOpenReleaseDialog}
              title={t("updates.bannerTitle", { latest: releaseCheck.latestVersion })}
              aria-label={t("updates.bannerTitle", { latest: releaseCheck.latestVersion })}
            >
              <ArrowUpCircle className="h-4 w-4" />
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className={sidebarCollapsed ? "h-8 w-8 p-0" : "flex-1"}
            onClick={onToggleLanguage}
            title={`${t("common.language")}: ${i18n.language.toUpperCase()}`}
            aria-label={t("common.language")}
          >
            <Globe className="h-3.5 w-3.5" />
            {!sidebarCollapsed && i18n.language.toUpperCase()}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={sidebarCollapsed ? "h-8 w-8 p-0" : undefined}
            onClick={onToggleTheme}
            aria-label={darkMode ? t("common.lightMode") : t("common.darkMode")}
            title={darkMode ? t("common.lightMode") : t("common.darkMode")}
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    </aside>
  );
}
