import { devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  test,
  expect,
  openSave,
  campaignDate,
  crumbOf,
  mapModeButton,
  search,
  selectMapMode,
  settledImage,
} from "./fixtures";

// An EU5 1.4 save, whose countries and markets record production. The
// compiled 1.4 game bundle must be present.
const SAVE = "SP_MLO_1617_04_01_166d38a1-bffb-4182-9e37-9540b0c2ac4f.eu5";

// A save of patch 1.2, which records neither expenses by kind nor goods by country.
const OLDER_SAVE = "SP_ironman_95ff2d32-01d9-446a-98bb-9eec434606a5.eu5";

test.use({
  viewport: { width: 1440, height: 900 },
  // CI draws the map only with WebGL2.
  userAgent: devices["Desktop Firefox"].userAgent,
});

/** Open a save, and the inset in a map mode. */
async function openInset(page: Page, save: string, mode: string) {
  await openSave(page, "eu5", save);
  await expect(mapModeButton(page)).toBeVisible();
  await selectMapMode(page, mode);
  await page.getByRole("button", { name: "Open the inset" }).click();
  const inset = page.getByRole("region", { name: "Inset" });
  return {
    inset,
    heading: (name: string) => inset.getByRole("heading", { level: 1, name, exact: true }),
    link: (name: string) => inset.getByRole("button", { name, exact: true }).first(),
    row: (name: string) =>
      inset.getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) }),
  };
}

