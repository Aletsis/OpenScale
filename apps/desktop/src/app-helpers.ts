import type { DiscoveredScale, Scale } from "@openscale/client";

export type Tab =
  | "scales"
  | "catalog"
  | "priceChange"
  | "operators"
  | "masterTables"
  | "reports"
  | "service"
  | "labels"
  | "keyboards"
  | "barcodes"
  | "settings"
  | "backups"
  | "sync";

export interface SyncHistoryEntry {
  id: string;
  timestamp: string;
  operation: "delta" | "full" | "import" | "discover" | "connection";
  target: string;
  status: "success" | "warning" | "error";
  details: string;
}

export const SYNC_HISTORY_STORAGE_KEY = "openscale.syncHistory";
export const DISMISSED_RELEASE_STORAGE_KEY = "openscale.dismissedReleaseVersion";
export const SIDEBAR_COLLAPSED_STORAGE_KEY = "openscale.sidebarCollapsed";
export const RELEASE_CHECK_STALE_MS = 6 * 60 * 60 * 1000;
export const MAX_SYNC_HISTORY = 50;

export const INPUT_CLASS =
  "w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground transition-colors placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

export function triggerBlobDownload(data: BlobPart, filename: string, mimeType: string) {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function isScaleRegistered(candidate: DiscoveredScale, registered: Scale[]): boolean {
  return registered.some((scale) => {
    if (scale.ip_address === candidate.ip_address && scale.data_port === candidate.data_port) {
      return true;
    }
    if (
      candidate.serial_number &&
      scale.serial_number &&
      candidate.serial_number === scale.serial_number
    ) {
      return true;
    }
    if (candidate.mac_address && scale.mac_address && candidate.mac_address === scale.mac_address) {
      return true;
    }
    return false;
  });
}

export function loadSyncHistory(): SyncHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(SYNC_HISTORY_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SyncHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveSyncHistory(entries: SyncHistoryEntry[]) {
  try {
    window.localStorage.setItem(SYNC_HISTORY_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}
