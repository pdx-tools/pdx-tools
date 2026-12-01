import type { MarketPeople, MarketPeopleRow } from "@/wasm/wasm_eu5";
import { POP_TYPE_LABELS } from "./populationConstants";

export type PopTypeLabel = (typeof POP_TYPE_LABELS)[number];

/** The place of a pop type in the save's type counts */
export type PopTypeIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const POP_TYPE_INDEXES = POP_TYPE_LABELS.map((_, i) => i as PopTypeIndex);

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
  shares: number[];
}

export function columnMedians(rows: readonly MarketPeopleRow[]): MarketColumnMedians {
  return {
    people: median(rows.map((r) => r.people.total)),
    marketValue: median(rows.map((r) => r.marketValue)),
    valuePerMillion: median(rows.map((r) => r.valuePerMillion)),
    shares: POP_TYPE_INDEXES.map((i) => median(rows.map((r) => typeShare(r.people, i)))),
  };
}

/** Orders markets by owner tag, so each owner's markets sit together. No owner goes last. */
export function compareOwners(a: MarketPeopleRow, b: MarketPeopleRow): number {
  const ta = a.owner?.tag;
  const tb = b.owner?.tag;
  if (ta === tb) return 0;
  if (ta === undefined) return 1;
  if (tb === undefined) return -1;
  return ta.localeCompare(tb);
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
