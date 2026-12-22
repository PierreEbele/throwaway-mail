import { useState } from "react";
import { boxOf, useAddressMessages } from "./MessageReader";
import { useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, patch } from "../../api";
import type { Address, CodeResult } from "../../types";
import { ErrorText, Spinner, useToast } from "../../components/ui";
import { useT } from "../../i18n";
import { invalidate } from "../../queries";
import { useDestinations } from "../Addresses";
import { AddressHeader } from "./AddressHeader";
import { UnsubscribeBanner } from "./Banners";
import { CodeCard } from "./CodeCard";
import { EditSiteDialog } from "./EditSiteDialog";
import { ForwardingCard } from "./ForwardingCard";
import { MessagesPane, type Box } from "./MessagesPane";
import { ProtectionCard } from "./ProtectionCard";
import { RepliesCard } from "./RepliesCard";
import { SendersCard } from "./SendersCard";
import { StatsCard } from "./StatsCard";
import { NotifyCard } from "./NotifyCard";

export function AddressDetailPage() {
  const { id = "" } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const t = useT().address;
  const address = useQuery({
    queryKey: ["address", id],
    queryFn: () => get<{ address: Address }>(`/v1/addresses/${id}`).then((r) => r.address),
  });
  // Inbox / archive tab in the URL, so coming back from a message keeps it.
  const [sp, setSp] = useSearchParams();
  const box = boxOf(sp);
  const setBox = (b: Box) => {
    const n = new URLSearchParams(sp);
    if (b === "archive") n.set("box", b);
    else n.delete("box");
    setSp(n, { replace: true });
  };
  const messages = useAddressMessages(id, box);
  const code = useQuery({ queryKey: ["code", id], queryFn: () => get<CodeResult | null>(`/v1/addresses/${id}/code`) });
  const dests = useDestinations();
  const [editing, setEditing] = useState(false);
  const back = sp.toString() ? `/?${sp.toString()}` : "/";

  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) => patch<{ address: Address }>(`/v1/addresses/${id}`, body),
    onSuccess: (r) => {
      qc.setQueryData(["address", id], r.address);
      invalidate(qc, ["addresses"], ["categories"], ["stale"]);
    },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const onUpdate = (body: Record<string, unknown>) => update.mutate(body);

  if (address.isLoading) return <Spinner />;
  if (address.error || !address.data) return <ErrorText error={address.error ?? t.notFound} />;
  const a = address.data;

  return (
    <div className="space-y-6">
      <UnsubscribeBanner a={a} />
      <AddressHeader a={a} back={back} onUpdate={onUpdate} onEdit={() => setEditing(true)} />
      {/* What people come for first: the latest code and the mail; the address settings follow. */}
      <CodeCard code={code} />
      <MessagesPane a={a} box={box} setBox={setBox} messages={messages} />
      <section aria-labelledby="address-settings" className="space-y-4 border-t border-zinc-200 pt-6 dark:border-zinc-800">
        <h2 id="address-settings" className="text-sm font-semibold tracking-wide text-zinc-500 uppercase">
          {t.settingsHeading}
        </h2>
        <div className="grid gap-4 xl:grid-cols-2 [&>*]:min-w-0">
          <ForwardingCard a={a} dests={dests.data} onUpdate={onUpdate} />
          <ProtectionCard a={a} onChange={onUpdate} />
        </div>
        <div className="grid gap-4 xl:grid-cols-2 [&>*]:min-w-0">
          <StatsCard id={a.id} />
          <SendersCard a={a} />
        </div>
        <NotifyCard a={a} />
        {!a.is_unassigned && <RepliesCard a={a} onChange={onUpdate} />}
      </section>
      <EditSiteDialog address={a} open={editing} onClose={() => setEditing(false)} />
    </div>
  );
}
