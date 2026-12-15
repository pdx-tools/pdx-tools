import { test, expect, openSave, campaignDate } from "./fixtures";

// An EU5 1.4 save, whose countries and markets record production. The
// compiled 1.4 game bundle must be present.
const SAVE = "SP_MLO_1617_04_01_166d38a1-bffb-4182-9e37-9540b0c2ac4f.eu5";

test("production by market, country, and good", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openSave(page, "eu5", SAVE);
  await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", "1617 Apr 1");

  await page.getByRole("button", { name: "Markets", exact: true }).click();
  await page.getByRole("button", { name: /^Open .* panel$/ }).click();
  await page.getByRole("tab", { name: "Production" }).click();

  // The world: its goods by value, and the countries that made them.
  await expect(page.getByText("output value last month", { exact: true })).toBeVisible();
  await expect(page.getByText("$810.0K", { exact: true })).toBeVisible();
  await expect(page.getByText("Other · 573 countries")).toBeVisible();

  // A good opens who made it, over the insight.
  const goods = page.locator("table").first();
  await page.getByRole("button", { name: "Show all 74 goods" }).click();
  await goods.getByRole("button", { name: "Cloth", exact: true }).click();
  await expect(page.getByText("units made last month", { exact: true })).toBeVisible();
  await expect(page.getByText("Other · 320 countries")).toBeVisible();
  await expect(page.getByText("Other · 134 markets")).toBeVisible();
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("button").click();
  await expect(page.getByText("output value last month", { exact: true })).toBeVisible();
  // Back returns to the goods as they were left: in full.
  await expect(page.getByRole("button", { name: "Show the top 10" }).first()).toBeVisible();

  // Narrowed to one country, Markets › Production opens the country's
  // Production tab, which ranks it among the makers of each good. A good opens
  // its makers with the country marked, without changing the selection.
  await page.getByRole("button", { name: "Search countries or locations", exact: true }).click();
  await page.getByPlaceholder("Search countries or locations...").fill("Milan");
  await page.getByRole("option", { name: /MLO Milan/ }).click();
  await expect(page.getByRole("tab", { name: "Production" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByText("of 583", { exact: true }).locator("..")).toContainText("#14");
  const cloth = page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "Cloth", exact: true }) });
  await expect(cloth).toContainText("#6");
  await cloth.getByRole("button", { name: "Cloth", exact: true }).click();
  await expect(page.getByText("units made last month", { exact: true })).toBeVisible();
  const milan = page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "Milan", exact: true }) });
  await expect(milan).toHaveAttribute("data-in-filter", "true");
  await expect(milan).toContainText("495.8");

  // A market of the good opens its profile on its Production tab, which ranks
  // it among the markets.
  await page.getByRole("button", { name: "Genoa Market" }).first().click();
  await expect(page.getByText("of 148", { exact: true })).toBeVisible();

  // Back returns to the good, then to the country, which is still selected.
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await breadcrumb.getByRole("button", { name: "Cloth", exact: true }).click();
  await expect(milan).toHaveAttribute("data-in-filter", "true");
  await breadcrumb.getByRole("button").first().click();
  await expect(page.getByText("of 583", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear selection" })).toBeVisible();
});
