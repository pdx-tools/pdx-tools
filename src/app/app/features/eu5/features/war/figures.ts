import { yearOf } from "@/features/timeline/date";
import type { War, WarCountry, WarSide } from "@/wasm/wasm_eu5";

/** One side of a war, as a reader sees it */
export interface SideView {
  /** "Attackers", or "Own side" for a country in the war */
  name: string;
  side: WarSide;
  /** Above 0 this side is ahead. Null when the save has none. */
  score: number | null;
  /** Men lost, by any cause. Null when the save does not record it. */
  lost: number | null;
  /** What it lost in the largest battle: ships for one at sea, otherwise men */
  inBattle: number | null;
  wonBattle: boolean;
}

const menLost = ({ losses }: WarSide) =>
  losses ? losses.battle + losses.attrition + losses.capture : null;

/** Both sides, that of the country `own` first. Without it, or for a war of others, the attackers. */
export function sidesOf(war: War, own: number | null = null): [SideView, SideView] {
  const { score = null, largestBattle: battle } = war;
  const view = (side: WarSide, name: string, isAttacker: boolean): SideView => ({
    name,
    side,
    score: score === null || isAttacker ? score : -score,
    lost: menLost(side),
    inBattle: battle ? (isAttacker ? battle.attackersLost : battle.defendersLost) : null,
    wonBattle: battle?.attackersWon === isAttacker,
  });
  const has = ({ countries }: WarSide) => countries.some(({ country }) => country === own);
  if (has(war.defender))
    return [view(war.defender, "Own side", false), view(war.attacker, "Enemy side", true)];
  const isOwn = has(war.attacker);
  return [
    view(war.attacker, isOwn ? "Own side" : "Attackers", true),
    view(war.defender, isOwn ? "Enemy side" : "Defenders", false),
  ];
}

/** A war from the side of one country in it */
export interface OwnWar {
  /** Its place in the table of wars */
  row: number;
  war: War;
  own: WarCountry;
  side: SideView;
  enemy: SideView;
}

/** "1576 to 1580", "1576" for a war within one year, or "since 1576" for one that goes on */
export function warYears({ start, end }: Pick<War, "start" | "end">): string {
  const first = yearOf(start);
  if (end === undefined) return `since ${first}`;
  const last = yearOf(end);
  return first === last ? String(first) : `${first} to ${last}`;
}

/** The name under which a country's page keeps the row of the war whose ledger it shows */
export const CHOSEN_WAR = "War";
/** The state of a country's page that shows the ledger of this war */
export const warPage = (row: number) => ({ tab: "diplomacy", [CHOSEN_WAR]: row });

/** A country that lost less than this part of its side's men goes to Other. */
const NAMED = 0.02;
/** An empire can bring dozens of subjects, none of which stands out. */
const MOST_NAMED = 8;

/**
 * The countries that a ledger names. The rest are its Other, which hides neither
 * one country alone, nor the leader or one that `isKept` (the own country, a
 * player's), nor, unless there are too many to name, more men than the least that
 * is named.
 */
export function namedCountries(
  { side, lost }: SideView,
  isKept: (country: number) => boolean,
): WarCountry[] {
  const menOf = ({ men }: WarCountry) => men ?? 0;
  const isKnown = ({ country }: WarCountry) => isKept(country) || country === side.leader;
  const countries = side.countries
    .filter((country) => menOf(country) > 0 || isKnown(country))
    .sort((a, b) => menOf(b) - menOf(a));
  const losers = countries.filter((country) => menOf(country) > 0).length;
  const total = lost ?? 0;
  let left = total;
  let named = 0;
  for (; named < losers; named++) {
    const men = menOf(countries[named]);
    const isLast = named === losers - 1;
    const isSmall = named > 0 && men < NAMED * total && left <= menOf(countries[named - 1]);
    if (!isLast && (isSmall || named >= MOST_NAMED)) break;
    left -= men;
  }
  return countries.filter((country, i) => i < named || isKnown(country));
}
