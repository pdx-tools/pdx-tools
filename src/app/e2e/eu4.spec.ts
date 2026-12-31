import { test, expect, logIn, openSave, campaignDate, clickSideBar } from "./fixtures";
import type { Locator, Page } from "@playwright/test";

async function selectCountry(page: Page, tag: string) {
  const picker = page.getByRole("dialog").getByRole("combobox").first();
  await picker.click();
  await page.getByPlaceholder("Search countries").fill(tag);
  await page.getByRole("option").first().click();
  // The list fades out before it returns focus, which closes a popover opened in the meantime.
  await expect(picker).toBeFocused();
}

test("a second save replaces the first, and its timeline steps", async ({ page }) => {
  await openSave(page, "eu4", "ita1.eu4");
  await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", "1583 Dec 12");
  await page.getByRole("button", { name: "Back a day" }).click();
  await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", "1583 Dec 11");

  // A timeline cursor of the first save must not step the second (#921).
  await clickSideBar(page, "Close Save");
  await openSave(page, "eu4", "kandy2.bin.eu4");
  const saveDate = campaignDate(page);
  await expect(saveDate).not.toHaveAttribute("aria-valuetext", /^1583 Dec 1[12]$/);
  const before = await saveDate.getAttribute("aria-valuenow");
  await page.getByRole("button", { name: "Back a day" }).click();
  await expect(saveDate).toHaveAttribute("aria-valuenow", String(Number(before) - 1));
});

