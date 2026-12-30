import { useMemo } from "react";
import { formatInt } from "@/lib/format";
import { ModeHistory } from "../../history/ModeHistory";
import { DataTable } from "@/components/panel/DataTable";
import { Distribution } from "@/components/panel/Distribution";
import { Panel, Section } from "@/components/panel/Panel";
import { ShadedGrid } from "@/components/panel/ShadedGrid";
import { median } from "@/components/panel/scale";
import { useNarrowed, useSet } from "@/components/panel/set";
import {
  countryColumn,
  countryHead,
  firstRows,
  locationColumn,
  ofSubjects,
  ownerColumn,
  PanelWaiting,
  countsOf,
  scopeName,
  useOpen,
  useOwnCountry,
} from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import type { Head } from "@/components/panel/ShadedGrid";
import { showsWorld, useScope, useTables, worldScope } from "../../tables";
import type { Scope, Tables } from "../../tables";
import { lost } from "./measures";
import { CONTROL, DEVELOPMENT, EFFECTIVE_DEVELOPMENT, TAX_BASE_GAP, WEALTH } from "./modes";
import type { LandMode, Spread } from "./modes";
import { Ranking, withoutBar } from "./parts";
import {
  controlStep,
  countryRows,
  developmentByControl,
  gridRows,
  landFigures,
  locationRows,
  total,
} from "./rows";
import type { CountryRow, LandFigures, LocationRow } from "./rows";

export const DevelopmentPanel = () => <LandPanel mode={DEVELOPMENT} />;
export const EffectiveDevelopmentPanel = () => <LandPanel mode={EFFECTIVE_DEVELOPMENT} />;
export const ControlPanel = () => <LandPanel mode={CONTROL} />;
export const WealthPanel = () => <LandPanel mode={WEALTH} />;
export const TaxBaseGapPanel = () => <LandPanel mode={TAX_BASE_GAP} />;

type LandTables = Pick<Tables, "countries" | "locations">;

const covered = (tables: LandTables, scope: Scope) => {
  const countries = countryRows(tables, scope);
  const locations = locationRows(tables, scope);
  return { countries, locations, figures: landFigures(countries, locations) };
};

function LandPanel({ mode }: { mode: LandMode }) {
  const tables = useTables("countries", "locations");
  const scope = useScope();
  useSet("country", mode.name);
  return tables && scope ? (
    <Land mode={mode} tables={tables} scope={scope} />
  ) : (
    <PanelWaiting name={mode.name} title="Countries" />
  );
}

function Land({ mode, tables, scope }: { mode: LandMode; tables: LandTables; scope: Scope }) {
  const here = useMemo(() => covered(tables, scope), [tables, scope]);
  const { countries, locations, figures } = here;
  const everywhere = useMemo(
    () => (scope.kind === "world" ? here : covered(tables, worldScope(tables.locations))),
    [tables, scope, here],
  );
  const world = showsWorld(scope) ? undefined : everywhere;
  const columns = useMemo(
    (): Column<CountryRow>[] => [
      countryColumn(tables.countries, { head: "Countries" }),
      ...mode.countries,
    ],
    [tables, mode],
  );
  // What the countries add up to is drawn again for those that a drag left.
  const narrowed = useNarrowed("country");
  const count = narrowed?.rows.size;
  const land = useMemo(
    () => (narrowed ? locations.filter((l) => narrowed.rows.has(l.owner)) : locations),
    [narrowed, locations],
  );

  const second =
    mode === CONTROL ? (
      <Tenths
        tables={tables}
        scope={scope}
        countries={countries}
        locations={locations}
        figures={figures}
      />
    ) : mode.spread ? (
      <LocationSpread
        spread={mode.spread}
        locations={land}
        world={world || narrowed ? everywhere.locations : undefined}
        count={count}
      />
    ) : null;

  return (
    <Panel
      name={mode.name}
      help={mode.help}
      totals={[...mode.totals(figures, world?.figures), ...countsOf(scope, countries.length)]}
    >
      <Ranking
        countries={tables.countries}
        scope={scope}
        rows={countries}
        columns={columns}
        lead={mode.lead}
        plane={mode.plane}
        world={world?.countries}
        isLate
        second={second}
      >
        {mode === CONTROL && <LevelsOfControl locations={land} of={ofSubjects("country", count)} />}
        <Locations
          tables={tables}
          locations={land}
          columns={mode.locations}
          lead={mode.lead}
          // Without a second chart its places have the room.
          first={second ? 5 : 10}
          of={ofSubjects("country", count)}
        />
      </Ranking>
      <ModeHistory mode={mode.key} scope={scope} countries={tables.countries} />
    </Panel>
  );
}

/** Which places. Their owner stands where another table has its bar. */
export function Locations<R extends LocationRow>({
  tables,
  locations,
  columns,
  lead,
  first,
  of,
}: {
  tables: Pick<Tables, "countries" | "locations">;
  locations: readonly R[];
  columns: readonly Column<R>[];
  lead: string;
  first: number;
  of?: string;
}) {
  const all = useMemo(
    (): Column<R>[] => [
      locationColumn(tables.locations, { head: "Locations", of }),
      ownerColumn(tables.countries, tables.locations, 1),
      ...columns.map(withoutBar),
    ],
    [tables, columns, of],
  );
  return (
    <DataTable
      rows={locations}
      columns={all}
      sort={{ key: lead }}
      subject="location"
      first={first}
    />
  );
}

/** Fewer locations have no shape. */
const SHAPE = 20;

