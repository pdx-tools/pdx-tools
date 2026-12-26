import { useMemo } from "react";
import { yearOf } from "@/features/timeline/date";
import { formatInt } from "@/lib/format";
import type { CountryDetail, ExpenseKind, Person } from "@/wasm/wasm_eu5";
import {
  Change,
  ChartAndTable,
  CountryName,
  Facts,
  figure,
  Ledger,
  LocationName,
  Section,
  Standing,
  sumRows,
  useSet,
  Waiting,
} from "../../panel";
import type { Fact, Form, LedgerSide, StandingRow } from "../../panel";
import { useEu5MapMode } from "../../store";
import { ESTATES, NONE, rankOf, sumBy, useTables } from "../../tables";
import { landIn } from "../land/rows";
import type { CountryTab, DetailTab } from "./CountryPanel";
import { ownLevels } from "./figures";
import { History } from "./History";
import { figureColumn, PAINTED } from "./land";

export function SummaryTab({ world, row, detail }: DetailTab) {
  useSet("country", row);
  return (
    <ChartAndTable
      // Without land a country has no place among the others.
      chart={world.land.locations[row] > 0 && <CountryStanding world={world} row={row} />}
      table={
        detail ? (
          <Economy world={world} row={row} detail={detail} />
        ) : (
          <Waiting title="Economy" rows={8} />
        )
      }
      after={detail && <History world={world} row={row} detail={detail} />}
      under={detail && <Government world={world} row={row} detail={detail} />}
    />
  );
}

const STANDING = [
  { key: "effective", label: "Effective dev.", form: "amount" },
  { key: "taxBase", label: "Tax base", unit: "ducats a month", form: "ducats" },
  { key: "income", label: "Income", form: "ducats" },
  { key: "levels", label: "Building levels", form: "count" },
  { key: "manpower", label: "Max manpower", form: "people" },
] as const satisfies { key: string; label: string; unit?: string; form: Form }[];

const highest = (values: ArrayLike<number>) => {
  let row = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[row]) row = i;
  return row;
};

/** Its first line is the figure that the map paints. */
function CountryStanding({ world: { countries, locations, land }, row }: CountryTab) {
  const buildings = useTables("buildings")?.buildings;
  const painted = PAINTED[useEu5MapMode()];
  const rows = useMemo(() => {
    if (!buildings) return undefined;
    // Those on its own land, as on the map
    const levels = sumBy(
      null,
      locations.owner,
      countries.id.length,
      ownLevels({ buildings, locations }),
    );
    const values = {
      effective: land.effective,
      taxBase: land.taxBase,
      income: countries.income,
      levels,
      manpower: countries.maxManpower,
    };
    const lineOf = (line: StandingRow, values: ArrayLike<number>) => {
      // Banks, orders and the like have some of these, but no place among countries.
      const of = Float64Array.from(values, (value, i) => (land.locations[i] > 0 ? value : 0));
      const first = highest(of);
      return {
        ...line,
        rank: rankOf(of, row),
        ...(first !== row && {
          first: {
            name: <CountryName country={countries.refs[first]} row={first} size="xs" />,
            value: of[first],
          },
        }),
      };
    };
    const standing = STANDING.toSorted(
      (a, b) => Number(b.key === painted) - Number(a.key === painted),
    ).map(({ key, ...line }) => lineOf({ ...line, value: values[key][row] }, values[key]));
    if (!painted || painted in values) return standing;
    const column = figureColumn(painted, 1);
    const { head, form, sum, value } = column;
    const lands = countries.refs.map((_, i) => ({
      ...landIn(land, i),
      levels: levels[i],
      rgo: land.rgo[i],
      natural: land.natural[i],
    }));
    const own = value(lands[row]);
    // Countries with one location have the highest rates, so a place among them says nothing.
    if (sum !== "add") {
      const world = sumRows(lands, column);
      const unit = world === null ? undefined : `world\u00a0${figure(world, form)}`;
      return [{ label: head, unit, form, value: own }, ...standing];
    }
    // A panel of the gap says of what it is.
    const label = painted === "gap" ? "Tax base gap" : head;
    const unit = form === "ducats" ? "ducats a month" : undefined;
    return [
      lineOf(
        { label, unit, form, value: own },
        lands.map((land) => value(land) ?? 0),
      ),
      ...standing,
    ];
  }, [buildings, countries, locations, land, row, painted]);
  if (!rows) return <Waiting title="Standing" rows={STANDING.length} />;
  return (
    <Standing
      name={countries.refs[row].country.name}
      of={land.locations.filter((count) => count > 0).length}
      rows={rows}
    />
  );
}

