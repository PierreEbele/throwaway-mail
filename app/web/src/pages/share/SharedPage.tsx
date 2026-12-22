import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { CopyButton, Spinner } from "../../components/ui";
import { emailDoc } from "../address/MessageView";
import { formatBytes, fullDate, timeAgo } from "../../util";
import { useT } from "../../i18n";

/**
 * Anonymous, read-only view of a share (`/s#<token>`). Outside the signed-in app: no session, no live events, no
 * service worker. The token stays in the URL fragment (never sent in a URL); the key from the password only lives
 * in this tab's sessionStorage.
 */

interface SharedAddress {
  id: string;
  email: string;
  site_name: string;
  status: string;
  message_count: number;
  last_message_at: number | null;
}
interface SharedSummary {
  id: string;
  address_id: string;
  from: string | null;
  from_name: string | null;
  subject: string | null;
  received_at: number;
  preview: string;
  code: string | null;
  attachments: Array<{ filename: string | null; mime_type: string; size: number }>;
  auth_warning: string | null;
}
interface SharedMessage extends SharedSummary {
  text: string | null;
  html: string | null;
  extracted: {
    code: { value: string } | null;
    alternatives: Array<{ value: string }>;
    links: Array<{ url: string; label: string | null }>;
  };
}
interface Inbox {
  name: string | null;
  expires_at: number | null;
  addresses: SharedAddress[];
}

class ShareError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

const PAGE = 50;
const tokenFromHash = () => decodeURIComponent(location.hash.slice(1)).trim().toLowerCase();
const storageKey = (token: string) => `share-key:${token}`;

function readKey(token: string): string {
  try {
    const raw = sessionStorage.getItem(storageKey(token));
    if (!raw) return "";
    const { key, exp } = JSON.parse(raw) as { key: string; exp: number };
    return exp > Date.now() ? key : "";
  } catch {
    return "";
  }
}
function saveKey(token: string, key: string, exp: number) {
  try {
    sessionStorage.setItem(storageKey(token), JSON.stringify({ key, exp }));
  } catch {
    // Not kept: the password is asked again on reload.
  }
}
function dropKey(token: string) {
  try {
    sessionStorage.removeItem(storageKey(token));
  } catch {
    // Nothing kept anyway.
  }
}

async function call<T>(method: string, path: string, token: string, key: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "x-share-token": token };
  if (key) headers["x-share-key"] = key;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ShareError(res.status, json?.error?.code ?? "error");
  return json as T;
}

type State = { phase: "loading" } | { phase: "missing" } | { phase: "password"; error?: string } | { phase: "open"; inbox: Inbox };

export function SharedPage() {
  const t = useT().shares.visit;
  const [token, setToken] = useState(tokenFromHash);
  const [key, setKey] = useState(() => readKey(tokenFromHash()));
  const [state, setState] = useState<State>({ phase: "loading" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onHash = () => {
      const next = tokenFromHash();
      setToken(next);
      setKey(readKey(next));
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    document.title = t.title;
    // The page must not tell anyone where the visitor came from.
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    return () => meta.remove();
  }, [t.title]);

  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof ShareError && e.status === 401) {
        dropKey(token);
        setKey("");
        setState({ phase: "password" });
      } else setState({ phase: "missing" });
    },
    [token],
  );

  const loadInbox = useCallback(
    async (k: string) => {
      const inbox = await call<Inbox>("GET", "/shared/inbox", token, k);
      setState({ phase: "open", inbox });
    },
    [token],
  );

  useEffect(() => {
    if (!token) return setState({ phase: "missing" });
    setState({ phase: "loading" });
    (async () => {
      let k = key;
      if (!k) {
        const r = await call<{ key: string; expires_at: number }>("POST", "/shared/unlock", token, "", { token });
        saveKey(token, r.key, r.expires_at);
        k = r.key;
        setKey(k);
      }
      await loadInbox(k);
    })().catch(fail);
    // Only when the link changes; the key is set from here.
  }, [token]);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const password = new FormData(e.currentTarget).get("password") as string;
    setBusy(true);
    try {
      const r = await call<{ key: string; expires_at: number }>("POST", "/shared/unlock", token, "", { token, password });
      saveKey(token, r.key, r.expires_at);
      setKey(r.key);
      await loadInbox(r.key);
    } catch (err) {
      if (err instanceof ShareError && err.code === "wrong_password") setState({ phase: "password", error: t.wrong });
      else if (err instanceof ShareError && err.status === 429) setState({ phase: "password", error: t.tooMany });
      else fail(err);
    } finally {
      setBusy(false);
    }
  };

  const lock = () => {
    dropKey(token);
    setKey("");
    setState({ phase: "password" });
  };

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <main className="mx-auto max-w-3xl px-4 py-6">
        {state.phase === "loading" && <Spinner />}
        {state.phase === "missing" && <p className="card p-6 text-center text-sm text-zinc-600 dark:text-zinc-400">{t.notFound}</p>}
        {state.phase === "password" && (
          <form onSubmit={submit} className="card mx-auto mt-16 max-w-sm space-y-3 p-6">
            <h1 className="text-lg font-semibold">{t.title}</h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">{t.protected}</p>
            <div>
              <label htmlFor="share-password" className="label">
                {t.password}
              </label>
              <input id="share-password" name="password" type="password" required autoFocus autoComplete="off" className="input" />
            </div>
            {state.error && (
              <p className="text-sm text-red-600" role="alert">
                {state.error}
              </p>
            )}
            <button className="btn-primary w-full" disabled={busy}>
              {t.open}
            </button>
          </form>
        )}
        {state.phase === "open" && <OpenShare inbox={state.inbox} token={token} shareKey={key} onLocked={lock} onFail={fail} />}
        <p className="mt-8 text-center text-xs text-zinc-500">{t.privacy}</p>
      </main>
    </div>
  );
}