test("a press on the map opens the province there, and the map takes the keys back", async ({
  page,
}) => {
  // The map opens on the capital of the player.
  await openSave(page, "eu4", "ita1.eu4");
  await expect(campaignDate(page)).toBeVisible();
  const map = page.locator("canvas").first();
  await map.click();
  const sheet = page.getByRole("dialog", { name: "118: Roma" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button").first().click();
  await expect(sheet).toBeHidden();
  await expect(map).toBeFocused();
});

test("upload a save, share it, and delete it", async ({ page, visitor }) => {
  await logIn(page);
  await openSave(page, "eu4", "ita1.eu4");
  await expect(campaignDate(page)).toBeVisible();

  await clickSideBar(page, "Upload save");
  await page.getByLabel("AAR (optional):").fill("A long way from Milan");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const permalink = page.getByRole("link", { name: "Permalink" });
  await expect(permalink).toBeVisible();
  const path = await permalink.getAttribute("href");
  expect(path).toMatch(/^\/eu4\/saves\/\w+$/);
  const apiPath = `/api/saves/${path!.split("/").at(-1)}`;

  // A visitor opens the permalink: the server sends the file, and the
  // browser parses it again.
  await visitor.goto(path!);
  await expect(campaignDate(visitor)).toHaveAttribute("aria-valuetext", "1583 Dec 12");
  await clickSideBar(visitor, "Save Info");
  await expect(visitor.getByText("A long way from Milan")).toBeVisible();
  const existing = await visitor.request.get(apiPath);
  expect(existing.status()).toBe(200);

  // The save earns a place on the achievement leaderboard.
  await page.goto("/eu4/achievements/18");
  await expect(page.getByText("Gold is open")).toBeHidden();
  await expect(page.getByText("my-steam-name").first()).toBeVisible();

  // The uploader deletes it from the saves page.
  await page.goto("/saves");
  const card = page.getByRole("article", {
    name: "Italy, 12 December 1583",
    exact: true,
  });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Delete save" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete save" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(card).toBeHidden();

  const gone = await visitor.request.get(apiPath);
  expect(gone.status()).toBe(404);
});

test("correct the development cost of a province", async ({ page }) => {
  await openSave(page, "eu4", "ita1.eu4");
  await clickSideBar(page, "Country breakdown");
  const sheet = page.getByRole("dialog").filter({ has: page.getByRole("tablist") });
  await selectCountry(page, "JNP");
  await sheet.getByRole("tab", { name: "Institution" }).click();

  // The province that is the cheapest to push, until its cost rises.
  const firstRow = sheet.getByRole("row").nth(1);
  const label = await firstRow.getByRole("cell").first().innerText();
  const name = label.replace(/ \(\d+\)$/, "");
  const row = sheet.getByRole("row").filter({ hasText: label });
  const cost = row.getByRole("button");
  const manaCost = row.getByRole("cell").nth(3);
  const breakdown = page.getByRole("dialog", { name: `Development cost · ${name}` });
  const total = breakdown.getByRole("heading").locator("+ *");
  const input = breakdown.getByLabel("Your adjustment");
  const amount = async (x: Locator) => Number((await x.innerText()).replace("Adjusted", ""));
  const originalCost = await amount(cost);
  const originalManaCost = await manaCost.innerText();

  // Hover shows the breakdown for as long as it lasts, and leaves focus alone.
  const search = sheet.getByPlaceholder("Search...");
  await search.focus();
  await cost.hover();
  await expect(breakdown.getByRole("rowgroup").first()).toBeVisible();
  await expect(total).toHaveText(String(originalCost));
  await expect(search).toBeFocused();
  await search.hover();
  await expect(breakdown).toBeHidden();

  // Escape closes the breakdown and not the sheet below it.
  await cost.click();
  await expect(breakdown).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(breakdown).toBeHidden();
  await expect(cost).toBeFocused();

  // Add an adjustment with only the keyboard. The row stays where it is.
  await page.keyboard.press("Enter");
  await expect(breakdown.getByRole("button", { name: "Add adjustment" })).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(input).toBeFocused();
  await page.keyboard.insertText("50");
  await expect.poll(() => amount(total)).toBeGreaterThan(originalCost);
  await expect(cost).toHaveText(`Adjusted ${await amount(total)}`);
  await expect(manaCost).not.toHaveText(originalManaCost);
  await expect(firstRow).toContainText(label);

  // It outlives the breakdown, and can be edited through nothing and a sign.
  await page.keyboard.press("Escape");
  await expect(breakdown).toBeHidden();
  await cost.click();
  await expect(input).toHaveValue("50");
  await input.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("-5");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("-5");
  await expect.poll(() => amount(total)).toBeLessThan(originalCost);
  const loweredCost = await amount(total);
  await expect(cost).toHaveText(`Adjusted ${loweredCost}`);

  // It moves to all provinces, in a field above the table.
  const applyToAll = breakdown.getByRole("button", { name: "Apply to all provinces" });
  await applyToAll.click();
  const countryWide = sheet.getByLabel("Country-wide dev cost adjustment");
  await expect(breakdown).toBeHidden();
  await expect(countryWide).toBeFocused();
  await expect(countryWide).toHaveValue("-5");
  await expect(cost).toHaveText(String(loweredCost));
  await countryWide.fill("20");
  await expect.poll(() => amount(cost)).toBeGreaterThan(originalCost);
  const raisedCost = await amount(cost);

  // The adjustment of a province adds to that of its country, and not to that of another.
  await cost.click();
  await breakdown.getByRole("button", { name: "Add adjustment" }).click();
  await expect(applyToAll).toBeHidden();
  await page.keyboard.type("-5");
  await expect.poll(() => amount(cost)).toBeLessThan(raisedCost);
  const bothCost = await amount(cost);
  expect(bothCost).toBeGreaterThan(loweredCost);
  await page.keyboard.press("Escape");
  await selectCountry(page, "FRA");
  await expect(row).toBeHidden();
  await expect(countryWide).toBeHidden();
  await selectCountry(page, "JNP");
  await expect(countryWide).toHaveValue("20");
  await expect(cost).toHaveText(`Adjusted ${bothCost}`);
  await cost.click();
  await expect(breakdown.getByRole("row", { name: "Country-wide adjustment +20%" })).toBeVisible();

  const remove = breakdown.getByRole("button", { name: "Remove adjustment" });
  await remove.click();
  await expect(cost).not.toContainText("Adjusted");

  // 0 is an adjustment too, unlike one that is yet to be typed.
  await page.keyboard.press("Enter");
  await expect(input).toBeFocused();
  await expect(cost).not.toContainText("Adjusted");
  await page.keyboard.type("0");
  await expect(cost).toContainText("Adjusted");
  await remove.click();
  await expect(cost).not.toContainText("Adjusted");
  await page.keyboard.press("Escape");
  await countryWide.fill("");
  await expect(cost).toHaveText(String(originalCost));
  await sheet.getByRole("button", { name: "Remove country-wide adjustment" }).click();
  await expect(countryWide).toBeHidden();
  await expect(cost).toHaveText(String(originalCost));
  await expect(manaCost).toHaveText(originalManaCost);

  // The plan counts on an edict until told not to, and the rows follow it.
  const enact = row.getByText("Enact edict");
  await expect(enact).toBeVisible();
  await sheet.getByLabel("Encourage Development edict").uncheck();
  await expect(enact).toBeHidden();
  await expect(manaCost).not.toHaveText(originalManaCost);
  await expect(cost).toHaveText(String(originalCost));
  const cells = await sheet.locator("tbody td:nth-child(4)").allInnerTexts();
  const manaCosts = cells.map((x) => Number(x.replace(",", "")));
  expect(manaCosts).toEqual(manaCosts.toSorted((a, b) => a - b));
});

test("replace what it costs to expand infrastructure", async ({ page }) => {
  await openSave(page, "eu4", "Lippe.eu4");
  await clickSideBar(page, "Country breakdown");
  await selectCountry(page, "MAM");
  await page.getByRole("tab", { name: "Institution" }).click();

  const cost = page.getByRole("button", { name: "Expand infrastructure mana cost" });
  const breakdown = page.getByRole("dialog", { name: "Expand infrastructure cost · Mamluks" });
  const input = breakdown.getByLabel("Your cost");
  const manaCosts = page.locator("tbody td:nth-child(4)");
  await expect(manaCosts.first()).toBeVisible();
  const calculatedCost = await cost.innerText();
  const calculated = await manaCosts.allInnerTexts();

  // The plan follows what is typed, even 0.
  await cost.click();
  await expect(breakdown.getByRole("heading").locator("+ *")).toHaveText(calculatedCost);
  await breakdown.getByRole("button", { name: "Use your own cost" }).click();
  await expect(input).toBeFocused();
  await input.fill("0");
  await expect(breakdown.locator("s")).toHaveText(`Calculated ${calculatedCost}`);
  await expect(manaCosts).not.toHaveText(calculated);
  await input.fill(calculatedCost);
  await expect(manaCosts).toHaveText(calculated);

  // Only a whole cost counts.
  for (const [text, counted] of [
    ["3000000000", "999"],
    ["12.5", "12"],
    ["-5", "0"],
  ]) {
    await input.press("ControlOrMeta+A");
    await page.keyboard.type(text);
    await expect(input).toHaveValue(counted);
    await expect(cost).toHaveText(`Adjusted ${counted}`);
  }

  // It outlives the breakdown and the tab, and is not for another country.
  await page.keyboard.press("Escape");
  await expect(breakdown).toBeHidden();
  await selectCountry(page, "TUR");
  await expect(cost).not.toContainText("Adjusted");
  await selectCountry(page, "MAM");
  await page.getByRole("tab", { name: "General" }).click();
  await page.getByRole("tab", { name: "Institution" }).click();
  await expect(cost).toHaveText("Adjusted 0");
  await expect(manaCosts).not.toHaveText(calculated);

  await cost.click();
  await breakdown.getByRole("button", { name: "Use the calculated cost" }).click();
  await expect(cost).toHaveText(calculatedCost);
  await expect(manaCosts).toHaveText(calculated);
});

test("a war report shows the map on a day of the war, and back", async ({ page }) => {
  await openSave(page, "eu4", "ita1.eu4");
  const present = (await campaignDate(page).getAttribute("aria-valuenow"))!;
  await clickSideBar(page, "World charts");
  await page.getByRole("dialog").getByRole("combobox").first().click();
  await page.getByRole("option", { name: "Wars and Battles" }).click();
  const war = "Bohemian Conquest of Ostmark";
  await page.getByRole("row").filter({ hasText: war }).getByRole("cell").first().click();
  const report = page.getByRole("dialog", { name: war });
  const chart = report.getByRole("group", { name: /^Land battles/ });
  const axis = report.getByRole("slider", { name: /^Map date/ });
  const back = report.getByRole("button", { name: "Return to the save date" });
  await expect(axis).toHaveAttribute("aria-valuetext", /^Save date, /);
  await expect(back).toBeDisabled();

  // The chart's keys step through its battles and go to them on the map, and leave the date
  await chart.focus();
  for (const key of ["ArrowRight", "Home", "ArrowUp", "End", "Enter"]) {
    await page.keyboard.press(key);
  }
  await expect(campaignDate(page)).toHaveAttribute("aria-valuenow", present);

  // Shift+Enter shows the map on the last battle's day, which the axis reads
  await page.keyboard.press("Shift+Enter");
  await expect(axis).toHaveAttribute("aria-valuetext", /^\d{4}-\d{2}-\d{2} · Battle of /);

  // The axis's keys step from the war's first day through its events, past the peace to the
  // save's date, and the map's timeline leaves them be
  const [start, end] = (await report.getByText(/^\d{4}-\d{2}-\d{2}$/).allInnerTexts()).slice(0, 2);
  await axis.focus();
  await page.keyboard.press("Home");
  await expect(axis).toHaveAttribute("aria-valuetext", start);
  await page.keyboard.press("ArrowRight");
  await expect(axis).toHaveAttribute(
    "aria-valuetext",
    /^\d{4}-\d{2}-\d{2} · (Battle of .+|.+ (re)?taken)/,
  );
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowRight");
  await expect(axis).toHaveAttribute("aria-valuetext", `${end} · Peace`);
  await page.keyboard.press("ArrowRight");
  await expect(axis).toHaveAttribute("aria-valuetext", /^Save date, /);
  await expect(campaignDate(page)).toHaveAttribute("aria-valuenow", present);

  // A press on the axis shows the map on an event near it, here the peace at its end, and
  // Shift+click on a battle's row on its day
  const { width } = (await axis.boundingBox())!;
  await axis.click({ position: { x: width - 2, y: 7 } });
  await expect(axis).toHaveAttribute("aria-valuetext", `${end} · Peace`);
  const row = report
    .getByRole("row")
    .filter({ hasText: /^\d{4}-\d{2}-\d{2}/ })
    .nth(1);
  const fought = (await row.getByRole("cell").first().innerText()).slice(0, 10);
  await row
    .getByRole("cell")
    .first()
    .click({ modifiers: ["Shift"] });
  await expect(axis).toHaveAttribute("aria-valuetext", new RegExp(`^${fought}`));

  // The header names the map's date while the axis is scrolled away
  const named = report.getByText(`Map ${fought}`);
  await report.getByRole("row").last().scrollIntoViewIfNeeded();
  await expect(named).toBeVisible();
  await axis.scrollIntoViewIfNeeded();
  await expect(named).toBeHidden();

  // The axis's end returns the map to the save's date, and keeps the axis's focus
  await back.click();
  await expect(campaignDate(page)).toHaveAttribute("aria-valuenow", present);
  await expect(back).toBeDisabled();
  await expect(axis).toBeFocused();

  // So does the header's, focusing the axis
  await row
    .getByRole("cell")
    .first()
    .click({ modifiers: ["Shift"] });
  await report.getByRole("row").last().scrollIntoViewIfNeeded();
  await expect(named).toBeVisible();
  await report.getByRole("button", { name: "Return to the save date" }).first().click();
  await expect(campaignDate(page)).toHaveAttribute("aria-valuenow", present);
  await expect(axis).toBeFocused();
});
