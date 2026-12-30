/** Reading and writing the small part of iCalendar (RFC 5545) the agenda needs. */

import { DAY } from "./time.js";

export interface IcsEvent {
  uid: string;
  sequence: number;
  title: string;
  location: string | null;
  /** Epoch ms; midnight UTC of `day` for an all-day event. */
  startsAt: number;
  endsAt: number | null;
  /** First day (YYYY-MM-DD) of an all-day event, else null. */
  day: string | null;
  /** IANA time zone of the start, when there is one: a recurring event follows it across clock changes. */
  tz: string | null;
  rrule: string | null;
  cancelled: boolean;
}

const MAX_EVENTS = 10;

/** Zone names Outlook and Exchange write instead of IANA ones. */
const WINDOWS_ZONES: Record<string, string> = {
  "romance standard time": "Europe/Paris",
  "w. europe standard time": "Europe/Berlin",
  "central europe standard time": "Europe/Budapest",
  "central european standard time": "Europe/Warsaw",
  "gmt standard time": "Europe/London",
  "greenwich standard time": "Atlantic/Reykjavik",
  "e. europe standard time": "Europe/Chisinau",
  "gtb standard time": "Europe/Bucharest",
  "eastern standard time": "America/New_York",
  "central standard time": "America/Chicago",
  "mountain standard time": "America/Denver",
  "pacific standard time": "America/Los_Angeles",
  "india standard time": "Asia/Kolkata",
  "china standard time": "Asia/Shanghai",
  "tokyo standard time": "Asia/Tokyo",
};

export function knownZone(name: string | null | undefined): string | null {
  if (!name) return null;
  const tz = WINDOWS_ZONES[name.toLowerCase()] ?? name;
  try {
    return new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** The wall-clock time of `ts` in a zone, written as if it were UTC. */
function wallClock(ts: number, tz: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(ts)
      .map((x) => [x.type, Number(x.value)]),
  ) as Record<string, number>;
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
}

/** Epoch ms of a wall-clock time (given as if it were UTC) in a zone. */
export function zonedToUtc(wall: number, tz: string): number {
  let ts = wall - (wallClock(wall, tz) - wall);
  // Once more: the first guess may sit on the other side of a clock change.
  ts = wall - (wallClock(ts, tz) - ts);
  return ts;
}

/** YYYY-MM-DD of an instant in a zone. */
export const dayIn = (ts: number, tz: string) => new Date(wallClock(ts, tz)).toISOString().slice(0, 10);

interface Line {
  name: string;
  params: Map<string, string>;
  value: string;
}

function parseLine(raw: string): Line | null {
  const m = /^([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=(?:"[^"]*"|[^";:]*)(?:,(?:"[^"]*"|[^";:,]*))*)*):(.*)$/s.exec(raw);
  if (!m) return null;
  const params = new Map<string, string>();
  for (const p of m[2]!.matchAll(/;([A-Za-z0-9-]+)=("[^"]*"|[^";:]*)/g)) params.set(p[1]!.toUpperCase(), p[2]!.replace(/^"|"$/g, ""));
  return { name: m[1]!.toUpperCase(), params, value: m[3]! };
}

const unescape = (s: string) => s.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
const oneLine = (s: string, max: number) =>
  unescape(s)
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .slice(0, max);

function parseDate(l: Line, fallbackTz: string): { at: number; day: string | null; tz: string | null } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(l.value.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map((x) => Number(x ?? 0)) as [number, number, number, number, number, number];
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  // Refuses 31 February and the like, and years no calendar shows.
  if (new Date(wall).getUTCDate() !== d || mo < 1 || mo > 12 || h > 23 || mi > 59 || y < 2000 || y > 2100) return null;
  if (!m[4]) return { at: wall, day: `${m[1]}-${m[2]}-${m[3]}`, tz: null };
  if (m[7]) return { at: wall, day: null, tz: null };
  const tz = knownZone(l.params.get("TZID")) ?? fallbackTz;
  return { at: zonedToUtc(wall, tz), day: null, tz };
}

function parseDuration(v: string): number | null {
  const m = /^P(?:(\d{1,4})W)?(?:(\d{1,4})D)?(?:T(?:(\d{1,4})H)?(?:(\d{1,4})M)?(?:(\d{1,5})S)?)?$/.exec(v.trim());
  if (!m) return null;
  const [w, d, h, mi, s] = m.slice(1).map((x) => Number(x ?? 0)) as [number, number, number, number, number];
  return w * 7 * DAY + d * DAY + h * 3600_000 + mi * 60_000 + s * 1000;
}

