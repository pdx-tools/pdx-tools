import type { Lineage, LineageCell, LineageValues } from "@/wasm/wasm_eu4";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import type { ChartedSave } from "@/features/eu4/analysis/campaignSaves";
import { formatIsoDate } from "@/features/timeline/date";
import { valueOf } from "./history";

/** One country over time: a series of the chart and a row of the table. */
export type CampaignRow = {
  key: string;
  /** Null for the world total. */
  lineage: Lineage | null;
  /** The cell in each column, or null where the country has no value. */
  cells: (LineageCell | null)[];
  /** A save says the country was played at some point in the campaign. */
  played: boolean;
};

/** The columns of the chart and the table: the snapshots of the campaign saves, in date order. */
export type CampaignData = {
  columns: AnalysisSave[];
  rows: CampaignRow[];
  /** The tags whose holders cannot be told apart, which have no values. */
  unclear?: string[];
};

export type CountryInfo = { name: string; color: string };

/**
 * Where a save comes from. A local file is not called uploaded: an upload of
 * the same date can hold another save. A save with figures only says why it
 * does not open.
 */
export function sourceText(save: ChartedSave): string {
  if (save.source.kind === "figures")
    return `Figures only: ${save.source.reason === "writtenOver" ? "the game wrote over this save" : "this file isn't open in this tab"}`;
  if (save.source.kind === "local") return "Local file";
  return save.source.userName ? `Upload by ${save.source.userName}` : "Upload";
}

/**
 * The saves of the campaign list that have a snapshot in the reply, by date,
 * with where the reply has it. A snapshot of a replaced file or of a save
 * that the list left out has no dot. The `waiting` save has its column
 * already, at -1 in the reply, where nothing has a value.
 */
export function alignColumns(
  snapshotIds: readonly string[],
  saves: readonly AnalysisSave[],
  waiting: AnalysisSave | null = null,
): { columns: AnalysisSave[]; at: number[] } {
  const index = new Map(snapshotIds.map((id, i) => [id, i]));
  const columns: AnalysisSave[] = [];
  const at: number[] = [];
  for (const save of saves) {
    const i = save === waiting ? -1 : index.get(save.snapshot?.id ?? "");
    if (i === undefined) continue;
    columns.push(save);
    at.push(i);
  }
  return { columns, at };
}

/** The tags that two countries changed to or from on one day. */
export function unclearTags(series: readonly { lineage: Lineage }[]): string[] {
  return series.flatMap((x) => (x.lineage.kind === "ambiguous" ? [x.lineage.tags[0].tag] : []));
}

/** A tag that the chart cannot follow, named for Not shown: "Name (TAG)". */
export function tagNote(names: ReadonlyMap<string, CountryInfo>, tag: string) {
  const name = names.get(tag)?.name;
  return name ? `${name} (${tag})` : tag;
}

/** Each lineage's value at the chart's columns, by row key, as `pick` reads a snapshot's. */
export function byKey<S extends { lineage: Lineage }, T>(
  series: readonly S[],
  snapshotIds: readonly string[],
  columns: readonly AnalysisSave[],
  pick: (lineage: S, snapshot: number) => T | null,
): Map<string, (T | null)[]> {
  const index = new Map(snapshotIds.map((id, i) => [id, i]));
  return new Map(
    series.map((x) => [
      lineageKey(x.lineage),
      columns.map((column) => {
        const i = column.snapshot ? index.get(column.snapshot.id) : undefined;
        return i === undefined ? null : pick(x, i);
      }),
    ]),
  );
}

/** The key of a lineage: its tags, each with the date it took the tag. */
export const lineageKey = (lineage: Pick<Lineage, "tags">) =>
  lineage.tags.map((held) => (held.from ? `${held.tag}@${held.from}` : held.tag)).join(">");

/** One row for each lineage, with its cells in the aligned columns. */
export function lineageRows(
  series: readonly LineageValues[],
  at: readonly number[],
): CampaignRow[] {
  return series
    .map((x) => ({
      key: lineageKey(x.lineage),
      lineage: x.lineage,
      cells: at.map((i) => x.values[i] ?? null),
      played: x.played,
    }))
    .filter((row) => row.cells.some((cell) => cell !== null));
}

/**
 * The index of the lineage tag that a row shows at a column. Without a cell
 * there, the row keeps its tag at the fallback column, else its latest one.
 */
export function heldIndex(row: CampaignRow, column: number, fallback = column): number | null {
  const cell = row.cells[column] ?? row.cells[fallback] ?? row.cells.findLast((x) => x !== null);
  return cell?.held ?? null;
}

/** The tag that a row has at a column, else its latest one. */
export const tagAt = (row: CampaignRow, column: number): string | null =>
  (row.cells[column] ?? row.cells.findLast((x) => x))?.tag ?? null;

/** A country's name, or its tag when the save has no name for it. */
export const nameOf = (names: ReadonlyMap<string, CountryInfo>, tag: string) =>
  names.get(tag)?.name ?? tag;

/**
 * A row's name at a column: by the tag it held there, else its nearest earlier
 * tag, else its next, so every place that names a row agrees.
 */
export function nameNear(
  row: CampaignRow,
  column: number,
  names: ReadonlyMap<string, CountryInfo>,
): string {
  const cell =
    row.cells[column] ??
    row.cells.slice(0, column).findLast((c) => c !== null) ??
    row.cells.slice(column + 1).find((c) => c !== null);
  return nameOf(names, cell?.tag ?? "");
}

/** Each save's value of each row of each figure as CSV, one line per value, with the figure and its unit. */
export function campaignCsv(
  tables: readonly {
    data: CampaignData;
    figure: { title: string; unit: string };
  }[],
  names: ReadonlyMap<string, CountryInfo>,
) {
  const header = ["figure", "unit", "lineage", "country", "name", "date", "save", "value"];
  const lines = tables.flatMap(({ data, figure }) =>
    data.rows.flatMap((row) =>
      data.columns.flatMap((column, i) => {
        const value = valueOf(row.cells[i]);
        if (value === null) return [];
        const tag = row.cells[i]?.tag ?? "";
        return [
          [
            figure.title,
            figure.unit,
            row.key,
            tag,
            tag ? (names.get(tag)?.name ?? tag) : "All countries",
            formatIsoDate(column.date),
            column.save.name,
            // Values are single precision in the save.
            Number(value.toPrecision(7)),
          ],
        ];
      }),
    ),
  );
  return [header, ...lines].map(csvLine).join("");
}

/** One line of CSV, quoting the values that need it. */
export function csvLine(values: readonly (string | number)[]) {
  const cell = (value: string | number) => {
    // A save name such as =HYPERLINK(...) would run as a spreadsheet formula.
    const text =
      typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return `${values.map(cell).join(",")}\n`;
}
