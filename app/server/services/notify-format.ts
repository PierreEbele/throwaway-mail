import type { NotifyTarget } from "../db/schema.js";

/** How loud a notification is; each service maps it to its own priority scale. */
export const LEVELS = ["min", "low", "default", "high", "urgent"] as const;
export type Level = (typeof LEVELS)[number];

/** Built-in loudness of each event (a channel can override any of them). */
export function defaultLevel(type: string): Level {
  if (type === "system.alert") return "urgent";
  if (type === "code.received" || type === "leak.detected" || type === "breach.found" || type === "message.reminder") return "high";
  if (type === "message.received" || type === "address.expiring" || type === "deadline.soon" || type === "forward.failed") return "default";
  return "low";
}

export interface TargetOptions {
  /** Level per event type. */
  priorities?: Partial<Record<string, Level>>;
  /** Pushover sound name. */
  sound?: string;
  /** ntfy tags (comma separated: emoji short codes such as "key,email"). */
  tags?: string;
}

export function targetOptions(t: Pick<NotifyTarget, "optionsJson">): TargetOptions {
  try {
    return t.optionsJson ? (JSON.parse(t.optionsJson) as TargetOptions) : {};
  } catch {
    return {};
  }
}

export const levelFor = (t: Pick<NotifyTarget, "optionsJson">, type: string): Level =>
  targetOptions(t).priorities?.[type] ?? defaultLevel(type);

/** Variables usable in title and body templates, e.g. "Code {code} for {site}". */
export const TEMPLATE_VARS = ["title", "body", "site", "address", "from", "subject", "preview", "code", "link", "event", "count"] as const;

export interface Rendered {
  title: string;
  body: string;
  url?: string;
  level: Level;
  code?: string;
}

/** Replaces {name} with the event's values; unknown names are left as they are, missing values become empty. */
export function fillTemplate(template: string, vars: Record<string, string | undefined>): string {
  return template.replace(/\{([a-z_]+)\}/g, (all, name: string) => (name in vars ? (vars[name] ?? "") : all)).trim();
}

export function eventVars(e: { type: string; title: string; body: string; url?: string; data?: Record<string, unknown> }) {
  const d = e.data ?? {};
  const str = (v: unknown) => (v === null || v === undefined ? undefined : String(v));
  return {
    title: e.title,
    body: e.body,
    site: str(d.site),
    address: str(d.address),
    from: str(d.from),
    subject: str(d.subject),
    preview: str(d.preview),
    code: str(d.code),
    link: e.url,
    event: e.type,
    count: str(d.count) ?? "1",
  };
}

/** Title / body after the channel's templates (an empty result falls back to the built-in text). */
export function render(
  t: Pick<NotifyTarget, "titleTemplate" | "bodyTemplate" | "optionsJson">,
  e: { type: string; title: string; body: string; url?: string; data?: Record<string, unknown> },
): Rendered {
  const vars = eventVars(e);
  const title = (t.titleTemplate && fillTemplate(t.titleTemplate, vars)) || e.title;
  const body = (t.bodyTemplate && fillTemplate(t.bodyTemplate, vars)) || e.body;
  return { title, body, url: e.url, level: levelFor(t, e.type), code: vars.code };
}

const NTFY: Record<Level, string> = { min: "1", low: "2", default: "3", high: "4", urgent: "5" };
const GOTIFY: Record<Level, number> = { min: 0, low: 2, default: 5, high: 8, urgent: 10 };
const PUSHOVER: Record<Level, number> = { min: -2, low: -1, default: 0, high: 1, urgent: 2 };
const APPRISE: Record<Level, string> = { min: "info", low: "info", default: "info", high: "warning", urgent: "failure" };
const DISCORD_COLOR: Record<Level, number> = { min: 0x71717a, low: 0x71717a, default: 0x2563eb, high: 0xea580c, urgent: 0xdc2626 };

type Req = { url: string; init: RequestInit };
const json = (url: string, body: unknown, headers: Record<string, string> = {}): Req => ({
  url,
  init: { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) },
});

/** HTTP request of one rendered notification for the services reached over HTTP (not webhooks, Web Push or e-mail). */
export function serviceRequest(t: NotifyTarget, r: Rendered, type: string): Req {
  const o = targetOptions(t);
  const withLink = r.body + (r.url ? `\n${r.url}` : "");
  switch (t.kind) {
    case "ntfy": {
      const urgent = r.level === "high" || r.level === "urgent";
      // Header values must be Latin-1: RFC 2047 encode the title when it is not.
      const title = /^[\x20-\x7e]*$/.test(r.title) ? r.title : `=?UTF-8?B?${Buffer.from(r.title).toString("base64")}?=`;
      const headers: Record<string, string> = {
        title,
        priority: NTFY[r.level],
        tags: o.tags || (type === "code.received" ? "key" : urgent ? "warning" : "email"),
      };
      if (r.url) headers.click = r.url;
      if (t.token) headers.authorization = `Bearer ${t.token}`;
      return { url: t.url!, init: { method: "POST", headers, body: r.body } };
    }
    case "gotify":
      return json(
        `${t.url!.replace(/\/$/, "")}/message`,
        { title: r.title, message: withLink, priority: GOTIFY[r.level] },
        { "x-gotify-key": t.token ?? "" },
      );
    case "telegram":
      return json(`https://api.telegram.org/bot${t.token}/sendMessage`, {
        chat_id: t.chatId,
        text: `${r.title}\n${withLink}`,
        disable_web_page_preview: true,
        disable_notification: r.level === "min" || r.level === "low",
      });
    case "pushover":
      return json("https://api.pushover.net/1/messages.json", {
        token: t.token,
        user: t.chatId,
        title: r.title,
        message: r.body,
        priority: PUSHOVER[r.level],
        // Emergency priority repeats until acknowledged: every minute, for an hour at most.
        ...(r.level === "urgent" ? { retry: 60, expire: 3600 } : {}),
        ...(o.sound ? { sound: o.sound } : {}),
        ...(r.url ? { url: r.url, url_title: "Throwaway Mail" } : {}),
      });
    case "discord":
      return json(t.url!, {
        username: "Throwaway Mail",
        embeds: [
          {
            title: r.title.slice(0, 256),
            description: r.body.slice(0, 4000),
            ...(r.url ? { url: r.url } : {}),
            color: DISCORD_COLOR[r.level],
            ...(r.code ? { fields: [{ name: "Code", value: `\`${r.code}\`` }] } : {}),
          },
        ],
        allowed_mentions: { parse: [] },
      });
    case "slack":
      return json(t.url!, {
        text: `${r.title}\n${r.body}`,
        blocks: [
          { type: "section", text: { type: "mrkdwn", text: `*${slackEscape(r.title)}*\n${slackEscape(r.body)}` } },
          ...(r.code ? [{ type: "section", text: { type: "mrkdwn", text: `Code: \`${slackEscape(r.code)}\`` } }] : []),
          ...(r.url ? [{ type: "context", elements: [{ type: "mrkdwn", text: `<${r.url}|Throwaway Mail>` }] }] : []),
        ],
      });
    case "apprise":
      // Stateful API (/notify/<key>, tags in chat_id) or stateless (/notify with the service URLs in token).
      return json(t.url!, {
        title: r.title,
        body: withLink,
        type: APPRISE[r.level],
        ...(t.chatId ? { tag: t.chatId } : {}),
        ...(t.token ? { urls: t.token } : {}),
      });
    default:
      throw new Error(`${t.kind} is not sent over plain HTTP`);
  }
}

const slackEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
