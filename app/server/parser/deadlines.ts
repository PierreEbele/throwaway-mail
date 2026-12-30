/** Finds the end of a free trial or the next renewal of a subscription in a mail (English, French, German, Spanish, Italian). */

import { DAY } from "../lib/time.js";

const MAX_AHEAD_DAYS = 400;
const MAX_TEXT = 20_000;
/** A date further than this from the words that explain it is about something else. */
const REACH = 90;

export type DeadlineKind = "trial_end" | "renewal";
export interface Deadline {
  kind: DeadlineKind;
  /** YYYY-MM-DD */
  day: string;
}

const w = (s: string) => new RegExp(`(?<!\\p{L})(?:${s})(?!\\p{L})`, "giu");

/** Words that announce a deadline; `en` also tells how to read 01/02/2027. */
const ANCHORS: Array<{ kind: DeadlineKind; en: boolean; re: RegExp }> = [
  {
    kind: "trial_end",
    en: true,
    re: w("trial(?: period| subscription| membership)?[^.!?]{0,60}?(?:ends?|ending|expires?|expiring|until|is over|converts?)"),
  },
  { kind: "trial_end", en: true, re: w("(?:end|expiration|expiry) (?:of|date of) (?:your |the )?(?:free )?trial") },
  {
    kind: "trial_end",
    en: false,
    re: w(
      "essai[^.!?]{0,60}?(?:se terminer?a?|prend(?:ra)? fin|expirer?a?|finit|jusqu['’]au)|fin de (?:votre |la )?(?:période d['’])?essai",
    ),
  },
  {
    kind: "trial_end",
    en: false,
    re: w("(?:probe(?:abo|zeit|zeitraum|monat|phase|version)|test(?:phase|zeitraum|version))[^.!?]{0,60}?(?:endet|läuft|bis)"),
  },
  { kind: "trial_end", en: false, re: w("prueba[^.!?]{0,60}?(?:termina(?:rá)?|finaliza(?:rá)?|vence|caduca|hasta)") },
  { kind: "trial_end", en: false, re: w("prova[^.!?]{0,60}?(?:termina|terminerà|scade|scadrà|finisce|fino al)") },
  {
    kind: "renewal",
    en: true,
    re: w(
      "(?:auto-?)?renews?|(?:be|automatically) renewed|renewal(?: date)?|next (?:billing|payment|charge|invoice)(?: date)?|(?:subscription|membership|plan|licen[cs]e|domain)[^.!?]{0,40}?(?:expires?|ends?|expiring|ending)",
    ),
  },
  {
    kind: "renewal",
    en: false,
    re: w(
      "renouvel(?:le|lera|lement|é|ée)|reconduite?|prochaine? (?:paiement|prélèvement|facture|facturation|échéance)|abonnement[^.!?]{0,40}?(?:expirer?a?|prend(?:ra)? fin|se terminer?a?)",
    ),
  },
  {
    kind: "renewal",
    en: false,
    re: w(
      "verlängert sich|verlängerung|nächste (?:zahlung|abbuchung|rechnung)|(?:abo|abonnement|mitgliedschaft)[^.!?]{0,40}?(?:endet|läuft)",
    ),
  },
  {
    kind: "renewal",
    en: false,
    re: w("se renovará|se renueva|renovación|próximo (?:pago|cobro|cargo)|suscripción[^.!?]{0,40}?(?:termina|finaliza|vence|caduca)"),
  },
  {
    kind: "renewal",
    en: false,
    re: w("si rinnova|si rinnoverà|rinnovo|prossimo (?:pagamento|addebito)|abbonamento[^.!?]{0,40}?(?:scade|scadrà|termina)"),
  },
];

/** A newsletter only counts when its subject is about a subscription. */
const SUBJECT =
  /trial|subscription|membership|renew|billing|essai|abonnement|renouvel|probe|testphase|abo(?!ut)|verlänger|mitgliedschaft|prueba|suscripci|renovaci|prova|abbonamento|rinnov/i;

