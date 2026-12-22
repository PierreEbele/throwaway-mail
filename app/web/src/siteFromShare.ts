/** Second-level labels under country domains ("co" in bbc.co.uk), not the name of a site. */
const GENERIC_LABELS = new Set(["co", "com", "org", "net", "gov", "gouv", "ac", "edu"]);

/**
 * Site to create an address for, from what another app shares (many put the link in `text`). Only the origin of the
 * link is kept: its path may hold a private token.
 */
export function siteFromShare(p: { title?: string | null; text?: string | null; url?: string | null }): { name: string; url: string } {
  const title = (p.title ?? "").trim().slice(0, 120);
  for (const source of [p.url, p.text, p.title]) {
    const link = /https?:\/\/[^\s<>"']+/i.exec(source ?? "")?.[0];
    if (!link || !URL.canParse(link)) continue;
    const u = new URL(link);
    const host = u.hostname;
    if (/^[\d.]+$|^\[/.test(host) || !host.includes(".")) return { name: title || host, url: u.origin };
    const labels = host.split(".").slice(0, -1);
    if (labels.length > 1 && GENERIC_LABELS.has(labels.at(-1)!)) labels.pop();
    const name = labels.at(-1)!;
    return { name: name[0]!.toUpperCase() + name.slice(1), url: u.origin };
  }
  return { name: title || (p.text ?? "").trim().slice(0, 120), url: "" };
}
