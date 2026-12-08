import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { dayNumber, parseDate } from "@/features/timeline/date";
import { provinceRows, provinceTotals } from "@/features/eu4/features/campaign/provinces";
import { warWindow } from "@/features/eu4/features/campaign/wars";

const root = join(import.meta.dirname, "../../../../../..");
const wasmDir = join(root, "src/app/app/wasm");
const tokens = join(root, "assets/tokens/eu4.bin");
// A private campaign of yearly saves (`kush_<date>.eu4`), not among the fixtures, so the test
// runs only where PDX_KUSH_SAVES names its folder.
const kush = process.env.PDX_KUSH_SAVES ?? "";
const ready =
  !!kush && existsSync(kush) && existsSync(join(wasmDir, "wasm_eu4_bg.wasm")) && existsSync(tokens);

const day = (text: string) => dayNumber(parseDate(text)!);

it.skipIf(!ready)("counts an enemy's separate peace in its war's window", async () => {
  const wasm = await import("@/wasm/wasm_eu4");
  await wasm.default({ module_or_path: readFileSync(join(wasmDir, "wasm_eu4_bg.wasm")) });
  wasm.set_tokens(new Uint8Array(readFileSync(tokens)));
  const names = readdirSync(kush)
    .filter((name) => name >= "kush_1497" && name < "kush_1505")
    .sort();
  const store = new wasm.Eu4AnalysisStore();
  let campaignId = "";
  for (const name of names) {
    const parsed = wasm.parse_analysis(new Uint8Array(readFileSync(join(kush, name))));
    campaignId = parsed.descriptor.campaignId;
    store.append(0, parsed.data, Infinity);
  }
  const reply = store.query({
    generation: 0,
    campaignId,
    queries: [{ kind: "provinceRuns", tags: ["NBI"] }],
  });
  if (reply.outcome.status !== "ok") throw Error(reply.outcome.status);
  const [runs] = reply.outcome.answers;
  if (runs.kind !== "provinceRuns") throw Error(runs.kind);
  const days = names.map((name) => day(name.slice(5, 15)));
  const at = days.map((_, i) => i);

  // Nubia joined its conquest of Girga on 1498-12-17 and made peace on 1503-07-31. Yemen, on
  // the Mamluks' side, made its own peace on 1501-08-28 and ceded three provinces then.
  const window = warWindow(days, { from: day("1498-12-17"), to: day("1503-07-31") }, -1);
  expect([names[window.from], names[window.to]]).toEqual([
    "kush_1498-03-01.eu4",
    "kush_1504-02-01.eu4",
  ]);
  const rows = provinceRows(runs.value[0].provinces, at, window.to, window.from);
  const yemen = rows.filter((row) => row.taken?.from === "YEM");
  expect(yemen.map((row) => names[row.since])).toEqual(Array(3).fill("kush_1502-03-01.eu4"));
  expect(yemen.reduce((sum, row) => sum + row.base, 0)).toBe(28);
  // The window's foot counts them beside the Mamluks' 97.
  expect(provinceTotals(rows).taken).toBe(125);
  store.free();
});