const MONTHS: string[][] = [
  ["january", "jan", "janvier", "janv", "januar", "jänner", "enero", "ene", "gennaio", "gen"],
  ["february", "feb", "février", "fevrier", "févr", "fév", "februar", "febrero", "febbraio"],
  ["march", "mar", "mars", "märz", "marzo"],
  ["april", "apr", "avril", "avr", "abril", "abr", "aprile"],
  ["may", "mai", "mayo", "maggio", "mag"],
  ["june", "jun", "juin", "juni", "junio", "giugno", "giu"],
  ["july", "jul", "juillet", "juil", "juli", "julio", "luglio", "lug"],
  ["august", "aug", "août", "aout", "agosto", "ago"],
  ["september", "sep", "sept", "septembre", "septiembre", "settembre", "set"],
  ["october", "oct", "octobre", "oktober", "okt", "octubre", "ottobre", "ott"],
  ["november", "nov", "novembre", "noviembre"],
  ["december", "dec", "décembre", "decembre", "déc", "dezember", "dez", "diciembre", "dic", "dicembre"],
];
const MONTH_OF = new Map(MONTHS.flatMap((names, i) => names.map((n) => [n, i] as const)));
const MONTH = [...MONTH_OF.keys()].sort((a, b) => b.length - a.length).join("|");
const DATES = new RegExp(
  [
    `(?<!\\d)(?<y1>20\\d\\d)-(?<m1>\\d\\d)-(?<d1>\\d\\d)(?!\\d)`,
    `(?<![\\d.,/])(?<d2>\\d{1,2})(?:st|nd|rd|th|er|\\.|º)?(?: de| of)? (?<m2>${MONTH})(?!\\p{L})\\.?(?:(?: de| del|,)? (?<y2>20\\d\\d)(?!\\d))?`,
    `(?<!\\p{L})(?<m3>${MONTH})\\.? (?<d3>\\d{1,2})(?:st|nd|rd|th)?(?![\\d:.]\\d|\\d)(?:,? (?<y3>20\\d\\d)(?!\\d))?`,
    `(?<![\\d./])(?<a4>\\d{1,2})(?<sep>[./])(?<b4>\\d{1,2})\\k<sep>(?<y4>20\\d\\d)(?!\\d)`,
  ].join("|"),
  "giu",
);
const RELATIVE = w("(?:in|dans|en|tra|fra) (\\d{1,2}) (?:days?|jours?|tagen?|días?|giorn[io])|(tomorrow|demain|morgen|mañana|domani)");

const iso = (ts: number) => new Date(ts).toISOString().slice(0, 10);

/** Dates of a piece of text within reach after today, with where they stand. */
function datesIn(text: string, today: number, en: boolean): Array<{ at: number; end: number; day: number }> {
  const out: Array<{ at: number; end: number; day: number }> = [];
  for (const m of text.matchAll(DATES)) {
    const g = m.groups!;
    let y: number | null;
    let mo: number;
    let d: number;
    if (g.y1) [y, mo, d] = [Number(g.y1), Number(g.m1) - 1, Number(g.d1)];
    else if (g.d2) [y, mo, d] = [g.y2 ? Number(g.y2) : null, MONTH_OF.get(g.m2!.toLowerCase())!, Number(g.d2)];
    else if (g.d3) [y, mo, d] = [g.y3 ? Number(g.y3) : null, MONTH_OF.get(g.m3!.toLowerCase())!, Number(g.d3)];
    else {
      const [a, b] = [Number(g.a4), Number(g.b4)];
      // 01/02/2027 in English may be January or February: better none than a wrong one.
      if (en && g.sep === "/" && a <= 12 && b <= 12 && a !== b) continue;
      [y, mo, d] = b > 12 ? [Number(g.y4), a - 1, b] : [Number(g.y4), b - 1, a];
    }
    const year = y ?? new Date(today).getUTCFullYear();
    let day = Date.UTC(year, mo, d);
    // Without a year: the next one to come.
    if (y === null && day <= today) day = Date.UTC(year + 1, mo, d);
    const valid = mo >= 0 && mo < 12 && new Date(day).getUTCDate() === d;
    if (valid && day > today && day <= today + MAX_AHEAD_DAYS * DAY) out.push({ at: m.index, end: m.index + m[0].length, day });
  }
  return out;
}

/** @param today the day (YYYY-MM-DD) the mail arrived, where the user lives */
export function extractDeadlines(input: { subject?: string | null; text: string; bulk?: boolean; today: string }): Deadline[] {
  if (input.bulk && !SUBJECT.test(input.subject ?? "")) return [];
  const today = Date.parse(input.today);
  const text = `${input.subject ?? ""}. ${input.text.slice(0, MAX_TEXT)}`.replace(/\s+/g, " ");
  // A dot after a digit is a German date ("15. Januar"), not the end of a sentence.
  const sentences = text.split(/(?<=[!?]|[^\d]\.|\d{4}\.) (?=["“«(¿¡]?[\p{Lu}\d])/u);
  const sure = new Map<DeadlineKind, number>();
  const relative = new Map<DeadlineKind, number>();
  for (const s of sentences) {
    for (const a of ANCHORS) {
      for (const m of s.matchAll(a.re)) {
        const [from, to] = [m.index, m.index + m[0].length];
        const near = datesIn(s, today, a.en);
        const hit = near.find((d) => d.at >= from && d.at - to <= REACH) ?? near.findLast((d) => d.end <= from && from - d.end <= REACH);
        if (hit && !sure.has(a.kind)) sure.set(a.kind, hit.day);
        const r = [...s.slice(to, to + 30).matchAll(RELATIVE)][0];
        const days = r ? (r[1] ? Number(r[1]) : 1) : 0;
        if (days && !relative.has(a.kind)) relative.set(a.kind, today + days * DAY);
      }
    }
  }
  const out = new Map([...relative, ...sure]);
  // "Your trial ends on the 15th, then renews": one deadline, not two.
  if (out.get("renewal") === out.get("trial_end")) out.delete("renewal");
  return [...out].map(([kind, day]) => ({ kind, day: iso(day) }));
}
