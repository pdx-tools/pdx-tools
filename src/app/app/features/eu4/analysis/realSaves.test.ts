import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { MEMORY_LIMIT_ERROR, STALE_GENERATION_ERROR } from "@/features/campaign/analysis/session";
import type * as Eu4Wasm from "@/wasm/wasm_eu4";
import type { Eu4Query } from "@/wasm/wasm_eu4";
import { provinceRows, provinceTotals } from "@/features/eu4/features/campaign/provinces";
import { parseOrExplain } from "../worker/parseOrExplain";
import type { Eu4Snapshot } from "./analysisTypes";

vi.mock("../worker/failedField", { spy: true });
vi.mock("@/wasm/wasm_eu4_diagnostics_bg.wasm?url", async () => {
  const wasm = join(import.meta.dirname, "../../../wasm/wasm_eu4_diagnostics_bg.wasm");
  return { default: readFileSync(wasm) };
});

const root = join(import.meta.dirname, "../../../../../..");
const wasmDir = join(root, "src/app/app/wasm");
const tokens = join(root, "assets/tokens/eu4.bin");
const saves = ["ita2.eu4", "ita2_later.eu4", "ita2_later13.eu4"];

const ready = existsSync(join(wasmDir, "wasm_eu4_bg.wasm")) && existsSync(tokens);
const diagnosticsReady = ready && existsSync(join(wasmDir, "wasm_eu4_diagnostics_bg.wasm"));
const required = process.env.PDX_REQUIRE_TEST_ASSETS === "1";

async function fixture(name: string) {
  const path = join(root, "assets/saves/eu4", name);
  if (!existsSync(path)) {
    const response = await fetch(`https://cdn-dev.pdx.tools/eu4-saves/${name}`);
    if (!response.ok) throw Error(`Could not download ${name}`);
    mkdirSync(join(root, "assets/saves/eu4"), { recursive: true });
    writeFileSync(path, new Uint8Array(await response.arrayBuffer()));
  }
  return new Uint8Array(readFileSync(path));
}

if (required && !ready) throw Error("EU4 analysis tests require the WASM parser and tokens");

// The tests share one parse of the saves, which is most of their time.
let wasm: typeof Eu4Wasm;
const parsed: Eu4Snapshot[] = [];
beforeAll(async () => {
  if (!ready) return;
  wasm = await import("@/wasm/wasm_eu4");
  await wasm.default({ module_or_path: readFileSync(join(wasmDir, "wasm_eu4_bg.wasm")) });
  wasm.set_tokens(new Uint8Array(readFileSync(tokens)));
  for (const name of saves) parsed.push(wasm.parse_analysis(await fixture(name)));
});

afterEach(() => vi.unstubAllGlobals());

it.skipIf(!required && !diagnosticsReady)(
  "names the field that a damaged save fails on",
  async () => {
    // A missing save is downloaded with fetch, so read both before the stub.
    const premade = await fixture("PREMADE1.eu4.zst");
    const binary = await fixture("kandy2.bin.eu4");
    vi.stubGlobal("fetch", async () => new Response(readFileSync(tokens)));
    const parse = (save: Uint8Array) => parseOrExplain(save, () => wasm.parse_analysis(save));

    const file = zstdDecompressSync(premade).toString("latin1");
    const stockholm = file.indexOf("base_tax=", file.indexOf("\n-1={"));
    const text = `${file.slice(0, stockholm)}base_tax=abc\n${file.slice(stockholm)}`;
    await expect(parse(Buffer.from(text, "latin1"))).rejects.toThrow(
      'provinces.-1.base_tax: unable to deserialize due to: invalid type: string "abc", expected f32',
    );

    binary.fill(0, binary.length / 2, binary.length / 2 + 16);
    await expect(parse(binary)).rejects.toThrow("countries.ARD.");

    // The user reads why the file is at fault, without a second parse.
    const { failedField } = await import("../worker/failedField");
    vi.mocked(failedField).mockClear();
    await expect(parse(new Uint8Array(100))).rejects.toMatchObject({ name: "SaveNotRecognized" });
    expect(failedField).not.toHaveBeenCalled();

    // A replaced build no longer serves the diagnostics.
    vi.mocked(failedField).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const error = new Error("invalid type");
    const failed = parseOrExplain(binary, () => {
      throw error;
    });
    await expect(failed).rejects.toBe(error);
  },
);

