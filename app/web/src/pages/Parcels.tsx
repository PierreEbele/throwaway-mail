import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { del, patch } from "../api";
import type { Parcel } from "../types";
import { Badge, CopyButton, EmptyState, ErrorText, PageHeader, Spinner, useToast } from "../components/ui";
import { invalidate, useParcels } from "../queries";
import { timeAgo } from "../util";
import { useT } from "../i18n";

/** Carrier, number and link to the carrier's site; also shown above the mail that mentions the parcel. */
export function ParcelLine({ p }: { p: Parcel }) {
  const t = useT().parcels;
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm">
      <strong>{t.carriers[p.carrier] ?? p.carrier}</strong>
      <code className="font-mono break-all">{p.number}</code>
      <CopyButton text={p.number} className="btn-ghost px-2 text-xs" />
      {p.url && (
        <a className="btn-secondary px-2 text-xs" href={p.url} target="_blank" rel="noopener noreferrer">
          {t.track}
        </a>
      )}
      {p.delivered_at && <Badge value="verified">{t.delivered}</Badge>}
    </span>
  );
}

export function ParcelsPage() {
  const t = useT().parcels;
  const tc = useT().common;
  const qc = useQueryClient();
  const toast = useToast();
  const list = useParcels();
  const act = useMutation({
    mutationFn: ({ p, remove }: { p: Parcel; remove?: boolean }) =>
      remove ? del(`/v1/parcels/${p.id}`) : patch(`/v1/parcels/${p.id}`, { delivered: !p.delivered_at }),
    onSuccess: () => invalidate(qc, ["parcels"]),
    onError: (e) => toast((e as Error).message, "error"),
  });
  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      {list.isLoading && <Spinner />}
      <ErrorText error={list.error} />
      {list.data?.length === 0 && <EmptyState title={t.empty}>{t.emptyBody}</EmptyState>}
      {!!list.data?.length && (
        <ul className="card divide-y divide-zinc-200 dark:divide-zinc-800">
          {list.data.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 basis-56 space-y-1">
                <ParcelLine p={p} />
                <p className="truncate text-xs text-zinc-500">
                  {p.site_name}
                  {p.message_id && (
                    <>
                      {" · "}
                      <Link className="underline" to={`/addresses/${p.address_id}?message=${p.message_id}`}>
                        {p.subject ?? tc.noSubject}
                      </Link>
                    </>
                  )}
                  {" · "}
                  {t.lastMail(timeAgo(p.last_at))}
                </p>
              </div>
              <button className="btn-secondary" disabled={act.isPending} onClick={() => act.mutate({ p })}>
                {p.delivered_at ? t.notDelivered : t.markDelivered}
              </button>
              <button
                className="btn-ghost"
                aria-label={t.remove(p.number)}
                title={t.remove(p.number)}
                onClick={() => act.mutate({ p, remove: true })}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
