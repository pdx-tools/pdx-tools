import type { Page } from "@playwright/test";
import { test, expect, openSave, campaignDate } from "./fixtures";

// An EU5 1.4 save, whose countries and markets record production.
const SAVE = "SP_MLO_1617_04_01_166d38a1-bffb-4182-9e37-9540b0c2ac4f.eu5";
const SHOTS = process.env.PRODUCTION_SHOTS_DIR;

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test("production ranks the countries that made each good", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openSave(page, "eu5", SAVE);
  await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", "1617 Apr 1");

  await page.getByRole("button", { name: "Markets", exact: true }).click();
  await page.getByRole("button", { name: /^Open .* panel$/ }).click();
  await page.getByRole("tab", { name: "Production" }).click();

  // All goods, valued at base prices, with the world as the scope.
  await expect(page.getByText(/^World · \d+ producers · last month/)).toBeVisible();
  await shot(page, "1-all-goods");

  // One good: the producers of cloth.
  await page.getByRole("combobox", { name: "Good" }).click();
  await page.getByRole("option", { name: "Cloth", exact: true }).click();
  await expect(page.getByText(/^World · \d+ producers · last month/)).toBeVisible();
  await expect(page.getByText("Cloth made last month")).toBeVisible();
  await expect(page.getByRole("listbox")).toBeHidden();
  await shot(page, "2-cloth");

  // A producer opens its profile, which has the country's production.
  const producers = page.locator("table").first();
  await producers.locator("tbody tr").first().getByRole("button").first().click();
  const goods = page.getByText("Goods made last month");
  await expect(goods).toBeVisible();
  await goods.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await shot(page, "3-profile");

  // Back on Production, a selected country is marked and measured.
  await page
    .getByRole("button", { name: /Markets/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Search countries or locations", exact: true }).click();
  await page.getByPlaceholder("Search countries or locations...").fill("Milan");
  await page.getByRole("option", { name: /MLO Milan/ }).click();
  await expect(page.getByRole("button", { name: "Clear selection" })).toBeVisible();

  // A good of the profile opens its producers, with the country marked.
  await page.getByRole("button", { name: "Cloth", exact: true }).click();
  await expect(page.getByText(/^Selected: Milan/)).toBeVisible();
  await expect(
    page.getByText(/^World · 330 producers · last month · Milan highlighted/),
  ).toBeVisible();
  await shot(page, "4-selected");

  // Back returns to the profile.
  await page.getByRole("button", { name: /Milan/ }).first().click();
  await expect(page.getByText("Goods made last month")).toBeVisible();
});
