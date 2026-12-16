import fs from "node:fs/promises";
import { saveFixture } from "../tests/support";
import { test, expect, campaignDate } from "./fixtures";

/** A program on this computer, as the page it serves on a loopback address. */
const SENDER = "http://127.0.0.1:41799";

const senderPage = (importUrl: URL, size: number) => `<!doctype html>
<button>Analyze in PDX Tools</button>
<script>
  const PDX_TOOLS = ${JSON.stringify(importUrl.origin)};
  document.querySelector("button").onclick = () => {
    const target = window.open(${JSON.stringify(importUrl.href)});
    window.addEventListener("message", async (event) => {
      if (event.source !== target || event.origin !== PDX_TOOLS) return;
      const { type, index } = event.data;
      if (type === "pdx-tools:ready") {
        const saves = [{ name: "ita1.eu4", size: ${size} }];
        target.postMessage({ type: "pdx-tools:offer", version: 1, saves }, PDX_TOOLS);
      } else if (type === "pdx-tools:request") {
        const save = await (await fetch("/saves/" + index)).blob();
        target.postMessage({ type: "pdx-tools:save", index, save }, PDX_TOOLS);
      }
    });
  };
</script>`;

test("a program on this computer opens a save in the isolated viewer", async ({
  page,
  baseURL,
}) => {
  const save = await fs.readFile(await saveFixture("eu4", "ita1.eu4"));
  await page.context().route(`${SENDER}/**`, (route) =>
    new URL(route.request().url()).pathname === "/"
      ? route.fulfill({
          contentType: "text/html",
          body: senderPage(new URL("/import", baseURL), save.length),
        })
      : route.fulfill({ body: save }),
  );

  await page.goto(SENDER);
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Analyze in PDX Tools" }).click();
  const viewer = await popup;

  await expect(viewer.getByRole("heading")).toHaveText("Open 1 save?");
  await expect(viewer.getByText("ita1.eu4")).toBeVisible();
  await viewer.getByRole("button", { name: "Open", exact: true }).click();
  await expect(campaignDate(viewer)).toHaveAttribute("aria-valuetext", "1583 Dec 12");
  expect(await viewer.evaluate(() => window.crossOriginIsolated)).toBe(true);
  expect(new URL(viewer.url()).hash).toBe("");
});

test("the import page opened directly points to the viewer", async ({ page }) => {
  await page.goto("/import");
  await expect(page.getByText("receives saves from a program on your computer")).toBeVisible();
});
