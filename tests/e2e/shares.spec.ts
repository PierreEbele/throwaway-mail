import { expect, test } from "@playwright/test";
import { domainAndAddress, ingestMail, ssoLogin } from "./support.js";

const mail = (to: string, subject: string, text: string) =>
  [
    `From: Stream <no-reply@stream.example>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: <${subject.length}.${Date.now()}@e2e.test>`,
    "",
    text,
    "",
  ].join("\r\n");

test("share an address with a password; a visitor without an account reads its mail", async ({ page, browser, request }) => {
  await ssoLogin(page);
  const a = await domainAndAddress(page, "shares.e2e.test", "e2e-family", "Family stream");
  await ingestMail(request, "no-reply@stream.example", a.email, mail(a.email, "Your sign-in code", "Your verification code is 593201"));

  await page.goto("/shares");
  await page.getByRole("button", { name: "Turn sharing on" }).click();
  await page.getByLabel("Name (optional)").fill("Family");
  await page.getByLabel("Password (optional)").fill("family secret");
  await page.getByRole("checkbox", { name: /Family stream/ }).check();
  await page.getByRole("button", { name: "Create the link" }).click();
  const url = await page.getByTestId("share-url").innerText();

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(url);
  await visitor.getByLabel("Password").fill("not the password");
  await visitor.getByRole("button", { name: "Open" }).click();
  await expect(visitor.getByText("Wrong password")).toBeVisible();
  await visitor.getByLabel("Password").fill("family secret");
  await visitor.getByRole("button", { name: "Open" }).click();
  await expect(visitor.getByRole("heading", { name: "Family" })).toBeVisible();
  await visitor.getByText("Your sign-in code").click();
  await expect(visitor.getByText("593201", { exact: true })).toBeVisible();

  // The owner sees who opened the link, then keeps the mail to themselves: codes only from now on.
  await page.reload();
  await page.getByRole("button", { name: "1 visit" }).click();
  const visits = page.getByRole("dialog");
  await expect(visits.getByText("Wrong password")).toBeVisible();
  await expect(visits.getByRole("listitem")).toHaveCount(2);
  await visits.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Show codes only" }).click();
  await expect(page.getByRole("button", { name: "Show whole mail" })).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByText("593201", { exact: true })).toBeVisible();
  await expect(visitor.getByText("Your sign-in code")).toHaveCount(0);

  // Stopping the share closes the link.
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByText("No share yet")).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByText("This link does not work")).toBeVisible();
  await visitor.context().close();
});

test("share a whole domain", async ({ page, browser }) => {
  await ssoLogin(page);
  await domainAndAddress(page, "whole.e2e.test", "e2e-whole", "Whole shop");
  const on = page.getByRole("button", { name: "Turn sharing on" });
  await page.goto("/shares");
  await on.or(page.getByRole("button", { name: "Turn off" })).waitFor();
  if (await on.isVisible()) await on.click();
  await page.getByRole("radio", { name: "A whole domain" }).check();
  await page.getByRole("combobox", { name: "A whole domain" }).selectOption({ label: "@whole.e2e.test (1)" });
  await page.getByRole("button", { name: "Create the link" }).click();
  const url = await page.getByTestId("share-url").innerText();
  await expect(page.getByText("Domain @whole.e2e.test")).toBeVisible();
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(url);
  await expect(visitor.getByRole("heading", { name: "whole.e2e.test" })).toBeVisible();
  await expect(visitor.getByText("e2e-whole@whole.e2e.test")).toBeVisible();
  await visitor.context().close();
});
