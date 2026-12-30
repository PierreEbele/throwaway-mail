import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { get, patch, post } from "../../api";
import type { Address, Category, NotifyKind, NotifyLevel, NotifyTarget } from "../../types";
import { ErrorText, Modal, useToast } from "../../components/ui";
import { invalidate } from "../../queries";
import { useT } from "../../i18n";

/** Kinds a user can add by hand (Web Push comes from "Enable on this device"). */
export const ADDABLE_KINDS: NotifyKind[] = ["ntfy", "pushover", "telegram", "discord", "slack", "gotify", "apprise", "email", "webhook"];
const LEVELS: NotifyLevel[] = ["min", "low", "default", "high", "urgent"];
const VARS = ["site", "code", "from", "subject", "preview", "address", "link", "count", "title", "body"];
const SOUNDS = [
  "",
  "pushover",
  "bike",
  "bugle",
  "cashregister",
  "classical",
  "cosmic",
  "falling",
  "gamelan",
  "incoming",
  "magic",
  "siren",
  "spacealarm",
  "tugboat",
  "persistent",
  "echo",
  "none",
];
const GROUPS = [0, 30, 60, 120, 300, 600];
/** Events ticked for a new channel. */
export const DEFAULT_EVENTS = [
  "code.received",
  "leak.detected",
  "message.reminder",
  "deadline.soon",
  "breach.found",
  "address.expiring",
  "address.burned",
  "address.rotated",
];

/** Same defaults as the server (services/notify-format.ts). */
export function defaultLevel(type: string): NotifyLevel {
  if (type === "system.alert") return "urgent";
  if (type === "code.received" || type === "leak.detected" || type === "breach.found" || type === "message.reminder") return "high";
  if (type === "message.received" || type === "address.expiring" || type === "deadline.soon" || type === "forward.failed") return "default";
  return "low";
}

const SAMPLE: Record<string, string> = {
  site: "GitHub",
  code: "482913",
  from: "noreply@github.com",
  subject: "Your verification code",
  preview: "Use this code to finish signing in…",
  address: "amber-otter-4821@mail.example",
  link: "https://mail.example/addresses/…",
  count: "3",
  title: "Code 482913",
  body: "GitHub · Your verification code",
};
const fill = (tpl: string) => tpl.replace(/\{([a-z_]+)\}/g, (all, n: string) => SAMPLE[n] ?? all).trim();

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-2 border-t border-zinc-200 pt-4 first:border-0 first:pt-0 dark:border-zinc-800">
      <legend className="mb-2 text-xs font-semibold tracking-wide text-zinc-500 uppercase">{title}</legend>
      {children}
    </fieldset>
  );
}