/** Events of an iCalendar file. Times without a zone are read in `fallbackTz`. Unreadable events are left out. */
export function parseIcs(text: string, fallbackTz = "UTC"): IcsEvent[] {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .replace(/\n[ \t]/g, "")
    .split("\n");
  const out: IcsEvent[] = [];
  let method = "";
  let current: Line[] | null = null;
  let nested = 0;
  for (const raw of lines) {
    if (out.length >= MAX_EVENTS) break;
    const l = parseLine(raw);
    if (!l) continue;
    if (!current) {
      if (l.name === "METHOD") method = l.value.trim().toUpperCase();
      if (l.name === "BEGIN" && l.value.trim().toUpperCase() === "VEVENT") current = [];
      continue;
    }
    // Alarms inside an event have their own properties.
    if (l.name === "BEGIN") nested++;
    else if (l.name === "END" && nested) nested--;
    else if (l.name === "END") {
      const e = toEvent(current, method, fallbackTz);
      if (e) out.push(e);
      current = null;
    } else if (!nested) current.push(l);
  }
  return out;
}

function toEvent(lines: Line[], method: string, fallbackTz: string): IcsEvent | null {
  const get = (n: string) => lines.find((l) => l.name === n);
  const uid = get("UID")?.value.trim();
  const start = get("DTSTART");
  // RECURRENCE-ID: a change to one occurrence, which the agenda does not follow.
  if (!uid || uid.length > 500 || !start || get("RECURRENCE-ID")) return null;
  const from = parseDate(start, fallbackTz);
  if (!from) return null;
  const end = get("DTEND");
  const duration = get("DURATION");
  const to = end ? (parseDate(end, fallbackTz)?.at ?? null) : duration ? from.at + (parseDuration(duration.value) ?? 0) : null;
  const rrule = get("RRULE")?.value.trim().toUpperCase();
  return {
    uid,
    sequence: Math.min(Number.parseInt(get("SEQUENCE")?.value ?? "0", 10) || 0, 1e9),
    title: oneLine(get("SUMMARY")?.value ?? "", 200),
    location: oneLine(get("LOCATION")?.value ?? "", 200) || null,
    startsAt: from.at,
    endsAt: to !== null && to > from.at ? to : null,
    day: from.day,
    tz: from.tz,
    rrule: rrule && rrule.length <= 300 && /^FREQ=[A-Z]+(?:;[A-Z]+=[A-Z0-9,+-]+)*$/.test(rrule) ? rrule : null,
    cancelled: method === "CANCEL" || get("STATUS")?.value.trim().toUpperCase() === "CANCELLED",
  };
}

const escape = (s: string) => s.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
const stamp = (ts: number) => new Date(ts).toISOString().replace(/[-:]|\.\d{3}/g, "");
const dateOnly = (ts: number) => stamp(ts).slice(0, 8);

/** Lines are at most 75 bytes, continued on the next one after a space. */
function fold(line: string): string {
  const parts: string[] = [];
  let cur = "";
  let size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > 74) {
      parts.push(cur);
      cur = "";
      size = 0;
    }
    cur += ch;
    size += n;
  }
  return [...parts, cur].join("\r\n ");
}

export interface FeedEvent {
  id: string;
  title: string;
  description: string;
  location: string | null;
  url: string;
  startsAt: number;
  endsAt: number | null;
  day: string | null;
  tz: string | null;
  rrule: string | null;
  updatedAt: number;
}

export function buildIcs(name: string, events: FeedEvent[]): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Throwaway Mail//Agenda//EN", `X-WR-CALNAME:${escape(name)}`];
  for (const e of events) {
    const time = (prop: string, ts: number) =>
      e.day
        ? `${prop};VALUE=DATE:${dateOnly(ts)}`
        : // Only a recurring event needs its zone: its hour must survive clock changes.
          e.rrule && e.tz
          ? `${prop};TZID=${e.tz}:${stamp(wallClock(ts, e.tz)).slice(0, -1)}`
          : `${prop}:${stamp(ts)}`;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.id}@throwaway-mail`,
      `DTSTAMP:${stamp(e.updatedAt)}`,
      time("DTSTART", e.startsAt),
      ...(e.endsAt ? [time("DTEND", e.endsAt)] : []),
      ...(e.rrule ? [`RRULE:${e.rrule}`] : []),
      `SUMMARY:${escape(e.title)}`,
      `DESCRIPTION:${escape(e.description)}`,
      ...(e.location ? [`LOCATION:${escape(e.location)}`] : []),
      `URL:${e.url}`,
      "END:VEVENT",
    );
  }
  return [...lines, "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
}
