import { useMemo } from "react";
import { yearOf } from "@/lib/gameDate";
import { formatInt } from "@/lib/format";
import type { CountryDetail, ExpenseKind, Person } from "@/wasm/wasm_eu5";
import { Change, Facts, Ledger, KeyFigures } from "@/components/panel/Facts";
import { ChartAndTable, Section, Waiting } from "@/components/panel/Panel";
import { figure } from "@/components/panel/forms";
import { useSet } from "@/components/panel/set";
import { CountryName, LocationName } from "../../panel";
import type { Fact, LedgerSide, KeyFigure } from "@/components/panel/Facts";
import type { Form } from "@/components/panel/forms";
import { ESTATES, NONE, rankOf, sumBy, useTables } from "../../tables";
import type { CountryTab, DetailTab } from "./CountryPanel";
import { ownLevels } from "./figures";
import { History } from "./History";

export function SummaryTab({ world, row, detail }: DetailTab) {
  useSet(null, row);
  return (
    <ChartAndTable
      // Without land a country has no place among the others.
      chart={world.land.locations[row] > 0 && <CountryFigures world={world} row={row} />}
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
  { key: "taxBase", label: "Tax base", unit: "ducats a month", form: "amount" },
  { key: "income", label: "Income", form: "amount" },
  { key: "levels", label: "Building levels", form: "count" },
  { key: "manpower", label: "Max manpower", form: "people" },
] as const satisfies { key: string; label: string; unit?: string; form: Form }[];

const highest = (values: ArrayLike<number>) => {
  let row = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[row]) row = i;
  return row;
};

function CountryFigures({ world: { countries, locations, land }, row }: CountryTab) {
  const buildings = useTables("buildings")?.buildings;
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
    const sum = (values: Float64Array) => values.reduce((a, b) => a + b, 0);
    const world = sum(land.effective) / sum(land.development);
    // Countries with one location have the highest control, so a place among them says nothing.
    const control: KeyFigure = {
      label: "Control",
      unit: `world\u00a0${figure(world, "percent")}`,
      form: "percent",
      value: land.development[row] > 0 ? land.effective[row] / land.development[row] : null,
    };
    const ranked = STANDING.map(({ key, ...line }): KeyFigure => {
      // Banks, orders and the like have some of these, but no place among countries.
      const of = Float64Array.from(values[key], (value, i) => (land.locations[i] > 0 ? value : 0));
      const first = highest(of);
      return {
        ...line,
        value: values[key][row],
        rank: rankOf(of, row),
        ...(first !== row && {
          first: {
            name: <CountryName country={countries.refs[first]} row={first} size="xs" />,
            value: of[first],
          },
        }),
      };
    });
    return [control, ...ranked];
  }, [buildings, countries, locations, land, row]);
  if (!rows) return <Waiting rows={STANDING.length + 1} />;
  return (
    <KeyFigures
      name={countries.refs[row].country.name}
      rankHead={`Rank of ${figure(land.locations.filter((count) => count > 0).length, "rank")}`}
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
    { label: "Balance", value: <Change value={income - expense} form="amount" judged /> },
  ];
  if (expenses)
    sides.push({
      title: "Expenses",
      total: expense,
      rows: expenses.map(({ kind, ducats }) => ({ label: EXPENSES[kind], value: ducats })),
    });
  else facts.unshift({ label: "Expenses last month", value: expense, form: "amount" });
  if (trade < 0)
    facts.push({
      label: "Trade loss",
      value: <Change value={trade} form="amount" judged />,
    });
  facts.push({ label: "Treasury", value: gold, form: "amount" });
  if (lent > 0) facts.push({ label: "Lent", value: lent, form: "amount" });
  if (borrowed > 0) facts.push({ label: "Borrowed", value: borrowed, form: "amount" });
  if (lent > 0 || borrowed > 0)
    facts.push({
      label: "Net treasury",
      value: <Change value={gold + lent - borrowed} form="amount" judged />,
    });
  return (
    <Section title="Economy" unit="Ducats">
      <Ledger form="amount" sides={sides} />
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
