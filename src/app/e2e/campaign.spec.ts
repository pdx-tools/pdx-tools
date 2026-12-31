import fs from "node:fs/promises";
import type { Page, TestInfo } from "@playwright/test";
import {
  test,
  expect,
  campaignDate,
  clickSideBar,
  logIn,
  mapModeButton,
  selectMapMode,
} from "./fixtures";
import { readSaveFixture, saveFixture } from "../tests/support";

const EU4_SAVES = ["ita2.eu4", "ita2_later.eu4", "ita2_later13.eu4"];

async function openFiles(page: Page, files: string[]) {
  await page.goto("/");
  // Set file times so the first file opens on each platform.
  await page.evaluate(() => {
    document.addEventListener(
      "change",
      (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || input.id !== "analyze-box-file-input") return;
        const data = new DataTransfer();
        Array.from(input.files ?? []).forEach((file, index) => {
          data.items.add(
            new File([file], file.name, { type: file.type, lastModified: 1000 - index }),
          );
        });
        input.files = data.files;
      },
      { capture: true, once: true },
    );
  });
  await page.locator("#analyze-box-file-input").setInputFiles(files);
  if (files[0].endsWith(".eu5")) {
    await expect(mapModeButton(page)).toBeVisible();
  } else {
    await expect(campaignDate(page)).toBeVisible();
  }
}

/** The date the map shows: the heading of the date block. */
async function expectEu5Date(page: Page, date: string) {
  await expect(
    page.getByRole("group", { name: "Date", exact: true }).locator("time"),
  ).toHaveAttribute("datetime", date);
}

async function expectFranceSelection(page: Page) {
  const inset = page.getByRole("region", { name: "Inset" });
  await expect(inset.getByRole("heading", { level: 1, name: "France" })).toBeVisible();
}

// The list closes only after a save opens, and stays open when the save fails.
async function openListedSave(page: Page, name: string, { fails = false } = {}) {
  const list = page.getByRole("button", { name: /^Save \d+ of \d+, show all saves$/ }).first();
  const row = page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
  // A list that closes is visible until it has faded out.
  if ((await list.getAttribute("aria-expanded")) !== "true") await list.click();
  await expect(row).toBeVisible();
  if ((await row.getAttribute("aria-current")) === "true") {
    await list.click();
  } else {
    await row.getByRole("button", { name: "Open save", exact: true }).click();
  }
  if (!fails) await expect(row).toBeHidden();
}

async function expectSaveIndex(page: Page, index: number, count: number) {
  await expect(
    page.getByRole("button", { name: `Save ${index} of ${count}, show all saves` }).first(),
  ).toBeVisible();
}

async function stepTimeline(page: Page) {
  const date = campaignDate(page);
  const before = Number(await date.getAttribute("aria-valuenow"));
  await page.getByRole("button", { name: "Back a day" }).click();
  await expect(date).toHaveAttribute("aria-valuenow", String(before - 1));
  await page.getByRole("button", { name: "Save date", exact: true }).click();
  await expect(date).toHaveAttribute("aria-valuenow", String(before));
}

// These files use one text save with different metadata dates.
// Equal field lengths keep the metadata length in the save header correct.
async function eu5Files(info: TestInfo) {
  const first = await saveFixture("eu5", "debug-1.4.eu5");
  const original = await fs.readFile(first);
  const later = Buffer.from(original);
  const date = later.indexOf("date=1339.9.1");
  expect(date).toBeGreaterThan(0);
  later.write("date=1340.9.1", date);
  const headerEnd = later.indexOf("\n") + 1;
  const metadataLength = Number.parseInt(later.subarray(15, 23).toString(), 16);
  expect(metadataLength).toBeGreaterThan(0);
  const invalid = Buffer.from(later.subarray(0, headerEnd + metadataLength));
  invalid.write("date=1341.9.1", date);
  const broken = Buffer.concat([invalid, Buffer.from("invalid_gamestate={")]);
  const files = {
    first,
    later: info.outputPath("later.eu5"),
    broken: info.outputPath("broken.eu5"),
  };
  await fs.mkdir(info.outputDir, { recursive: true });
  await Promise.all([fs.writeFile(files.later, later), fs.writeFile(files.broken, broken)]);
  return files;
}

