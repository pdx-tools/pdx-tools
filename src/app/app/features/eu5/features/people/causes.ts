import type { Tables } from "../../tables";

/** Why the number of people changed, in the order of every panel */
export const CAUSES = [
  "Natural",
  "Migration",
  "Casualties",
  "Levies",
  "Disease",
  "Slavery",
  "Other",
] as const;

/**
 * Last month's change of people by each of `CAUSES`, for each group of locations,
 * such as those of a country. A location without a group is left out.
 */
export function changeBy(
  { locations, populationChange }: Pick<Tables, "locations" | "populationChange">,
  groupOf: (location: number) => number | undefined,
): Map<number, number[]> {
  const { migration, casualties, levies, disease, slavery, other } = populationChange;
  const groups = new Map<number, number[]>();
  for (let row = 0; row < locations.location.length; row++) {
    const group = groupOf(row);
    if (group === undefined) continue;
    let sums = groups.get(group);
    if (!sums) groups.set(group, (sums = CAUSES.map(() => 0)));
    // The table of locations has it by year.
    sums[0] += locations.natural[row] / 12;
    sums[1] += migration[row];
    sums[2] += casualties[row];
    sums[3] += levies[row];
    sums[4] += disease[row];
    sums[5] += slavery[row];
    sums[6] += other[row];
  }
  return groups;
}

/** The least part of some people that is worth a column */
const TELLING = 0.00005;

/** Some people, and what each of `CAUSES` changed of them */
export interface Changed {
  people: number;
  sums: readonly number[];
}

/**
 * The causes that are worth a column over these rows: those that changed a
 * telling part of one of them. Other has the rest of them.
 */
export function foldCauses(rows: readonly Changed[]): {
  causes: number[];
  rows: { sums: number[]; net: number }[];
} {
  const other = CAUSES.length - 1;
  const isTelling = (cause: number, of: readonly Changed[]) =>
    of.some(({ people, sums }) => Math.abs(sums[cause]) >= people * TELLING);
  const telling = CAUSES.map((_, cause) => cause).filter(
    (cause) => cause !== other && isTelling(cause, rows),
  );
  const folded = rows.map(({ people, sums }) => {
    const net = sums.reduce((sum, part) => sum + part, 0);
    const named = telling.reduce((sum, cause) => sum + sums[cause], 0);
    return { people, sums: sums.with(other, net - named), net };
  });
  return { causes: isTelling(other, folded) ? [...telling, other] : telling, rows: folded };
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
