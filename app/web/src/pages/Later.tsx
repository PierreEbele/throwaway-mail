import { Link } from "react-router-dom";
import { EmptyState, ErrorText, PageHeader, Spinner } from "../components/ui";
import { useSnoozed } from "../queries";
import { fullDate } from "../util";
import { useT } from "../i18n";
import { useSnooze } from "./address/SnoozeMenu";

/** Mail put off for later, all addresses together. */
export function LaterPage() {
  const t = useT().later;
  const tc = useT().common;
  const list = useSnoozed();
  const snooze = useSnooze();
  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      {list.isLoading && <Spinner />}
      <ErrorText error={list.error} />
      {list.data?.length === 0 && <EmptyState title={t.empty}>{t.emptyBody}</EmptyState>}
      {!!list.data?.length && (
        <ul className="card divide-y divide-zinc-200 dark:divide-zinc-800">
          {list.data.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <Link className="font-medium break-words hover:underline" to={`/addresses/${m.address_id}?message=${m.id}`}>
                  {m.subject ?? tc.noSubject}
                </Link>
                <p className="truncate text-sm text-zinc-500">
                  {m.site_name} · {m.from_name ?? m.from}
                </p>
              </div>
              <time className="text-sm" dateTime={new Date(m.snoozed_until!).toISOString()}>
                {fullDate(m.snoozed_until)}
              </time>
              <button className="btn-secondary" disabled={snooze.isPending} onClick={() => snooze.mutate({ m, until: null })}>
                {t.now}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
