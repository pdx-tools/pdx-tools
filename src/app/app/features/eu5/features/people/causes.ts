import type { Tables } from "../../tables";

/** Why the number of people changed, in the order of every panel */
export const CAUSES = ["Natural", "Migration", "Military", "Disease", "Slavery", "Other"] as const;

const MILITARY = CAUSES.indexOf("Military");

/** The "?" of a table or grid that shows these causes */
export const helpOf = (causes: readonly number[]) =>
  causes.includes(MILITARY) ? "Military: men who came home less those who went to war." : undefined;

/**
 * Last month's change of people by each of `CAUSES`, for each group of locations,
 * such as those of a country. A location without a group is left out.
 */
export function changeBy(
  { locations, populationChange }: Pick<Tables, "locations" | "populationChange">,
  groupOf: (location: number) => number | undefined,
): Map<number, number[]> {
  const { migration, military, disease, slavery, other } = populationChange;
  const groups = new Map<number, number[]>();
  for (let row = 0; row < locations.location.length; row++) {
    const group = groupOf(row);
    if (group === undefined) continue;
    let sums = groups.get(group);
    if (!sums) groups.set(group, (sums = CAUSES.map(() => 0)));
    // The table of locations has it by year.
    sums[0] += locations.natural[row] / 12;
    sums[1] += migration[row];
    sums[2] += military[row];
    sums[3] += disease[row];
    sums[4] += slavery[row];
    sums[5] += other[row];
  }
  return groups;
}

/** Of each 1,000 people. A cause that nowhere moved as many shows no pattern. */
const TELLING = 0.5;

/** What the causes come to for some people */
export interface Rates {
  /** By each of `CAUSES` */
  rates: number[];
  net: number;
}

/**
 * The causes that are worth a column over these rows of rates, one for each of
 * `CAUSES`. Other has the rest of them, and goes too where it rounds to nothing.
 */
export function foldCauses(rows: readonly (readonly number[])[]): {
  causes: number[];
  rows: Rates[];
} {
  const other = CAUSES.length - 1;
  const most = (rates: readonly number[]) => Math.max(...rates.map(Math.abs));
  const telling = CAUSES.map((_, cause) => cause).filter(
    (cause) => cause !== other && most(rows.map((rates) => rates[cause])) >= TELLING,
  );
  const folded = rows.map((rates): Rates => {
    const net = rates.reduce((sum, rate) => sum + rate, 0);
    const named = telling.reduce((sum, cause) => sum + rates[cause], 0);
    return { rates: rates.with(other, net - named), net };
  });
  const hasOther = most(folded.map(({ rates }) => rates[other])) >= 0.05;
  return { causes: hasOther ? [...telling, other] : telling, rows: folded };
}

export interface CauseRow {
  /** Its place in `CAUSES` */
  row: number;
  people: number;
}

/** The causes that moved anybody, over all groups */
export function causeRows(groups: ReadonlyMap<number, number[]>): CauseRow[] {
  return CAUSES.flatMap((_, row) => {
    let people = 0;
    for (const sums of groups.values()) people += sums[row];
    return Math.abs(people) < 0.5 ? [] : { row, people };
  });
}
