import { useMemo } from "react";
import { cx } from "class-variance-authority";
import { dayNumber } from "@/lib/gameDate";
import { LineChart, wide } from "@/components/panel/LineChart";
import { Section } from "@/components/panel/Panel";
import { figure } from "@/components/panel/forms";
import { useKept } from "@/components/panel/nav";
import { CountryFlag, countOf, useOpen } from "../../panel";
import type { Form } from "@/components/panel/forms";
import { useEu5GroupSave, useEu5SaveDate, useEu5Timeline } from "../../store";
import { landByYear, recordedYears, recordIn, useTables } from "../../tables";
import type { Tables } from "../../tables";
import { COLORED, worldCast } from "./figures";
import type { Power, ValueOf } from "./figures";

const MEASURES = ["Tax base", "Population", "Locations"] as const;
type Measure = (typeof MEASURES)[number];
const UNITS: Record<Measure, { unit: string; form: Form }> = {
  "Tax base": { unit: "Ducats", form: "amount" },
  Population: { unit: "People", form: "people" },
  Locations: { unit: "Locations", form: "count" },
};

/** Dates in the chart. Over centuries, a line of every year only shakes. */
const DATES = 60;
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

  const { lines, colored } = useMemo(() => {
    const value: ValueOf = (row, year) => valueOf(measure, row, year);
    const { front, back } =
      of === "world"
        ? worldCast(
            // A civil war's side ends with it.
            rows.filter(({ row }) => countries.rebel[row] === 0),
            own,
            groupSave,
            years,
            value,
          )
        : { front: rows.slice(0, COLORED), back: rows.slice(COLORED) };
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
    return { lines, colored: front.map(({ row }) => row) };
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
            colored={colored}
            own={own}
            kind="country"
            form={isShare ? "percent" : form}
            measure={isShare ? "% of all players" : unit}
            others={isShare ? "Other players" : "Other countries"}
            // The game can count the same people for two countries, such as both sides of a civil war.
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
