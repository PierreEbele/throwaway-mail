import { expect, test } from "@playwright/test";
import { domainAndAddress, ingestMail, ssoLogin } from "./support.js";

const DAY = 86400_000;
const stamp = (ts: number) => new Date(ts).toISOString().replace(/[-:]|\.\d{3}/g, "");
const head = (from: string, to: string, subject: string) =>
  `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\nMessage-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@e2e.test>\r\nMIME-Version: 1.0\r\n`;

test("add an invitation to the agenda, see the end of a trial and a parcel", async ({ page, request }) => {
  await ssoLogin(page);
  const a = await domainAndAddress(page, "agenda.e2e.test", "e2e-agenda", "Book club");
  const at = Date.now() + 6 * DAY;
  const from = "club@books.example";
  await ingestMail(
    request,
    from,
    a.email,
    head(from, a.email, "January meeting") +
      [
        'Content-Type: multipart/mixed; boundary="b"',
        "",
        "--b",
        "Content-Type: text/plain",
        "",
        "See you there.",
        "--b",
        "Content-Type: text/calendar; method=REQUEST",
        "",
        "BEGIN:VCALENDAR",
        "METHOD:REQUEST",
        "BEGIN:VEVENT",
        "UID:meeting-1",
        "SUMMARY:January meeting",
        "LOCATION:Town library",
        `DTSTART:${stamp(at)}`,
        `DTEND:${stamp(at + 2 * 3600_000)}`,
        "END:VEVENT",
        "END:VCALENDAR",
        "--b--",
        "",
      ].join("\r\n"),
  );
  const text = "Content-Type: text/plain; charset=utf-8\r\n\r\n";
  const trialEnd = new Date(Date.now() + 12 * DAY).toISOString().slice(0, 10);
  await ingestMail(request, from, a.email, `${head(from, a.email, "Your account")}${text}Your free trial ends on ${trialEnd}.\r\n`);
  await ingestMail(
    request,
    from,
    a.email,
    `${head(from, a.email, "Your book is on its way")}${text}UPS tracking number: 1Z999AA10123456784\r\n`,
  );

  await page.goto("/agenda");
  const event = page.getByRole("listitem").filter({ hasText: "January meeting" });
  await expect(event).toContainText("Town library");
  await expect(page.getByText("Book club: trial ends")).toBeVisible();
  await event.getByRole("button", { name: "Add to the agenda" }).click();
  await expect(event.getByText("In your agenda")).toBeVisible();

  await page.getByRole("button", { name: "Turn on" }).click();
  const url = await page.getByRole("textbox", { name: "Calendar feed" }).inputValue();
  const feed = await (await request.get(url)).text();
  expect(feed).toContain("SUMMARY:January meeting");
  expect(feed).toContain("SUMMARY:Trial ends: Book club");

  await page.goto("/parcels");
  await expect(page.getByText("1Z999AA10123456784")).toBeVisible();
});
