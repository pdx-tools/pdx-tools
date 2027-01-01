import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, openSave } from "./fixtures";

/** The compiled game files, which a contributor can lack */
const GAME = fileURLToPath(new URL("../../../assets/game/vic3/1.15/map.zip", import.meta.url));

// The first month of a game without a player. It opens on Europe, beside the list of countries.
const SAVE = "observer-1.15.3.v3";

test.skip(
  !process.env.PDX_REQUIRE_TEST_ASSETS && !existsSync(GAME),
  "Needs the compiled game files of Victoria 3 1.15",
);

test("the map tooltip follows the mode under a resting pointer", async ({ page }) => {
  await openSave(page, "vic3", SAVE);
  await expect(page.getByRole("heading", { name: "World", exact: true })).toBeVisible();

  await page.keyboard.press("m");
  await page.getByRole("menuitemradio", { name: "GDP", exact: true }).focus();
  // A quick hand presses `M` before the closed menu has given the focus back.
  await Promise.all([page.keyboard.press("Enter"), page.keyboard.press("m")]);
  await page.getByRole("menuitemradio", { name: "Literacy", exact: true }).press("Enter");

  // The Nile, in the wide land of Egypt
  const at = { x: 590, y: 520 };
  await expect(async () => {
    await page.mouse.move(at.x, at.y - 1);
    await page.mouse.move(at.x, at.y);
    await expect(page.getByText("Egypt12.7%", { exact: true })).toBeVisible({ timeout: 500 });
  }).toPass();

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByText("Egypt£5.8M", { exact: true })).toBeVisible();
});

test("a country has its figures, its economy and its states", async ({ page }) => {
  await openSave(page, "vic3", SAVE);
  await expect(page.getByRole("heading", { name: "World", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "France", exact: true }).last().click();
  await expect(page.getByRole("heading", { name: "France", exact: true })).toBeVisible();
  await expect(page.getByText("22.2M").first()).toBeVisible();

  // The figures are added up from the text of the save.
  await page.getByRole("tab", { name: "Economy" }).click();
  await expect(page.getByRole("columnheader", { name: /^Workers, 9\.9M/ })).toBeVisible();
  await page.getByRole("tab", { name: "States" }).click();
  await expect(page.getByRole("row", { name: /Normandy/ })).toContainText("2.7M");

  // Without a figure of its own, a country has no neighbors in the chart.
  await page.keyboard.press("/");
  await page.getByPlaceholder("Search countries and states").fill("Sweden");
  await page.getByRole("option", { name: "Sweden", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sweden", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Summary" }).click();
  await page.getByRole("button", { name: "Literacy", exact: true }).click();
  await expect(page.getByText("No record", { exact: true })).toBeVisible();

  // The choice keeps the focus while the chart under it changes.
  await page.getByRole("button", { name: "GDP", exact: true }).first().click();
  await page.getByRole("radio", { name: "Value" }).press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Yearly change" })).toBeFocused();
});

test("one save asks for more, once in each mode on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSave(page, "vic3", SAVE);
  await expect(page.getByRole("heading", { name: "World", exact: true })).toBeVisible();

  for (const mode of ["Political", "GDP", "Standard of living", "Literacy"]) {
    await page.keyboard.press("m");
    await page.getByRole("menuitemradio", { name: mode, exact: true }).press("Enter");
    await expect(page.getByRole("button", { name: `Map mode: ${mode}` })).toBeVisible();
    await expect(page.getByRole("button", { name: "+ Add saves" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "+ Add saves" })).toBeInViewport({ ratio: 1 });
  }
});
