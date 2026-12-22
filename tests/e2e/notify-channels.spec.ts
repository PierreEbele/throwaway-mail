import { expect, test } from "@playwright/test";
import { domainAndAddress, ssoLogin } from "./support.js";

test("add and edit a notification channel, then mute an address", async ({ page }) => {
  await ssoLogin(page);
  const a = await domainAndAddress(page, "channels.e2e.test", "e2e-channel", "Channel shop");
  await page.goto("/account");
  await page.getByRole("button", { name: "Add a channel" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a channel" });
  await dialog.getByLabel("Topic URL").fill("https://example.com/my-topic");
  await dialog.getByPlaceholder("Built-in text").first().fill("{site}: {code}");
  await dialog.getByRole("button", { name: "Add channel" }).click();
  await expect(page.getByText("Channel saved")).toBeVisible();
  await expect(page.getByText("custom text")).toBeVisible();

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel(/Only mail with a verification code/).check();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/codes only/)).toBeVisible();

  await page.goto(`/addresses/${a.id}`);
  await page.getByLabel("Muted", { exact: true }).check();
  await expect(page.getByText("Notifications updated")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Muted", { exact: true })).toBeChecked();
});
