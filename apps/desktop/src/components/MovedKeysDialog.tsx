import type { MovedKey } from "@openscale/client";
import { Button, Dialog } from "@openscale/ui";
import { useTranslation } from "react-i18next";

interface MovedKeysDialogProps {
  moved: MovedKey[];
  onCancel: () => void;
  onContinue: (useNewNumbers: boolean) => void;
}

const MAX_EXAMPLES = 8;

/** Asks what to do with the products of a file that still uses old department numbers. */
export function MovedKeysDialog({ moved, onCancel, onContinue }: MovedKeysDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog
      open
      onClose={onCancel}
      title={t("movedKeys.title")}
      description={t("movedKeys.description", { count: moved.length })}
      closeLabel={t("common.close")}
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => onContinue(false)}>
            {t("movedKeys.keep")}
          </Button>
          <Button size="sm" onClick={() => onContinue(true)}>
            {t("movedKeys.useNew")}
          </Button>
        </>
      }
    >
      <ul className="space-y-1 font-mono text-xs">
        {moved.slice(0, MAX_EXAMPLES).map((m) => (
          <li key={`${m.from.did}:${m.from.plu}`}>
            {m.from.did}:{m.from.plu} → {m.to.did}:{m.to.plu}
          </li>
        ))}
        {moved.length > MAX_EXAMPLES && <li>…</li>}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">{t("movedKeys.keepHint")}</p>
    </Dialog>
  );
}
