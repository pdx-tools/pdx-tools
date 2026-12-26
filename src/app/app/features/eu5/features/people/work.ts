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
  /** What the free peasants would add to `tax` with the work of their own location */
  gain: number;
}

const nothing = (): Work => ({ people: 0, working: 0, free: 0, tax: 0, wealth: 0, gain: 0 });

/** A figure that the save can leave out */
export const known = (value: number) => (Number.isNaN(value) ? null : value);

/** Ducats for each million people, or null without people */
export const perMillion = (ducats: number, people: number) =>
  people > 0 ? (ducats / people) * 1e6 : null;

/** So few workers do not show what work makes in a location. */
export const FEW_WORKERS = 1000;

/** By country row, on the land in the scope */
export function workOf(
  { countries, locations }: Pick<Tables, "countries" | "locations">,
  { mask }: Scope,
): Work[] {
  const all = countries.refs.map(nothing);
  const { owner, people, working, freePeasants: free, tax, possibleTax } = locations;
  const land = Array.from(mask.keys()).filter((row) => mask[row] && owner[row] !== NONE);
  for (const row of land) {
    const work = all[owner[row]];
    work.people += people[row];
    work.working += working[row];
    work.free += free[row];
    work.tax += tax[row];
    work.wealth += possibleTax[row];
  }
  for (const row of land) {
    const work = all[owner[row]];
    const [made, by] =
      working[row] < FEW_WORKERS ? [work.tax, work.working] : [tax[row], working[row]];
    if (by > 0) work.gain += (free[row] * made) / by;
  }
  return all;
}

export interface WorldWork {
  countries: Work[];
  /** The tax base per 1M people */
  average: number;
  /** The control that one in ten of the large countries has reached */
  highControl: number;
}

export function worldWork(tables: Pick<Tables, "countries" | "locations">): WorldWork {
  const countries = workOf(tables, worldScope(tables.locations));
  const total = (value: (work: Work) => number) => countries.reduce((sum, w) => sum + value(w), 0);
  const controls = countries
    .filter(({ people, wealth }) => people >= PEOPLE_FLOOR && wealth > 0)
    .map(({ tax, wealth }) => tax / wealth)
    .sort((a, b) => b - a);
  return {
    countries,
    average:
      perMillion(
        total((w) => w.tax),
        total((w) => w.people),
      ) ?? 0,
    highControl: controls[Math.floor(controls.length / 10)] ?? 1,
  };
}

/** A way for a country to a higher tax base, as a place on the chart of its work */
export interface Way {
  share: number;
  perWorker: number;
  /** The tax base per 1M people at its end */
  result: number;
  by: "peasants" | "control";
}

export function waysOf(work: Work, highControl: number): Way[] {
  const { people, working, free, tax, wealth, gain } = work;
  if (!(working > 0)) return [];
  const way = (by: Way["by"], ducats: number, workers: number): Way => ({
    by,
    share: workers / people,
    perWorker: (ducats / workers) * 1e6,
    result: (ducats / people) * 1e6,
  });
  return [
    ...(gain > 0 ? [way("peasants", tax + gain, working + free)] : []),
    ...(wealth * highControl > tax ? [way("control", wealth * highControl, working)] : []),
  ];
}
