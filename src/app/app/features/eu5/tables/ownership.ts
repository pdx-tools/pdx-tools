import { DAYS_PER_YEAR, yearOf } from "@/lib/gameDate";
import { NONE } from "./types";
import type { Tables } from "./types";

export interface Transfer {
  /** Country row of the owner now */
  taker: number;
  /** The owner before, also a former country or `UNKNOWN` */
  from: number;
  locations: number;
}

export interface LandMoves {
  /** Locations by country row. Land that had no owner counts as gained. */
  gained: Float64Array;
  lost: Float64Array;
  /**
   * Locations that came from the country's present subjects or its present
   * overlord, less those that went to them. They are no win or loss.
   */
  apart: Float64Array;
  /** Who has what of whom, the most first */
  transfers: Transfer[];
}

/**
 * How many locations each country had on the first day of each year up to `lastYear`, and
 * for the first year on the day `start` of the timeline. Null before it, where the save has
 * no owners, and no counts at all for a save that does not date each change of owner.
 */
export function landByYear(
  { location, day, owner }: Pick<Tables["ownership"], "location" | "day" | "owner">,
  countries: number,
  start: number,
  lastYear: number,
): ((country: number, year: number) => number | null) | null {
  if (day.length === 0 || day.includes(NONE)) return null;
  const firstYear = yearOf(start);
  const years = lastYear - firstYear + 1;
  const counts = new Int32Array(countries * years);
  // At first, each count is the change since the year before.
  const add = (country: number, day: number, by: number) => {
    const year = day <= start ? 0 : Math.ceil(day / DAYS_PER_YEAR) - firstYear;
    if (country < countries && year < years) counts[country * years + year] += by;
  };
  owner.forEach((taker, i) => {
    add(taker, day[i], 1);
    if (location[i] === location[i - 1]) add(owner[i - 1], day[i], -1);
  });
  for (let i = 0; i < counts.length; i++) if (i % years > 0) counts[i] += counts[i - 1];
  return (country, year) =>
    year < firstYear || year > lastYear ? null : counts[country * years + year - firstYear];
}

/** Counts locations by who has them of whom. */
function transferCounter() {
  const transfers = new Map<string, Transfer>();
  return {
    add(taker: number, from: number) {
      const key = `${taker} ${from}`;
      const transfer = transfers.get(key);
      if (transfer) transfer.locations += 1;
      else transfers.set(key, { taker, from, locations: 1 });
    },
    /** The most first */
    all: () => [...transfers.values()].sort((a, b) => b.locations - a.locations),
  };
}

/**
 * Whether land that went from one to the other is a gift or a return, and no win,
 * by the present overlords. The save has none of the past.
 */
export const inOneRealm = (overlord: ArrayLike<number>, a: number, b: number) =>
  overlord[a] === b || overlord[b] === a;

/**
 * Compares the owner of each location on `day`, a `dayNumber` from the start of
 * the timeline on, with the owner now. Land whose
 * last change has no date is left out: it may have changed hands before.
 */
export function landMoves(
  { countries, locations, ownership }: Pick<Tables, "countries" | "locations" | "ownership">,
  day: number,
): LandMoves {
  const { overlord } = countries;
  const before = locations.owner.slice();
  ownership.location.forEach((location, i) => {
    // Land has no owner before its first date.
    if (location !== ownership.location[i - 1]) before[location] = NONE;
    if (ownership.day[i] === NONE || ownership.day[i] <= day) before[location] = ownership.owner[i];
  });

  const size = overlord.length;
  const gained = new Float64Array(size);
  const lost = new Float64Array(size);
  const apart = new Float64Array(size);
  const transfers = transferCounter();
  locations.owner.forEach((taker, location) => {
    const from = before[location];
    if (taker === from) return;
    if (taker !== NONE && from !== NONE) {
      if (inOneRealm(overlord, taker, from)) {
        apart[taker] += 1;
        apart[from] -= 1;
        return;
      }
      transfers.add(taker, from);
    }
    // A typed array ignores a write to a row that is no country.
    gained[taker] += 1;
    lost[from] += 1;
  });
  return { gained, lost, apart, transfers: transfers.all() };
}

/**
 * Who took which land in its last change of owner, if that was after `day`, a
 * `dayNumber`. For a save without the earlier owners: land that went away and
 * came back counts for the one who has it, so these make no gain or loss. Null
 * when the save dates no change.
 */
export function lastTaken(
  {
    countries: { overlord },
    locations: { owner, previousOwner, ownerSince },
  }: Pick<Tables, "countries" | "locations">,
  day: number,
): Transfer[] | null {
  if (ownerSince.every((since) => since === NONE)) return null;
  const transfers = transferCounter();
  owner.forEach((taker, location) => {
    const from = previousOwner[location];
    const since = ownerSince[location];
    if (since === NONE || since <= day || from === NONE) return;
    if (!inOneRealm(overlord, taker, from)) transfers.add(taker, from);
  });
  return transfers.all();
}
