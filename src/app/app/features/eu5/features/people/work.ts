import { NONE, worldScope } from "../../tables";
import type { Scope, Tables } from "../../tables";
import { PEOPLE_FLOOR } from "../../panel/columns";

/** What the people on some land work and make */
export interface Work {
  people: number;
  /** NaN where the save leaves out who works, as is every figure made of it */
  working: number;
  /** Peasants without work, whom new jobs can employ */
  free: number;
  /** The tax base in ducats, after control and at full control */
  tax: number;
  wealth: number;
}

const nothing = (): Work => ({ people: 0, working: 0, free: 0, tax: 0, wealth: 0 });

/** A figure that the save can leave out */
export const known = (value: number) => (Number.isNaN(value) ? null : value);

/** Ducats for each million people, or null without people */
export const perMillion = (ducats: number, people: number) =>
  people > 0 ? (ducats / people) * 1e6 : null;

/** By country row, on the land in the scope */
export function workOf(
  { countries, locations }: Pick<Tables, "countries" | "locations">,
  { mask }: Scope,
): Work[] {
  const all = countries.refs.map(nothing);
  const { owner, people, working, freePeasants: free, tax, possibleTax } = locations;
  for (let row = 0; row < mask.length; row++) {
    if (!mask[row] || owner[row] === NONE) continue;
    const work = all[owner[row]];
    work.people += people[row];
    work.working += working[row];
    work.free += free[row];
    work.tax += tax[row];
    work.wealth += possibleTax[row];
  }
  return all;
}

export interface WorldWork {
  countries: Work[];
  /** The tax base per 1M people */
  average: number;
  /** What one in ten of the large countries has reached: the part of its people employed, and its control */
  high: { employed: number; control: number };
}

export function worldWork(tables: Pick<Tables, "countries" | "locations">): WorldWork {
  const countries = workOf(tables, worldScope(tables.locations));
  const total = (value: (work: Work) => number) => countries.reduce((sum, w) => sum + value(w), 0);
  const high = (share: (work: Work) => number) => {
    const shares = countries
      .filter(({ people }) => people >= PEOPLE_FLOOR)
      .map(share)
      .filter((value) => !Number.isNaN(value))
      .sort((a, b) => b - a);
    return shares[Math.floor(shares.length / 10)] ?? 0;
  };
  return {
    countries,
    average:
      perMillion(
        total((w) => w.tax),
        total((w) => w.people),
      ) ?? 0,
    high: { employed: high((w) => w.working / w.people), control: high((w) => w.tax / w.wealth) },
  };
}

/** A way for a country to a higher tax base, as a place on the chart of its work */
export interface Way {
  share: number;
  perWorker: number;
  /** The tax base per 1M people at its end */
  result: number;
  by: "employed" | "control";
}

/** The ways of a country to what others have reached. There is none to what it has itself. */
export function waysOf({ people, working, tax, wealth }: Work, high: WorldWork["high"]): Way[] {
  if (!(working > 0)) return [];
  const way = (by: Way["by"], share: number, perWorker: number): Way => ({
    by,
    share,
    perWorker: perWorker * 1e6,
    result: share * perWorker * 1e6,
  });
  const share = working / people;
  return [
    ...(high.employed > share ? [way("employed", high.employed, tax / working)] : []),
    ...(high.control * wealth > tax
      ? [way("control", share, (high.control * wealth) / working)]
      : []),
  ];
}