it.skipIf(!ready)(
  "imports real saves of one campaign and agrees with the parsed saves",
  async () => {
    const store = new wasm.Eu4AnalysisStore();
    const campaigns = new Set(parsed.map((snapshot) => snapshot.descriptor.campaignId));
    expect(campaigns.size).toBe(1);
    const [campaignId] = campaigns;

    // The store refuses a snapshot that does not fit, and one from a
    // generation that a clear ended.
    expect(() => store.append(0, parsed[0].data, 1)).toThrow(
      expect.objectContaining({ name: MEMORY_LIMIT_ERROR }),
    );
    store.clear(1);
    expect(() => store.append(0, parsed[0].data, Infinity)).toThrow(
      expect.objectContaining({ name: STALE_GENERATION_ERROR }),
    );
    for (const { data, descriptor } of parsed) {
      const reply = store.append(1, data, Infinity);
      expect(reply.duplicate).toBe(false);
      expect(reply.descriptor).toEqual(descriptor);
    }
    expect(store.memory()).toMatchObject({ snapshots: 3, layouts: 3 });
    const stored = store.snapshot(parsed[0].descriptor.id);
    expect(stored.descriptor).toEqual(parsed[0].descriptor);
    expect(stored.data).toEqual(parsed[0].data);
    // A flattened Rust descriptor must reach JavaScript as an object, not a Map.
    expect(Object.getPrototypeOf(stored.descriptor)).toBe(Object.prototype);
    expect(stored.data).toBeInstanceOf(Uint8Array);

    const queries: Eu4Query[] = [{ kind: "worldDevelopment" }];
    const reply = store.query({ generation: 1, campaignId, queries });
    if (reply.outcome.status !== "ok") throw Error(reply.outcome.status);
    const [answer] = reply.outcome.answers;
    if (answer.kind !== "worldDevelopment") throw Error(answer.kind);
    const dates = new Map(parsed.map(({ descriptor }) => [descriptor.id, descriptor.date]));
    // These totals come from the save viewer's province list.
    expect(answer.value.map((value, i) => [dates.get(reply.snapshotIds[i]), value])).toEqual([
      ["1528-07-01", 19311],
      ["1528-08-01", 19316],
      ["1547-03-05", 19888],
    ]);
    expect(store.query({ generation: 0, campaignId, queries }).outcome).toEqual({
      status: "stale",
    });
    store.free();
  },
);

it.skipIf(!ready)("totals a country's provinces as its development series", async () => {
  const store = new wasm.Eu4AnalysisStore();
  for (const { data } of parsed) store.append(0, data, Infinity);
  const reply = store.query({
    generation: 0,
    campaignId: parsed[0].descriptor.campaignId,
    queries: [
      { kind: "countrySeries", tags: ["ITA"], metric: "provinceDevelopment" },
      { kind: "provinceRuns", tags: ["ITA"] },
    ],
  });
  if (reply.outcome.status !== "ok") throw Error(reply.outcome.status);
  const [series, runs] = reply.outcome.answers;
  if (series.kind !== "countrySeries" || runs.kind !== "provinceRuns") throw Error("kinds");
  const values = series.value[0].values;
  const { provinces } = runs.value[0];
  const at = reply.snapshotIds.map((_, i) => i);

  // The table's total is the chart's value at every save.
  for (let selected = 0; selected < at.length; selected++) {
    const totals = provinceTotals(provinceRows(provinces, at, selected, 0));
    const value = values[selected];
    expect(value?.kind === "value" && value.value).toBe(totals.development);
  }
  // Zoomed from the second save: Italy took 193 of its 583 development in the 19 years to the
  // third, and grew 7 in what it held at the second, as the parsed saves count them.
  expect(provinceTotals(provinceRows(provinces, at, 2, 1))).toEqual({
    count: 34,
    atStart: 383,
    acquired: 193,
    development: 583,
    change: 7,
  });
  // Savoy's Nice lost a point of development as Italy took it, which is not Italy's change.
  const nice = provinceRows(provinces, at, 2, 0).find((row) => row.id === 102);
  expect(nice).toMatchObject({ base: 9, change: 0, acquired: { from: "SAV", by: "ITA" } });
  store.free();
});
