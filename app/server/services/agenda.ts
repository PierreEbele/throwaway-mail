import { and, isNull, lt } from "drizzle-orm";
import type { Deps } from "../context.js";
import { agendaItems, type AgendaItem } from "../db/schema.js";
import { DAY } from "../lib/time.js";
import { quietHoursOf } from "./notify.js";

/** Past entries are forgotten after this long. */
export const KEEP_PAST_MS = 30 * DAY;

/** The user's time zone: the one of their quiet hours, else the server's. */
export const userZone = (deps: Pick<Deps, "db">, userId: string) => quietHoursOf(deps, userId)?.tz ?? (process.env.TZ || "UTC");

/** Whether an entry is still ahead (or repeats). */
export function isAhead(e: Pick<AgendaItem, "startsAt" | "endsAt" | "day" | "rrule">, now: number): boolean {
  if (e.rrule) {
    const until = /UNTIL=(\d{4})(\d{2})(\d{2})/.exec(e.rrule);
    return !until || Date.UTC(+until[1]!, +until[2]! - 1, +until[3]! + 1) > now;
  }
  // An all-day entry lasts until the end of its day everywhere on Earth.
  return (e.endsAt ?? e.startsAt) + (e.day ? 1.5 * DAY : 0) > now;
}

/** Forgets past entries. Returns the count. */
export function pruneAgenda(deps: Deps): number {
  return deps.db
    .delete(agendaItems)
    .where(and(isNull(agendaItems.rrule), lt(agendaItems.startsAt, deps.now() - KEEP_PAST_MS)))
    .run().changes;
}
