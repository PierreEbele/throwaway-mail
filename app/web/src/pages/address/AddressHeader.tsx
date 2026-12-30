import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { del } from "../../api";
import type { Address } from "../../types";
import { Badge, CopyButton, DropdownMenu, confirmAction, useToast, type MenuAction } from "../../components/ui";
import { useT } from "../../i18n";
import { PinIcon } from "../../components/icons";
import { invalidate } from "../../queries";
import { hostOf, timeAgo } from "../../util";
import { DOT, useCategories } from "../mailbox/shared";
import { ExpiryBanner, LeakBanner, NoMailBanner } from "./Banners";
import { useReplace, useSiteRejected } from "./hooks";
import { BreachBanners } from "../../components/Breaches";

/** Title, address, actions (pin, category, pause, delete) and the status banners. */
export function AddressHeader({
  a,
  back,
  onUpdate,
  onEdit,
}: {
  a: Address;
  back: string;
  onUpdate: (body: Record<string, unknown>) => void;
  onEdit: () => void;
}) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const categories = useCategories();
  const rejected = useSiteRejected(a);
  const replace = useReplace(a);
  const t = useT().addressHeader;
  const tc = useT().common;
  const tm = useT().mailbox;
  const remove = useMutation({
    mutationFn: () => del(`/v1/addresses/${a.id}`),
    onSuccess: () => {
      invalidate(qc, ["addresses"]);
      toast(t.deleted, "success");
      nav(back);
    },
  });
  return (
    <div>
      <Link to={back} className="text-sm text-zinc-500 hover:text-zinc-900 lg:hidden dark:hover:text-zinc-100">
        {t.back}
      </Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
            {a.site_name} {a.status !== "active" && <Badge value={a.status} />}
            {a.paperless && (
              <span
                className="rounded bg-teal-100 px-1 text-sm font-medium text-teal-800 dark:bg-teal-950 dark:text-teal-300"
                title={tm.paperlessTitle}
              >
                Paperless
              </span>
            )}
          </h1>
          {a.site_url && (
            <a
              href={a.site_url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-zinc-900 underline-offset-2 hover:underline dark:text-zinc-100"
            >
              {hostOf(a.site_url)} ↗
            </a>
          )}
          {a.label && <p className="text-sm text-zinc-500">{a.label}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="rounded bg-zinc-100 px-2 py-1 font-mono text-base break-all dark:bg-zinc-800">{a.email}</code>
            <CopyButton text={a.email} label={t.copyAddress} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={`btn-secondary px-2 ${a.pinned ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-500"}`}
            onClick={() => onUpdate({ pinned: !a.pinned })}
            aria-pressed={a.pinned}
            title={a.pinned ? t.unpin : t.pinTop}
          >
            <PinIcon filled={a.pinned} /> {a.pinned ? t.pinned : t.pin}
          </button>
          <label className="sr-only" htmlFor="addr-category">
            {t.category}
          </label>
          <span className="relative inline-flex items-center">
            {a.category_id && categories.data?.find((c) => c.id === a.category_id) && (
              <span
                className={`pointer-events-none absolute left-2.5 size-2 rounded-full ${DOT[categories.data.find((c) => c.id === a.category_id)!.color]}`}
              />
            )}
            <select
              id="addr-category"
              className={`input w-auto py-1.5 ${a.category_id ? "pl-6" : ""}`}
              value={a.category_id ?? ""}
              onChange={(e) => onUpdate({ category_id: e.target.value || null })}
            >
              <option value="">{t.noCategory}</option>
              {(categories.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </span>
          <DropdownMenu
            label={
              <>
                <span className="sr-only">{t.moreActions}</span>
                <span aria-hidden>{t.more}</span>
                <svg viewBox="0 0 20 20" className="size-4" fill="currentColor" aria-hidden>
                  <path d="M5.3 7.3a1 1 0 0 1 1.4 0L10 10.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 0-1.4z" />
                </svg>
              </>
            }
            items={
              [
                { label: t.editSite, onSelect: onEdit },
                a.status === "active"
                  ? { label: t.pause, onSelect: () => onUpdate({ status: "paused" }) }
                  : { label: a.status === "archived" ? t.unarchive : t.resume, onSelect: () => onUpdate({ status: "active" }) },
                ...(a.status !== "archived" ? [{ label: t.archive, onSelect: () => onUpdate({ status: "archived" }) }] : []),
                ...(!a.site_rejected ? [{ label: t.rejected, onSelect: rejected }] : []),
                "sep",
                {
                  label: t.delete,
                  danger: true,
                  onSelect: () => confirmAction(t.confirmDelete(a.email, a.message_count)) && remove.mutate(),
                },
              ] satisfies MenuAction[]
            }
          />
        </div>
      </div>
      {a.status !== "active" && (
        <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">{t.inactive(tc.status[a.status] ?? a.status)}</p>
      )}
      {a.expires_at && a.status !== "archived" && <ExpiryBanner a={a} />}
      {a.burned && a.status !== "active" && (
        <p className="mt-1 text-sm text-zinc-500">
          {t.burned(timeAgo(a.burned.at))}{" "}
          {a.burned.reason === "after_code"
            ? t.burnedCode
            : a.burned.reason === "max_messages"
              ? t.burnedMax(a.max_messages ?? 0)
              : a.burned.reason === "expired"
                ? t.burnedExpired
                : t.burnedPanic}
        </p>
      )}
      {a.no_mail_warning && !a.site_rejected && <NoMailBanner a={a} />}
      {a.site_rejected && <p className="mt-2 text-sm text-zinc-500">{t.reported(a.site_name, a.domain)}</p>}
      {a.leak && <LeakBanner a={a} onPause={() => onUpdate({ status: "paused" })} />}
      <BreachBanners addressId={a.id} onReplace={replace} />
    </div>
  );
}