test("a drag over a chart narrows the table and the map, and Esc gives both back", async ({
  page,
}) => {
  const { inset, heading, link, row } = await openInset(page, SAVE, "Development");
  await page.keyboard.press("0");
  const map = { x: 100, y: 200, width: 700, height: 400 };
  const whole = await settledImage(page, map);

  const chart = inset.getByRole("application", { name: /^Development per location/ });
  const dragOverLargeCountries = async () => {
    await chart.scrollIntoViewIfNeeded();
    const { x, y, width, height } = (await chart.boundingBox())!;
    await page.mouse.move(x + width * 0.6, y + height * 0.02);
    await page.mouse.down();
    await page.mouse.move(x + width * 0.99, y + height * 0.99, { steps: 5 });
    await page.mouse.up();
  };
  const all = inset.getByRole("button", { name: "Show all 577 countries" });
  await expect(all).toBeVisible();
  await dragOverLargeCountries();
  await expect(inset.getByText(/^\d+ of 174 countries · /).filter({ visible: true })).toBeVisible();
  await expect(all).toBeHidden();
  await expect(row("Great Britain").first()).toBeVisible();
  await settledImage(page, map, whole);

  await page.keyboard.press("Escape");
  await expect(all).toBeVisible();
  await expect.poll(async () => (await page.screenshot({ clip: map })).equals(whole)).toBe(true);

  // The way back from a country finds the drag as it was left.
  await dragOverLargeCountries();
  await link("Great Britain").click();
  await expect(heading("Great Britain")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(link("Clear")).toBeVisible();

  // A press on a row with a modifier selects, and opens no profile. Two countries have a chart, before all the others,
  // and a drag over the whole of it takes only them.
  await row("Great Britain")
    .first()
    .click({ modifiers: ["Shift"] });
  const filter = inset.getByRole("list", { name: "Filter" });
  await expect(filter.getByRole("listitem")).toHaveText(["Great Britain"]);
  await filter.getByRole("button", { name: "Great Britain", exact: true }).click();
  await inset.getByRole("tab", { name: "Diplomacy" }).click();
  // On a Mac, Ctrl with a press opens the context menu and gives no click.
  await row("Hungary")
    .first()
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(filter.getByRole("listitem")).toHaveText(["Great Britain", "Hungary"]);
  await dragOverLargeCountries();
  await expect(inset.getByText(/^[12] of 2 countries · /).filter({ visible: true })).toBeVisible();
  await selectMapMode(page, "Population Growth");
  await row("Hungary").first().hover();
  const remove = row("Hungary").first().getByTitle("Remove from selection (Alt+click)");
  await expect(remove).toHaveCSS("opacity", "1");
  await filter.getByRole("button", { name: "Remove Great Britain from the filter" }).click();
  await expect(filter.getByRole("listitem")).toHaveText(["Hungary"]);
});

test("the panels have the figures of the save, and the path leads back to a pick", async ({
  page,
}) => {
  // The figures of people are added up from the text of the save.
  const { inset, heading, link, row } = await openInset(page, SAVE, "Population Growth");
  await expect(row("Orissa").first()).toContainText(/\u22120\.41%.*\+335\.3K/);
  await selectMapMode(page, "Population");
  // The part of its people who are employed
  await expect(row("Great Britain")).toContainText(/12\.8M.*%/);
  await selectMapMode(page, "Religion");
  // The people of other faiths, and the share who follow the state religion
  await expect(row("Great Britain")).toContainText(/Catholicism.*1\.8M.*85\.6%/);

  // The record of a year, and the land that the dated changes of owner add up to
  await selectMapMode(page, "Political");
  await inset.getByRole("radio", { name: "Locations" }).click();
  await expect(inset.getByRole("application", { name: /^Locations since 1337/ })).toBeVisible();
  await row("Great Britain").first().hover();
  await expect(
    inset.getByText("Great Britain 1617: 7,729 ducats, 12.7M people, 452 locations"),
  ).toBeVisible();

  // Milan makes the sixth most cloth: 495.8 units, worth 1,336 ducats.
  await search(page, "Milan", /MLO Milan/);
  const goods = inset.getByRole("tab", { name: "Goods" });
  await goods.click();
  await expect(row("Cloth")).toContainText("1,336");
  await expect(row("Cloth").getByRole("cell").last()).toHaveText("6");
  await link("Cloth").click();
  await expect(heading("Cloth")).toBeVisible();
  await expect(row("Milan")).toContainText("495.8");

  await link("Genoa").click();
  await expect(crumbOf(inset, "Cloth")).toBeVisible();
  await crumbOf(inset, "Milan").click();
  await expect(heading("Milan")).toBeVisible();
  await expect(goods).toHaveAttribute("aria-selected", "true");

  // Milan took land of two countries on one day.
  await inset.getByRole("tab", { name: "Territory" }).click();
  const map = { x: 100, y: 200, width: 700, height: 400 };
  const owners = await settledImage(page, map);
  const onMap = inset.getByRole("button", { name: "Show on map" });
  await onMap.click();
  const shaded = await settledImage(page, map, owners);
  const day = link("1540 Dec 13");
  await expect(row("1540 Dec 13")).toHaveText("1540 Dec 13France20Viennois323");
  await day.click();
  await settledImage(page, map, shaded);
  await page.keyboard.press("Escape");
  await expect(day).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await page.screenshot({ clip: map })).equals(shaded)).toBe(true);
  // The key's name leads to what it paints, and the key gives its focus away as it goes.
  await goods.click();
  await page.getByRole("button", { name: "Milan", exact: true }).first().click();
  await expect(onMap).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Back to the political map" }).click();
  await expect(mapModeButton(page)).toBeFocused();
  await expect(onMap).toHaveAttribute("aria-pressed", "false");
  await settledImage(page, map, shaded);

  // The land stays on the map when its page closes, and a press on the map only picks.
  await onMap.click();
  await page.getByRole("button", { name: "Collapse the inset" }).click();
  const closed = page.getByRole("button", { name: /^Open the inset/ });
  const key = page.getByRole("button", { name: "Milan", exact: true });
  // France is under this point.
  await page.mouse.click(300, 300);
  await expect(closed).toContainText("France");
  await expect(key).toBeVisible();
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.click();
  await expect(closed).toContainText("Milan");
  await expect(key).toBeVisible();
  await undo.click();
  await expect(key).toBeHidden();
  await expect(closed).toContainText("Milan");
});

