import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { del, get, patch } from "../../api";
import type { MessageFull } from "../../types";
import { Badge, CopyButton, ErrorText, Spinner, confirmAction, useToast } from "../../components/ui";
import { PaperlessState } from "../../components/PaperlessState";
import { MailText } from "../../components/MailLinks";
import { PaperclipIcon, ShieldIcon } from "../../components/icons";
import { invalidate, invalidateMessage, useAgenda, useParcels } from "../../queries";
import { formatBytes, formatNumber, fullDate } from "../../util";
import { useT } from "../../i18n";
import { AgendaLine } from "../../components/AgendaLine";
import { ParcelLine } from "../../components/ParcelLine";
import { SnoozeMenu, useSnooze } from "./SnoozeMenu";
import { UnsubscribeButton } from "./UnsubscribeButton";

export const IFRAME_CSP = "default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'; font-src data:";

export function emailDoc(html: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${IFRAME_CSP}"><base target="_blank"><style>body{margin:0;padding:20px 24px;font:15px/1.6 system-ui,sans-serif;color:#1f2937;background:#fff;word-wrap:break-word}img{max-width:100%;height:auto}</style></head><body>${html}</body></html>`;
}

/** Coloured initial of the sender, as mail clients show next to the sender's name. */
function SenderAvatar({ name }: { name: string }) {
  const hues = [
    "bg-sky-600",
    "bg-emerald-600",
    "bg-amber-600",
    "bg-rose-600",
    "bg-violet-600",
    "bg-teal-600",
    "bg-orange-600",
    "bg-indigo-600",
  ];
  const hue = hues[[...name].reduce((h, ch) => h + ch.charCodeAt(0), 0) % hues.length];
  return (
    <span
      aria-hidden
      className={`grid size-10 shrink-0 place-items-center rounded-full text-base font-semibold text-white uppercase ${hue}`}
    >
      {name.replace(/[^\p{L}\p{N}]/gu, "").charAt(0) || "?"}
    </span>
  );
}

/**
 * One message. `fill` (the reading view) lets the body take the remaining height, so only the mail scrolls.
 * `to` is the alias the mail was sent to.
 */
