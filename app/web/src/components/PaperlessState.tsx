import type { MessageSummary } from "../types";
import { useT } from "../i18n";
import { Badge } from "./ui";

const STYLE = { pending: "pending", sent: "verified", refused: "error", failed: "error" } as const;

/** Where a mail stands with Paperless-ngx (nothing for mail that is not sent there). */
export function PaperlessState({ m }: { m: MessageSummary }) {
  const t = useT().messages.paperless;
  if (!m.paperless) return null;
  return (
    <Badge value={STYLE[m.paperless]}>
      <span title={m.paperless_error ?? undefined}>{t[m.paperless]}</span>
    </Badge>
  );
}
