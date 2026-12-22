import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { del, get, patch, post, put } from "../../api";
import type { Address, Category, Share, ShareVisit } from "../../types";
import { CopyButton, EmptyState, ErrorText, Modal, PageHeader, Spinner, confirmAction, useToast } from "../../components/ui";
import { invalidate, useShares } from "../../queries";
import { useDomains } from "../Addresses";
import { useAuth } from "../../auth";
import { browserOf, fullDate } from "../../util";
import { useT } from "../../i18n";

const PW_ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function generatePassword(len = 14) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return [...bytes].map((b) => PW_ALPHABET[b % PW_ALPHABET.length]).join("");
}

export function SharesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const t = useT().shares.manage;
  const tch = useT().channels;
  const [sp] = useSearchParams();
  const preset = sp.get("address")?.split(",").filter(Boolean) ?? [];
  const [kind, setKind] = useState<"addresses" | "category" | "domain">(sp.get("category") ? "category" : "addresses");
  const [domainId, setDomainId] = useState("");
  const domains = useDomains();
  const [picked, setPicked] = useState<Set<string>>(new Set(preset));
  const [categoryId, setCategoryId] = useState(sp.get("category") ?? "");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [expiryDays, setExpiryDays] = useState("");
  const [codesOnly, setCodesOnly] = useState(false);
  const [singleUse, setSingleUse] = useState(false);
  const [visitsOf, setVisitsOf] = useState<Share | null>(null);
  const [filter, setFilter] = useState("");
  const [created, setCreated] = useState<{ share: Share; password: string } | null>(null);

  const { user } = useAuth();
  const shares = useShares();
  const list = { isLoading: shares.isLoading, data: shares.data?.shares };
  const enabled = shares.data?.enabled ?? false;
  const toggle = useMutation({
    mutationFn: (on: boolean) => put("/v1/admin/sharing", { enabled: on }),
    onSuccess: (_r, on) => {
      refresh();
      toast(on ? t.turnedOn : t.turnedOff, "success");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const addrs = useQuery({
    queryKey: ["addresses", "share-picker"],
    queryFn: () => get<{ addresses: Address[] }>("/v1/addresses?status=all&limit=1000").then((r) => r.addresses),
  });
  const cats = useQuery({
    queryKey: ["categories"],
    queryFn: () => get<{ categories: Category[] }>("/v1/categories").then((r) => r.categories),
  });
  const addrLabel = new Map((addrs.data ?? []).map((a) => [a.id, a]));
  const catName = new Map((cats.data ?? []).map((c) => [c.id, c.name]));
  const refresh = () => invalidate(qc, ["shares"]);

  const create = useMutation({
    mutationFn: () =>
      post<{ share: Share }>("/v1/shares", {
        name: name.trim() || null,
        ...(kind === "category" ? { category_id: categoryId } : kind === "domain" ? { domain_id: domainId } : { address_ids: [...picked] }),
        password: password || null,
        expires_in_days: expiryDays ? Number(expiryDays) : null,
        codes_only: codesOnly,
        single_use: singleUse,
      }),
    onSuccess: (r) => {
      setCreated({ share: r.share, password });
      setName("");
      setPassword("");
      setPicked(new Set());
      setExpiryDays("");
      setCodesOnly(false);
      setSingleUse(false);
      refresh();
    },
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown>; done: string }) => patch(`/v1/shares/${id}`, body),
    onSuccess: (_r, v) => {
      refresh();
      toast(v.done, "success");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const stop = useMutation({
    mutationFn: (id: string) => del(`/v1/shares/${id}`),
    onSuccess: () => {
      refresh();
      toast(t.stopped, "success");
    },
  });

  const changePassword = (s: Share) => {
    const pw = prompt(t.promptPassword);
    if (pw === null) return;
    update.mutate({ id: s.id, body: { password: pw || null }, done: pw ? t.passwordChanged : t.passwordRemoved });
  };

  const canCreate = kind === "category" ? !!categoryId : kind === "domain" ? !!domainId : picked.size > 0;
  const label = (s: Share) => s.name || t.untitled;

  return (
    <>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      {shares.data && (user?.role === "admin" || !enabled) && (
        <div
          className={`card mb-4 flex flex-wrap items-center gap-3 p-4 ${enabled ? "" : "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40"}`}
        >
          <p className="flex-1 text-sm">{enabled ? t.onForServer : user?.role === "admin" ? t.offAdmin : t.offUser}</p>
          {user?.role === "admin" && (
            <button
              className={enabled ? "btn-secondary" : "btn-primary"}
              disabled={toggle.isPending}
              onClick={() => (enabled ? confirmAction(t.confirmTurnOff) && toggle.mutate(false) : toggle.mutate(true))}
            >
              {enabled ? t.turnOff : t.turnOn}
            </button>
          )}
        </div>
      )}
      {enabled && (
        <form
          className="card mb-4 space-y-3 p-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-56 flex-1">
              <label htmlFor="share-name" className="label">
                {t.name}
              </label>
              <input
                id="share-name"
                className="input"
                maxLength={100}
                placeholder={t.namePlaceholder}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="share-expiry" className="label">
                {t.expires}
              </label>
              <select id="share-expiry" className="input" value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)}>
                <option value="">{t.never}</option>
                {[1, 7, 30, 90, 365].map((d) => (
                  <option key={d} value={d}>
                    {t.inDays(d)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="share-password" className="label">
              {t.password}
            </label>
            <div className="flex gap-2">
              <input
                id="share-password"
                className="input font-mono"
                autoComplete="new-password"
                minLength={6}
                maxLength={200}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button type="button" className="btn-secondary" onClick={() => setPassword(generatePassword())}>
                {t.generate}
              </button>
            </div>
            <p className="mt-1 text-xs text-zinc-500">{t.passwordHelp}</p>
          </div>

          <fieldset>
            <legend className="label">{t.what}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
              <label className="flex items-center gap-2">
                <input type="radio" name="share-kind" checked={kind === "addresses"} onChange={() => setKind("addresses")} />
                {t.someAddresses}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="share-kind" checked={kind === "category"} onChange={() => setKind("category")} />
                {t.aCategory}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="share-kind" checked={kind === "domain"} onChange={() => setKind("domain")} />
                {t.aDomain}
              </label>
            </div>
          </fieldset>

          {kind === "category" && (
            <div>
              {cats.data?.length === 0 ? (
                <p className="text-sm text-zinc-500">{t.noCategories}</p>
              ) : (
                <select aria-label={t.aCategory} className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  <option value="" disabled>
                    —
                  </option>
                  {(cats.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.address_count})
                    </option>
                  ))}
                </select>
              )}
              <p className="mt-1 text-xs text-zinc-500">{t.categoryHelp}</p>
            </div>
          )}

          {kind === "domain" && (
            <div>
              <select aria-label={t.aDomain} className="input" value={domainId} onChange={(e) => setDomainId(e.target.value)}>
                <option value="" disabled>
                  —
                </option>
                {(domains.data ?? []).map((x) => (
                  <option key={x.id} value={x.id}>
                    @{x.name} ({(addrs.data ?? []).filter((a) => a.email.endsWith(`@${x.name}`)).length})
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-zinc-500">{t.domainHelp}</p>
            </div>
          )}

          {kind === "addresses" && (
            <div className="rounded border border-zinc-200 p-2 dark:border-zinc-800">
              <input
                className="input mb-2"
                placeholder={t.filter}
                aria-label={t.filter}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {addrs.isLoading && <Spinner />}
              <div className="max-h-56 overflow-auto text-sm">
                {(addrs.data ?? [])
                  .filter((a) => !filter || `${a.email} ${a.site_name}`.toLowerCase().includes(filter.toLowerCase()))
                  .map((a) => (
                    <label
                      key={a.id}
                      className="flex cursor-pointer items-center gap-3 rounded px-1 py-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                    >
                      <input
                        type="checkbox"
                        checked={picked.has(a.id)}
                        onChange={(e) => {
                          const next = new Set(picked);
                          if (e.target.checked) next.add(a.id);
                          else next.delete(a.id);
                          setPicked(next);
                        }}
                      />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{a.site_name}</span>
                        <span className="block truncate font-mono text-xs text-zinc-500">{a.email}</span>
                      </span>
                    </label>
                  ))}
              </div>
              <p className="mt-1 text-xs text-zinc-500">{t.selected(picked.size)}</p>
            </div>
          )}

          <div className="grid gap-2 text-sm sm:grid-cols-2">
            {(
              [
                [codesOnly, setCodesOnly, t.codesOnly, t.codesOnlyHelp],
                [singleUse, setSingleUse, t.singleUse, t.singleUseHelp],
              ] as const
            ).map(([checked, set, title, help]) => (
              <label key={title} className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => set(e.target.checked)} />
                <span>
                  <span className="font-medium">{title}</span>
                  <span className="block text-xs text-zinc-500">{help}</span>
                </span>
              </label>
            ))}
          </div>

          <ErrorText error={create.error} />
          <button className="btn-primary" disabled={create.isPending || !canCreate || (password.length > 0 && password.length < 6)}>
            {t.create}
          </button>
        </form>
      )}

      {created && (
        <div className="card mb-6 border-emerald-300 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950/40" role="alert">
          <p className="text-sm font-medium">{t.createdTitle}</p>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">{t.createdHelp}</p>
          <div className="mt-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-28 text-xs text-zinc-500">{t.link}</span>
              <code className="rounded bg-white px-2 py-1 font-mono text-sm break-all dark:bg-zinc-900" data-testid="share-url">
                {created.share.url}
              </code>
              <CopyButton text={created.share.url} />
            </div>
            {created.password && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-28 text-xs text-zinc-500">{t.passwordOnce}</span>
                <code className="rounded bg-white px-2 py-1 font-mono text-sm dark:bg-zinc-900">{created.password}</code>
                <CopyButton text={created.password} />
              </div>
            )}
          </div>
          <button className="btn-ghost mt-2" onClick={() => setCreated(null)}>
            {t.done}
          </button>
        </div>
      )}

      {list.isLoading && <Spinner />}
      {list.data?.length === 0 && <EmptyState title={t.empty} />}
      {!!list.data?.length && (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm rtable">
            <thead className="text-left text-xs text-zinc-500 uppercase">
              <tr>
                <th className="px-4 py-2">{t.colName}</th>
                <th className="px-4 py-2">{t.colContent}</th>
                <th className="px-4 py-2">{t.colAccess}</th>
                <th className="px-4 py-2">{t.colExpires}</th>
                <th className="px-4 py-2">
                  <span className="sr-only">{t.actions}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {list.data.map((s) => {
                const expired = s.closes_at !== null && s.closes_at < Date.now();
                return (
                  <tr key={s.id} className={expired ? "opacity-50" : ""}>
                    <td data-label={t.colName} className="px-4 py-2">
                      {label(s)}
                      <span className="block text-xs text-zinc-500">{fullDate(s.created_at)}</span>
                    </td>
                    <td data-label={t.colContent} className="px-4 py-2">
                      {s.domain_id ? (
                        t.domain(s.domain ?? "")
                      ) : s.category_id ? (
                        t.category(catName.get(s.category_id) ?? "")
                      ) : (
                        <span title={(s.address_ids ?? []).map((id) => addrLabel.get(id)?.email ?? id).join("\n")}>
                          {t.addresses(s.address_ids?.length ?? 0)}
                        </span>
                      )}
                      {s.codes_only && <span className="block text-xs text-zinc-500">{t.codesOnly}</span>}
                    </td>
                    <td data-label={t.colAccess} className="px-4 py-2">
                      {s.has_password ? t.withPassword : t.linkOnly}
                      {s.subscribers > 0 && <span className="block text-xs text-zinc-500">{tch.subscribers(s.subscribers)}</span>}
                      <button className="block text-xs text-zinc-500 underline" onClick={() => setVisitsOf(s)}>
                        {t.visits(s.visits.count)}
                      </button>
                    </td>
                    <td data-label={t.colExpires} className="px-4 py-2">
                      {s.expires_at ? <span className={expired ? "text-red-600" : ""}>{fullDate(s.expires_at)}</span> : t.never}
                      {s.single_use && (
                        <span className="block text-xs text-zinc-500">
                          {s.used_at ? t.singleUseDone(fullDate(s.used_at)) : t.singleUseWaiting}
                        </span>
                      )}
                    </td>
                    <td data-label="" className="px-4 py-2">
                      <div className="flex flex-wrap justify-end gap-1">
                        <CopyButton text={s.url} label={t.copyLink} className="btn-ghost" />
                        {s.used_at && (
                          <button
                            className="btn-ghost"
                            onClick={() => update.mutate({ id: s.id, body: { single_use: true }, done: t.reopened })}
                          >
                            {t.reopen}
                          </button>
                        )}
                        <button
                          className="btn-ghost"
                          onClick={() =>
                            (!s.codes_only || confirmAction(t.confirmWholeMail)) &&
                            update.mutate({
                              id: s.id,
                              body: { codes_only: !s.codes_only },
                              done: s.codes_only ? t.nowWholeMail : t.nowCodesOnly,
                            })
                          }
                        >
                          {s.codes_only ? t.showWholeMail : t.showCodesOnly}
                        </button>
                        <button className="btn-ghost" onClick={() => changePassword(s)}>
                          {s.has_password ? t.changePassword : t.setPassword}
                        </button>
                        <button
                          className="btn-ghost"
                          onClick={() =>
                            confirmAction(t.confirmNewLink) && update.mutate({ id: s.id, body: { new_link: true }, done: t.newLinkDone })
                          }
                        >
                          {t.newLink}
                        </button>
                        <button
                          className="btn-ghost text-red-600"
                          onClick={() => confirmAction(t.confirmStop(label(s))) && stop.mutate(s.id)}
                        >
                          {t.stop}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Modal open={!!visitsOf} onClose={() => setVisitsOf(null)} title={visitsOf ? `${t.visitsTitle} · ${label(visitsOf)}` : ""}>
        {visitsOf && <Visits share={visitsOf} />}
      </Modal>
    </>
  );
}

/** Who opened the link and when. */
function Visits({ share }: { share: Share }) {
  const t = useT().shares.manage;
  const q = useQuery({
    queryKey: ["shares", "visits", share.id],
    queryFn: () => get<{ visits: ShareVisit[] }>(`/v1/shares/${share.id}/visits`).then((r) => r.visits),
    staleTime: 0,
  });
  return (
    <div className="space-y-3 text-sm">
      {q.isLoading && <Spinner />}
      <ErrorText error={q.error} />
      {q.data?.length === 0 && <p className="text-zinc-500">{t.visitsEmpty}</p>}
      {!!q.data?.length && (
        <ul className="max-h-80 divide-y divide-zinc-200 overflow-auto dark:divide-zinc-800">
          {q.data.map((v) => (
            <li key={v.id} className="flex flex-wrap items-baseline gap-x-3 py-2">
              <span>{fullDate(v.at)}</span>
              {v.outcome === "wrong_password" && <span className="text-xs text-red-600">{t.wrongPassword}</span>}
              <span className="ml-auto text-right text-xs text-zinc-500" title={v.user_agent ?? undefined}>
                {browserOf(v.user_agent)} · <span className="font-mono">{v.ip ?? "?"}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-zinc-500">{t.visitsHelp}</p>
    </div>
  );
}