function LocationSpread({
  spread: { title, label, form, log, value },
  locations,
  world,
  count,
}: {
  spread: Spread;
  locations: readonly LocationRow[];
  /** What these are only a part of */
  world?: readonly LocationRow[];
  count?: number;
}) {
  const { drawn, reference } = useMemo(() => {
    // A log scale has no place for a zero, so neither median counts one.
    const valuesOf = (rows: readonly LocationRow[]) => rows.map(value).filter((v) => !log || v > 0);
    const all = world && valuesOf(world);
    return {
      drawn: valuesOf(locations),
      reference: all?.length ? { value: median(all), label: "World median" } : undefined,
    };
  }, [locations, world, value, log]);
  if (drawn.length < SHAPE) return null;
  const zero = locations.length - drawn.length;
  return (
    <Section
      title={title}
      unit={[
        ["Locations", ofSubjects("country", count)].filter(Boolean).join(" "),
        zero > 0 && `${formatInt(zero)} at zero`,
      ]
        .filter(Boolean)
        .join(" \u00b7 ")}
    >
      <Distribution
        values={drawn}
        label={label}
        noun="locations"
        form={form}
        log={log}
        reference={reference}
      />
    </Section>
  );
}

interface Level {
  row: number;
  locations: number;
  development: number;
  lost: number;
  /** Of the development of all levels */
  share: number;
}

const levelName = (row: number) => `${row * 20} to ${row * 20 + 20}%`;

/** The land by how well it is held, from the least control up */
function LevelsOfControl({ locations, of }: { locations: readonly LocationRow[]; of?: string }) {
  const rows = useMemo(() => {
    const levels = Array.from({ length: 5 }, (_, row) => ({
      row,
      locations: 0,
      development: 0,
      lost: 0,
    }));
    for (const location of locations) {
      const level = levels[controlStep(location.control, 5)];
      level.locations += 1;
      level.development += location.development;
      level.lost += lost(location);
    }
    const all = total(levels, (level) => level.development);
    return levels.map((level): Level => ({
      ...level,
      share: all > 0 ? level.development / all : 0,
    }));
  }, [locations]);
  const columns = useMemo(
    (): Column<Level>[] => [
      {
        key: "name",
        head: "Level of control",
        of,
        form: "text",
        w: 1,
        value: ({ row }) => row,
        cell: (l) => levelName(l.row),
      },
      {
        key: "share",
        head: "% of dev.",
        form: "percent",
        w: 1,
        value: (l) => l.share,
        // The levels are a scale, and the bars its shape.
        bar: true,
      },
      { key: "locations", head: "Locations", form: "count", w: 2, value: (l) => l.locations },
      {
        key: "development",
        head: "Development",
        form: "amount",
        w: 3,
        value: (l) => l.development,
      },
      { key: "lost", head: "Uncontrolled dev.", form: "amount", w: 3, value: (l) => l.lost },
    ],
    [of],
  );
  return <DataTable rows={rows} columns={columns} sort={{ key: "name" }} />;
}

/** What stands at the edges of the tenths, by the number of tenths before it */
const EDGES = [
  { at: 0, text: "0%" },
  { at: 5, text: "50%" },
  { at: 10, text: "100%" },
];
const TENTHS = Array.from({ length: 10 }, (_, i) => ({
  row: i,
  name: `${i * 10} to ${i * 10 + 10}%`,
}));

interface GridRow extends Head {
  control: number | null;
  development: number;
  /** Development by `TENTHS` */
  tenths: readonly number[];
}

/**
 * How the development of a country lies over the levels of control: a capital
 * and nothing else, two halves, or an even slope. The average hides which.
 */
function Tenths({
  tables,
  scope,
  countries,
  locations,
  figures: { development, effective },
}: {
  tables: LandTables;
  scope: Scope;
  countries: readonly CountryRow[];
  locations: readonly LocationRow[];
  figures: LandFigures;
}) {
  const open = useOpen();
  const narrowed = useNarrowed("country");
  const own = useOwnCountry(tables.countries, scope);
  const isWorld = showsWorld(scope);
  const byCountry = useMemo(
    () => developmentByControl(locations, tables.countries.refs.length),
    [tables, locations],
  );
  const drawn = useMemo(
    () => gridRows(countries, firstRows(scope, countries.length), own, narrowed?.rows),
    [countries, scope, own, narrowed],
  );
  const ownName = countries.find((c) => c.row === own)?.ref.country.name;
  const heads = useMemo(
    () =>
      drawn.map((c): GridRow => ({
        ...countryHead(c, open),
        control: c.control,
        development: c.development,
        tenths: byCountry[c.row],
      })),
    [drawn, byCountry, open],
  );
  if (drawn.length === 0) return null;
  const whole = TENTHS.map((_, i) => total(byCountry, (tenths) => tenths[i]));
  return (
    <ShadedGrid
      title="Countries"
      measure="% of development at each level of control"
      cols={TENTHS}
      edges={EDGES}
      rows={heads}
      subject="country"
      form="percent"
      value={({ tenths, development: of }, { row }) => (of > 0 ? tenths[row] / of : null)}
      end={{ head: "Control", form: "percent", value: ({ control }) => control }}
      whole={
        // One country is all there is to add up.
        countries.length > 1
          ? {
              name: scopeName(scope),
              value: ({ row }) => (development > 0 ? whole[row] / development : null),
              end: development > 0 ? effective / development : undefined,
            }
          : undefined
      }
      own={own}
      count={countries.length}
      rule={
        isWorld && !narrowed
          ? ["most uncontrolled dev.", ownName].filter(Boolean).join(" and ")
          : undefined
      }
    />
  );
}
