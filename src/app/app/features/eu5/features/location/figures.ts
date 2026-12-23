import { NONE } from "../../tables";
import type { Tables } from "../../tables";

interface Owner {
  /** Its place, 0 for the first */
  row: number;
  /** Country row, also of a former country, `NONE` or `UNKNOWN` */
  country: number;
  /** The day on which it took the land, null where the save does not date it */
  day: number | null;
}

/**
 * Who owned a location, the present owner first. Where the last change is older
 * than the history, or there is none, as before 1.4, the save has only that change
 * and the owner before it.
 */
export function ownersOf(
  { ownership, locations }: Pick<Tables, "ownership" | "locations">,
  row: number,
  /** The first day of the history */
  start: number,
  /** The history begins with the campaign, and not with an update in the middle of it. */
  isWhole: boolean,
): Owner[] {
  const owners: Owner[] = [];
  const add = (country: number, day: number | null) => {
    if (owners.at(0)?.country !== country) owners.unshift({ row: owners.length, country, day });
  };
  const { location, day, owner } = ownership;
  location.forEach((of, i) => {
    if (of !== row) return;
    // The history lacks when an owner came that has the day of the next one.
    const isNextToo = location[i + 1] === row && day[i + 1] === day[i];
    const isDated = day[i] !== NONE && !isNextToo && (isWhole || day[i] > start);
    add(owner[i], isDated ? day[i] : null);
  });
  // Unowned land has no date.
  const since = locations.ownerSince[row];
  if (owners.length === 1 && since < start) owners.length = 0;
  if (owners.length === 0 && since !== NONE) {
    const previous = locations.previousOwner[row];
    if (previous !== NONE) add(previous, null);
    add(locations.owner[row], since);
  }
  return owners;
}