function OpenShare({
  inbox,
  token,
  shareKey,
  onLocked,
  onFail,
}: {
  inbox: Inbox;
  token: string;
  shareKey: string;
  onLocked: () => void;
  onFail: (e: unknown) => void;
}) {
  const t = useT().shares.visit;
  const [addressId, setAddressId] = useState<string | null>(inbox.addresses.length === 1 ? inbox.addresses[0]!.id : null);
  const [list, setList] = useState<SharedSummary[] | null>(null);
  const [more, setMore] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const byId = new Map(inbox.addresses.map((a) => [a.id, a]));

  const load = useCallback(
    async (before?: number) => {
      const q = new URLSearchParams({ limit: String(PAGE) });
      if (addressId) q.set("address_id", addressId);
      if (before) q.set("before", String(before));
      const r = await call<{ messages: SharedSummary[] }>("GET", `/shared/messages?${q}`, token, shareKey);
      setList((prev) => (before && prev ? [...prev, ...r.messages] : r.messages));
      setMore(r.messages.length === PAGE);
    },
    [addressId, token, shareKey],
  );

  useEffect(() => {
    setList(null);
    load().catch(onFail);
  }, [load, onFail]);

  const title = inbox.name ?? (inbox.addresses.length === 1 ? inbox.addresses[0]!.email : t.title);

  if (openId)
    return <OpenMessage id={openId} token={token} shareKey={shareKey} onBack={() => setOpenId(null)} onFail={onFail} address={byId} />;

  return (
    <>
      <header className="mb-4 flex flex-wrap items-center gap-2">
        <div className="w-full min-w-0 sm:w-auto sm:flex-1">
          <h1 className="text-xl font-semibold break-words">{title}</h1>
          {inbox.expires_at && <p className="text-xs text-zinc-500">{t.expires(fullDate(inbox.expires_at))}</p>}
        </div>
        <button className="btn-ghost" onClick={() => load().catch(onFail)}>
          {t.refresh}
        </button>
        {shareKey && (
          <button className="btn-ghost" onClick={onLocked}>
            {t.lock}
          </button>
        )}
      </header>

      {inbox.addresses.length === 0 && <p className="card p-6 text-center text-sm text-zinc-500">{t.noAddress}</p>}

      {inbox.addresses.length > 1 && (
        <nav className="mb-3 flex flex-wrap gap-1.5" aria-label={t.all}>
          <Chip active={!addressId} onClick={() => setAddressId(null)}>
            {t.all}
          </Chip>
          {inbox.addresses.map((a) => (
            <Chip key={a.id} active={addressId === a.id} onClick={() => setAddressId(a.id)}>
              {a.site_name} <span className="opacity-60">{a.message_count}</span>
            </Chip>
          ))}
        </nav>
      )}

      {addressId && byId.get(addressId) && (
        <div className="mb-3 flex items-center gap-2 text-sm">
          <code className="truncate font-mono">{byId.get(addressId)!.email}</code>
          <CopyButton text={byId.get(addressId)!.email} className="btn-ghost px-2 py-0.5 text-xs" />
          {byId.get(addressId)!.status !== "active" && <span className="text-xs text-amber-600">{t.paused}</span>}
        </div>
      )}

      {list === null && inbox.addresses.length > 0 && <Spinner />}
      {list?.length === 0 && <p className="card p-6 text-center text-sm text-zinc-500">{t.empty}</p>}
      {!!list?.length && (
        <ul className="card divide-y divide-zinc-200 dark:divide-zinc-800">
          {list.map((m) => (
            <li key={m.id}>
              <button
                className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                onClick={() => setOpenId(m.id)}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="truncate text-sm font-medium">{m.from_name || m.from}</span>
                    <span className="ml-auto shrink-0 text-xs text-zinc-500" title={fullDate(m.received_at)}>
                      {timeAgo(m.received_at)}
                    </span>
                  </div>
                  <p className="truncate text-sm">{m.subject || t.noSubject}</p>
                  <p className="truncate text-xs text-zinc-500">
                    {!addressId && inbox.addresses.length > 1 && <>{byId.get(m.address_id)?.site_name} · </>}
                    {m.preview}
                  </p>
                </div>
                {m.code && (
                  <span className="shrink-0 rounded bg-emerald-100 px-2 py-1 font-mono text-sm text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200">
                    {m.code}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {more && list && (
        <button className="btn-secondary mt-3 w-full" onClick={() => load(list[list.length - 1]!.received_at).catch(onFail)}>
          {t.more}
        </button>
      )}
    </>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full border px-3 py-1 text-sm ${
        active
          ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
          : "border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
      }`}
    >
      {children}
    </button>
  );
}

function OpenMessage({
  id,
  token,
  shareKey,
  onBack,
  onFail,
  address,
}: {
  id: string;
  token: string;
  shareKey: string;
  onBack: () => void;
  onFail: (e: unknown) => void;
  address: Map<string, SharedAddress>;
}) {
  const t = useT().shares.visit;
  const [m, setM] = useState<SharedMessage | null>(null);
  const [mode, setMode] = useState<"html" | "text">("html");
  useEffect(() => {
    call<{ message: SharedMessage }>("GET", `/shared/messages/${encodeURIComponent(id)}`, token, shareKey).then((r) => {
      setM(r.message);
      if (!r.message.html) setMode("text");
    }, onFail);
  }, [id, token, shareKey, onFail]);

  return (
    <article>
      <button className="btn-ghost mb-3 -ml-2" onClick={onBack}>
        ← {t.back}
      </button>
      {!m && <Spinner />}
      {m && (
        <div className="space-y-4">
          <header>
            <h1 className="text-lg font-semibold break-words">{m.subject || t.noSubject}</h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {m.from_name ? `${m.from_name} <${m.from}>` : m.from} · {fullDate(m.received_at)}
            </p>
            <p className="text-xs text-zinc-500">→ {address.get(m.address_id)?.email}</p>
            {m.auth_warning && (
              <p className="mt-2 rounded bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                {t.warning}
              </p>
            )}
          </header>
          {m.extracted.code && (
            <div className="card flex items-center gap-3 p-4">
              <span className="text-xs text-zinc-500 uppercase">{t.code}</span>
              <span className="font-mono text-2xl tracking-wider">{m.extracted.code.value}</span>
              <CopyButton text={m.extracted.code.value} className="btn-primary ml-auto" />
            </div>
          )}
          {m.extracted.links.length > 0 && (
            <div className="card p-4">
              <p className="mb-1 text-xs text-zinc-500 uppercase">{t.links}</p>
              <ul className="space-y-1 text-sm">
                {m.extracted.links.map((l) => (
                  <li key={l.url} className="truncate">
                    <a href={l.url} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline dark:text-blue-400">
                      {l.label || l.url}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {m.html && m.text && (
            <div className="flex gap-1" role="tablist">
              {(["html", "text"] as const).map((x) => (
                <button
                  key={x}
                  role="tab"
                  aria-selected={mode === x}
                  className={mode === x ? "btn-secondary" : "btn-ghost"}
                  onClick={() => setMode(x)}
                >
                  {x === "html" ? t.html : t.text}
                </button>
              ))}
            </div>
          )}
          {mode === "html" && m.html && (
            <iframe
              title={m.subject ?? t.html}
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              referrerPolicy="no-referrer"
              srcDoc={emailDoc(m.html)}
              className="h-[65vh] w-full rounded-md border border-zinc-200 bg-white dark:border-zinc-800"
            />
          )}
          {mode === "text" && (
            <pre className="max-h-[65vh] overflow-auto rounded-md bg-zinc-100 p-3 text-sm whitespace-pre-wrap dark:bg-zinc-800">
              {m.text}
            </pre>
          )}
          {m.attachments.length > 0 && (
            <div className="text-sm text-zinc-500">
              <p className="text-xs uppercase">{t.attachments}</p>
              <ul>
                {m.attachments.map((a, i) => (
                  <li key={i}>
                    {a.filename ?? a.mime_type} · {formatBytes(a.size)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