/** Create or edit one notification channel: connection, events, addresses, loudness, texts, grouping. */
export function ChannelDialog({ open, onClose, target }: { open: boolean; onClose: () => void; target?: NotifyTarget | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const t = useT().channels;
  const tp = useT().push;
  const tc = useT().common;
  const editing = !!target;
  const [kind, setKind] = useState<NotifyKind>(target?.kind ?? "ntfy");
  const [name, setName] = useState(target?.name ?? "");
  const [url, setUrl] = useState(target?.url ?? "");
  const [token, setToken] = useState("");
  const [chat, setChat] = useState(target?.chat_id ?? "");
  const [events, setEvents] = useState<string[]>(target?.events ?? DEFAULT_EVENTS);
  const [some, setSome] = useState(!!target?.scope);
  const [cats, setCats] = useState<string[]>(target?.scope?.category_ids ?? []);
  const [addrs, setAddrs] = useState<string[]>(target?.scope?.address_ids ?? []);
  const [codesOnly, setCodesOnly] = useState(target?.codes_only ?? false);
  const [priorities, setPriorities] = useState<Partial<Record<string, NotifyLevel>>>(target?.options.priorities ?? {});
  const [sound, setSound] = useState(target?.options.sound ?? "");
  const [tags, setTags] = useState(target?.options.tags ?? "");
  const [titleTpl, setTitleTpl] = useState(target?.title_template ?? "");
  const [bodyTpl, setBodyTpl] = useState(target?.body_template ?? "");
  const [group, setGroup] = useState(target?.group_seconds ?? 120);
  const [filter, setFilter] = useState("");
  const categories = useQuery({
    queryKey: ["categories"],
    queryFn: () => get<{ categories: Category[] }>("/v1/categories").then((r) => r.categories),
  });
  const addresses = useQuery({
    queryKey: ["addresses", "channel-picker"],
    queryFn: () => get<{ addresses: Address[] }>("/v1/addresses?status=all&limit=1000").then((r) => r.addresses),
    enabled: open && some,
  });
  const human = kind !== "webhook";
  const needsUrl = !["telegram", "pushover", "webpush"].includes(kind);
  const needsToken = ["gotify", "telegram", "pushover"].includes(kind);
  const hasToken = ["ntfy", "gotify", "telegram", "pushover", "apprise"].includes(kind);
  const hasChat = ["telegram", "pushover", "apprise"].includes(kind);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim() || t.kinds[kind] || kind,
        ...(needsUrl && kind !== "webpush" ? { url } : {}),
        ...(token ? { token } : {}),
        ...(hasChat ? { chat_id: chat } : {}),
        events,
        scope: some ? { category_ids: cats, address_ids: addrs } : null,
        codes_only: codesOnly,
        options: { priorities, ...(sound ? { sound } : {}), ...(tags.trim() ? { tags: tags.trim() } : {}) },
        title_template: titleTpl || null,
        body_template: bodyTpl || null,
        group_seconds: group,
      };
      return editing ? patch(`/v1/notify-targets/${target!.id}`, body) : post("/v1/notify-targets", { kind, ...body });
    },
    onSuccess: () => {
      invalidate(qc, ["notify-targets"]);
      toast(t.saved, "success");
      onClose();
    },
  });

  const shownAddrs = useMemo(
    () => (addresses.data ?? []).filter((a) => !filter || `${a.site_name} ${a.email}`.toLowerCase().includes(filter.toLowerCase())),
    [addresses.data, filter],
  );
  const toggle = (list: string[], set: (v: string[]) => void, id: string, on: boolean) =>
    set(on ? [...list, id] : list.filter((x) => x !== id));

  return (
    <Modal open={open} onClose={onClose} title={editing ? t.editChannel(target!.name) : t.newChannel} wide>
      <form
        className="space-y-5 text-sm"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Section title={t.sectionConnection}>
          <div className="flex flex-wrap gap-2">
            {!editing ? (
              <select aria-label={tp.service} className="input w-auto" value={kind} onChange={(e) => setKind(e.target.value as NotifyKind)}>
                {ADDABLE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t.kinds[k]}
                  </option>
                ))}
              </select>
            ) : (
              <span className="self-center rounded bg-zinc-100 px-2 py-1 text-xs font-medium dark:bg-zinc-800">{t.kinds[kind]}</span>
            )}
            <input
              aria-label={tp.name}
              className="input min-w-48 flex-1"
              placeholder={tp.namePlaceholder}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <p className="text-xs text-zinc-500">{t.kindHelp[kind]}</p>
          {needsUrl && (
            <label className="block">
              <span className="label">{t.urlLabel(kind)}</span>
              <input
                className="input"
                type={kind === "email" ? "email" : "url"}
                placeholder={kind === "email" ? "me@example.com" : "https://…"}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required
              />
            </label>
          )}
          {hasToken && (
            <label className="block">
              <span className="label">{t.tokenLabel(kind)}</span>
              <input
                className="input"
                type="password"
                autoComplete="off"
                placeholder={editing && target?.has_token ? t.tokenKept : kind === "ntfy" || kind === "apprise" ? tp.tokenOptional : ""}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                required={needsToken && !(editing && target?.has_token)}
              />
            </label>
          )}
          {hasChat && (
            <label className="block">
              <span className="label">{t.chatLabel(kind)}</span>
              <input className="input" value={chat} onChange={(e) => setChat(e.target.value)} required={kind !== "apprise"} />
            </label>
          )}
        </Section>

        <Section title={t.sectionEvents}>
          <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            {Object.entries(tp.events).map(([k, label]) => (
              <label key={k} className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={events.includes(k)}
                  onChange={(e) => toggle(events, setEvents, k, e.target.checked)}
                />
                {label}
              </label>
            ))}
          </div>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={codesOnly}
              onChange={(e) => {
                setCodesOnly(e.target.checked);
                if (e.target.checked && !events.includes("code.received")) setEvents([...events, "code.received"]);
              }}
            />
            {t.codesOnly}
          </label>
        </Section>

        <Section title={t.sectionScope}>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2">
              <input type="radio" name="scope" checked={!some} onChange={() => setSome(false)} /> {t.scopeAll}
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="scope" checked={some} onChange={() => setSome(true)} /> {t.scopeSome}
            </label>
          </div>
          {some && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border border-zinc-200 p-2 dark:border-zinc-800">
                <p className="mb-1 text-xs font-medium text-zinc-500">{t.categories}</p>
                <div className="max-h-48 space-y-1 overflow-auto">
                  {(categories.data ?? []).map((c) => (
                    <label key={c.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={cats.includes(c.id)}
                        onChange={(e) => toggle(cats, setCats, c.id, e.target.checked)}
                      />
                      <span className="truncate">{c.name}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="rounded-md border border-zinc-200 p-2 dark:border-zinc-800">
                <p className="mb-1 text-xs font-medium text-zinc-500">{t.addresses}</p>
                <input
                  className="input mb-1 py-1 text-xs"
                  placeholder={t.filter}
                  aria-label={t.filter}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
                <div className="max-h-40 space-y-1 overflow-auto">
                  {shownAddrs.map((a) => (
                    <label key={a.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={addrs.includes(a.id)}
                        onChange={(e) => toggle(addrs, setAddrs, a.id, e.target.checked)}
                      />
                      <span className="min-w-0">
                        <span className="block truncate">{a.site_name}</span>
                        <span className="block truncate font-mono text-[11px] text-zinc-500">{a.email}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}
          <p className="text-xs text-zinc-500">{t.scopeHelp}</p>
        </Section>

        {human && (
          <Section title={t.sectionStyle}>
            <div className="space-y-1">
              <p className="label">{t.priority}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {events.map((ev) => (
                  <label key={ev} className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs">{tp.events[ev] ?? ev}</span>
                    <select
                      className="input w-auto py-1 text-xs"
                      value={priorities[ev] ?? defaultLevel(ev)}
                      onChange={(e) => setPriorities({ ...priorities, [ev]: e.target.value as NotifyLevel })}
                    >
                      {LEVELS.map((l) => (
                        <option key={l} value={l}>
                          {t.levels[l]}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <p className="text-xs text-zinc-500">{t.levelsHelp}</p>
            </div>
            {kind === "pushover" && (
              <label className="block">
                <span className="label">{t.sound}</span>
                <select className="input w-auto" value={sound} onChange={(e) => setSound(e.target.value)}>
                  {SOUNDS.map((s) => (
                    <option key={s} value={s}>
                      {s || t.soundDefault}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {kind === "ntfy" && (
              <label className="block">
                <span className="label">{t.tags}</span>
                <input className="input" placeholder={t.tagsPlaceholder} value={tags} onChange={(e) => setTags(e.target.value)} />
              </label>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="label">{t.titleTemplate}</span>
                <input
                  className="input"
                  placeholder={t.templateDefault}
                  value={titleTpl}
                  maxLength={500}
                  onChange={(e) => setTitleTpl(e.target.value)}
                />
              </label>
              <label className="block">
                <span className="label">{t.bodyTemplate}</span>
                <input
                  className="input"
                  placeholder={t.templateDefault}
                  value={bodyTpl}
                  maxLength={500}
                  onChange={(e) => setBodyTpl(e.target.value)}
                />
              </label>
            </div>
            <p className="flex flex-wrap items-center gap-1 text-xs text-zinc-500">
              {t.templateHelp}
              {VARS.map((v) => (
                <button
                  key={v}
                  type="button"
                  className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                  onClick={() => setBodyTpl(`${bodyTpl}{${v}}`)}
                >
                  {`{${v}}`}
                </button>
              ))}
            </p>
            {(titleTpl || bodyTpl) && (
              <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-800/50">
                <p className="text-[11px] tracking-wide text-zinc-500 uppercase">{t.preview}</p>
                <p className="mt-1 font-semibold">{fill(titleTpl) || SAMPLE.title}</p>
                <p className="text-zinc-600 dark:text-zinc-300">{fill(bodyTpl) || SAMPLE.body}</p>
              </div>
            )}
            <label className="block">
              <span className="label">{t.group}</span>
              <select className="input w-auto" value={group} onChange={(e) => setGroup(Number(e.target.value))}>
                {GROUPS.map((g) => (
                  <option key={g} value={g}>
                    {g ? t.groupSeconds(g) : t.groupOff}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-zinc-500">{t.groupHelp}</span>
            </label>
          </Section>
        )}

        <ErrorText error={save.error} />
        <div className="flex justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {tc.cancel}
          </button>
          <button className="btn-primary" disabled={save.isPending || !events.length}>
            {editing ? t.save : t.create}
          </button>
        </div>
      </form>
    </Modal>
  );
}
