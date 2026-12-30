import { decodeEntities } from "./html.js";
import { unwrapRedirect } from "./links.js";
import { baseDomain, hostOf } from "../lib/senders.js";
import type { Carrier } from "./carriers.js";

interface CarrierInfo {
  /** Its web sites (base domains). */
  hosts: RegExp;
  /** Its name in a mail. */
  mention: RegExp;
  /** Shape of its numbers when nothing in them identifies the carrier: only read next to a word such as "tracking". */
  shape?: RegExp;
  /** Its public tracking page. */
  page: (n: string) => string;
}

/** Order matters: the first carrier named in the mail whose number shape fits wins. */
const INFO: Record<Exclude<Carrier, "other">, CarrierInfo> = {
  chronopost: {
    hosts: /^chronopost\.(?:fr|com)$/,
    mention: /\bchronopost\b/i,
    page: (n) => `https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT=${n}`,
  },
  laposte: {
    hosts: /^(?:laposte|colissimo)\.fr$/,
    mention: /\b(?:colissimo|la poste)\b/i,
    shape: /^\d[A-Z]\d{11}$/,
    page: (n) => `https://www.laposte.fr/outils/suivre-vos-envois?code=${n}`,
  },
  mondialrelay: {
    hosts: /^mondialrelay\.(?:fr|com|be)$/,
    mention: /\bmondial relay\b/i,
    shape: /^(?:\d{8}|\d{10}|\d{12})$/,
    page: (n) => `https://www.mondialrelay.fr/suivi-de-colis/?numeroExpedition=${n}`,
  },
  colisprive: {
    hosts: /^colisprive\.(?:fr|com)$/,
    mention: /\bcolis priv[ée]/i,
    shape: /^\d{12,17}$/,
    page: (n) => `https://colisprive.com/moncolis/pages/detailColis.aspx?numColis=${n}`,
  },
  ups: { hosts: /^ups\.com$/, mention: /\bUPS\b/, page: (n) => `https://www.ups.com/track?tracknum=${n}` },
  dhl: {
    hosts: /^dhl\.(?:com|de|fr)$/,
    mention: /\bDHL\b/i,
    shape: /^(?:\d{10}|\d{20}|JJD\d{16,20})$/,
    page: (n) => `https://www.dhl.com/global-en/home/tracking.html?tracking-id=${n}`,
  },
  dpd: {
    hosts: /^dpd\.(?:fr|com|de|co\.uk)$|^dpdgroup\.com$/,
    mention: /\bDPD\b/i,
    shape: /^\d{14}$/,
    page: (n) => `https://trace.dpd.fr/fr/trace/${n}`,
  },
  gls: {
    hosts: /^gls-group\.(?:eu|com)$/,
    mention: /\bGLS\b/,
    shape: /^\d{11,12}$/,
    page: (n) => `https://gls-group.eu/track/${n}`,
  },
  fedex: {
    hosts: /^fedex\.com$/,
    mention: /\bfedex\b/i,
    shape: /^(?:\d{12}|\d{15})$/,
    page: (n) => `https://www.fedex.com/fedextrack/?trknbr=${n}`,
  },
  usps: {
    hosts: /^usps\.com$/,
    mention: /\bUSPS\b/,
    shape: /^9\d{21}$/,
    page: (n) => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`,
  },
};
const KNOWN = Object.entries(INFO) as Array<[Exclude<Carrier, "other">, CarrierInfo]>;

/** The carrier's own tracking page, never a link taken from the mail; null when the carrier is not known. */
export const trackingUrl = (carrier: Carrier, number: string): string | null =>
  carrier === "other" ? null : INFO[carrier].page(encodeURIComponent(number));

/** UPS check digit: letters count as (code - 63) mod 10, every second character doubled. */
export function validUps(n: string): boolean {
  if (!/^1Z[0-9A-Z]{15}\d$/.test(n)) return false;
  const sum = [...n.slice(2, 17)].reduce((s, ch, i) => {
    const v = /\d/.test(ch) ? Number(ch) : (ch.charCodeAt(0) - 63) % 10;
    return s + (i % 2 ? v * 2 : v);
  }, 0);
  return (10 - (sum % 10)) % 10 === Number(n[17]);
}

/** Postal numbers (UPU S10): two letters, eight digits, a check digit, the country. */
export function validS10(n: string): boolean {
  const m = /^[A-Z]{2}(\d{8})(\d)[A-Z]{2}$/.exec(n);
  if (!m) return false;
  const weights = [8, 6, 4, 2, 3, 5, 9, 7];
  const rest = 11 - ([...m[1]!].reduce((s, d, i) => s + Number(d) * weights[i]!, 0) % 11);
  return (rest === 10 ? 0 : rest === 11 ? 5 : rest) === Number(m[2]);
}

const TRACKING_PARAMS =
  /^(?:tracknums?|trackingnumbers?|tracking-?id|tracking|trknbr|tracknumbers|tlabels|code|listenumeroslt|numeroexpedition|numcolis|match|piececode|parcelnumber|idc)$/i;
const plausible = (n: string) => /^[A-Z0-9]{8,30}$/.test(n) && (n.match(/\d/g)?.length ?? 0) >= 6;

/** Right before a tracking number, on its line or the one above. */
const LABEL =
  /(?:tracking|track(?:ing)? ?(?:number|no|id|code)|suivi|colis|exp[ée]dition|sendungsnummer|sendungsverfolgung|paketnummer|seguimiento|env[íi]o|spedizione|tracciamento)[^\n\d]{0,30}\n{0,2}[ \t]*$/i;

const MAX_PARCELS = 5;
const MAX_URLS = 300;

export interface ParcelMatch {
  carrier: Carrier;
  number: string;
}

/** Parcel numbers of a mail: from links to a carrier's site, from their check digits, or next to a word such as "tracking". */
export function extractParcels(input: {
  subject?: string | null;
  text: string;
  html?: string | null;
  sender?: string | null;
}): ParcelMatch[] {
  const found = new Map<string, Carrier>();
  const add = (number: string, carrier: Carrier) => {
    const known = found.get(number);
    if (!known || known === "other") found.set(number, carrier);
  };
  const all = `${input.subject ?? ""}\n${input.text}`;
  const from = baseDomain(input.sender?.split("@").pop() ?? "");
  const named = KNOWN.filter(([, c]) => c.hosts.test(from) || c.mention.test(all));

  const urls = [
    ...[...(input.html ?? "").matchAll(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)]
      .slice(0, MAX_URLS)
      .map((m) => decodeEntities(m[1] ?? m[2] ?? "")),
    ...[...input.text.matchAll(/https?:\/\/[^\s<>"'\])]+/gi)].slice(0, MAX_URLS).map((m) => m[0]),
  ];
  for (const raw of urls) {
    if (!/^https?:\/\//i.test(raw) || !URL.canParse(raw)) continue;
    const url = unwrapRedirect(raw);
    const host = hostOf(url);
    const carrier = host && KNOWN.find(([, c]) => c.hosts.test(baseDomain(host)));
    if (!carrier) continue;
    const u = new URL(url);
    const values = [...u.searchParams].filter(([k]) => TRACKING_PARAMS.test(k)).flatMap(([, v]) => v.split(","));
    const inPath = /\/(?:trace|track|parcels?|suivi)\/([A-Za-z0-9]{8,30})(?:\/|$)/i.exec(u.pathname);
    if (inPath) values.push(inPath[1]!);
    for (const v of values.map((x) => x.replace(/\s/g, "").toUpperCase())) if (plausible(v)) add(v, carrier[0]);
  }

  // Numbers may be printed in groups ("1Z 999 AA1 01 2345 6784"): only for those a check digit confirms.
  for (const m of all.matchAll(/\b1Z(?: ?[0-9A-Z]){16}\b/g)) {
    const n = m[0].replace(/ /g, "");
    if (validUps(n)) add(n, "ups");
  }
  for (const m of all.matchAll(/\b[A-Z]{2} ?\d{3} ?\d{3} ?\d{3} ?[A-Z]{2}\b|\b[A-Z]{2} ?\d{4} ?\d{4} ?\d ?[A-Z]{2}\b/g)) {
    const n = m[0].replace(/ /g, "");
    if (!validS10(n)) continue;
    const chrono = named.some(([id]) => id === "chronopost");
    add(n, chrono ? "chronopost" : n.endsWith("FR") ? "laposte" : n.endsWith("US") ? "usps" : "other");
  }
  for (const m of all.matchAll(/(?<![\w/=-])(?=[A-Z0-9]*\d{5})[A-Z0-9]{8,23}(?![\w/-])/g)) {
    const carrier = named.find(([, c]) => c.shape?.test(m[0]));
    if (carrier && !found.has(m[0]) && LABEL.test(all.slice(Math.max(0, m.index - 80), m.index))) add(m[0], carrier[0]);
  }
  return [...found].slice(0, MAX_PARCELS).map(([number, carrier]) => ({ number, carrier }));
}

const DELIVERED = /\bdelivered\b|\blivr[ée]e?s?(?![\p{L}])|\bzugestellt\b|\bentregad[oa]s?\b|\bconsegnat[oaie]\b/iu;
const NOT_YET =
  /(?<!\p{L})(?:will|to be|being|soon|not|could(?:n['’]t)?|unable|out for|attempt\p{L}*|sera|seront|être|bientôt|pas|non|n['’]a|tentative|en cours|wird|werden|nicht|será|no|sarà)(?!\p{L})/iu;

/** The subject says the parcel has arrived ("Your package was delivered"), not that it is on its way. */
export const saysDelivered = (subject: string | null | undefined) => !!subject && DELIVERED.test(subject) && !NOT_YET.test(subject);
