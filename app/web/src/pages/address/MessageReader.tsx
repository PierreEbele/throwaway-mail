import { useCallback, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { get } from "../../api";
import type { Address, MessageSummary } from "../../types";
import { useT } from "../../i18n";
import { MessageView } from "./MessageView";
import type { Box } from "./MessagesPane";

/** Same queries as the address page, so the list and the reader share their cache. */
export function useAddressMessages(id: string, box: Box) {
  return useQuery({
    queryKey: ["messages", id, box],
    queryFn: () =>
      get<{ messages: MessageSummary[] }>(`/v1/addresses/${id}/messages?limit=200&archived=${box === "archive"}`).then((r) => r.messages),
  });
}

export const boxOf = (sp: URLSearchParams): Box => (sp.get("box") === "archive" ? "archive" : "inbox");

const chevron = (up: boolean) => (
  <svg viewBox="0 0 20 20" className="size-4" fill="currentColor" aria-hidden>
    <path
      d={
        up
          ? "M14.7 12.7a1 1 0 0 1-1.4 0L10 9.4l-3.3 3.3a1 1 0 0 1-1.4-1.4l4-4a1 1 0 0 1 1.4 0l4 4a1 1 0 0 1 0 1.4z"
          : "M5.3 7.3a1 1 0 0 1 1.4 0L10 10.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 0-1.4z"
      }
    />
  </svg>
);

/**
 * Reading view of one message (`?message=<id>` on an address): it takes the whole reading pane, with a toolbar to go
 * back to the address, or to the previous / next message (k / j). Escape goes back.
 */
export function MessageReader({ addressId, messageId }: { addressId: string; messageId: string }) {
  const [sp, setSp] = useSearchParams();
  const tm = useT().messages.view;
  const box = boxOf(sp);
  const address = useQuery({
    queryKey: ["address", addressId],
    queryFn: () => get<{ address: Address }>(`/v1/addresses/${addressId}`).then((r) => r.address),
  });
  const list = useAddressMessages(addressId, box).data ?? [];
  const idx = list.findIndex((m) => m.id === messageId);
  const prev = idx > 0 ? list[idx - 1]!.id : null;
  const next = idx >= 0 && idx < list.length - 1 ? list[idx + 1]!.id : null;

  const open = useCallback(
    (mid: string | null) => {
      const n = new URLSearchParams(sp);
      if (mid) n.set("message", mid);
      else n.delete("message");
      setSp(n, { replace: !!mid });
    },
    [sp, setSp],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") open(null);
      else if (e.key === "j" && next) open(next);
      else if (e.key === "k" && prev) open(prev);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open, next, prev]);

  const site = address.data?.site_name ?? "";
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-zinc-200 px-2 py-2 sm:px-4 dark:border-zinc-800">
        <button className="btn-ghost min-w-0" onClick={() => open(null)}>
          <span aria-hidden>←</span> <span className="truncate">{tm.backTo(site)}</span>
        </button>
        <span className="flex-1" />
        {idx >= 0 && <span className="px-2 text-xs text-zinc-500 tabular-nums">{tm.position(idx + 1, list.length)}</span>}
        <button className="btn-ghost size-8 px-0" disabled={!prev} onClick={() => open(prev)} aria-label={tm.previous} title={tm.previous}>
          {chevron(true)}
        </button>
        <button className="btn-ghost size-8 px-0" disabled={!next} onClick={() => open(next)} aria-label={tm.next} title={tm.next}>
          {chevron(false)}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <article className="mx-auto flex min-h-full max-w-4xl flex-col">
          <MessageView key={messageId} id={messageId} fill to={address.data?.email} onGone={() => open(next ?? prev)} />
        </article>
      </div>
    </div>
  );
}
