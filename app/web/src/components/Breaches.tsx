import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { post } from "../api";
import type { Breach } from "../types";
import { useToast } from "./ui";
import { invalidate, useBreaches } from "../queries";
import { getLang, useT } from "../i18n";

const day = (iso: string) => new Intl.DateTimeFormat(getLang(), { dateStyle: "medium", timeZone: "UTC" }).format(Date.parse(iso));

function useDismiss() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (b: Breach) => post(`/v1/breaches/${b.id}/dismiss`, {}),
    onSuccess: () => invalidate(qc, ["breaches"]),
    onError: (e) => toast((e as Error).message, "error"),
  });
}

/** Their licence asks for a visible link wherever the data is shown. */
function Source({ href = "https://haveibeenpwned.com/" }: { href?: string }) {
  const t = useT().breaches;
  return (
    <a className="text-xs underline" href={href} target="_blank" rel="noopener noreferrer">
      {t.source}
    </a>
  );
}

/** Breaches of one address, on its page. */
export function BreachBanners({ addressId, onReplace }: { addressId: string; onReplace: () => void }) {
  const t = useT().breaches;
  const dismiss = useDismiss();
  const list = (useBreaches().data?.breaches ?? []).filter((b) => b.address_id === addressId);
  const btn = "rounded border border-red-300 px-2 py-0.5 hover:bg-red-100 dark:border-red-800 dark:hover:bg-red-900/50";
  return list.map((b) => (
    <div
      key={b.id}
      role="alert"
      className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200"
    >
      <p>
        <strong>{(b.confirmed ? t.confirmed : t.possible)(b.title, day(b.breach_date))}</strong> {t.advice}
      </p>
      {b.data.length > 0 && <p className="mt-1 text-xs">{t.data(b.data.join(", "))}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <button className={`${btn} font-semibold`} onClick={onReplace}>
          {t.replace}
        </button>
        <button className={btn} disabled={dismiss.isPending} onClick={() => dismiss.mutate(b)}>
          {t.dismiss}
        </button>
        <Source href={b.url} />
      </div>
    </div>
  ));
}

/** Every breach, on the "This week" page; nothing when the server does not check. */
export function BreachList() {
  const t = useT().breaches;
  const q = useBreaches();
  if (!q.data?.enabled) return null;
  return (
    <section className="card p-5 lg:col-span-2" aria-label={t.title}>
      <h2 className="text-sm font-semibold tracking-wide text-zinc-500 uppercase">{t.title}</h2>
      <p className="mt-1 text-xs text-zinc-500">
        {t.help} <Source />
      </p>
      {q.data.breaches.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500">{t.none}</p>
      ) : (
        <ul className="mt-2 divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
          {q.data.breaches.map((b) => (
            <li key={b.id}>
              <Link to={`/addresses/${b.address_id}`} className="flex flex-wrap items-baseline gap-x-2 py-1.5 hover:underline">
                <span className="font-medium">{b.site_name}</span>
                <span className="min-w-0 flex-1 text-xs text-zinc-500">
                  {(b.confirmed ? t.confirmed : t.possible)(b.title, day(b.breach_date))}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
