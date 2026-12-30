export type SnoozeChoice = "evening" | "tomorrow" | "weekend" | "nextWeek";

/** Quick choices for putting a mail off, in local time; those already past or duplicated are left out. */
export function snoozeTimes(now: Date): Array<{ key: SnoozeChoice; at: number }> {
  const at = (days: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).getTime();
  const day = now.getDay(); // 0: Sunday
  const out: Array<{ key: SnoozeChoice; at: number }> = [];
  if (now.getHours() < 17) out.push({ key: "evening", at: at(0, 18) });
  out.push({ key: "tomorrow", at: at(1, 8) });
  // Friday's "tomorrow" is already Saturday.
  if (day >= 1 && day <= 4) out.push({ key: "weekend", at: at(6 - day, 9) });
  if (day !== 0) out.push({ key: "nextWeek", at: at(8 - day, 8) });
  return out;
}

/** Value of a datetime-local input. */
export function toLocalInput(ts: number): string {
  const d = new Date(ts);
  return new Date(ts - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