/** What the tabs that need the detail get once it is there */
type Read = CountryTab & { detail: CountryDetail };

const EXPENSES: Record<ExpenseKind, string> = {
  court: "Court",
  army: "Army",
  navy: "Navy",
  forts: "Forts",
  culture: "Culture",
  diplomacy: "Diplomacy",
  food: "Food",
  colonies: "Colonies",
  exploration: "Exploration",
  buildings: "Buildings",
};

function Economy({ world: { countries }, row, detail: { expenses, lent, borrowed } }: Read) {
  const income = countries.income[row];
  const expense = countries.expense[row];
  const gold = countries.gold[row];
  const trade = countries.tradeBalance[row];
  const taxes = countries.estateTax.length
    ? ESTATES.map((label, i) => ({
        label,
        value: countries.estateTax[row * ESTATES.length + i],
      }))
    : [{ label: "Taxes", value: countries.taxIncome[row] }];
  const sides: LedgerSide[] = [
    {
      title: "Income last month",
      total: income,
      rows: [
        ...taxes,
        // A loss is not taken from the income.
        { label: "Trade", value: Math.max(trade, 0) },
        { label: "Tariffs", value: countries.tariffIncome[row] },
      ],
    },
  ];
  const facts: Fact[] = [
    { label: "Balance", value: <Change value={income - expense} form="ducats" judged /> },
  ];
  if (expenses)
    sides.push({
      title: "Expenses",
      total: expense,
      rows: expenses.map(({ kind, ducats }) => ({ label: EXPENSES[kind], value: ducats })),
    });
  else facts.unshift({ label: "Expenses last month", value: expense, form: "ducats" });
  if (trade < 0)
    facts.push({
      label: "Trade loss",
      value: <Change value={trade} form="ducats" judged />,
    });
  facts.push({ label: "Treasury", value: gold, form: "ducats" });
  if (lent > 0) facts.push({ label: "Lent", value: lent, form: "ducats" });
  if (borrowed > 0) facts.push({ label: "Borrowed", value: borrowed, form: "ducats" });
  if (lent > 0 || borrowed > 0)
    facts.push({
      label: "Net treasury",
      value: <Change value={gold + lent - borrowed} form="ducats" judged />,
    });
  return (
    <Section title="Economy" unit="Ducats">
      <Ledger form="ducats" sides={sides} />
      <Facts title="Economy" rows={facts} />
    </Section>
  );
}

const personFact = (label: string, { name, age, since }: Person): Fact => ({
  label,
  value: `${name}, ${age}`,
  after: since !== undefined && `since ${yearOf(since)}`,
});

const amountOf = (count: number, one: string, many = `${one}s`) =>
  `${formatInt(count)} ${count === 1 ? one : many}`;

function Government({
  world: { countries, locations, land },
  row,
  detail: { ruler, heir, regent, stability, prestige, regiments, men, ships },
}: Read) {
  const capital = countries.capital[row];
  const facts: Fact[] = [];
  if (ruler) facts.push(personFact("Ruler", ruler));
  if (regent) facts.push(personFact("Regent", regent));
  if (heir) facts.push(personFact("Heir", heir));
  if (capital !== NONE)
    facts.push({
      label: "Capital",
      value: <LocationName name={locations.names[capital]} row={capital} />,
    });
  facts.push(
    { label: "Stability", value: stability, form: "amount" },
    { label: "Prestige", value: prestige, form: "amount" },
    {
      label: "Army",
      value:
        regiments > 0
          ? `${amountOf(regiments, "regiment")}, ${amountOf(Math.round(men), "man", "men")}`
          : "None",
    },
    { label: "Navy", value: ships > 0 ? amountOf(ships, "ship") : "None" },
  );
  // With land it is in the standing.
  const manpower = countries.maxManpower[row];
  if (land.locations[row] === 0 && manpower > 0)
    facts.push({ label: "Max manpower", value: manpower, form: "people" });
  return (
    <Section title="Government">
      <Facts title="Government" rows={facts} />
    </Section>
  );
}