export function MessageView({ id, onGone, fill, to }: { id: string; onGone: () => void; fill?: boolean; to?: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const tm = useT().messages.view;
  const tc = useT().common;
  const tl = useT().later;
  const snooze = useSnooze();
  const dates = (useAgenda().data?.items ?? []).filter((e) => e.message_id === id);
  const parcels = (useParcels().data ?? []).filter((p) => p.message_id === id);
  const formatSize = (n: number) => (n < 1024 ? tm.bytes(formatNumber(n)) : formatBytes(n));
  const refresh = (addressId: string) => invalidateMessage(qc, id, addressId);
  const archive = useMutation({
    mutationFn: (archived: boolean) => patch(`/v1/messages/${id}`, { archived }),
    onSuccess: (_r, archived) => {
      refresh(msg.data!.address_id);
      toast(archived ? tm.archived : tm.unarchived, "success");
      onGone();
    },
  });
  const remove = useMutation({
    mutationFn: () => del(`/v1/messages/${id}`),
    onSuccess: () => {
      refresh(msg.data!.address_id);
      toast(tm.deleted, "success");
      onGone();
    },
  });
  const msg = useQuery({
    queryKey: ["message", id],
    queryFn: () => get<{ message: MessageFull }>(`/v1/messages/${id}`).then((r) => r.message),
  });
  const [mode, setMode] = useState<"html" | "text" | "headers">("html");
  const m = msg.data;
  useEffect(() => {
    if (m && !m.read_at) {
      patch(`/v1/messages/${m.id}`, { read: true }).then(() => invalidate(qc, ["messages", m.address_id], ["addresses"]));
    }
  }, [m, qc]);
  useEffect(() => {
    if (m && !m.html) setMode("text");
  }, [m]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (!m || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.metaKey || e.ctrlKey) return;
      if (e.key === "e") archive.mutate(!m.archived_at);
      if (e.key === "Delete" && window.confirm(tm.confirmDelete)) remove.mutate();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [m, archive, remove, tm]);
  if (msg.isLoading) return <Spinner />;
  if (msg.error || !m) return <ErrorText error={msg.error} />;
  const blocked = m.html?.includes("data-blocked-src");
  const allPass = (["spf", "dkim", "dmarc"] as const).every((k) => m.auth[k] === "pass");
  const sender = m.from_name || m.from || "?";
  const bodyHeight = fill ? "min-h-96 flex-1" : "h-[60vh]";
  return (
    <div className={fill ? "flex flex-1 flex-col gap-4" : "space-y-3"}>
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h3 className={`font-semibold tracking-tight break-words ${fill ? "text-2xl" : "text-lg"}`}>{m.subject ?? tc.noSubject}</h3>
          <div className="flex gap-1">
            {!m.quarantined_at && <SnoozeMenu m={m} onDone={onGone} />}
            <button className="btn-secondary" onClick={() => archive.mutate(!m.archived_at)} title={tm.shortcutE}>
              {m.archived_at ? tm.moveToInbox : tm.archive}
            </button>
            <button
              className="btn-ghost text-red-600"
              onClick={() => confirmAction(tm.confirmDelete) && remove.mutate()}
              title={tm.shortcutDel}
            >
              {tm.delete}
            </button>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <SenderAvatar name={sender} />
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate">
              <span className="font-semibold">{sender}</span>
              {m.from_name && m.from && <span className="text-zinc-500"> &lt;{m.from}&gt;</span>}
            </p>
            <p className="truncate text-zinc-500">
              {to && tm.to(to)}
              {m.forwarded && tm.forwardedTo(m.forward_to ?? "")}
            </p>
          </div>
          <time className="shrink-0 text-xs text-zinc-500" dateTime={new Date(m.received_at).toISOString()}>
            {fullDate(m.received_at)}
          </time>
        </div>
        <p className="flex flex-wrap gap-2 text-xs">
          <PaperlessState m={m} />
          {allPass ? (
            <Badge value="verified">
              <span title={tm.verifiedTitle}>✓ {tm.verified}</span>
            </Badge>
          ) : (
            (["spf", "dkim", "dmarc"] as const).map((k) => (
              <Badge key={k} value={m.auth[k] === "pass" ? "verified" : m.auth[k] ? "error" : "archived"}>
                {k.toUpperCase()}: {m.auth[k] ?? tm.na}
              </Badge>
            ))
          )}
        </p>
      </header>
      {m.paperless_error && <p className="text-sm whitespace-pre-line text-red-700 dark:text-red-300">{m.paperless_error}</p>}
      {m.snoozed_until && (
        <p role="status" className="text-sm text-zinc-600 dark:text-zinc-400">
          {tl.backOn(fullDate(m.snoozed_until))}{" "}
          <button className="underline" onClick={() => snooze.mutate({ m, until: null })}>
            {tl.now}
          </button>
        </p>
      )}
      {m.quarantined_at && (
        <div
          role="status"
          className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <strong>{tm.quarantined}</strong> {tm.quarantinedText}{" "}
          <Link className="underline" to="/quarantine">
            {tm.release}
          </Link>
          .
        </div>
      )}
      {m.matched_rules.length > 0 && (
        <p className="text-xs text-zinc-500">
          {tm.rulesApplied(m.matched_rules.map((r) => r.name).join(", "))}{" "}
          <Link className="underline" to="/rules">
            {tm.manageRules}
          </Link>
        </p>
      )}
      {m.auth_warning && (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200"
        >
          <strong>{tm.phishing}</strong> {m.auth_warning === "lookalike" ? tm.lookalike(m.from ?? "?") : tm.authFailed}
        </div>
      )}
      {(m.trackers_removed > 0 || m.unsubscribe) && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          {m.trackers_removed > 0 && (
            <span title={tm.trackersTitle}>
              <ShieldIcon /> {tm.trackers(m.trackers_removed)}
            </span>
          )}
          {m.unsubscribe && <UnsubscribeButton m={m} />}
        </div>
      )}
      {m.attachments.some((x) => !x.inline) && (
        <ul className="flex flex-wrap gap-2 text-xs" aria-label={tm.attachments}>
          {m.attachments
            .filter((x) => !x.inline)
            .map((x, i) => (
              <li
                key={i}
                className="rounded border border-zinc-200 px-2 py-1 dark:border-zinc-700"
                title={x.id ? undefined : tm.attachmentsTitle}
              >
                <PaperclipIcon />{" "}
                {x.id ? (
                  <a href={`/v1/messages/${m.id}/attachments/${x.id}`} download className="underline" title={tm.download}>
                    {x.filename ?? tm.unnamed}
                  </a>
                ) : (
                  (x.filename ?? tm.unnamed)
                )}{" "}
                <span className="text-zinc-500">
                  · {x.mime_type} · {formatSize(x.size)}
                </span>
              </li>
            ))}
        </ul>
      )}
      {dates.map((e) => (
        <div key={e.id} className="rounded-md bg-zinc-100 p-3 dark:bg-zinc-800">
          <AgendaLine e={e} />
        </div>
      ))}
      {parcels.map((p) => (
        <div key={p.id} className="rounded-md bg-zinc-100 p-3 dark:bg-zinc-800">
          <ParcelLine p={p} />
        </div>
      ))}
      {m.extracted.code && (
        <div className="flex items-center gap-3 rounded-md bg-zinc-100 p-3 dark:bg-zinc-800">
          <span className="font-mono text-2xl font-bold tracking-widest">{m.extracted.code.value}</span>
          <CopyButton text={m.extracted.code.value} />
          <span className="text-xs text-zinc-500">{tm.confidence(formatNumber(m.extracted.code.confidence, { style: "percent" }))}</span>
        </div>
      )}
      <div className="flex shrink-0 flex-wrap items-end gap-x-3 border-b border-zinc-200 dark:border-zinc-800">
        <div role="tablist" aria-label={tm.viewLabel} className="flex gap-1">
          {(["html", "text", "headers"] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={mode === t}
              disabled={t === "html" && !m.html}
              className={`-mb-px border-b-2 px-3 py-1.5 text-sm disabled:opacity-40 ${mode === t ? "border-zinc-900 font-medium dark:border-zinc-100" : "border-transparent text-zinc-500"}`}
              onClick={() => setMode(t)}
            >
              {t === "html" ? tm.html : t === "text" ? tm.text : tm.headers}
            </button>
          ))}
        </div>
        {mode === "html" && blocked && <p className="ml-auto pb-2 text-xs text-zinc-500">{tm.remoteBlocked}</p>}
      </div>
      {mode === "html" && m.html && (
        <>
          <iframe
            title={tm.frameTitle(m.subject ?? "")}
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="no-referrer"
            srcDoc={emailDoc(m.html)}
            className={`${bodyHeight} w-full rounded-lg border border-zinc-200 bg-white dark:border-zinc-800`}
          />
        </>
      )}
      {mode === "text" && (
        <pre
          className={`${fill ? "min-h-96 flex-1" : "max-h-[60vh]"} overflow-auto rounded-lg bg-zinc-50 p-4 font-sans text-[15px] leading-relaxed whitespace-pre-wrap dark:bg-zinc-800`}
        >
          {m.text ? <MailText text={m.text} /> : tm.noText}
        </pre>
      )}
      {mode === "headers" &&
        (m.raw_headers ? (
          <>
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>{tm.rawHeaders}</span>
              <CopyButton text={m.raw_headers} />
            </div>
            <pre className="max-h-[60vh] overflow-auto rounded-md bg-zinc-100 p-3 font-mono text-xs break-all whitespace-pre-wrap dark:bg-zinc-800">
              {m.raw_headers}
            </pre>
          </>
        ) : (
          <dl className="max-h-[60vh] overflow-auto rounded-md bg-zinc-100 p-3 font-mono text-xs dark:bg-zinc-800">
            {m.headers.map((h, i) => (
              <div key={i} className="break-all">
                <dt className="inline font-semibold">{h.key}: </dt>
                <dd className="inline">{h.value}</dd>
              </div>
            ))}
          </dl>
        ))}
    </div>
  );
}
