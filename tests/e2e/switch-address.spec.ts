import { expect, test } from "@playwright/test";
import { api, domainAndAddress, ingestMail, ssoLogin } from "./support.js";

const mail = (to: string, subject: string) =>
  [
    "From: news@sender.example",
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@e2e.test>`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="utf-8"',
    "",
    "Hello from the e2e test.",
    "",
  ].join("\r\n");

test("switching address while a mail is open leaves that mail", async ({ page, request }) => {
  await ssoLogin(page);
  const domain = "switch.e2e.test";
  const first = await domainAndAddress(page, domain, "e2e-first", "First shop");
  const second = (await (await api(page.request)).post("/v1/addresses", { site_name: "Second shop", local_part: "e2e-second", domain }))
    .address as { id: string; email: string };
  await ingestMail(request, "news@sender.example", first.email, mail(first.email, "First older"));
  await ingestMail(request, "news@sender.example", first.email, mail(first.email, "First newer"));
  await ingestMail(request, "news@sender.example", second.email, mail(second.email, "Second mail"));

  const row = (name: string) => page.getByRole("link", { name: new RegExp(`^${name}, `) });
  const reader = page.getByRole("article");
  const openNewest = async () => {
    await page.goto(`/addresses/${first.id}?folder=none`);
    await page.getByRole("button", { name: /First newer/ }).click();
    await expect(reader.getByRole("heading", { name: "First newer" })).toBeVisible();
  };
  const onSecond = async () => {
    await expect(page).toHaveURL(new RegExp(`/addresses/${second.id}\\?folder=none$`));
    await expect(page.getByRole("heading", { name: "Second shop" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Second mail/ })).toBeVisible();
    await expect(reader).toBeHidden();
  };

  // From the list.
  await openNewest();
  await row("Second shop").click();
  await onSecond();

  // From the context menu of the row.
  await openNewest();
  await row("Second shop").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open", exact: true }).click();
  await onSecond();

  // With a mail open, j / k go through the mails of the address, not through the addresses.
  await openNewest();
  await page.keyboard.press("j");
  await expect(reader.getByRole("heading", { name: "First older" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/addresses/${first.id}\\?`));
  await page.keyboard.press("k");
  await expect(reader.getByRole("heading", { name: "First newer" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/addresses/${first.id}\\?`));
});
