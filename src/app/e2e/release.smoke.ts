import { test as base, expect } from "@playwright/test";
import { campaignDate, newPlayerPage, openSave } from "./fixtures";

// Smoke checks of a deployed build, which has no test database. Run them
// with playwright.smoke.config.ts.

const test = base.extend({
  page: async ({ browser }, use) => {
    const { context, page, errors } = await newPlayerPage(browser);
    await use(page);
    await context.close();
    expect(errors, "uncaught errors in the page or its workers").toEqual([]);
  },
});

test("a returning visitor opens what's new", async ({ page }) => {
  await page.addInitScript(() => {
    const state = { state: { lastSeenReleaseDate: "2000-01-01" }, version: 0 };
    localStorage.setItem("whats-new-store", JSON.stringify(state));
  });
  await page.goto("/");
  await page.getByRole("button", { name: /What's New/ }).click();
  await expect(page.getByRole("dialog").getByRole("article").first()).toBeVisible();
});

test("open an EU4 save", async ({ page }) => {
  await openSave(page, "eu4", "ita1.eu4");
  await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", "1583 Dec 12");
});

test("open an EU5 save", async ({ page }) => {
  await openSave(page, "eu5", "SP_MLO_1617_04_01_166d38a1-bffb-4182-9e37-9540b0c2ac4f.eu5");
  await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", "1617 Apr 1");
});
