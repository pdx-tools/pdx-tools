import type { Page } from "@playwright/test";
import { saveFixture } from "../tests/support";
import { test, expect, campaignDate, openSave } from "./fixtures";

const savesOf = (page: Page) =>
  page.getByRole("button", { name: /^Save \d of \d, show all saves$/ });

test("the browser keeps EU4 saves until it is told to forget them", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Explore the world" })).toBeVisible();
  const early = await saveFixture("eu4", "ita2.eu4");
  const late = await saveFixture("eu4", "ita2_later13.eu4");
  await page.locator("#analyze-box-file-input").setInputFiles([early, late]);
  await expect(savesOf(page)).toHaveAccessibleName(/^Save \d of 2/);
  await savesOf(page).click();
  const list = page.getByRole("dialog", { name: "Saves" });
  await expect(list).toContainText("In this browser");
  await expect(list).not.toContainText("Not kept");

  // Another visit has no files, only the copies.
  const visit = await page.context().newPage();
  await page.close();
  await visit.goto("/");
  await expect(visit.getByRole("heading", { name: "Explore the world" })).toBeHidden();
  await visit.getByRole("button", { name: /^Italy/ }).click();
  await expect(savesOf(visit)).toHaveAccessibleName(/^Save \d of 2/);
  for (const date of ["1528 Jul 1", "1547 Mar 5"]) {
    // The mark of a save opens it.
    await visit.getByRole("button", { name: new RegExp(`^Save, ${date}`) }).click();
    await expect(campaignDate(visit)).toHaveAttribute("aria-valuetext", date);
  }

  await visit.goto("/");
  const forget = visit.getByRole("button", { name: /^Forget .*Italy/ });
  await forget.click();
  await expect(forget).toHaveText(/^Forget \d+(\.\d)? MB$/);
  await visit.keyboard.press("Escape");
  await expect(forget).not.toContainText("Forget");
  await forget.click();
  await forget.click();
  await expect(visit.getByRole("heading", { name: "Explore the world" })).toBeVisible();

  // A forgotten save that is dropped again is kept again.
  await openSave(visit, "eu4", "ita2.eu4");
  await expect(savesOf(visit)).toHaveAccessibleName("Save 1 of 1, show all saves");
  await savesOf(visit).click();
  await expect(visit.getByRole("dialog", { name: "Saves" })).toContainText("In this browser");
  await visit.goto("/");
  await expect(visit.getByRole("button", { name: /^Italy/ })).toContainText("1528 Jul 1");
});
