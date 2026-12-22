import { expect, test } from "@playwright/test";
import { ssoLogin } from "./support.js";

test("a site shared to the installed app opens the new address dialog, filled in", async ({ page }) => {
  await ssoLogin(page);
  await page.goto(`/new?title=Join&text=${encodeURIComponent("https://www.example-forum.com/signup?invite=abc")}`);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Site name")).toHaveValue("Example-forum");
  await expect(dialog.getByLabel(/Site URL/)).toHaveValue("https://www.example-forum.com");
  // Nothing of the shared link stays in the address bar.
  await expect(page).toHaveURL(/\/$/);
});
