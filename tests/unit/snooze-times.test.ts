import { describe, expect, it } from "vitest";
import { snoozeTimes, toLocalInput } from "../../app/web/src/snoozeTimes.js";

const local = (ts: number) => toLocalInput(ts).replace("T", " ");
const choices = (d: Date) => snoozeTimes(d).map((x) => `${x.key} ${local(x.at)}`);

describe("quick choices for putting a mail off", () => {
  it("offers what makes sense for the day and hour", () => {
    // Wednesday 30 December 2026: the choices cross the year.
    expect(choices(new Date(2026, 11, 30, 10))).toEqual([
      "evening 2026-12-30 18:00",
      "tomorrow 2026-12-31 08:00",
      "weekend 2027-01-02 09:00",
      "nextWeek 2027-01-04 08:00",
    ]);
    expect(choices(new Date(2027, 0, 1, 19))).toEqual(["tomorrow 2027-01-02 08:00", "nextWeek 2027-01-04 08:00"]); // Friday evening
    expect(choices(new Date(2027, 0, 3, 19))).toEqual(["tomorrow 2027-01-04 08:00"]); // Sunday evening
  });
});
