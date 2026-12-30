import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { patch } from "../../api";
import type { MessageSummary } from "../../types";
import { DropdownMenu, Modal, useToast } from "../../components/ui";
import { invalidateMessage } from "../../queries";
import { snoozeTimes, toLocalInput } from "../../snoozeTimes";
import { fullDate } from "../../util";
import { useT } from "../../i18n";

/** Puts a mail off until a time, or brings it back (null). */
export function useSnooze() {
  const qc = useQueryClient();
  const toast = useToast();
  const t = useT().later;
  return useMutation({
    mutationFn: ({ m, until }: { m: MessageSummary; until: number | null }) => patch(`/v1/messages/${m.id}`, { snooze_until: until }),
    onSuccess: (_r, { m, until }) => {
      invalidateMessage(qc, m.id, m.address_id);
      toast(until ? t.done(fullDate(until)) : t.broughtBack, "success");
    },
    onError: (e) => toast((e as Error).message, "error"),
  });
}

export function SnoozeMenu({ m, onDone }: { m: MessageSummary; onDone?: () => void }) {
  const t = useT().later;
  const tc = useT().common;
  const snooze = useSnooze();
  const [custom, setCustom] = useState<string | null>(null);
  const until = (at: number) => snooze.mutate({ m, until: at }, { onSuccess: onDone });
  return (
    <>
      <DropdownMenu
        label={t.menu}
        items={[
          ...snoozeTimes(new Date()).map((x) => ({ label: t[x.key], onSelect: () => until(x.at) })),
          "sep",
          { label: t.choose, onSelect: () => setCustom(toLocalInput(Date.now() + 86400_000)) },
        ]}
      />
      <Modal open={custom !== null} onClose={() => setCustom(null)} title={t.chooseTitle}>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            until(new Date(custom!).getTime());
            setCustom(null);
          }}
        >
          <input
            type="datetime-local"
            aria-label={t.chooseTitle}
            className="input w-auto"
            required
            min={toLocalInput(Date.now() + 60_000)}
            value={custom ?? ""}
            onChange={(e) => setCustom(e.target.value)}
          />
          <button className="btn-primary">{tc.save}</button>
        </form>
      </Modal>
    </>
  );
}
