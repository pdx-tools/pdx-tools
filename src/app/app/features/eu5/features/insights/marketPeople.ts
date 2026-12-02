import type { MarketPeople, MarketPeopleRow, Rank } from "@/wasm/wasm_eu5";
import { formatCount, formatRank } from "../../numberFormatting";
import { POP_TYPE_LABELS } from "./populationConstants";
import { roundEnd } from "./countryScatter";

export type PopTypeLabel = (typeof POP_TYPE_LABELS)[number];

/** The places of the pop types in the save's type counts, in the game's order */
export const POP_TYPE_INDEXES = [0, 1, 2, 3, 4, 5, 6, 7] as const;

/** The place of a pop type in the save's type counts */
export type PopTypeIndex = (typeof POP_TYPE_INDEXES)[number];

/** A value for each pop type, in the game's order */
export type ByPopType<T> = readonly [T, T, T, T, T, T, T, T];

/** A value for each pop type, from a function of its index */
export function byPopType<T>(value: (type: PopTypeIndex) => T): ByPopType<T> {
  return [value(0), value(1), value(2), value(3), value(4), value(5), value(6), value(7)];
}

/** A pop type's share of a market's people */
export function typeShare(people: MarketPeople, type: PopTypeIndex): number {
  return people.total > 0 ? people.byType[type] / people.total : 0;
}

/** The unowned people of a market are noted from this share of its people */
const UNOWNED_NOTE_SHARE = 0.01;

/** The share of a market's people in unowned land, when it is large enough to note */
export function notedUnownedShare(people: MarketPeople): number | null {
  const share = people.total > 0 ? people.unowned / people.total : 0;
  return share >= UNOWNED_NOTE_SHARE ? share : null;
}

/** The middle value, or the mean of the two middle values. None without values. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Each column's median over the markets */
export interface MarketColumnMedians {
  people: number;
  marketValue: number;
  valuePerMillion: number;
  /** By pop type, in the game's order */
  shares: ByPopType<number>;
}

export function columnMedians(rows: readonly MarketPeopleRow[]): MarketColumnMedians {
  return {
    people: median(rows.map((r) => r.people.total)),
    marketValue: median(rows.map((r) => r.marketValue)),
    valuePerMillion: median(rows.map((r) => r.valuePerMillion)),
    shares: byPopType((i) => median(rows.map((r) => typeShare(r.people, i)))),
  };
}

/** The most markets that read side by side in the panel */
export const SIDE_BY_SIDE_MAX = 5;

/**
 * How the People view shows the scope: every market with no selection, a few
 * selected markets side by side, or more as a selection of the list.
 */
export type SelectionMode =
  | { kind: "world"; rows: MarketPeopleRow[] }
  | { kind: "few"; rows: MarketPeopleRow[] }
  | { kind: "many"; rows: MarketPeopleRow[] };

export function selectionMode(
  rows: readonly MarketPeopleRow[],
  scopeIsEmpty: boolean,
): SelectionMode {
  if (scopeIsEmpty) return { kind: "world", rows: [...rows] };
  const selected = rows.filter((r) => r.inScope);
  return selected.length <= SIDE_BY_SIDE_MAX
    ? { kind: "few", rows: selected }
    : { kind: "many", rows: selected };
}

/** A rank among all markets, such as "#3 of 148" or "=#1 of 148" for a tie */
export function rankAmong(rank: Rank, marketCount: number): string {
  return `${formatRank(rank.rank, rank.tied)} of ${formatCount(marketCount)}`;
}

/** A market's name without the word every market name ends in */
export function shortMarketName(name: string): string {
  return name.replace(/ Market$/, "");
}

/** A market's figure in a row of the side-by-side table, with its rank among all markets */
export interface CompareCell {
  market: number;
  value: number;
  rank: Rank;
}

/** A row of the side-by-side table: one cell per selected market, and the median of all */
export interface CompareRow {
  label: "People" | "Value" | "Per 1M" | PopTypeLabel;
  form: "count" | "metric" | "perMillion" | "share";
  cells: CompareCell[];
  median: number;
}

/**
 * The rows of the side-by-side table: people, value, value per 1M, then each pop
 * type's share. A type that none of the markets and not the median have has no row.
 */
export function compareRows(
  rows: readonly MarketPeopleRow[],
  medians: MarketColumnMedians,
): CompareRow[] {
  const cells = (value: (r: MarketPeopleRow) => number, rank: (r: MarketPeopleRow) => Rank) =>
    rows.map((r): CompareCell => ({ market: r.market.market.key, value: value(r), rank: rank(r) }));
  const types = POP_TYPE_INDEXES.map((i): CompareRow => ({
    label: POP_TYPE_LABELS[i],
    form: "share",
    cells: cells(
      (r) => typeShare(r.people, i),
      (r) => r.ranks.typeShares[i]!,
    ),
    median: medians.shares[i],
  })).filter((row) => row.median > 0 || row.cells.some((c) => c.value > 0));
  return [
    {
      label: "People",
      form: "count",
      cells: cells(
        (r) => r.people.total,
        (r) => r.ranks.people,
      ),
      median: medians.people,
    },
    {
      label: "Value",
      form: "metric",
      cells: cells(
        (r) => r.marketValue,
        (r) => r.ranks.marketValue,
      ),
      median: medians.marketValue,
    },
    {
      label: "Per 1M",
      form: "perMillion",
      cells: cells(
        (r) => r.valuePerMillion,
        (r) => r.ranks.valuePerMillion,
      ),
      median: medians.valuePerMillion,
    },
    ...types,
  ];
}

