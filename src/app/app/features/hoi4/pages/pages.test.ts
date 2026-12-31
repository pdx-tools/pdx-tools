import { expect, it } from "vitest";
import type { CountryRow, SaveSummary, WarRow, WarSideRow } from "@/wasm/wasm_hoi4";
import { ALL_LAYERS, openingOf } from "../store/hoi4Store";
import type { Hoi4Carry } from "../store/hoi4Store";
import { asInSave, countryPage, holdersOf, warPage } from "./pages";

const DATE = { year: 1941, month: 3, day: 1 };
const COLOR = { light: "#514e4a", dark: "#6d6a66" };

type Named = Pick<CountryRow, "tag" | "name" | "side">;

const countryRow = (country: Named, row: number): CountryRow => ({
  ...country,
  row,
  color: COLOR,
  isNamedByKey: false,
  flag: null,
  players: [],
  faction: null,
  overlord: null,
  capitulated: null,
  hasLand: true,
  factories: 0,
  divisions: 0,
  lost: 0,
  enemyLost: 0,
});

const sideRow = (id: number, name: string): WarSideRow => ({
  id,
  side: { name, brief: name, color: COLOR, country: null },
  lost: 0,
  taken: null,
  held: null,
  members: [],
});

const warRow = (key: string, row: number, left: WarSideRow, right: WarSideRow): WarRow => ({
  row,
  key,
  start: DATE,
  sunkSince: null,
  sides: [left, right],
  cities: [],
});

const save = (countries: Named[], wars: WarRow[]): SaveSummary => ({
  date: DATE,
  version: "1.20.2",
  campaignId: null,
  mods: [],
  hasMap: true,
  isOwnMap: true,
  host: null,
  ownCountry: 2,
  isAtWar: true,
  countries: countries.map(countryRow),
  wars,
  events: [],
});

const [AXIS, COMINTERN, ALONE] = [0, 1, 2];
const germany = { tag: "GER", name: "German Reich", side: AXIS };
/** A subject of Germany, in no faction */
const slovakia = { tag: "SLO", name: "Slovakia", side: AXIS };
const soviets = { tag: "SOV", name: "Soviet Union", side: COMINTERN };
const finland = { tag: "FIN", name: "Finland", side: ALONE };
const vichy = { tag: "D01", name: "Vichy France", side: ALONE + 1 };

const east = (row: number) =>
  warRow("Axis|Comintern", row, sideRow(AXIS, "Axis"), sideRow(COMINTERN, "Comintern"));
const winter = (row: number) =>
  warRow("Comintern|FIN", row, sideRow(COMINTERN, "Comintern"), sideRow(ALONE, "Finland"));

const summary = save([germany, soviets, finland, slovakia, vichy], [east(0), winter(1)]);

it("keeps a war open over the countries that are in it, and over no other", () => {
  const under = (war: number) =>
    summary.countries
      .filter(({ row }) => holdersOf(summary, countryPage(summary, row), [warPage(summary, war)]))
      .map(({ tag }) => tag);
  expect(under(0)).toEqual(["GER", "SOV", "SLO"]);
  expect(under(1)).toEqual(["SOV", "FIN"]);
  // Another war stands beside the open one.
  expect(holdersOf(summary, warPage(summary, 1), [warPage(summary, 0)])).toBe(0);
});

it("opens the player's country, or what was open in the save before", () => {
  const kept = (war: string | null, { tag, name }: Omit<Named, "side">, next = summary) => {
    const carry: Hoi4Carry = {
      mode: "factions",
      war,
      country: { tag, name },
      layers: ALL_LAYERS,
      insetOpen: true,
      viewport: null,
    };
    return openingOf(next, carry);
  };
  expect(openingOf(summary, null)).toEqual({ war: undefined, country: 2 });
  expect(kept("Axis|Comintern", slovakia)).toEqual({ war: 0, country: 3 });
  // The next save has other rows for the same war and country.
  const later = save([finland, slovakia, soviets, germany], [winter(0), east(1)]);
  expect(kept("Axis|Comintern", slovakia, later)).toEqual({ war: 1, country: 1 });
  // Finland has left the war, so its page stands under the world.
  expect(kept("Axis|Comintern", finland)).toEqual({ war: undefined, country: 2 });
  // A country that changed its name is the same one, but a tag of a civil war can be of another.
  expect(kept("Allies|Axis", { tag: "GER", name: "Germany" })).toEqual({
    war: undefined,
    country: 0,
  });
  expect(kept(null, { tag: "D01", name: "Nationalist Spain" }).country).toBeUndefined();
});

it("copies a script value as the save writes it", () => {
  expect(asInSave({ name: "random", form: "block", values: [516, 2] })).toBe("random={ 516 2 }");
  expect(asInSave({ name: "targets", form: "array", values: [7.5, 3] })).toBe(
    "targets^0=7.5\ntargets^1=3\ntargets^num=2",
  );
});
