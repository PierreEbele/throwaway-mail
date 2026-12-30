import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { del, get, put } from "../../api";
import { useAuth } from "../../auth";
import type { Address, PaperlessContent, PaperlessSettings } from "../../types";
import { Badge, ErrorText, confirmAction, useToast } from "../../components/ui";
import { PaperlessFields, usePaperlessSettings } from "../../components/PaperlessFields";
import { invalidate } from "../../queries";
import { useT } from "../../i18n";

type Filing = { content: PaperlessContent; tags: number[] };
const fileAddress = (id: string, v: Filing) => put<{ paperless: PaperlessSettings }>(`/v1/paperless/addresses/${id}`, v);

/** Every change answers with the new settings. */
function useSave() {
  const qc = useQueryClient();
  const toast = useToast();
  const tc = useT().common;
  return useMutation({
    mutationFn: (run: () => Promise<{ paperless: PaperlessSettings }>) => run(),
    onSuccess: (r) => {
      qc.setQueryData(["paperless-settings"], r.paperless);
      invalidate(qc, ["addresses"], ["address"], ["paperless-tags"]);
      toast(tc.saved, "success");
    },
  });
}
type Save = ReturnType<typeof useSave>;

/** Address of the Paperless server (admins). */
function ServerForm({ s, save }: { s: PaperlessSettings; save: Save }) {
  const t = useT().paperless;
  const tc = useT().common;
  const [url, setUrl] = useState<string | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(() => put("/v1/admin/paperless", { url: (url ?? s.url ?? "").trim() || null }));
      }}
    >
      <label htmlFor="paperless-url" className="label">
        {t.server}
      </label>
      <div className="flex gap-2">
        <input
          id="paperless-url"
          type="url"
          className="input"
          placeholder="http://paperless:8000"
          disabled={s.url_locked}
          value={url ?? s.url ?? ""}
          onChange={(e) => setUrl(e.target.value)}
        />
        {!s.url_locked && (
          <button className="btn-secondary" disabled={save.isPending}>
            {tc.save}
          </button>
        )}
      </div>
      {s.url_locked && <p className="mt-1 text-xs text-zinc-500">{t.serverLocked}</p>}
    </form>
  );
}

function TokenForm({ save, onSaved }: { save: Save; onSaved: () => void }) {
  const t = useT().paperless;
  const [token, setToken] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(() => put("/v1/paperless/account", { token }), {
          onSuccess: () => {
            setToken("");
            onSaved();
          },
        });
      }}
    >
      <label htmlFor="paperless-token" className="label">
        {t.token}
      </label>
      <div className="flex gap-2">
        <input
          id="paperless-token"
          type="password"
          autoComplete="off"
          className="input"
          required
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
        <button className="btn-primary" disabled={save.isPending}>
          {t.connect}
        </button>
      </div>
      <p className="mt-1 text-xs text-zinc-500">{t.tokenHelp}</p>
    </form>
  );
}

/** Chooses one more address whose mail is filed. */
function AddForm({ s, save }: { s: PaperlessSettings; save: Save }) {
  const t = useT().paperless;
  const [adding, setAdding] = useState<{ id: string; content: PaperlessContent; tags: number[] }>({
    id: "",
    content: "attachments",
    tags: [],
  });
  const all = useQuery({
    queryKey: ["addresses", "for-paperless"],
    queryFn: () => get<{ addresses: Address[] }>("/v1/addresses?limit=1000").then((r) => r.addresses),
  });
  const filed = new Set(s.addresses.map((a) => a.address_id));
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save
          .mutateAsync(() => fileAddress(adding.id, { content: adding.content, tags: adding.tags }))
          .then(
            () => setAdding({ id: "", content: "attachments", tags: [] }),
            () => {},
          );
      }}
    >
      <label htmlFor="paperless-address" className="label">
        {t.add}
      </label>
      <select
        id="paperless-address"
        className="input"
        required
        value={adding.id}
        onChange={(e) => setAdding({ ...adding, id: e.target.value })}
      >
        <option value="">{t.chooseAddress}</option>
        {all.data
          ?.filter((a) => !filed.has(a.id))
          .map((a) => (
            <option key={a.id} value={a.id}>
              {a.site_name} ({a.email})
            </option>
          ))}
      </select>
      <div className="flex flex-wrap items-center gap-2">
        <PaperlessFields enabled content={adding.content} tags={adding.tags} onChange={(v) => setAdding({ ...adding, ...v })} />
        <button className="btn-primary" disabled={save.isPending}>
          {t.addButton}
        </button>
      </div>
    </form>
  );
}

/** Paperless-ngx: the server (admins), own token, and the addresses whose mail is filed. */
export function PaperlessCard() {
  const { user } = useAuth();
  const t = useT().paperless;
  const settings = usePaperlessSettings();
  const s = settings.data;
  const [replacing, setReplacing] = useState(false);
  const save = useSave();
  const admin = user?.role === "admin";
  if (!s || (!s.available && !admin)) return null;
  return (
    <section className="card mt-4 max-w-xl space-y-4 p-5 text-sm" aria-label={t.title}>
      <div>
        <h2 className="font-semibold">
          {t.title} {s.connected && <Badge value="verified">{t.connected}</Badge>}
        </h2>
        <p className="mt-1 text-zinc-500">{t.help}</p>
      </div>
      {admin && <ServerForm s={s} save={save} />}
      {!s.available ? (
        <p className="text-zinc-500">{t.noServer}</p>
      ) : !s.can_store_token ? (
        <p className="text-zinc-500">{t.noSecret}</p>
      ) : s.connected && !replacing ? (
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => setReplacing(true)}>
            {t.replaceToken}
          </button>
          <button
            className="btn-ghost text-red-600"
            onClick={() => confirmAction(t.confirmDisconnect) && save.mutate(() => del("/v1/paperless/account"))}
          >
            {t.disconnect}
          </button>
        </div>
      ) : (
        <TokenForm save={save} onSaved={() => setReplacing(false)} />
      )}
      <ErrorText error={save.error} />
      {(s.connected || s.addresses.length > 0) && (
        <div>
          <h3 className="font-medium">{t.addresses}</h3>
          {s.addresses.length === 0 && <p className="text-zinc-500">{t.none}</p>}
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {s.addresses.map((a) => (
              <li key={a.address_id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1 truncate">
                  <strong>{a.site_name}</strong> <span className="font-mono text-xs text-zinc-500">{a.email}</span>
                </span>
                {a.locked ? (
                  <span className="text-xs text-zinc-500">
                    {t.contents[a.content]} · {t.locked}
                  </span>
                ) : (
                  <>
                    <PaperlessFields
                      enabled={s.connected}
                      content={a.content}
                      tags={a.tags}
                      onChange={(v) => save.mutateAsync(() => fileAddress(a.address_id, v))}
                    />
                    <button
                      className="btn-ghost"
                      aria-label={t.stop(a.email)}
                      title={t.stop(a.email)}
                      onClick={() => save.mutate(() => del(`/v1/paperless/addresses/${a.address_id}`))}
                    >
                      ×
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {s.connected && <AddForm s={s} save={save} />}
    </section>
  );
}
