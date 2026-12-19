import type { HeldProvince, LineageProvinces, LineageValues, ProvincePlace } from "@/wasm/wasm_eu4";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { formatIsoDate } from "@/features/timeline/date";
import type { DateComponents } from "@/features/timeline/date";
import { alignColumns, csvLine, lineageKey, lineageRows } from "./model";

/** Saves further apart than this read as a span, as the change of owner fell somewhere between them. */
export const ACQUIRED_SPAN_DAYS = 400;

/**
 * The chart's columns and rows, and each lineage's provinces by its key, read
 * from one reply: a column of the table is the same save as in the chart.
 */
export function provincesData(
  answers: { series: readonly LineageValues[]; runs: readonly LineageProvinces[] },
  snapshotIds: readonly string[],
  saves: readonly AnalysisSave[],
  waiting: AnalysisSave | null,
) {
  const { columns, at } = alignColumns(snapshotIds, saves, waiting);
  return {
    columns,
    rows: lineageRows(answers.series, at),
    provinces: new Map(answers.runs.map((x) => [lineageKey(x.lineage), x.provinces])),
    /** The reply's snapshot of each column, or -1 for the save that waits for its figures. */
    at,
  };
}

/** The first save in a zoom of `view` days, where the table's holds start; 0 unzoomed. */
export const firstSaveIn = (days: readonly number[], view: readonly [number, number] | null) =>
  view
    ? Math.max(
        0,
        days.findIndex((day) => day >= view[0]),
      )
    : 0;

/** A province that the followed country holds at the selected save. */
export type ProvinceRow = {
  id: number;
  development: number;
  /** The development when the hold in view began. */
  base: number;
  /** Since the hold in view began: counted only while held. */
  change: number;
  /** The column where the hold in view began. */
  since: number;
  /**
   * Who held it in the column before `since`, none when unowned, and the
   * tag that acquired it; null for a hold from the first column in view.
   */
  acquired: { from: string | null; by: string } | null;
};

/**
 * The provinces held at the selected column. `at` is the reply's snapshot
 * of each column, and `from` the first column in view, where every hold
 * that reaches it starts.
 */
export function provinceRows(
  provinces: readonly HeldProvince[],
  at: readonly number[],
  selected: number,
  from: number,
): ProvinceRow[] {
  return provinces.flatMap(({ id, runs }) => {
    const runAt = (column: number) => runs.findLast((run) => run.from <= at[column]);
    const now = runAt(selected);
    if (!now?.held || now.development === undefined) return [];
    let since = selected;
    while (since > from && runAt(since - 1)?.held) since--;
    const start = runAt(since) ?? now;
    const base = start.development ?? now.development;
    return [
      {
        id,
        development: now.development,
        base,
        change: now.development - base,
        since,
        acquired:
          since > from ? { from: runAt(since - 1)?.owner ?? null, by: start.owner ?? "" } : null,
      },
    ];
  });
}

/** The table's foot: held at the start of the view and acquired since, as they were then, and the change since. */
export function provinceTotals(rows: readonly ProvinceRow[]) {
  const totals = { count: rows.length, atStart: 0, acquired: 0, development: 0, change: 0 };
  for (const row of rows) {
    if (row.acquired) totals.acquired += row.base;
    else totals.atStart += row.base;
    totals.development += row.development;
    totals.change += row.change;
  }
  return totals;
}

/** The development of a province in each group of a distribution. */
export const DEVELOPMENT_GROUPS = [
  "0–4",
  "5–9",
  "10–14",
  "15–19",
  "20–24",
  "25–29",
  "30–34",
  "35–39",
  "40+",
] as const;

/** How many of the provinces held at each column are in each development group; none at the column of -1. */
export function developmentDistributions(
  provinces: readonly HeldProvince[],
  at: readonly number[],
): number[][] {
  const columns = at.map(() => DEVELOPMENT_GROUPS.map(() => 0));
  for (const { runs } of provinces) {
    // Columns and runs are both in order of their snapshots, so one walk covers them.
    let current = -1;
    at.forEach((snapshot, column) => {
      if (snapshot < 0) return;
      while (runs[current + 1]?.from <= snapshot) current++;
      const run = runs[current];
      if (run?.held && run.development !== undefined)
        columns[column][Math.min(Math.floor(run.development / 5), DEVELOPMENT_GROUPS.length - 1)]++;
    });
  }
  return columns;
}

export type SortKey = "name" | "area" | "acquired" | "development" | "change";
export type ProvinceSort = { key: SortKey; descending: boolean };

/** Held of all the land provinces in an area or region, at the selected save. */
export type Share = { held: number; of: number };

