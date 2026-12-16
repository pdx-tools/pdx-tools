import fs from "node:fs/promises";
import { saveFixture } from "../tests/support";
import { test, expect, campaignDate } from "./fixtures";

/** A program on this computer, as the page it serves on a loopback address. */
const PORT = 41799;
const TOKEN = "e2e-0123456789abcdef";

const senderPage = (pdxTools: string, size: number) => `<!doctype html>
<script>
  const PDX_TOOLS = ${JSON.stringify(pdxTools)};
  const pdxTools = window.opener;
  window.addEventListener("message", async (event) => {
    if (event.source !== pdxTools || event.origin !== PDX_TOOLS) return;
    const { type, index } = event.data;
    if (type === "pdx-tools:request") {
      const save = await (await fetch("saves/" + index)).blob();
      pdxTools.postMessage({ type: "pdx-tools:save", index, save }, PDX_TOOLS);
    } else if (type === "pdx-tools:done") {
      window.close();
    }
  });
  const saves = [{ name: "ita1.eu4", size: ${size} }];
  pdxTools.postMessage({ type: "pdx-tools:offer", version: 1, saves }, PDX_TOOLS);
</script>`;

test("a program on this computer opens a save in the isolated viewer", async ({
  page,
  baseURL,
}) => {
  const save = await fs.readFile(await saveFixture("eu4", "ita1.eu4"));
  const program = `http://127.0.0.1:${PORT}/${TOKEN}/`;
  await page.context().route(`${program}**`, (route) => {
    const path = route.request().url().slice(program.length);
    if (path === "") {
      const body = senderPage(new URL(baseURL!).origin, save.length);
      return route.fulfill({ contentType: "text/html", body });
    }
    return path === "saves/0" ? route.fulfill({ body: save }) : route.fulfill({ status: 404 });
  });

  await page.goto(`/import#port=${PORT}&token=${TOKEN}`);
  await expect(page.getByRole("heading")).toHaveText("Accept local saves");
  expect(new URL(page.url()).hash).toBe("");
  const sender = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Accept" }).click();
  await (await sender).waitForEvent("close");

  await expect(campaignDate(page)).toHaveAttribute("aria-valuetext", "1583 Dec 12");
  expect(await page.evaluate(() => window.crossOriginIsolated)).toBe(true);
  expect(new URL(page.url()).hash).toBe("");
});

test("the import page opened without a program points to the viewer", async ({ page }) => {
  await page.goto("/import");
  await expect(page.getByText("receives saves from a program on your computer")).toBeVisible();
});
