import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, openSave } from "./fixtures";

/** The compiled game files, which a contributor can lack */
const GAME = fileURLToPath(new URL("../../../assets/game/hoi4", import.meta.url));

function hasGame() {
  try {
    return readdirSync(GAME).length > 0;
  } catch {
    return false;
  }
}

test("a war opens from its bar, a country opens in it, and Esc and Undo go back", async ({
  page,
}) => {
  test.skip(
    !process.env.PDX_REQUIRE_TEST_ASSETS && !hasGame(),
    "Needs the compiled game files of Hearts of Iron IV",
  );
  // A binary save, as every ironman save is
  await openSave(page, "hoi4", "ironman-1.19.hoi4");
  const inset = page.getByRole("region", { name: "Inset" });
  const heading = (name: string) => inset.getByRole("heading", { level: 1, name, exact: true });
  const button = (name: string) => inset.getByRole("button", { name, exact: true });

  // A save opens on the country of its player.
  await button("World").click();

  // Esc goes back to World, with the focus on the row that was left.
  await button("China").focus();
  await page.keyboard.press("Enter");
  await expect(heading("China")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button("China")).toBeFocused();

  await button("United Front \u2013 Co-Prosperity: 4.2M and 775.9K, men lost").click();
  const war = "Chinese United Front \u2013 Co-Prosperity Sphere";
  await expect(heading(war)).toBeVisible();

  await page.keyboard.press("/");
  await page.getByRole("combobox").fill("Manchukuo");
  await page
    .getByRole("option", { name: /Manchukuo/ })
    .first()
    .click();
  await expect(heading("Manchukuo")).toBeVisible();
  await expect(button(war)).toBeVisible();

  await button("Script values").click();
  await expect(inset.getByRole("term").filter({ hasText: /^random$/ })).toBeVisible();

  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.click();
  await expect(heading("Manchukuo")).toBeVisible();
  await undo.click();
  await expect(heading(war)).toBeVisible();
  const china = inset
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: "China", exact: true }) });
  const [lost, enemyLost] = [china.getByRole("cell").first(), china.getByRole("cell").nth(1)];
  await expect(lost).toHaveAccessibleDescription("2,701,490");
  await expect(enemyLost).toHaveAccessibleDescription("413,804");
});