test.afterEach(async () => {
  const info = test.info();
  await Promise.all(
    ["later", "broken"].map((name) => fs.rm(info.outputPath(`${name}.eu5`), { force: true })),
  );
});

/** The standings beside a campaign chart, whose name starts with the figure. */
const standingsOf = (page: Page) =>
  page.getByLabel(/Enter follows or compares the country of a row\.$/);

test("EU4 local campaign saves keep the country and map mode, and each timeline works", async ({
  page,
}) => {
  await openFiles(page, await Promise.all(EU4_SAVES.map((name) => saveFixture("eu4", name))));
  await openListedSave(page, EU4_SAVES[0]);
  await expectSaveIndex(page, 1, 3);
  const firstDate = await campaignDate(page).getAttribute("aria-valuetext");
  await clickSideBar(page, "Country breakdown");
  await page.getByRole("combobox").click();
  await page.getByPlaceholder("Search countries").fill("France");
  await page.getByRole("option", { name: /France \(FRA\)/ }).click();
  await expect(page.getByRole("combobox").filter({ hasText: "France (FRA)" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const mode = page.getByRole("button", { name: "religion mapmode" });
  await page.getByAltText("political mapmode").last().hover();
  await mode.click();
  await expect(mode).toHaveAttribute("aria-pressed", "true");

  await page.keyboard.press("]");
  await expectSaveIndex(page, 2, 3);
  await expect(campaignDate(page)).not.toHaveAttribute("aria-valuetext", firstDate!);
  await expect(mode).toHaveAttribute("aria-pressed", "true");
  await clickSideBar(page, "Country breakdown");
  await expect(page.getByRole("combobox").filter({ hasText: "France (FRA)" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await stepTimeline(page);
  await page.keyboard.press("]");
  await expectSaveIndex(page, 3, 3);
  await stepTimeline(page);
  await page.keyboard.press("[");
  await expectSaveIndex(page, 2, 3);
});

test("EU4 saves that were opened come back on the front page until they are forgotten", async ({
  page,
}) => {
  await openFiles(page, await Promise.all(EU4_SAVES.map((name) => saveFixture("eu4", name))));
  await expectSaveIndex(page, 1, 3);
  await page.keyboard.press("]");
  await expectSaveIndex(page, 2, 3);
  await clickSideBar(page, "Close Save");

  // The save that the game wrote last, by its file time, not by its date.
  const forget = page.getByRole("button", { name: "Forget Italy 1528 Jul 1" });
  const dialog = page.getByRole("dialog", { name: "Forget Italy 1528 Jul 1?" });
  await forget.click();
  // The third save was given but not opened.
  await expect(dialog).toContainText("This deletes 2 saves from this browser.");
  await dialog.getByRole("button", { name: "Keep it" }).click();
  await expect(forget).toBeFocused();

  const kept: unknown[] = [];
  page.on("console", async (message) => {
    for (const arg of message.args()) {
      const event = await arg.jsonValue().catch(() => null);
      if (event?.kind === "Save parsed") kept.push(event.kept);
    }
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Italy 1528 Jul 1", exact: true }).click();
  await expectSaveIndex(page, 1, 2);
  await page.keyboard.press("]");
  await expectSaveIndex(page, 2, 2);
  await expect.poll(() => kept).toEqual([true, true]);

  await page.goto("/");
  await forget.click();
  await dialog.getByRole("button", { name: "Forget" }).click();
  // The dialog goes with its row, once the files are listed again.
  await expect(dialog).toBeHidden();
  await expect(forget).toHaveCount(0);
});

/** Write a save to the folder that the folder picker of the page gives. */
/** Write a save to the watched folder, as the file `as`. */
async function writeToFolder(page: Page, name: string, as = name) {
  const data = (await readSaveFixture("eu4", name)).toString("base64");
  await page.evaluate(
    async ([name, data]) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const folder = await navigator.storage.getDirectory();
      const file = await folder.getFileHandle(name, { create: true });
      const writable = await file.createWritable();
      await writable.write(bytes);
      await writable.close();
    },
    [as, data] as const,
  );
}

test("EU4 folder watch follows a later save of the campaign", async ({ page }) => {
  await openFiles(page, [await saveFixture("eu4", "ita2.eu4")]);
  await page.evaluate(() => {
    window.showDirectoryPicker = () => navigator.storage.getDirectory();
  });
  await clickSideBar(page, "Campaign");
  // One save already has its standings.
  await expect(standingsOf(page)).toBeAttached();
  await page.getByRole("dialog").getByRole("button", { name: "Watch save folder" }).click();
  const watching = (name: string) =>
    expect(page.getByRole("button", { name: `Campaign, watching ${name}` })).toBeVisible();
  await watching("ita2.eu4");
  // Where each parse of a save came from, by the events that the app logs.
  const parses: string[] = [];
  page.on("console", async (message) => {
    for (const arg of message.args()) {
      const event = await arg.jsonValue().catch(() => null);
      if (event?.kind === "Save parsed") parses.push(event.source);
    }
  });

  // The save of another campaign is newer, and is not followed.
  await writeToFolder(page, "ita2_later.eu4");
  await writeToFolder(page, "patch130.eu4");
  await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", "1528 Aug 1");
  await expectSaveIndex(page, 2, 2);
  await watching("ita2_later.eu4");
  // The view follows the save without loading it again.
  await expect.poll(() => parses).toEqual(["watched"]);

  // The last write keeps its date and figures until the next one of the file has its own.
  await expect(standingsOf(page)).toHaveAttribute("aria-label", /, 1528 Aug 1/);
  const shown = await page.evaluateHandle(() => {
    const seen = new Set<string>();
    const frame = () => {
      const chart = document.querySelector("[data-campaign-chart]");
      const date = chart?.querySelector("[aria-live]")?.textContent;
      const standings = chart?.querySelector("[role=table]")?.getAttribute("aria-label");
      seen.add(`${date} | ${standings?.split(".")[0]}`);
      requestAnimationFrame(frame);
    };
    frame();
    return seen;
  });
  await writeToFolder(page, "ita2_later13.eu4", "ita2_later.eu4");
  await expect(standingsOf(page)).toHaveAttribute("aria-label", /, 1547 Mar 5/, {
    timeout: 20_000,
  });
  expect(await shown.evaluate((x) => [...x])).toEqual([
    "Selected 1528 Aug 1, ita2_later.eu4 | Development, 1528 Aug 1",
    "Selected 1547 Mar 5, ita2_later.eu4 | Development, 1547 Mar 5",
  ]);

  // A country's opened change of land stays open through a write.
  await page.keyboard.press("Escape");
  await clickSideBar(page, "Country breakdown");
  await page.getByRole("tab", { name: "Provinces" }).click();
  const change = page.getByRole("list", { name: "Changes of the land" }).locator("[aria-expanded]");
  await change.first().click();
  const opened = await change.first().getAttribute("aria-label");
  const held = page.getByRole("slider", { name: "Provinces held" });
  const end = await held.getAttribute("aria-valuemax");
  await writeToFolder(page, "ita2_later.eu4");
  await expect(held).not.toHaveAttribute("aria-valuemax", end!, { timeout: 20_000 });
  await expect(page.locator("[aria-expanded=true][aria-label]").and(change)).toHaveAttribute(
    "aria-label",
    opened!,
  );

  // The front page keeps the save that the player opened, and not the later writes.
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Forget Italy 1528 Jul 1" })).toBeVisible();
});

test("EU5 campaign steps keep the view and recover from an invalid save", async ({
  page,
}, info) => {
  const files = await eu5Files(info);
  await openFiles(page, [files.first, files.later, files.broken]);
  await openListedSave(page, "debug-1.4.eu5");
  await expectEu5Date(page, "1339-09-01");
  await page.getByRole("button", { name: "Search countries or locations", exact: true }).click();
  await page.getByPlaceholder("Search countries or locations...").fill("FRA");
  await page.getByRole("option", { name: /FRA France/ }).click();
  await expectFranceSelection(page);
  await selectMapMode(page, "Religion");
  const religion = mapModeButton(page);
  const canvas = page.locator("canvas").first();
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
  await page.mouse.wheel(0, -500);
  await page.mouse.move(0, 0);
  const clip = { x: bounds!.x + 340, y: bounds!.y + 120, width: 240, height: 300 };
  const mapImage = () => page.screenshot({ clip });
  let view = await mapImage();
  await expect
    .poll(async () => {
      const next = await mapImage();
      const stable = next.equals(view);
      view = next;
      return stable;
    })
    .toBe(true);
  await info.attach("campaign-view", { body: view, contentType: "image/png" });

  await openListedSave(page, "later.eu5");
  await expectEu5Date(page, "1340-09-01");
  await expect(religion).toHaveAccessibleName("Map mode: Religion");
  await expectFranceSelection(page);
  await page.mouse.move(0, 0);
  await expect.poll(async () => (await mapImage()).equals(view)).toBe(true);

  await openListedSave(page, "broken.eu5", { fails: true });
  await expect(page.getByText("Could not open the save", { exact: true }).first()).toBeVisible();
  await expectEu5Date(page, "1340-09-01");
  await expect(religion).toHaveAccessibleName("Map mode: Religion");

  // A page opened from a table is of a row in this save, so another save closes it.
  const inset = page.getByRole("region", { name: "Inset" });
  const world = inset.getByRole("button", { name: "World", exact: true });
  await world.click();
  await expect(world).toBeHidden();
  await inset.locator("tbody [data-row-name]").first().click();
  await expect(world).toBeVisible();
  await openListedSave(page, "debug-1.4.eu5");
  await expectEu5Date(page, "1339-09-01");
  await expect(world).toBeHidden();
});

test("EU5 warns about another campaign, resets its view, and steps back across patches", async ({
  page,
}) => {
  const observer = "SP_MLO_1617_04_01_166d38a1-bffb-4182-9e37-9540b0c2ac4f.eu5";
  const player = "SP_ironman_95ff2d32-01d9-446a-98bb-9eec434606a5.eu5";
  await openFiles(page, [await saveFixture("eu5", player), await saveFixture("eu5", observer)]);
  await openListedSave(page, player);
  await selectMapMode(page, "Religion");
  await page
    .getByRole("button", { name: /^Save \d+ of 2, show all saves$/ })
    .first()
    .click();
  const row = page.getByRole("listitem").filter({ has: page.getByText(observer, { exact: true }) });
  await expect(row).toContainText("This save is from another campaign");
  await row.getByRole("button", { name: "Open save" }).click();
  await expectEu5Date(page, "1617-04-01");
  await expect(mapModeButton(page)).toHaveAccessibleName("Map mode: Political");
  await expectSaveIndex(page, 2, 2);
  await stepTimeline(page);

  // The saves use different patches, so each step loads a new map on a new canvas.
  const canvas = page.locator("canvas").first();
  await canvas.focus();
  await page.keyboard.press("[");
  await expectEu5Date(page, "1421-06-01");
  await expectSaveIndex(page, 1, 2);
  await expect(canvas).toBeFocused();
});

/** Upload a save as the logged in player, and return its ID. */
async function uploadEu4(page: Page, name: string): Promise<string> {
  const response = await page.request.post("/api/saves", {
    // On a slow CI runner, parsing a save can exceed the 15 s action timeout.
    timeout: 30_000,
    multipart: {
      file: {
        name,
        mimeType: "application/octet-stream",
        buffer: await readSaveFixture("eu4", name),
      },
      metadata: JSON.stringify({ aar: "", filename: name, content_type: "application/zip" }),
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).save_id;
}

test("a visitor steps through uploaded EU4 saves and a local file takes precedence", async ({
  page,
  visitor,
}) => {
  await logIn(page);
  const uploads: string[] = [];
  for (const name of EU4_SAVES.slice(0, 2)) uploads.push(await uploadEu4(page, name));
  await visitor.goto(`/eu4/saves/${uploads[0]}`);
  await expectSaveIndex(visitor, 1, 2);
  await visitor.keyboard.press("]");
  await expect(visitor).toHaveURL(`/eu4/saves/${uploads[1]}`);
  await expectSaveIndex(visitor, 2, 2);
  await stepTimeline(visitor);
  await visitor.keyboard.press("[");
  await expect(visitor).toHaveURL(`/eu4/saves/${uploads[0]}`);
  await expectSaveIndex(visitor, 1, 2);
  // Both uploads are read without a press, the open one first. Each read waits here.
  const reads: (() => void)[] = [];
  await visitor.route("**/api/saves/*/file", async (route) => {
    if (reads.length < 2) await new Promise<void>((read) => reads.push(read));
    await route.continue();
  });
  await clickSideBar(visitor, "Campaign");
  await expect.poll(() => reads.length).toBe(1);
  // The chart stands with the open save's date before any figures.
  const chart = visitor.getByRole("group", { name: /^Campaign chart/ });
  const standings = standingsOf(visitor);
  await expect(chart.locator("canvas")).toBeVisible();
  await expect(chart.getByTitle(`${EU4_SAVES[0]} · `)).toBeVisible();
  await expect(standings).toHaveCount(0);
  // Once the sheet stands still.
  await chart.click({ trial: true });
  const before = await chart.boundingBox();
  // The chart with the figures takes the focus of the first one.
  await chart.focus();
  reads[0]();
  await expect(standings).toHaveAttribute("aria-label", /, 1528 Jul 1/);
  expect(await chart.boundingBox()).toEqual(before);
  // A step to a save that is not read yet has its date, and no other save's figures.
  await expect.poll(() => reads.length).toBe(2);
  await visitor.keyboard.press("]");
  await expect(chart.getByTitle(`${EU4_SAVES[1]} · `)).toBeVisible();
  await expect(standings).toHaveCount(0);
  reads[1]();
  await expect(standings).toHaveAttribute("aria-label", /, 1528 Aug 1/);
  await expect(visitor.getByText("2 saves read.")).toBeAttached();
  await visitor.keyboard.press("ArrowLeft");
  await expect(standings).toHaveAttribute("aria-label", /, 1528 Jul 1/);
  // The visitor's map shares the GPU with the next page.
  await visitor.close();

  await openFiles(page, [await saveFixture("eu4", EU4_SAVES[0])]);
  await expectSaveIndex(page, 1, 2);
  await page.keyboard.press("]");
  await expect(page).toHaveURL(`/eu4/saves/${uploads[1]}`);
  await expectSaveIndex(page, 2, 2);
  await page.getByRole("button", { name: "Save 2 of 2, show all saves" }).click();
  const first = page
    .getByRole("listitem")
    .filter({ has: page.getByText(EU4_SAVES[0], { exact: true }) });
  await expect(first).toContainText("Local file, also uploaded");
  await first.getByRole("button", { name: "Open save" }).click();
  await expect(page).toHaveURL("/");
  await expectSaveIndex(page, 1, 2);
  await stepTimeline(page);
});

test("EU4 campaign reads 24 uploads, then those that the player asks for", async ({
  page,
  visitor,
}) => {
  await logIn(page);
  const open = await uploadEu4(page, EU4_SAVES[0]);
  // 29 more uploads are listed, one a year. The first can't be downloaded at first, and none reads.
  const years = Array.from({ length: 29 }, (_, i) => String(1450 + i));
  await visitor.route("**/api/campaign?*", async (route) => {
    const response = await route.fetch();
    const campaign = await response.json();
    const [save] = campaign.saves;
    campaign.saves.push(...years.map((id) => ({ ...save, id, date: `${id}-01-01` })));
    await route.fulfill({ response, json: campaign });
  });
  const asked: string[] = [];
  await visitor.route(/\/api\/saves\/14\d\d\/file/, (route) => {
    const id = new URL(route.request().url()).pathname.split("/")[3];
    asked.push(id);
    return id === "1450" && asked.filter((x) => x === id).length === 1
      ? route.abort()
      : route.fulfill({ body: "not a save" });
  });
  await visitor.goto(`/eu4/saves/${open}`);
  await expectSaveIndex(visitor, 30, 30);
  await clickSideBar(visitor, "Campaign");

  const again = visitor.getByRole("button", { name: "Try again" });
  const chart = visitor.getByRole("group", { name: /^Campaign chart/ });
  await expect(again).toBeVisible();
  await expect(visitor.getByRole("status").getByText("1450 Jan 1 couldn't")).toBeAttached();
  // The open save is the 24th.
  expect(new Set(asked).size).toBe(23);
  expect(asked).toHaveLength(23);

  await again.press("Enter");
  await expect(chart).toBeFocused();
  await expect(visitor.getByRole("status").getByText("1 of 30 saves")).toBeAttached();
  expect(asked.slice(23)).toEqual(["1450"]);

  await visitor.getByRole("button", { name: "Read 6 more" }).press("Enter");
  await expect(chart).toBeFocused();
  await expect(visitor.getByText("Not shown: 29 saves")).toBeVisible();
  expect(asked).toHaveLength(30);
  expect(new Set(asked)).toEqual(new Set(years));
});

test("EU5 keeps the selection when it steps between an upload and a local save", async ({
  page,
}, info) => {
  const files = await eu5Files(info);
  await logIn(page);
  await openFiles(page, [files.first]);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await page.getByRole("button", { name: "Share save", exact: true }).click();
  const permalink = page.getByRole("link", { name: "Open permalink" });
  await expect(permalink).toBeVisible({ timeout: 90_000 });
  const path = await permalink.getAttribute("href");
  expect(path).toMatch(/^\/eu5\/saves\/\w+$/);
  await page.keyboard.press("Escape");

  await openFiles(page, [files.later]);
  await expectEu5Date(page, "1340-09-01");
  await expectSaveIndex(page, 2, 2);
  await page.getByRole("button", { name: "Search countries or locations", exact: true }).click();
  await page.getByPlaceholder("Search countries or locations...").fill("FRA");
  await page.getByRole("option", { name: /FRA France/ }).click();
  await selectMapMode(page, "Religion");
  const religion = mapModeButton(page);
  await expectFranceSelection(page);

  const canvas = await page.locator("canvas").first().elementHandle();
  const isSameMap = () =>
    page
      .locator("canvas")
      .first()
      .evaluate((shown, before) => shown === before, canvas);

  await page.keyboard.press("[");
  await expect(page).toHaveURL(path!);
  await expectEu5Date(page, "1339-09-01");
  await expectSaveIndex(page, 1, 2);
  await expect(religion).toHaveAccessibleName("Map mode: Religion");
  await expectFranceSelection(page);
  expect(await isSameMap()).toBe(true);
  await page.keyboard.press("]");
  await expect(page).toHaveURL("/");
  await expectEu5Date(page, "1340-09-01");
  await expectSaveIndex(page, 2, 2);
  await expect(religion).toHaveAccessibleName("Map mode: Religion");
  await expectFranceSelection(page);
  expect(await isSameMap()).toBe(true);
});

test("EU5 analyzed dates update the export estimate and play", async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem("developer", "1"));
  const files = await eu5Files(info);
  await openFiles(page, [files.first, files.later]);
  await openListedSave(page, "debug-1.4.eu5");
  await page.getByRole("button", { name: /, save menu$/ }).click();
  await page.getByRole("button", { name: "Analyze campaign", exact: true }).click();
  await page.keyboard.press("Escape");
  await selectMapMode(page, "Population");
  const speed = page.getByRole("combobox", { name: "Saved-date playback speed" });
  await expect(speed).toBeVisible();
  const exportButton = page.getByRole("button", { name: "Export timelapse video", exact: true });
  await expect(exportButton).toBeEnabled();
  await exportButton.click();
  await expect(page.getByText("2 saved dates", { exact: true })).toBeVisible();
  await expect(page.getByText("0:02", { exact: true })).toBeVisible();
  await expect(page.getByText("≈544 KB", { exact: true })).toBeVisible();
  const resolution = page.getByRole("radiogroup", { name: "Resolution", exact: true });
  await resolution.getByRole("radio", { name: "720p", exact: true }).check();
  await expect(page.getByText("≈300 KB", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export video", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  const date = campaignDate(page);
  await expect(date).toHaveAttribute("aria-valuetext", "1339 Sep 1");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(date).toHaveAttribute("aria-valuetext", "1340 Sep 1");
  await expectEu5Date(page, "1340-09-01");
});

test("EU4 campaign figures stay on screen through a switch, and the CSV is of the one shown", async ({
  page,
}) => {
  // The later save opens, whose wars the lane shows.
  await openFiles(page, [
    await saveFixture("eu4", "ita2_later13.eu4"),
    await saveFixture("eu4", "ita2.eu4"),
  ]);
  await clickSideBar(page, "Campaign");
  const standings = standingsOf(page);
  await expect(standings).toHaveAttribute("aria-label", /^Development, /, { timeout: 30_000 });

  // Following another country goes straight to its wars: no empty lane in between.
  const lane = () =>
    page.evaluate(
      () =>
        document
          .querySelector('[aria-label$=": arrow keys go from war to war"]')
          ?.getAttribute("aria-label") ?? "",
    );
  // The lane ends at the open save once it is read.
  await expect.poll(lane, { timeout: 30_000 }).not.toBe("");
  const followed = await lane();
  await page.evaluate(() => {
    const lanes: string[] = [];
    Object.assign(window, { lanes });
    new MutationObserver(() => {
      const wars = document.querySelector('[aria-label$=": arrow keys go from war to war"]');
      lanes.push(wars?.getAttribute("aria-label") ?? "");
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await page.getByRole("combobox", { name: "Country", exact: true }).click();
  await page.getByRole("option", { name: /^Ottomans/ }).click();
  await expect
    .poll(async () => [followed, ""].includes(await lane()), { timeout: 10_000 })
    .toBe(false);
  const lanes = await page.evaluate(() => (window as unknown as { lanes: string[] }).lanes);
  expect(lanes).not.toContain("");

  // A war opens its report over the sheet, and closing it goes back to the war.
  await page.getByRole("button", { name: /: arrow keys go from war to war$/ }).press("End");
  const war = page.getByRole("button", { name: /: open its report$/ });
  const warName = (await war.getAttribute("aria-label"))!.split(", ")[0];
  await war.press("Enter");
  const report = page.getByRole("dialog", { name: warName });
  await expect(report.getByRole("heading", { name: /^Land battles/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(report).toHaveCount(0);
  await expect(war).toBeFocused();

  // After each change of the page from the switch on, a chart shows: the last until the next.
  await page.evaluate(() => {
    const shown: (string | null)[] = [];
    Object.assign(window, { chartsShown: shown });
    new MutationObserver(() => {
      const chart = document.querySelector(
        '[aria-label$="Enter follows or compares the country of a row."]',
      );
      const visible = chart?.checkVisibility() ? chart.getAttribute("aria-label") : null;
      shown.push(visible?.split(",")[0] ?? null);
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  const figure = page.getByRole("combobox", { name: "Figure" });
  await figure.click();
  await page.getByRole("option", { name: /^Military/ }).click();
  await expect(standings).toHaveAttribute("aria-label", /^Army size, /);
  const frames = await page.evaluate(
    () => (window as unknown as { chartsShown: string[] }).chartsShown,
  );
  expect(new Set(frames)).toEqual(new Set(["Development", "Army size"]));

  // Pick Navy and press the CSV button in one task, before Navy can draw: the CSV has the name
  // of the figure on screen.
  const csv = page.getByRole("button", { name: "Download every figure as CSV" });
  const [during] = await Promise.all([
    page.waitForEvent("download"),
    csv.evaluate(async (button: HTMLElement) => {
      const options = [...document.querySelectorAll<HTMLElement>('[role="radio"]')];
      options.find((x) => x.textContent === "Navy")!.click();
      await new Promise(queueMicrotask);
      button.click();
    }),
  ]);
  expect(during.suggestedFilename()).toMatch(/-campaign-military-army\.csv$/);
  expect(await fs.readFile(await during.path(), "utf8")).toMatch(/^figure,unit,/);
  await expect(standings).toHaveAttribute("aria-label", /^Navy, /);
  const [after] = await Promise.all([page.waitForEvent("download"), csv.click()]);
  expect(after.suggestedFilename()).toMatch(/-campaign-military-navy\.csv$/);
});

test("EU4 country details show the land of a country, also of one that is gone", async ({
  page,
}) => {
  await openFiles(page, [await saveFixture("eu4", "Dutch_WC.eu4")]);
  await clickSideBar(page, "Country breakdown");
  await page.getByRole("tab", { name: "Provinces" }).click();
  const changes = page.getByRole("list", { name: "Changes of the land" });
  const held = page.getByRole("slider", { name: "Provinces held" });
  const country = page.getByRole("combobox").filter({ hasText: /\([A-Z]{3}\)$/ });
  await expect(country).toHaveText("Netherlands (NED)");
  // Spain and Yemen fell long before the save.
  for (const [name, start] of [
    ["Spain", 30],
    ["Yemen", 3],
    ["Netherlands", 3],
  ] as const) {
    await country.click();
    await page.getByPlaceholder("Search countries").fill(name);
    await page
      .getByRole("option", { name: `${name} (` })
      .first()
      .click();
    await expect(country).toContainText(name);
    // The last country's land stays until this one's is read.
    await expect(async () => {
      await held.press("Home");
      await expect(held).toHaveAttribute("aria-valuetext", `1444 Nov 11, ${start} provinces`, {
        timeout: 500,
      });
    }).toPass();
  }

  // Escape lets go of the day before it closes the sheet.
  await page.keyboard.press("Escape");
  await expect(held).not.toHaveAttribute("aria-valuetext", /^1444/);

  // A row opens on its day, with its war's report.
  const row = changes
    .getByRole("listitem")
    .filter({ hasText: /Conquest/ })
    .last();
  await row.getByRole("button").click();
  const named = changes.getByRole("button", { name: /: open its report$/ });
  await named.click();
  await expect(page.getByRole("dialog")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(named).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(changes.locator("[aria-expanded=true]")).toHaveCount(0);

  // The chart has the colonies' land too; the table over the sheet lists what the country
  // itself owns, and closes back to its link.
  await expect(held).toHaveAttribute("aria-valuetext", /, 2,487 provinces$/);
  const link = page.getByRole("button", { name: "Province table" });
  await link.click();
  await expect(page.getByText(/^2,229 of [\d,]+ provinces$/)).toBeVisible();
  // Another chart lets go of the owner that the link asked for.
  const charts = page.getByRole("dialog").last();
  for (const [from, to] of [
    ["Provinces", "Wars and Battles"],
    ["Wars and Battles", "Provinces"],
  ]) {
    await charts.getByRole("combobox").filter({ hasText: from }).click();
    await page.getByRole("option", { name: to, exact: true }).click();
  }
  await expect(page.getByText(/^[\d,]+ provinces$/)).toBeVisible();
  // Until the list of charts is gone, Escape is for that list.
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(link).toBeFocused();

  // Another tab gives the map its day back.
  const saved = await campaignDate(page).getAttribute("aria-valuetext");
  await changes.locator("[aria-expanded]").first().click();
  await expect(campaignDate(page)).not.toHaveAttribute("aria-valuetext", saved!);
  await page.getByRole("tab", { name: "General" }).click();
  await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", saved!);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
