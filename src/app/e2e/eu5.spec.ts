import { readFile } from "node:fs/promises";
import { devices } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  test,
  expect,
  logIn,
  openSave,
  campaignDate,
  selectMapMode,
  search,
  settledImage,
} from "./fixtures";

// An EU5 1.4 save with a campaign history. The compiled 1.4 game bundle must
// be present.
const SAVE = "SP_MLO_1617_04_01_166d38a1-bffb-4182-9e37-9540b0c2ac4f.eu5";

test("share a save, open its permalink, and delete it", async ({ page, visitor }) => {
  await logIn(page);
  await openSave(page, "eu5", SAVE);
  const saveDate = campaignDate(page);
  await expect(saveDate).toHaveAttribute("aria-valuetext", "1617 Apr 1");

  // Go to the campaign start and back to the save date.
  await page.getByRole("button", { name: "Campaign start" }).click();
  await expect(saveDate).toHaveAttribute("aria-valuenow", "0");
  await page.getByRole("button", { name: "Save date", exact: true }).click();
  await expect(saveDate).toHaveAttribute("aria-valuetext", "1617 Apr 1");

  // "N" hides the names on the map, and the Layers menu shows them again.
  await page.keyboard.press("n");
  await page.getByRole("button", { name: "Layers" }).click();
  const names = page.getByRole("menuitemcheckbox", { name: "Names" });
  await expect(names).not.toBeChecked();
  await names.click();
  await expect(names).toBeChecked();
  await page.keyboard.press("Escape");

  // A compact figure keeps its exact value on keyboard focus and on hover.
  await selectMapMode(page, "Wealth");
  await page.getByRole("button", { name: "Open the inset" }).click();
  const totalWealth = page.getByText("285.2K", { exact: true });
  const exactValue = page.getByRole("tooltip");
  await totalWealth.focus();
  await expect(exactValue).toHaveText("285,182.72");
  await page.keyboard.press("Escape");
  await expect(exactValue).toBeHidden();
  await totalWealth.hover();
  await expect(exactValue).toHaveText("285,182.72");

  // The cells of a table are one stop for Tab, and arrow keys go from cell to cell.
  const table = page
    .locator("table")
    .filter({ has: page.locator("td[data-exact]") })
    .first();
  const tabStop = table.locator('td[data-exact][tabindex="0"]');
  await expect(tabStop).toHaveCount(1);
  await tabStop.focus();
  await page.keyboard.press("ArrowRight");
  const focusedCell = table.locator("td[data-exact]:focus");
  await expect(focusedCell).toHaveCount(1);
  await expect(tabStop).not.toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(tabStop).toBeFocused();

  // Left and right go on to the next row, so each cell can be reached.
  const firstRowCells = table.locator("tbody tr").first().locator("td[data-exact]");
  await firstRowCells.last().focus();
  await page.keyboard.press("ArrowRight");
  await expect(table.locator("tbody tr").nth(1).locator("td[data-exact]:focus")).toHaveCount(1);

  // The figures of a country's rail are one stop as well.
  await table.getByRole("button", { name: /Mali/ }).first().click();
  const railFigures = page.locator("[data-rail-value]");
  await expect(railFigures.first()).toBeVisible();
  const railStop = page.locator('[data-rail-value][tabindex="0"]');
  await expect(railStop).toHaveCount(1);
  await railStop.focus();
  await page.keyboard.press("ArrowDown");
  await expect(railFigures.nth(1)).toBeFocused();
  await expect(railStop).toHaveCount(1);
  await expect(page.getByRole("tooltip", { name: "1,913.11" })).toBeVisible();

  // A rank that hundreds of countries share reads as a tie.
  await expect(page.getByText("=#1", { exact: true })).toBeVisible();
  await expect(page.getByTitle("446 countries share this rank")).toBeVisible();

  // Escape hides a full value that covers other text, and it keeps the selection.
  const locationsTab = page.getByRole("tab", { name: "Locations" });
  await locationsTab.click();
  const profileCell = page.locator("td[data-exact]").first();
  await profileCell.focus();
  const afterDisplay = () =>
    profileCell.evaluate((cell) => getComputedStyle(cell, "::after").display);
  await expect.poll(afterDisplay).not.toBe("none");
  await page.keyboard.press("Escape");
  await expect.poll(afterDisplay).toBe("none");
  await expect(locationsTab).toBeVisible();

  // A header that names a defined term explains it, and the sort button keeps its one stop.
  await selectMapMode(page, "Tax Base Gap");
  await page.getByRole("button", { name: "Sort by Tax Gap" }).focus();
  await expect(page.getByRole("tooltip", { name: /^Tax Base Gap:/ })).toBeVisible();

  // The browser compresses the save before the upload, which goes on while its box is closed.
  const openShare = (on: Page) => on.getByRole("button", { name: "Share", exact: true }).click();
  await openShare(page);
  const share = page.getByRole("button", { name: "Share save" });
  await share.click();
  await page.keyboard.press("Escape");
  await expect(share).toBeHidden();
  await openShare(page);
  const permalink = page.getByRole("link", { name: "Open permalink" });
  await expect(permalink).toBeVisible({ timeout: 90_000 });
  const path = await permalink.getAttribute("href");
  expect(path).toMatch(/^\/eu5\/saves\/\w+$/);

  // Close each map before the next one opens. Pages in one browser share the
  // GPU, and a busy map can block the other page for many seconds.
  await page.goto("/saves?game=eu5");
  const card = page.getByText("1 April 1617").first();
  await expect(card).toBeVisible();

  await visitor.goto(path!);
  await expect(campaignDate(visitor)).toHaveAttribute("aria-valuetext", "1617 Apr 1", {
    timeout: 60_000,
  });
  await openShare(visitor);
  await expect(visitor.getByRole("button", { name: "Copy link" })).toBeVisible();
  await visitor.close();

  await page.getByRole("button", { name: "Delete save" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete save" }).click();
  await expect(card).toBeHidden();

  const gone = await page.request.get(`/api${path}`);
  expect(gone.status()).toBe(404);
});

test.describe("in Firefox", () => {
  // The name is enough for Chromium to draw as the app does in Firefox.
  test.use({ userAgent: devices["Desktop Firefox"].userAgent });

  test("draw the map with WebGL2 and export it", async ({ page }) => {
    const webGl2 = page.waitForRequest(/wasm_pdx_map_webgl.*\.wasm$/);
    await page.goto("/");
    await openSave(page, "eu5", SAVE);
    await webGl2;
    await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", "1617 Apr 1");

    const download = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: "Screenshot", exact: true }).click();
    const png = await readFile(await (await download).path());
    const colors = await page.evaluate(async (base64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const ctx = new OffscreenCanvas(256, 128).getContext("2d")!;
      ctx.drawImage(image, 0, 0, 256, 128);
      const pixels = new Uint32Array(ctx.getImageData(0, 0, 256, 128).data.buffer);
      return new Set(pixels).size;
    }, png.toString("base64"));
    // Hundreds of countries, and not a blank image
    expect(colors).toBeGreaterThan(200);
  });
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test.describe(`at ${viewport.width}x${viewport.height}`, () => {
    // CI draws the map only with WebGL2.
    test.use({ viewport, userAgent: devices["Desktop Firefox"].userAgent });

    test("a pick lands in the map that the inset leaves", async ({ page }) => {
      await openSave(page, "eu5", SAVE);
      await expect(campaignDate(page)).toBeVisible();
      await search(page, "Paris", "Paris");
      const inset = page.getByRole("region", { name: "Inset" });
      const world = inset.getByRole("button", { name: "World", exact: true });
      await expect(world).toBeVisible();

      // The camera brings Paris to the middle of the clear map.
      const [x, y] = await clearMiddle(page);
      const around = { x: x - 80, y: y - 60, width: 160, height: 120 };
      await settledImage(page, around);
      await page.mouse.move(x, y);
      const tooltip = page
        .getByText("Paris", { exact: true })
        .and(page.locator(':not(section[aria-label="Inset"] *)'));
      await expect(tooltip).toHaveCount(1);

      await world.click();
      await settledImage(page, around);
      await page.mouse.click(x, y);
      await expect(world).toBeVisible();
      await expect(inset.getByRole("img", { name: / flag$/ }).first()).toHaveAccessibleName(
        "France flag",
      );
    });
  });
}

/** The middle of the map beside the open inset, or on a phone between the map tools and the sheet */
async function clearMiddle(page: Page) {
  const { width, height } = page.viewportSize()!;
  const inset = (await page.getByRole("region", { name: "Inset" }).boundingBox())!;
  // The margins are 12px, 48px and 56px.
  if (width > 840) return [(12 + inset.x) / 2, (48 + height - 56) / 2];
  const tools = page.getByRole("toolbar", { name: "Map tools" }).locator("xpath=..");
  const strip = (await tools.boundingBox())!;
  return [width / 2, (strip.y + strip.height + inset.y) / 2];
}

test.describe("by touch", () => {
  test.use({ hasTouch: true });

  /** Where countries are on the map of the save at its first view, in the viewport of the project */
  const MALI = { x: 565, y: 352 };
  const HAUSA = { x: 620, y: 372 };

  type Point = { x: number; y: number };

  /** Playwright's own touchscreen has only one finger, and no moves. */
  async function fingersOn(page: Page) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", fingers: Point[]) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: fingers.map((finger, id) => ({ ...finger, id })),
      });
    const lift = () => send("touchEnd", []);
    return {
      lift,
      async move(from: Point[], to: Point[]) {
        await send("touchStart", from);
        for (const t of [0.25, 0.5, 0.75, 1]) {
          const between = (a: number, b: number) => a + (b - a) * t;
          await send(
            "touchMove",
            from.map((a, i) => ({ x: between(a.x, to[i].x), y: between(a.y, to[i].y) })),
          );
        }
      },
      async tap(at: Point) {
        // The lift must not wait for a page that is busy with the touch.
        await Promise.all([send("touchStart", [at]), lift()]);
      },
      async hold(at: Point) {
        await send("touchStart", [at]);
        await page.waitForTimeout(700);
        await lift();
      },
    };
  }

  const insetOf = (page: Page) => page.getByRole("region", { name: "Inset" });
  /** The flag at the head of a country's page */
  const flag = (page: Page) =>
    insetOf(page)
      .getByRole("img", { name: / flag$/ })
      .first();

  test("zooms about the middle of a pinch", async ({ page }) => {
    await openSave(page, "eu5", SAVE);
    await expect(campaignDate(page)).toBeVisible();
    const fingers = await fingersOn(page);
    const around = (dx: number) => [
      { x: MALI.x - dx, y: MALI.y },
      { x: MALI.x + dx, y: MALI.y },
    ];
    await fingers.move(around(40), around(80));
    await fingers.lift();

    // Hausa is twice as far from the middle as it was, where there was desert.
    await fingers.tap({ x: 2 * HAUSA.x - MALI.x, y: 2 * HAUSA.y - MALI.y });
    await expect(flag(page)).toHaveAccessibleName("Hausa flag");
    await fingers.tap(MALI);
    await expect(flag(page)).toHaveAccessibleName("Mali flag");
  });

  test("pans without a tooltip or a selection, and holds to add and take out", async ({ page }) => {
    await openSave(page, "eu5", SAVE);
    await expect(campaignDate(page)).toBeVisible();
    const fingers = await fingersOn(page);
    // The first view has the full height of the world, so it only pans sideways.
    const panned = ({ x, y }: Point) => ({ x: x - 60, y });
    await fingers.move([MALI], [panned(MALI)]);
    // A tooltip would come from the game worker after the last move.
    await page.waitForTimeout(500);
    await expect(page.getByText("Mali", { exact: true })).toHaveCount(0);
    await fingers.lift();

    // A pan that selected Mali would make this take it out.
    await fingers.hold(panned(MALI));
    await expect(flag(page)).toHaveAccessibleName("Mali flag");
    await fingers.hold(panned(HAUSA));
    await expect(insetOf(page)).toContainText("2 countries");
    await fingers.hold(panned(MALI));
    await expect(flag(page)).toHaveAccessibleName("Hausa flag");
  });
});
