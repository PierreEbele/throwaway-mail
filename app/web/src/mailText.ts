export type TextPart = { text: string; url?: undefined } | { url: string; text: string };

const MAX_SHOWN = 48;

/** A URL shortened for reading: the host is always whole, the path is cut and the query dropped. */
export function shortUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url.length > MAX_SHOWN ? `${url.slice(0, MAX_SHOWN)}…` : url;
  }
  const path = u.pathname === "/" ? "" : u.pathname;
  const room = Math.max(0, MAX_SHOWN - u.host.length);
  const cut = path.length > room;
  return u.host + (cut ? path.slice(0, room) : path) + (cut || u.search || u.hash ? "…" : "");
}

/** Splits a plain-text mail into text and links, so that long URLs can be shown short. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'\]]+/gi)) {
    let url = m[0];
    // Closing punctuation belongs to the sentence, except a parenthesis opened inside the URL.
    while (/[.,;:!?]$/.test(url) || (url.endsWith(")") && !url.includes("("))) url = url.slice(0, -1);
    if (!URL.canParse(url)) continue;
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    parts.push({ url, text: shortUrl(url) });
    last = m.index + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
