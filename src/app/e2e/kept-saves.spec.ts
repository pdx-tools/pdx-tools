import type { Page } from "@playwright/test";
import { saveFixture } from "../tests/support";
import { test, expect, campaignDate, clickSideBar, logIn, openSave, uploadEu4 } from "./fixtures";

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
  await forget.dblclick();
  await expect(forget).toContainText("Forget");
  // The press that forgets is another one than those of the double-click.
  await forget.click({ delay: 500 });
  await expect(visit.getByRole("heading", { name: "Explore the world" })).toBeVisible();

  // A forgotten save that is dropped again is kept again.
  await openSave(visit, "eu4", "ita2.eu4");
  await expect(savesOf(visit)).toHaveAccessibleName("Save 1 of 1, show all saves");
  await savesOf(visit).click();
  await expect(visit.getByRole("dialog", { name: "Saves" })).toContainText("In this browser");
  await visit.goto("/");
  await expect(visit.getByRole("button", { name: /^Italy/ })).toContainText("1528 Jul 1");
});

test("a range of the open line is uploaded, also while an uploaded save is open", async ({
  page,
}) => {
  await logIn(page);
  await uploadEu4(page, "ita2_later.eu4");
  const local = ["ita2.eu4", "ita2_later13.eu4"].map((name) => saveFixture("eu4", name));
  await page.locator("#analyze-box-file-input").setInputFiles(await Promise.all(local));
  await expect(savesOf(page)).toHaveAccessibleName(/^Save \d of 3/);
  await page.getByRole("button", { name: /^Save, 1547 Mar 5/ }).click();
  await expect(savesOf(page)).toHaveAccessibleName(/^Save 3 of 3/);

  await clickSideBar(page, "Upload save");
  const sheet = page.getByRole("dialog", { name: "Upload 1547 Mar 5" });
  await expect(sheet.getByRole("button", { name: "Upload", exact: true })).toBeVisible();
  await sheet.getByRole("slider", { name: "Saves to upload" }).press("ArrowLeft");
  await expect(sheet.getByText("1528 Jul 1 to 1547 Mar 5")).toBeVisible();

  let finish = () => {};
  const held = new Promise<void>((resolve) => (finish = resolve));
  await page.route("**/api/saves", async (route) => {
    await held;
    await route.continue();
  });
  await sheet.getByRole("button", { name: "Upload 2 saves" }).click();
  await expect(sheet.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "1 of 2");
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
  await savesOf(page).click();
  await page
    .getByRole("dialog", { name: "Saves" })
    .getByRole("button", { name: "1528 Aug 1" })
    .click();
  await expect(page).toHaveURL(/\/eu4\/saves\//);
  await clickSideBar(page, "Upload save, uploading");
  const running = page.getByRole("dialog", { name: "Upload", exact: true });
  await expect(running.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "1 of 2");
  finish();
  await expect(running.getByRole("progressbar")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(running).toBeHidden();

  await page.getByRole("button", { name: /^Save, 1547 Mar 5/ }).click();
  // The step leaves the page of the upload, which would close the sheet.
  await expect(savesOf(page)).toHaveAccessibleName(/^Save 3 of 3/);
  await clickSideBar(page, "Upload save");
  await expect(sheet.getByText("Uploaded 2 saves.")).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^Upload/ })).toBeHidden();
  await sheet.getByRole("alert").getByRole("button", { name: "Close" }).click();
  await expect(sheet.getByText("Already uploaded")).toBeVisible();
});