test("Undo takes back a page, a pick, a map mode and a run of keys, with the camera", async ({
  page,
}) => {
  const { inset, heading, link } = await openInset(page, SAVE, "Political");
  await page.keyboard.press("0");
  const map = { x: 100, y: 200, width: 700, height: 400 };
  await settledImage(page, map);
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeHidden();

  // A press on the sea and a second pick of Milan change nothing, and are no steps.
  await page.mouse.click(520, 420);
  await selectMapMode(page, "Population");
  // Esc lets go of a mark that is read by key, and closes nothing yet.
  await inset.getByRole("application").first().press("ArrowRight");
  await page.keyboard.press("Escape");
  await search(page, "Milan", /MLO Milan/);
  await search(page, "Milan", /MLO Milan/);
  await inset.getByRole("tab", { name: "Goods" }).click();
  await link("Cloth").press("Enter");
  await expect(heading("Cloth")).toBeFocused();

  // Esc goes up a page, which is a step too.
  await page.keyboard.press("Escape");
  await expect(heading("Milan")).toBeVisible();
  await expect(link("Cloth")).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(heading("Cloth")).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(heading("Milan")).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(heading("Population")).toBeVisible();
  await undo.click();
  await expect(mapModeButton(page)).toHaveAccessibleName("Map mode: Political");
  await expect(undo).toBeHidden();
  await settledImage(page, map);
  // Hausa is under this point of the whole map.
  await page.mouse.click(680, 480);
  await expect(heading("Hausa")).toBeVisible();
  await undo.click();
  await expect(undo).toBeHidden();

  // A map mode has no place of its own, so taking it back leaves the map where the reader zoomed.
  const whole = await settledImage(page, map);
  await selectMapMode(page, "Control");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await undo.click();
  await expect(mapModeButton(page)).toHaveAccessibleName("Map mode: Political");
  await expect(undo).toBeHidden();
  await settledImage(page, map, whole);

  for (const key of ["Home", "PageUp", "PageUp"]) await campaignDate(page).press(key);
  await expect(campaignDate(page)).toHaveAttribute("aria-valuenow", "730");
  await page.keyboard.press("Control+z");
  await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", "1617 Apr 1");
  await expect(undo).toBeHidden();

  // Milan does not own Florence yet at the start, and its page still comes back there.
  await search(page, "Florence", /Florence/);
  await expect(heading("Florence")).toBeVisible();
  await campaignDate(page).press("Home");
  await search(page, "France", /FRA France/);
  await expect(heading("France")).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(heading("Florence")).toBeVisible();
  await expect(campaignDate(page)).toHaveAttribute("aria-valuenow", "0");
  await page.keyboard.press("Control+z");
  await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", "1617 Apr 1");
  await expect(heading("Florence")).toBeVisible();
});

test("an older save says what it does not record, and no panel of it fails", async ({ page }) => {
  const { inset, heading, link } = await openInset(page, OLDER_SAVE, "Markets");
  await inset.getByRole("tab", { name: "Goods" }).click();
  await expect(inset.getByRole("columnheader", { name: "Output" })).toBeVisible();
  await expect(inset.getByRole("columnheader", { name: "Top producer" })).toHaveCount(0);

  // A press puts the good's price on the map, and the current map mode takes it off.
  await link("Tea").click();
  await expect(heading("Tea")).toBeVisible();
  const key = page.getByRole("button", { name: "Tea price", exact: true });
  await expect(key).toBeHidden();
  await inset.getByRole("button", { name: "Show price on map" }).click();
  await expect(key).toBeVisible();
  await selectMapMode(page, "Markets");
  await expect(key).toBeHidden();
  await expect(heading("Tea")).toBeVisible();

  await search(page, "Norway", /Norway$/);
  await expect(inset.getByRole("row", { name: "Expenses last month" })).toContainText("26.6");
  await inset.getByRole("tab", { name: "Goods" }).click();
  await expect(
    inset.getByText("Saves from before patch 1.3 do not record what each country makes."),
  ).toBeVisible();
  // It does not date its owners, so the page finds the last change of each location itself.
  await inset.getByRole("tab", { name: "Locations" }).click();
  await expect(link("Eidsvoll")).toBeVisible();
});
