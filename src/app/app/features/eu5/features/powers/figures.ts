import type { War } from "@/wasm/wasm_eu5";
import { ESTATES, isWhole } from "../../tables";
import type { CountryLand, Scope, Tables } from "../../tables";
import { sidesOf } from "../war";
import type { OwnWar } from "../war";

/** A great power is one of the first this many by great power points. */
export const GREAT_POWERS = 10;

/** A country with land in the scope */
export interface Power {
  /** Its country row */
  row: number;
  name: string;
  /** The person who plays it, or "" */
  player: string;
  /** Its place in the world by great power points; null for a country that has none */
  rank: number | null;
  isGreatPower: boolean;
  /** Of the whole country. Null without a rank, and where the save has only the ranks */
  points: number | null;
  /** Ducats of last month, of the whole country */
  nationalIncome: number;
  /** The same; null for a country that is in the scope only in part, whose people there it does not fit */
  income: number | null;
  /** Ducats of last month for each million people */
  perMillion: number | null;
  people: number;
  effective: number;
  locations: number;
}

/** The countries of the scope by rank, then those without points by effective development */
export function powersOf(
  countries: Tables["countries"],
  land: CountryLand,
  scope: Pick<Scope, "kind" | "countries">,
): Power[] {
  const isAll = isWhole(scope);
  return countries.refs
    .flatMap((ref, row): Power | [] => {
      if (land.locations[row] === 0) return [];
      const rank = countries.greatPowerRank[row] || null;
      const people = land.people[row];
      const nationalIncome = countries.income[row];
      const income = isAll(row) ? nationalIncome : null;
      return {
        row,
        name: ref.country.name,
        player: countries.player[row],
        rank,
        isGreatPower: rank !== null && rank <= GREAT_POWERS,
        points:
          rank !== null && countries.greatPowerPointsRecorded
            ? countries.greatPowerPoints[row]
            : null,
        nationalIncome,
        income,
        perMillion: income === null || people === 0 ? null : (income / people) * 1e6,
        people,
        effective: land.effective[row],
        locations: land.locations[row],
      };
    })
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || b.effective - a.effective);
}

/** So many are in color. In the world, so many of the largest have a line too. */
export const COLORED = 10;
/** The world's lines, unless more than these are great powers or among the largest now */
const LINES = 15;

/** A country's figure in a year, or null for none */
export type ValueOf = (row: number, year: number) => number | null;

interface Cast {
  /** In color */
  front: readonly Power[];
  /** In gray */
  back: readonly Power[];
}

/**
 * Who has a line in the world's chart, of `rows` in the order of their rank: the great
 * powers, or in a multiplayer save the first players; then who else is large by the
 * measure now, and who was among the largest for most of the years.
 */
export function worldCast(
  rows: readonly Power[],
  own: number | null,
  groupSave: boolean,
  years: readonly number[],
  valueOf: ValueOf,
): Cast {
  const largestIn = (year: number) =>
    rows
      .map((power) => ({ power, value: valueOf(power.row, year) ?? 0 }))
      .filter(({ value }) => value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, COLORED)
      .map(({ power }) => power);
  const front = groupSave
    ? rows.filter(({ player }) => player !== "").slice(0, COLORED)
    : rows.filter(({ row, isGreatPower }) => isGreatPower || row === own);
  const now = largestIn(years[years.length - 1]);
  const back = rows.filter((r) => !front.includes(r) && (r.isGreatPower || now.includes(r)));
  const times = new Map<Power, number>();
  for (const year of years)
    for (const power of largestIn(year)) times.set(power, (times.get(power) ?? 0) + 1);
  const others = [...times]
    .filter(([power]) => !front.includes(power) && !back.includes(power))
    .sort((a, b) => b[1] - a[1])
    .map(([power]) => power);
  return {
    front,
    back: [...back, ...others.slice(0, Math.max(0, LINES - front.length - back.length))],
  };
}

/** What a country lives on, in ducats of last month */
export interface CountryIncome {
  row: number;
  income: number;
  /** By each of the sources */
  parts: number[];
}

export interface IncomeSources {
  /** The names of the sources. Without trade where the save does not record it: Other then has it. */
  sources: string[];
  /** Those who live most on the first source first */
  rows: CountryIncome[];
}

export const TRADE = "Trade";

/** Without rows for a save without the taxes of each estate */
export function incomeSources(
  { income, tradeBalance, tradeRecorded, estateTax }: Tables["countries"],
  rows: readonly number[],
): IncomeSources {
  const taxed = ["Nobles", "Burghers", "Commoners", "Clergy, Dhimmi"];
  const sources = [...(tradeRecorded ? [TRADE] : []), ...taxed, "Other"];
  if (estateTax.length === 0) return { sources, rows: [] };
  const share = ({ income, parts }: CountryIncome, part: number) => parts[part] / income;
  return {
    sources,
    rows: rows
      .filter((row) => income[row] > 0)
      .map((row): CountryIncome => {
        const tax = (estate: (typeof ESTATES)[number]) =>
          estateTax[row * ESTATES.length + ESTATES.indexOf(estate)];
        const named = [
          // A loss from trade is an expense, and no part of the income.
          ...(tradeRecorded ? [Math.max(0, tradeBalance[row])] : []),
          tax("Nobles"),
          tax("Burghers"),
          tax("Commoners"),
          tax("Clergy") + tax("Dhimmi"),
        ];
        const rest = income[row] - named.reduce((sum, part) => sum + part, 0);
        return { row, income: income[row], parts: [...named, rest] };
      })
      .sort((a, b) => share(b, 0) - share(a, 0) || share(b, 1) - share(a, 1)),
  };
}

export interface PlayerWars {
  /** Wars that go on, with players on both sides who have not left */
  between: War[];
  /** The players in all other wars, war by war */
  others: OwnWar[];
}

/** The wars of the players, those that cost the most men first */
export function playerWars(wars: readonly War[], isPlayer: (row: number) => boolean): PlayerWars {
  const cost = (war: War) => sidesOf(war).reduce((sum, { lost }) => sum + (lost ?? 0), 0);
  const between: War[] = [];
  const others: OwnWar[] = [];
  for (const war of wars.toSorted((a, b) => cost(b) - cost(a))) {
    const played = [war.attacker, war.defender].map(({ countries }) =>
      countries.filter(({ country }) => isPlayer(country)),
    );
    if (war.end === undefined && played.every((side) => side.some(({ left }) => !left))) {
      between.push(war);
      continue;
    }
    for (const own of played.flat()) {
      const [side, enemy] = sidesOf(war, own.country);
      others.push({ row: wars.indexOf(war), war, own, side, enemy });
    }
  }
  return { between, others };
}

/**
 * The ranks worth following across saves: of the great powers of the first and
 * the last date, and of the own country. Best today first.
 */
export function lastingPowers<L extends { id: number; values: readonly (number | null)[] }>(
  lines: readonly L[],
  own: number | null,
): L[] {
  const today = ({ values }: L) => values.at(-1) ?? Infinity;
  return lines
    .filter(
      ({ id, values }) =>
        id === own ||
        [values[0], values.at(-1)].some((rank) => rank != null && rank <= GREAT_POWERS),
    )
    .sort((a, b) => (today(a) < today(b) ? -1 : 1));
}
