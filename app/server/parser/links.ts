import { cleanLink } from "../lib/trackers.js";
import { decodeEntities, stripHidden } from "./html.js";

export interface LinkCandidate {
  url: string;
  original?: string; // tracking URL it was unwrapped from
  label?: string;
  score: number;
  confidence: number;
  method: "anchor" | "text";
}

const REDIRECT_PARAMS = [
  "url",
  "u",
  "q",
  "redirect",
  "redirect_url",
  "redirect_uri",
  "redirectUrl",
  "target",
  "dest",
  "destination",
  "link",
  "r",
  "to",
  "goto",
  "next",
];

/** Unwrap obvious tracking redirects (param holding a full http(s) URL). */
export function unwrapRedirect(url: string, depth = 0): string {
  if (depth > 3) return url;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  for (const p of REDIRECT_PARAMS) {
    const v = u.searchParams.get(p);
    if (v && /^https?:\/\//i.test(v)) {
      try {
        new URL(v);
        return unwrapRedirect(v, depth + 1);
      } catch {
        /* ignore */
      }
    }
  }
  return url;
}

const STRONG =
  /verif|confirm|activat|validat|magic|valider|confirmer|activer|vérif|v[ée]rifier|best[äa]tig|aktivier|verifizier|verific|confirma|conferm|activa|attiva/i;
const MEDIUM =
  /sign[-_ ]?in|log[-_ ]?in|signin|login|auth|reset|password|passwort|mot-de-passe|connexion|anmeld|einloggen|iniciar|acceso|accedi|accesso|contrase|onboard|invite|accept/i;
const TOKEN_PARAM = /[?&#](?:token|code|key|t|otp|ticket|hash|sig|signature|nonce|k)=[^&]{8,}/i;
const LONG_TOKEN_PATH = /\/[A-Za-z0-9_-]{24,}(?:\/|$|\?)/;
const NEGATIVE =
  /unsubscribe|d[ée]sinscri|d[ée]sabonn|optout|opt-out|privacy|confidentialit|\/terms|conditions|\/legal|\/help|support\.|\/support|aide|preferences|abmelden|abbestellen|\/baja|darse-de-baja|disiscri|cancellati|pr[ée]f[ée]rences|facebook\.com|twitter\.com|x\.com\/|instagram\.com|linkedin\.com|youtube\.com|tiktok\.com|apps\.apple\.com|play\.google\.com|\.(?:png|jpe?g|gif|svg|webp)(?:\?|$)/i;

/** Managing subscriptions or commercial mail ("Check your subscriptions"), unlike "Confirm your subscription". */
const NEGATIVE_LABEL = /\b(?:abonnements|subscriptions|pr[ée]f[ée]rences?|promos?)\b/i;

function scoreLink(rawUrl: string, label: string): number {
  // Campaign names (utm_campaign=Email+Verification) say nothing about where the link goes.
  const url = cleanLink(rawUrl).url;
  if (
    NEGATIVE.test(url) ||
    NEGATIVE_LABEL.test(label) ||
    /unsubscribe|d[ée]sabonner|se d[ée]sinscrire|abmelden|abbestellen|darse de baja|annulla iscrizione|disiscriviti/i.test(label)
  )
    return -100;
  let s = 0;
  let path = url;
  try {
    const u = new URL(url);
    path = u.pathname + u.search + u.hash;
  } catch {
    /* keep */
  }
  if (STRONG.test(path)) s += 50;
  else if (MEDIUM.test(path)) s += 25;
  if (TOKEN_PARAM.test(url)) s += 20;
  else if (LONG_TOKEN_PATH.test(path)) s += 12;
  if (STRONG.test(label)) s += 40;
  else if (MEDIUM.test(label)) s += 12;
  return s;
}

function cleanUrl(u: string): string {
  return decodeEntities(u.trim()).replace(/[.,;:!?)\]>'"]+$/, "");
}

const CONTEXT_LOOKBACK = 2000;
/** Plain-text URLs examined per message (the rest of a huge body is ignored). */
const MAX_TEXT_URLS = 500;
const MAX_LABEL = 120;
/** Links kept per message, and how close to the best score they must be. */
const MAX_LINKS = 3;
const RELATIVE_SCORE = 0.6;

const isUrl = (s: string) => /^(?:https?:\/\/|www\.)\S+$/i.test(s);

/** Words introducing the URL at `index`: those before it on its line, otherwise the closest line above that has some. */
function textLabel(text: string, index: number): string {
  const lines = text.slice(Math.max(0, index - CONTEXT_LOOKBACK), index).split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    // What precedes another URL introduces that one.
    const url = line.toLowerCase().lastIndexOf("http");
    const isOther = url >= 0 && /^https?:\/\//i.test(line.slice(url, url + 8));
    let label = (isOther ? line.slice(url).replace(/^\S+/, "") : line)
      .replace(/\s+/g, " ")
      .replace(/^[\s)\]>.,;:|*•-]+|[\s([<:|*•-]+$/g, "")
      .trim();
    if (/\p{L}/u.test(label)) {
      if (label.length > MAX_LABEL) label = label.split(/(?<=[.!?]) /).pop()!;
      return label.length > MAX_LABEL ? label.slice(-MAX_LABEL).replace(/^\S*\s/, "") : label;
    }
    if (isOther) return "";
  }
  return "";
}

