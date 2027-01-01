import { test as base, expect } from "@playwright/test";
import type { Browser, Locator, Page } from "@playwright/test";
import { resetDb, saveFixture } from "../tests/support";

/** Use the file input because tests cannot operate the native file picker. */
async function newPlayerPage(browser: Browser) {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    Reflect.deleteProperty(window, "showOpenFilePicker");
  });
  const page = await context.newPage();
  return { context, page, errors: watchErrors(page) };
}

/**
 * Collect page and worker errors; worker failures appear in the browser console.
 * The map catches some of its own errors and only logs them, so look for those too.
 */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  page.on("console", (msg) => {
    if (
      msg.type() === "error" &&
      /^Uncaught|^Map frame failed|hover lookup|panicked at/.test(msg.text())
    ) {
      errors.push(msg.text());
    }
  });
  return errors;
}

type Fixtures = {
  /** A second player, who is not logged in. */
  visitor: Page;
};

export const test = base.extend<Fixtures>({
  page: async ({ browser }, provide) => {
    await resetDb();
    const { context, page, errors } = await newPlayerPage(browser);
    await provide(page);
    await context.close();
    expect(errors, "uncaught errors in the page or its workers").toEqual([]);
  },

  visitor: async ({ browser }, provide) => {
    const { context, page, errors } = await newPlayerPage(browser);
    await provide(page);
    await context.close();
    expect(errors, "uncaught errors in the visitor's page or its workers").toEqual([]);
  },
});

export { expect };

/** Log in. In test builds, the Steam callback signs in an admin, user 100. */
export async function logIn(page: Page) {
  await page.goto("/api/login/steam-callback");
  await page.waitForURL("/");
}

/** Drop a save on the landing page. */
export async function openSave(page: Page, game: "eu4" | "eu5" | "hoi4" | "vic3", name: string) {
  const file = await saveFixture(game, name);
  if (new URL(page.url()).pathname !== "/") {
    await page.goto("/");
  }
  await page.locator("#analyze-box-file-input").setInputFiles(file);
}

/** Paint an EU5 map mode from the lens menu. */
export async function selectMapMode(page: Page, mode: string) {
  await mapModeButton(page).click();
  await page.getByRole("menuitemradio", { name: mode, exact: true }).click();
  await expect(mapModeButton(page)).toHaveAccessibleName(`Map mode: ${mode}`);
}

/** The lens button, named for the mode it paints. */
export function mapModeButton(page: Page) {
  return page.getByRole("button", { name: /^Map mode: / });
}

/** The timeline scrubber, which EU4 and EU5 share. */
export function campaignDate(page: Page) {
  return page.getByRole("slider", { name: "Campaign date" });
}

/** Click the visible icon because closed side panel labels are clipped. */
export async function clickSideBar(page: Page, name: string) {
  const button = page.getByRole("button", { name, exact: true });
  // The side bar appears once the save has opened, which can outlast a click's timeout.
  await expect(button).toBeVisible();
  await button.locator("svg").click();
}

/** Pick a search result. */
export async function search(page: Page, query: string, option: string | RegExp) {
  await page.getByRole("button", { name: "Search countries or locations", exact: true }).click();
  await page.getByPlaceholder("Search countries or locations...").fill(query);
  await page.getByRole("option", { name: option, exact: true }).first().click();
  // Until the pick lands, the open search covers the page.
  await expect(page.getByPlaceholder("Search countries or locations...")).toBeHidden();
}

/** A step of the path above the panel, whose tables have buttons of the same names. */
export function crumbOf(inset: Locator, name: string) {
  return inset
    .locator("button:not(article *)")
    .and(inset.getByRole("button", { name, exact: true }));
}

/**
 * A clip of the page, once the map in it has stopped changing. The map draws in
 * its own time, so after a change give the image that it should no longer be.
 */
export async function settledImage(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
  unlike?: Buffer,
) {
  let image = await page.screenshot({ clip });
  await expect
    .poll(async () => {
      const next = await page.screenshot({ clip });
      const settled = next.equals(image) && !(unlike && next.equals(unlike));
      image = next;
      return settled;
    })
    .toBe(true);
  return image;
}