/** Markets of this many people or more set the end of a pop type's strip */
const STRIP_END_PEOPLE = 100_000;

/** The scale of one pop type's strip: 0 to `end`, and whether a market is past it */
export interface StripScale {
  end: number;
  past: boolean;
}

/**
 * Each pop type has its own strip, from 0 to the round end over the largest
 * share among markets of 100,000 people or more. A tiny market can sit past it.
 */
export function stripScale(rows: readonly MarketPeopleRow[], type: PopTypeIndex): StripScale {
  const shares = rows.map((r) => ({ people: r.people.total, share: typeShare(r.people, type) }));
  const largest = (list: typeof shares) => Math.max(0, ...list.map((s) => s.share));
  // With none in the large markets, the small ones set the end.
  const top = largest(shares.filter((s) => s.people >= STRIP_END_PEOPLE)) || largest(shares);
  const end = top > 0 ? Math.min(1, roundEnd(top)) : 1;
  return { end, past: shares.some((s) => s.share > end) };
}

/** A strip counts its markets with none of a type when this share of markets or more have none */
const ZERO_COUNT_SHARE = 0.05;

/** The markets with none of a type, when there are enough to count in place of dots */
export function zeroCount(rows: readonly MarketPeopleRow[], type: PopTypeIndex): number | null {
  const none = rows.filter((r) => r.people.byType[type] === 0).length;
  return rows.length > 0 && none / rows.length >= ZERO_COUNT_SHARE ? none : null;
}

const nameCollator = new Intl.Collator(undefined, { sensitivity: "base" });

/** Orders names as a reader would, so Ā, Đ and Ō sort with A, D and O */
export function compareNames(a: string, b: string): number {
  return nameCollator.compare(a, b);
}

/** A stable place from 0 to 1 for a market on a pop type's strip, so dots do not move */
export function stripSpread(marketKey: number, type: PopTypeIndex): number {
  let hash = (Math.imul(marketKey + 1, 0x9e3779b1) ^ Math.imul(type + 1, 0x85ebca6b)) >>> 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d) >>> 0;
  return ((hash ^ (hash >>> 15)) >>> 0) / 0x1_0000_0000;
}

/**
 * Offsets from the midline for dots closer than `gap`. Each dot takes the
 * nearest free slot, `step` apart, above and below in turn, so a dense run
 * stays even about the midline. No offset goes past `limit`, so dots stay in
 * the band: a run too tall for it packs closer, and each dot keeps its slot.
 */
export function stackOffsets(xs: readonly number[], gap: number, step: number, limit: number) {
  const order = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x || a.i - b.i);
  const offsets = xs.map(() => 0);
  let start = 0;
  for (let k = 1; k <= order.length; k++) {
    if (k < order.length && order[k]!.x - order[k - 1]!.x < gap) continue;
    const run = order.slice(start, k);
    const slots = freeSlots(
      run.map((d) => d.x),
      gap,
    );
    const reach = Math.max(...slots.map(Math.abs));
    const fit = reach > 0 ? Math.min(step, limit / reach) : step;
    run.forEach(({ i }, n) => {
      offsets[i] = slots[n]! * fit;
    });
    start = k;
  }
  return offsets;
}

/** For dots in order of `xs`, the nearest slot from the midline that no dot within `gap` holds */
function freeSlots(xs: readonly number[], gap: number): number[] {
  const slots: number[] = [];
  // The side a dot tries first, which turns after each dot off the midline.
  let side = -1;
  xs.forEach((x, n) => {
    const taken = new Set<number>();
    for (let m = n - 1; m >= 0 && x - xs[m]! < gap; m--) taken.add(slots[m]!);
    let slot = 0;
    for (let level = 1; taken.has(slot); level++) {
      slot = taken.has(side * level) ? -side * level : side * level;
    }
    if (slot !== 0) side = -Math.sign(slot);
    slots.push(slot);
  });
  return slots;
}

/** The shares that a hovered market shows on the strips: each pop type it has people of */
export function hoverShares(people: MarketPeople): { type: PopTypeIndex; share: number }[] {
  return POP_TYPE_INDEXES.filter((type) => people.byType[type] > 0).map((type) => ({
    type,
    share: typeShare(people, type),
  }));
}
