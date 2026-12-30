import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { patch, post, put } from "../api";
import type { AgendaItem } from "../types";
import { Badge, CopyButton, EmptyState, ErrorText, PageHeader, Spinner, confirmAction, useToast } from "../components/ui";
import { invalidate, useAgenda } from "../queries";
import { getLang, useT } from "../i18n";

/** "Mon 4 Jan 2027, 09:00 – 10:00", or only the day for an all-day entry. */
export function agendaDate(e: AgendaItem): string {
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

function FeedCard({ token }: { token: string | null }) {
  const t = useT().agenda;
  const qc = useQueryClient();
  const toast = useToast();
  const set = useMutation({
    mutationFn: (enabled: boolean) => post("/v1/agenda/feed", { enabled }),
    onSuccess: () => invalidate(qc, ["agenda"]),
    onError: (e) => toast((e as Error).message, "error"),
  });
  const url = `${location.origin}/feeds/calendar/${token}.ics`;
  return (
    <section className="card mt-6 max-w-xl space-y-3 p-5 text-sm" aria-label={t.feedTitle}>
      <h2 className="font-semibold">{t.feedTitle}</h2>
      <p className="text-zinc-500">{t.feedHelp}</p>
      {token ? (
        <>
          <input className="input font-mono text-xs" readOnly value={url} aria-label={t.feedTitle} onFocus={(e) => e.target.select()} />
          <div className="flex flex-wrap gap-2">
            <CopyButton text={url} label={t.copy} />
            <button className="btn-secondary" onClick={() => confirmAction(t.confirmRenew) && set.mutate(true)}>
              {t.renew}
            </button>
            <button className="btn-ghost text-red-600" onClick={() => set.mutate(false)}>
              {t.disable}
            </button>
          </div>
        </>
      ) : (
        <button className="btn-primary" disabled={set.isPending} onClick={() => set.mutate(true)}>
          {t.enable}
        </button>
      )}
    </section>
  );
}

function ReminderSelect({ days }: { days: number }) {
  const t = useT().agenda;
  const qc = useQueryClient();
  const toast = useToast();
  const set = useMutation({
    mutationFn: (n: number) => put("/v1/agenda/reminder", { days: n }),
    onSuccess: () => invalidate(qc, ["agenda"]),
    onError: (e) => toast((e as Error).message, "error"),
  });
  return (
    <label className="mt-4 flex flex-wrap items-center gap-2 text-sm">
      {t.remind}
      <select className="input w-auto" value={days} disabled={set.isPending} onChange={(e) => set.mutate(Number(e.target.value))}>
        {[...new Set([0, 1, 2, 3, 5, 7, 14, days])]
          .sort((a, b) => a - b)
          .map((n) => (
            <option key={n} value={n}>
              {t.remindDays(n)}
            </option>
          ))}
      </select>
    </label>
  );
}

export function AgendaPage() {
  const t = useT().agenda;
  const q = useAgenda();
  const [all, setAll] = useState(false);
  const items = q.data?.items ?? [];
  const dismissed = items.filter((e) => e.status === "dismissed").length;
  const shown = items.filter((e) => all || e.status !== "dismissed");
  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      {q.isLoading && <Spinner />}
      <ErrorText error={q.error} />
      {q.data && shown.length === 0 && <EmptyState title={t.empty}>{t.emptyBody}</EmptyState>}
      {shown.length > 0 && (
        <ul className="card divide-y divide-zinc-200 dark:divide-zinc-800">
          {shown.map((e) => (
            <li key={e.id} className="px-4 py-3">
              <AgendaLine e={e}>
                <p className="truncate text-xs text-zinc-500">
                  <Link className="underline" to={`/addresses/${e.address_id}${e.message_id ? `?message=${e.message_id}` : ""}`}>
                    {e.site_name}
                  </Link>
                  {e.sender && ` · ${e.sender}`}
                </p>
              </AgendaLine>
            </li>
          ))}
        </ul>
      )}
      {!all && dismissed > 0 && (
        <button className="btn-ghost mt-2 text-sm" onClick={() => setAll(true)}>
          {t.showDismissed(dismissed)}
        </button>
      )}
      {q.data && <ReminderSelect days={q.data.reminder_days} />}
      {q.data && <FeedCard token={q.data.feed_token} />}
    </>
  );
}