/** The visible words of an anchor, or the description of the image used as a button. */
function anchorLabel(tag: string, inner: string): string {
  const clean = (s: string) => decodeEntities(s).replace(/\s+/g, " ").trim().slice(0, MAX_LABEL);
  return (
    clean(inner.replace(/<[^>]+>/g, " ")) ||
    clean(/<img\b[^>]*?\salt\s*=\s*"([^"]*)"/i.exec(inner)?.[1] ?? "") ||
    clean(/\s(?:aria-label|title)\s*=\s*"([^"]*)"/i.exec(tag)?.[1] ?? "")
  );
}

/** One entry per action, best first: mails repeat a button as an image, as a bare URL to copy, or with another tracking URL. */
function distinct(all: LinkCandidate[]): LinkCandidate[] {
  const sorted = [...all].sort((a, b) => b.score - a.score);
  const labels = new Set<string>();
  const hosts = new Set(sorted.filter((l) => l.label && !isUrl(l.label)).map((l) => new URL(l.url).host));
  const out: LinkCandidate[] = [];
  for (const l of sorted) {
    if (out.length >= MAX_LINKS || l.score < sorted[0]!.score * RELATIVE_SCORE) break;
    if (l.label && isUrl(l.label)) {
      if (hosts.has(new URL(l.url).host)) continue;
      out.push({ ...l, label: undefined });
      continue;
    }
    const key = l.label?.toLowerCase();
    if (key && labels.has(key)) continue;
    if (key) labels.add(key);
    out.push(l);
  }
  return out;
}

export function extractLinks(input: { text?: string | null; html?: string | null }): LinkCandidate[] {
  const found = new Map<string, LinkCandidate>();
  const add = (rawUrl: string, label: string, method: LinkCandidate["method"]) => {
    const original = cleanUrl(rawUrl);
    if (!/^https?:\/\//i.test(original) || !URL.canParse(original)) return;
    const url = unwrapRedirect(original);
    const score = Math.max(scoreLink(url, label), scoreLink(original, label) - 10);
    if (score < 40) return;
    const cand: LinkCandidate = {
      url,
      original: url !== original ? original : undefined,
      label: label || undefined,
      score,
      confidence: Math.round(Math.min(1, score / 100) * 100) / 100,
      method,
    };
    const prev = found.get(url);
    if (!prev || prev.score < score || (!prev.label && label))
      found.set(url, prev && prev.score > score ? { ...prev, label: prev.label ?? cand.label } : cand);
  };

  if (input.html) {
    const html = stripHidden(input.html);
    const re = /(<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>)([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html))) add(m[2] ?? m[3] ?? m[4] ?? "", anchorLabel(m[1]!, m[5]!), "anchor");
  }
  // The text part repeats the links of the HTML part, with poorer labels: only used when that one gave nothing.
  if (input.text && !found.size) {
    const re = /https?:\/\/[^\s<>"'\]]+/gi;
    let m: RegExpExecArray | null;
    for (let n = 0; n < MAX_TEXT_URLS && (m = re.exec(input.text)); n++) add(m[0], textLabel(input.text, m.index), "text");
  }
  return distinct([...found.values()]);
}
