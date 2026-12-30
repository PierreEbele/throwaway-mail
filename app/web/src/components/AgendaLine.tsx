import type { ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { patch } from "../api";
import type { AgendaItem } from "../types";
import { Badge, useToast } from "./ui";
import { invalidate } from "../queries";
import { getLang, useT } from "../i18n";

/** "Mon 4 Jan 2027, 09:00 – 10:00", or only the day for an all-day entry. */
function agendaDate(e: AgendaItem): string {
  const lang = getLang();
  const date = { weekday: "short", day: "numeric", month: "short", year: "numeric" } as const;
  if (e.day) return new Intl.DateTimeFormat(lang, { ...date, timeZone: "UTC" }).format(e.starts_at);
  const f = new Intl.DateTimeFormat(lang, { ...date, hour: "2-digit", minute: "2-digit" });
  return e.ends_at ? f.formatRange(e.starts_at, e.ends_at) : f.format(e.starts_at);
}

function useSetStatus() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ e, status }: { e: AgendaItem; status: "added" | "dismissed" }) => patch(`/v1/agenda/${e.id}`, { status }),
    onSuccess: () => invalidate(qc, ["agenda"]),
    onError: (e) => toast((e as Error).message, "error"),
  });
}

/** One entry with its buttons; also shown above the mail it comes from. */
export function AgendaLine({ e, children }: { e: AgendaItem; children?: ReactNode }) {
  const t = useT().agenda;
  const set = useSetStatus();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1 basis-56">
        <p className={`font-medium break-words ${e.status === "cancelled" ? "line-through" : ""}`}>
          {e.kind === "trial_end" ? t.trialEnd(e.site_name) : e.kind === "renewal" ? t.renewal(e.site_name) : e.title}
        </p>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          <time dateTime={e.day ?? new Date(e.starts_at).toISOString()}>{agendaDate(e)}</time>
          {e.recurring && ` · ${t.recurring}`}
          {e.location && ` · ${e.location}`}
        </p>
        {children}
      </div>
      {e.status === "cancelled" ? (
        <Badge value="error">{t.cancelled}</Badge>
      ) : (
        <>
          {e.status === "added" ? (
            <Badge value="verified">{t.added}</Badge>
          ) : (
            <button className="btn-primary" disabled={set.isPending} onClick={() => set.mutate({ e, status: "added" })}>
              {e.status === "dismissed" ? t.restore : t.add}
            </button>
          )}
          {e.status !== "dismissed" && (
            <button className="btn-ghost" disabled={set.isPending} onClick={() => set.mutate({ e, status: "dismissed" })}>
              {t.dismiss}
            </button>
          )}
        </>
      )}
    </div>
  );
}
