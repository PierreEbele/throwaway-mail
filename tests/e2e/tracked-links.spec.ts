import { expect, test } from "@playwright/test";
import fs from "node:fs";
import { domainAndAddress, ingestMail, ssoLogin } from "./support.js";

test("a mail full of tracking links shows its one button, and short links in the text", async ({ page, request }, info) => {
  await ssoLogin(page);
  const a = await domainAndAddress(page, "tracked-links.e2e.test", "e2e-links", "Game");
  await ingestMail(request, "noreply@game.example", a.email, fs.readFileSync("tests/fixtures/tracked-verify-many-links.eml"));

  await page.goto(`/addresses/${a.id}`);
  const card = page.getByRole("region", { name: "Latest code" });
  await expect(card.getByRole("link")).toHaveCount(1);
  await expect(card.getByRole("link")).toHaveText("Verify Emaillinks.game.example");
  // The preview has words, not URLs.
  const row = page.getByRole("button", { name: /Verify your email/ });
  await expect(row).toContainText("Press the button below");
  await expect(row).not.toContainText("https://");
  await page.screenshot({ path: info.outputPath("card.png") });

  await row.click();
  await page.getByRole("tab", { name: "Text", exact: true }).click();
  const link = page.getByRole("article").getByRole("link").first();
  await expect(link).toHaveText("links.game.example/ls/click…");
  expect((await link.getAttribute("href"))!.length).toBeGreaterThan(700);
  await expect(link).toHaveAttribute("rel", /noopener/);
  await page.screenshot({ path: info.outputPath("text.png") });
});