export type TableItem =
  | {
      kind: "region" | "area";
      key: string;
      name: string;
      share: Share;
      development: number;
      change: number;
      /** For an area, its region's name. */
      region: string | null;
    }
  | { kind: "province"; row: ProvinceRow; place: ProvincePlace | undefined; area: Share | null };

/**
 * The rows of the table in order. The area sort groups them by region and
 * then area, each group under a row with its totals, as one flat list.
 */
export function tableItems(
  rows: readonly ProvinceRow[],
  places: ReadonlyMap<number, ProvincePlace>,
  sort: ProvinceSort,
): TableItem[] {
  const nameOf = (row: ProvinceRow) => places.get(row.id)?.name ?? String(row.id);
  const held = new Map<string, number>();
  for (const row of rows) {
    for (const group of [places.get(row.id)?.area, places.get(row.id)?.region]) {
      if (group) held.set(group.key, (held.get(group.key) ?? 0) + 1);
    }
  }
  const shareOf = (group: { key: string; provinces: number }) => ({
    held: held.get(group.key) ?? 0,
    of: group.provinces,
  });
  const direction = sort.descending ? -1 : 1;
  const byDevelopment = (a: ProvinceRow, b: ProvinceRow) =>
    b.development - a.development || nameOf(a).localeCompare(nameOf(b));
  const province = (row: ProvinceRow): TableItem => {
    const area = places.get(row.id)?.area;
    return { kind: "province", row, place: places.get(row.id), area: area ? shareOf(area) : null };
  };

  if (sort.key !== "area") {
    const value = (row: ProvinceRow) =>
      sort.key === "acquired"
        ? row.acquired
          ? row.since
          : -1
        : sort.key === "development"
          ? row.development
          : row.change;
    return [...rows]
      .sort((a, b) =>
        sort.key === "name"
          ? nameOf(a).localeCompare(nameOf(b)) * direction
          : (value(a) - value(b)) * direction || byDevelopment(a, b),
      )
      .map(province);
  }

  type Group = { key: string; name: string; share: Share | null; rows: ProvinceRow[] };
  const groupBy = (list: readonly ProvinceRow[], pick: (row: ProvinceRow) => Group) => {
    const groups = new Map<string, Group>();
    for (const row of list) {
      const group = pick(row);
      const found = groups.get(group.key) ?? { ...group, rows: [] };
      found.rows.push(row);
      groups.set(group.key, found);
    }
    const total = (group: Group) => group.rows.reduce((sum, row) => sum + row.development, 0);
    return [...groups.values()].sort(
      (a, b) => (total(a) - total(b)) * direction || a.name.localeCompare(b.name),
    );
  };
  const groupOf = (group: ProvincePlace["area"]): Group =>
    group
      ? { key: group.key, name: group.name, share: shareOf(group), rows: [] }
      : { key: "", name: "", share: null, rows: [] };
  const header = (group: Group, region: Group | null): TableItem => ({
    kind: region ? "area" : "region",
    key: region ? `area ${region.key} ${group.key}` : `region ${group.key}`,
    name: group.name,
    share: group.share ?? { held: group.rows.length, of: group.rows.length },
    development: group.rows.reduce((sum, row) => sum + row.development, 0),
    change: group.rows.reduce((sum, row) => sum + row.change, 0),
    region: region?.name ?? null,
  });
  return groupBy(rows, (row) => groupOf(places.get(row.id)?.region)).flatMap((region) => [
    header(region, null),
    ...groupBy(region.rows, (row) => groupOf(places.get(row.id)?.area)).flatMap((area) => [
      header(area, region),
      ...[...area.rows].sort(byDevelopment).map(province),
    ]),
  ]);
}

/** The table as it is sorted, one line for each province. */
export function provincesCsv({
  items,
  dates,
  selected,
  from,
  countryName,
}: {
  items: readonly TableItem[];
  /** The date of each column. */
  dates: readonly DateComponents[];
  selected: number;
  from: number;
  countryName: (tag: string) => string;
}) {
  const header = [
    "province id",
    "province",
    "area",
    "area held",
    "region",
    "acquired",
    "acquired from",
    `development ${formatIsoDate(dates[selected])}`,
    `change since ${formatIsoDate(dates[from])}`,
  ];
  const lines = items.flatMap((item) => {
    if (item.kind !== "province") return [];
    const { row, place, area } = item;
    const owner = row.acquired?.from;
    return [
      [
        row.id,
        place?.name ?? "",
        place?.area?.name ?? "",
        area ? `${area.held} of ${area.of}` : "",
        place?.region?.name ?? "",
        row.acquired ? formatIsoDate(dates[row.since]) : "",
        row.acquired ? (owner ? countryName(owner) : "unowned") : "",
        row.development,
        row.change,
      ],
    ];
  });
  return [header, ...lines].map(csvLine).join("");
}
