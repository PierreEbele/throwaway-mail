import { describe, expect, it } from "vitest";
import { buildIcs, dayIn, parseIcs, zonedToUtc } from "../../app/server/lib/ics.js";

const ics = (...lines: string[]) => ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:u1", ...lines, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
const one = (...lines: string[]) => parseIcs(ics(...lines), "Europe/Paris")[0]!;
const iso = (ts: number | null) => (ts === null ? null : new Date(ts).toISOString().slice(0, 16));

describe("iCalendar", () => {
  it("reads times in UTC, in a zone, in an Outlook zone, or without any", () => {
    expect(iso(one("DTSTART:20270104T090000Z").startsAt)).toBe("2027-01-04T09:00");
    expect(iso(one("DTSTART;TZID=America/New_York:20270104T090000").startsAt)).toBe("2027-01-04T14:00");
    expect(iso(one('DTSTART;TZID="Romance Standard Time":20270704T090000').startsAt)).toBe("2027-07-04T07:00");
    expect(iso(one("DTSTART:20270104T090000").startsAt)).toBe("2027-01-04T08:00");
    // Around the clock changes of 28 March and 31 October 2027.
    expect(iso(zonedToUtc(Date.UTC(2027, 2, 28, 1, 30), "Europe/Paris"))).toBe("2027-03-28T00:30");
    expect(iso(zonedToUtc(Date.UTC(2027, 2, 28, 3, 30), "Europe/Paris"))).toBe("2027-03-28T01:30");
    expect(iso(zonedToUtc(Date.UTC(2027, 9, 31, 12), "Europe/Paris"))).toBe("2027-10-31T11:00");
    expect(dayIn(Date.UTC(2026, 11, 31, 23, 30), "Europe/Paris")).toBe("2027-01-01");
  });

  it("reads folded, escaped text, durations and all-day events, and skips alarms", () => {
    const e = one(
      "SUMMARY:Dinner\\, wine",
      "  and more\\nfun",
      "LOCATION:12 rue X\\; Paris",
      "DTSTART:20270104T190000Z",
      "DURATION:PT1H30M",
      "BEGIN:VALARM",
      "SUMMARY:alarm",
      "END:VALARM",
      "SEQUENCE:3",
    );
    expect(e).toMatchObject({ title: "Dinner, wine and more fun", location: "12 rue X; Paris", sequence: 3, day: null });
    expect(iso(e.endsAt)).toBe("2027-01-04T20:30");
    expect(one("DTSTART;VALUE=DATE:20270104")).toMatchObject({ day: "2027-01-04", endsAt: null });
  });

  it("leaves out what it cannot read", () => {
    expect(parseIcs(ics("DTSTART:20270231T090000Z"))).toEqual([]);
    expect(parseIcs(ics("SUMMARY:no date"))).toEqual([]);
    expect(parseIcs(ics("DTSTART:20270104T090000Z", "RECURRENCE-ID:20270104T090000Z"))).toEqual([]);
    expect(parseIcs("not a calendar")).toEqual([]);
    expect(one("DTSTART:20270104T090000Z", "RRULE:FREQ=DAILY\\nX-EVIL:1").rrule).toBeNull();
    expect(one("DTSTART:20270104T090000Z", "STATUS:CANCELLED").cancelled).toBe(true);
  });

  it("writes what it can read back", () => {
    const base = {
      description: "Shop",
      location: null,
      url: "https://x.test/1",
      updatedAt: 0,
      endsAt: null,
      tz: null,
      rrule: null,
      day: null,
    };
    const long = "Réunion, avec; beaucoup \\ de texte ".repeat(5).trim();
    const text = buildIcs("Mail", [
      { ...base, id: "a", title: long, startsAt: Date.UTC(2027, 0, 4, 9) },
      { ...base, id: "b", title: "Day", startsAt: Date.UTC(2027, 0, 4), day: "2027-01-04" },
      { ...base, id: "c", title: "Weekly", startsAt: Date.UTC(2027, 0, 4, 8), tz: "Europe/Paris", rrule: "FREQ=WEEKLY" },
    ]);
    for (const line of text.split("\r\n")) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(text).toContain("DTSTART;TZID=Europe/Paris:20270104T090000\r\nRRULE:FREQ=WEEKLY");
    expect(parseIcs(text).map((e) => [e.title, iso(e.startsAt), e.day])).toEqual([
      [long, "2027-01-04T09:00", null],
      ["Day", "2027-01-04T00:00", "2027-01-04"],
      ["Weekly", "2027-01-04T08:00", null],
    ]);
  });
});
