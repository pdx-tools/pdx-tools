import { NONE, worldScope } from "../../tables";
import type { Scope, Tables } from "../../tables";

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
}

export function worldWork(tables: Pick<Tables, "countries" | "locations">): WorldWork {
  const countries = workOf(tables, worldScope(tables.locations));
  const total = (value: (work: Work) => number) => countries.reduce((sum, w) => sum + value(w), 0);
  return {
    countries,
    average:
      perMillion(
        total((w) => w.tax),
        total((w) => w.people),
      ) ?? 0,
  };
}
