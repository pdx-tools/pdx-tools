import { useMemo } from "react";
import { cx } from "class-variance-authority";
import { dayNumber } from "@/features/timeline/date";
import {
  CountryFlag,
  countOf,
  figure,
  LineChart,
  Section,
  useKept,
  useOpen,
  wide,
} from "../../panel";
import type { Form } from "../../panel";
import { useEu5GroupSave, useEu5SaveDate, useEu5Timeline } from "../../store";
import { landByYear, recordedYears, recordIn, useTables } from "../../tables";
import type { Tables } from "../../tables";
import type { Power } from "./figures";

const MEASURES = ["Tax base", "Population", "Locations"] as const;
type Measure = (typeof MEASURES)[number];
const UNITS: Record<Measure, { unit: string; form: Form }> = {
  "Tax base": { unit: "Ducats", form: "ducats" },
  Population: { unit: "People", form: "people" },
  Locations: { unit: "Locations", form: "count" },
};

/** Dates in the chart. Over centuries, a line of every year only shakes. */
const DATES = 60;
/** So many are in color. In the world, so many of the largest have a line too. */
const TOP = 10;
/** The world's lines, unless more than these are great powers or among the largest now */
const LINES = 15;

type ValueOf = (row: number, year: number) => number | null;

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
function worldCast(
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
      .slice(0, TOP)
      .map(({ power }) => power);
  const front = groupSave
    ? rows.filter(({ player }) => player !== "").slice(0, TOP)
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

interface CoursesProps {
  /** Countries with land, by rank */
  rows: readonly Power[];
  own: number | null;
  /** Players have their part of what all of them have. It rises only for those who outgrow the others. */
  of: "world" | "players" | "selection";
}

/** How the countries grew since the start, by a measure that the reader chooses */
export function Courses(props: CoursesProps) {
  const tables = useTables("countries", "records", "ownership");
  // One country has all of it, and its own page has its history.
  if (props.rows.length < 2) return null;
  if (!tables)
    return (
      <div data-chart="leads" aria-busy className={cx("h-[392px]", props.of === "players" && wide)}>
        <Section title="History" wide>
          {null}
        </Section>
      </div>
    );
  return <Recorded {...props} tables={tables} />;
}

function Recorded({
  rows,
  own,
  of,
  tables,
}: CoursesProps & { tables: Pick<Tables, "countries" | "records" | "ownership"> }) {
  const { countries, records, ownership } = tables;
  const open = useOpen();
  const groupSave = useEu5GroupSave();
  const lastYear = useEu5SaveDate().year;
  const start = dayNumber(useEu5Timeline().start);
  const [wanted, setWanted] = useKept<Measure>("History", "Tax base");

  const land = useMemo(
    () => landByYear(ownership, countries.refs.length, start, lastYear),
    [ownership, countries, start, lastYear],
  );
  const measures = MEASURES.filter((name) => name !== "Locations" || land);
  const measure = measures.includes(wanted) ? wanted : "Tax base";

  const { years, valueOf } = useMemo(() => {
    const all = recordedYears(
      records,
      rows.map(({ row }) => row),
    ).filter((year) => year <= lastYear);
    const every = [1, 2, 5].find((step) => all.length <= step * DATES) ?? 10;
    return {
      years: all.filter((y, i) => i === 0 || i === all.length - 1 || y % every === 0),
      valueOf: (name: Measure, row: number, year: number) =>
        name === "Locations"
          ? land && (land(row, year) || null)
          : recordIn(records, name === "Population" ? "people" : "taxBase", row, year),
    };
  }, [records, rows, land, lastYear]);

  const { lines, named } = useMemo(() => {
    const value: ValueOf = (row, year) => valueOf(measure, row, year);
    const { front, back }: Cast =
      of === "world"
        ? worldCast(
            // A civil war's side ends with it.
            rows.filter(({ row }) => countries.rebel[row] === 0),
            own,
            groupSave,
            years,
            value,
          )
        : { front: rows.slice(0, TOP), back: rows.slice(TOP) };
    const drawn = [...front, ...back].map((power) => ({
      power,
      all: years.map((year) => value(power.row, year)),
    }));
    const wholes = years.map((_, i) =>
      of === "players" ? drawn.reduce((sum, { all }) => sum + (all[i] ?? 0), 0) : 1,
    );
    const lines = drawn.flatMap(({ power: { row, name }, all }) => {
      const first = all.findIndex((value) => value !== null);
      if (first === -1) return [];
      const ref = countries.refs[row];
      return {
        row,
        name,
        colorHex: ref.colorHex,
        emblem: <CountryFlag country={ref} size="xs" />,
        // A year without land counts as nothing.
        values: all.slice(first).map((value, i) => (value ?? 0) / (wholes[first + i] || 1)),
      };
    });
    return { lines, named: front.map(({ row }) => row) };
  }, [rows, own, of, countries, groupSave, years, valueOf, measure]);
  const at = useMemo(() => years.map((year) => ({ year, month: 1, day: 1 })), [years]);
  if (at.length < 2) return null;

  const { unit, form } = UNITS[measure];
  const isShare = of === "players";
  return (
    <div data-chart="leads" className={isShare ? wide : undefined}>
      <Section
        title="History"
        wide
        choice={{
          options: measures,
          value: measure,
          onChange: (value) => setWanted(value as Measure),
        }}
      >
        {lines.length > 0 && (
          <LineChart
            at={at}
            lines={lines}
            named={named}
            own={own}
            kind="country"
            form={isShare ? "percent" : form}
            measure={isShare ? "% of all players" : unit}
            others={isShare ? "Other players" : "Other countries"}
            // In a civil war the game records the people of both sides for each.
            othersLeave={measure === "Population"}
            read={(row, date) => (
              <Amounts
                year={years[date]}
                measures={measures.filter(
                  (name) => name !== "Locations" || (land && land(row, years[date]) !== null),
                )}
                // The narrowest panel has room for two.
                spare={measure === "Locations" ? "Population" : "Locations"}
                amountOf={(name) => valueOf(name, row, years[date]) ?? 0}
              />
            )}
            onOpen={open.country}
          />
        )}
      </Section>
    </div>
  );
}

function Amounts({
  year,
  measures,
  spare,
  amountOf,
}: {
  year: number;
  measures: readonly Measure[];
  spare: Measure;
  amountOf: (measure: Measure) => number;
}) {
  const text = (name: Measure) => {
    const amount = amountOf(name);
    if (name === "Locations") return countOf("location", amount);
    return `${figure(amount, UNITS[name].form)} ${UNITS[name].unit.toLowerCase()}`;
  };
  return (
    <>
      {year}:{" "}
      {measures.map((name, i) => (
        <span key={name} className={name === spare ? "@max-[360px]/inset:hidden" : undefined}>
          {i > 0 && ", "}
          {text(name)}
        </span>
      ))}
    </>
  );
}
