import { expect, it } from "vitest";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { csvLine } from "@/lib/csv";
import type { LineageValues } from "@/wasm/wasm_eu4";
import type { CampaignRow } from "./model";
import { alignColumns, campaignCsv, lineageRows } from "./model";

const save = (id: string, year: number) =>
  ({
    save: { key: id, date: { year, month: 1, day: 1 }, name: `${id}.eu4` },
    date: { year, month: 1, day: 1 },
    status: "ready",
    snapshot: { id },
    error: null,
  }) as unknown as AnalysisSave;

it("keeps only the snapshots of the campaign saves, in reply order", () => {
  const saves = [save("a", 1444), save("c", 1600)];
  const { columns, at } = alignColumns(["a", "b", "c"], saves);
  expect(columns.map((x) => x.snapshot!.id)).toEqual(["a", "c"]);
  expect(at).toEqual([0, 2]);
  // The save that waits for its figures has its column, without a place in the reply.
  const waiting = { ...save("d", 1500), snapshot: null };
  expect(alignColumns(["a", "c"], [saves[0], waiting, saves[1]], waiting)).toEqual({
    columns: [saves[0], waiting, saves[1]],
    at: [0, -1, 1],
  });
});

it("gives each country one row by its lineage, and none to a country without a value", () => {
  const value = (tag: string, value: number, held = 0) => ({
    kind: "value" as const,
    tag,
    held,
    value,
  });
  const series: LineageValues[] = [
    {
      played: false,
      lineage: {
        kind: "country",
        tags: [
          { tag: "ALO", until: "1451-01-01" },
          { tag: "NBI", from: "1451-01-01" },
        ],
      },
      values: [value("ALO", 21), value("NBI", 748, 1)],
    },
    {
      played: false,
      lineage: { kind: "country", tags: [{ tag: "FRA" }] },
      values: [value("FRA", 252), value("FRA", 901)],
    },
    // The first Byzantium, before another country took the tag.
    {
      played: false,
      lineage: { kind: "earlierHolder", tags: [{ tag: "BYZ", until: "1500-01-01" }] },
      values: [value("BYZ", 30), undefined],
    },
    // No value in any save: no row.
    {
      played: false,
      lineage: { kind: "country", tags: [{ tag: "MLO" }] },
      values: [undefined, undefined],
    },
  ];
  const rows = lineageRows(series, [0, 1]);
  expect(rows.map((x) => x.key)).toEqual(["ALO>NBI@1451-01-01", "FRA", "BYZ"]);
});

it("writes each figure's values to one CSV, leaving out a country without a record", () => {
  const columns = [save("a", 1444)];
  const row = (cell: CampaignRow["cells"][number]) => ({
    key: "ENG",
    lineage: null,
    played: false,
    cells: [cell],
  });
  const csv = campaignCsv(
    [
      {
        figure: { title: "Development", unit: "development points" },
        data: {
          columns,
          rows: [row({ kind: "value", tag: "ENG", held: 0, value: Math.fround(-12.1) })],
        },
      },
      {
        figure: { title: "Manpower", unit: "thousands of men" },
        data: { columns, rows: [row({ kind: "noRecord", tag: "ENG", held: 0 })] },
      },
    ],
    new Map([["ENG", { name: "England", color: "#c00" }]]),
  );
  expect(csv.trim().split("\n")).toEqual([
    "figure,unit,lineage,country,name,date,save,value",
    // A stored float32 has no noise in the CSV.
    "Development,development points,ENG,ENG,England,1444-01-01,a.eu4,-12.1",
  ]);
});

it("writes a save name that a spreadsheet would run as a formula as text", () => {
  expect(csvLine(["=HYPERLINK(1)", "a,b", 'say "hi"', -5, "1444-11-11"])).toBe(
    `'=HYPERLINK(1),"a,b","say ""hi""",-5,1444-11-11\n`,
  );
  expect(csvLine(["\t=1+1", "\r=1+1", "a\rb"])).toBe(`'\t=1+1,"'\r=1+1","a\rb"\n`);
});
