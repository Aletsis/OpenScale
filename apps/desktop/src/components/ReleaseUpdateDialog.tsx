import type { ReleaseCheckResult } from "@openscale/client";
import { Badge, Button, Dialog } from "@openscale/ui";
import { ArrowRight, Download, ExternalLink, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface ReleaseUpdateDialogProps {
  open: boolean;
  onClose: () => void;
  result: ReleaseCheckResult | null;
  isChecking: boolean;
  onRecheck: () => void;
  onOpenUrl: (url: string) => void;
}

function formatFileSize(bytes: number): string | null {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  const kb = bytes / 1024;
  return `${Math.round(kb)} KB`;
}

export function ReleaseUpdateDialog({
  open,
  onClose,
  result,
  isChecking,
  onRecheck,
  onOpenUrl,
}: ReleaseUpdateDialogProps) {
  const { t, i18n } = useTranslation();

  if (!result) {
    return null;
  }

  const { currentVersion, latestVersion, release, recommendedAsset } = result;
  const formattedDate = release.publishedAt
    ? new Intl.DateTimeFormat(i18n.language, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(release.publishedAt))
    : null;
  const assetSize = recommendedAsset ? formatFileSize(recommendedAsset.size) : null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={t("updates.dialogTitle", { version: latestVersion })}
      description={t("updates.dialogDescription")}
      closeLabel={t("updates.close")}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="ghost" onClick={onRecheck} disabled={isChecking}>
            <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? "animate-spin" : ""}`} />
            {isChecking ? t("updates.checking") : t("updates.recheck")}
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={recommendedAsset ? "outline" : "default"}
              onClick={() => onOpenUrl(release.htmlUrl)}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {t("updates.viewOnGithub")}
            </Button>
            {recommendedAsset && (
              <Button size="sm" onClick={() => onOpenUrl(recommendedAsset.downloadUrl)}>
                <Download className="h-3.5 w-3.5" />
                {t("updates.downloadInstaller", { name: recommendedAsset.name })}
                {assetSize ? ` (${assetSize})` : ""}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 p-3">
          <div className="flex items-center gap-3">
            <div>
              <p className="text-[11px] text-muted-foreground">
                {t("updates.currentVersionLabel")}
              </p>
              <Badge variant="default" className="mt-1 font-mono text-xs">
                v{currentVersion}
              </Badge>
            </div>
            <ArrowRight className="h-4 w-4 text-muted-foreground" />
            <div>
              <p className="text-[11px] text-muted-foreground">{t("updates.latestVersionLabel")}</p>
              <Badge variant="success" className="mt-1 font-mono text-xs">
                v{latestVersion}
              </Badge>
            </div>
          </div>
          {formattedDate && (
            <div className="text-right">
              <p className="text-[11px] text-muted-foreground">{t("updates.publishedAtLabel")}</p>
              <p className="mt-0.5 text-xs font-medium">{formattedDate}</p>
            </div>
          )}
        </div>

        <div>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">
            {t("updates.releaseNotesLabel")}
          </p>
          <div className="max-h-72 overflow-y-auto rounded-lg border border-border bg-background p-3 text-xs leading-relaxed whitespace-pre-wrap">
            {release.body || t("updates.noReleaseNotes")}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
