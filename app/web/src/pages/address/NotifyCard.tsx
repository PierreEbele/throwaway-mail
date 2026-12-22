import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { put } from "../../api";
import type { Address, NotifyChoice } from "../../types";
import { useToast } from "../../components/ui";
import { NotifyChoiceField } from "../../components/NotifyChoiceField";
import { invalidate } from "../../queries";
import { useT } from "../../i18n";

/** Which channels notify this address: default, muted, or only some. */
export function NotifyCard({ a }: { a: Address }) {
  const qc = useQueryClient();
  const toast = useToast();
  const t = useT().channels;
  // Shown at once; the server's answer confirms it (or the previous choice comes back on error).
  const [value, setValue] = useState<NotifyChoice>(a.notify ?? { mode: "default" });
  const save = (v: NotifyChoice) => {
    const before = value;
    setValue(v);
    return put<{ notify: NotifyChoice }>(`/v1/addresses/${a.id}/notify`, v).then(
      (r) => {
        qc.setQueryData(["address", a.id], { ...a, notify: r.notify });
        invalidate(qc, ["addresses"]);
        toast(t.notifySaved, "success");
      },
      (e: Error) => {
        setValue(before);
        toast(e.message, "error");
      },
    );
  };
  return (
    <section className="card p-5">
      <h3 className="mb-3 text-sm font-semibold tracking-wide text-zinc-500 uppercase">{t.notifyTitle}</h3>
      <NotifyChoiceField name={`notify-${a.id}`} value={value} onChange={save} />
      <p className="mt-2 text-xs text-zinc-500">{t.notifyHelpAddress}</p>
    </section>
  );
}
