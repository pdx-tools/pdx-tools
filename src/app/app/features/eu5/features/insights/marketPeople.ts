import type { MarketPeople } from "@/wasm/wasm_eu5";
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
