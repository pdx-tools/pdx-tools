import { useMemo } from "react";
import { BreakdownHistory } from "../../history/BreakdownHistory";
import { ModeHistory } from "../../history/ModeHistory";
import { DataTable } from "@/components/panel/DataTable";
import { Panel } from "@/components/panel/Panel";
import { useNarrowed, useSet } from "@/components/panel/set";
import {
  countryColumn,
  ofSubjects,
  PanelWaiting,
  PEOPLE_FLOOR,
  countsOf,
  shareHead,
  SMALL,
} from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import { byCountry, useScope, useTables, worldBehind } from "../../tables";
import type { Scope, Tables } from "../../tables";
import { Locations } from "./LandPanel";
import { buildingsIn, countryRows, foreignLevels, kindRows, siteRows } from "./levels";
import type { CountryLevels, KindRow, SiteRow } from "./levels";
import type { Plane } from "./modes";
import { Ranking } from "./parts";
import { total } from "./rows";

type LevelTables = Pick<Tables, "countries" | "locations" | "buildings">;
const NAME = "Building levels";

export function BuildingLevelsPanel() {
  const tables = useTables("countries", "locations", "buildings");
  const scope = useScope();
  useSet("country", NAME);
  return tables && scope ? (
    <Levels tables={tables} scope={scope} />
  ) : (
    <PanelWaiting name={NAME} title="Countries" />
  );
}

const PLANE: Plane<CountryLevels> = {
  x: {
    label: "Population",
    noun: "people",
    form: "people",
    log: true,
    value: (o) => o.people,
  },
  from: PEOPLE_FLOOR,
  y: {
    label: "Building levels",
    unit: "per 1M capita",
    short: "Per 1M capita",
    form: "perMillion",
    value: (o) => o.perMillion,
  },
  curves: {
    label: "Building levels",
    form: "count",
    value: (o) => o.levels,
    y: (value, people) => (value / people) * 1e6,
  },
};

const columnsOf = (countries: Tables["countries"]): Column<CountryLevels>[] => [
  countryColumn(countries, { head: "Countries" }),
  { key: "levels", head: "Levels", form: "count", w: 1, value: (o) => o.levels, sum: "add" },
  {
    key: "perMillion",
    head: "Per 1M capita",
    form: "perMillion",
    w: 1,
    value: (o) => o.perMillion,
    sum: { of: (o) => o.levels, per: (o) => o.people / 1e6 },
    floor: SMALL,
  },
  { key: "people", head: "Population", form: "people", w: 2, value: (o) => o.people, sum: "add" },
];

const SITE_COLUMNS: readonly Column<SiteRow>[] = [
  { key: "levels", head: "Levels", form: "count", w: 1, value: (l) => l.levels },
  { key: "development", head: "Development", form: "amount", w: 3, value: (l) => l.development },
  { key: "people", head: "Population", form: "people", w: 3, value: (l) => l.people },
];

function Levels({ tables, scope }: { tables: LevelTables; scope: Scope }) {
  const rows = useMemo(() => buildingsIn(tables, scope), [tables, scope]);
  const foreign = useMemo(() => foreignLevels(tables, scope), [tables, scope]);
  const countries = useMemo(() => countryRows(tables, scope, rows), [tables, scope, rows]);
  const world = useMemo(() => {
    const world = worldBehind(tables.locations, scope);
    return world && countryRows(tables, world, buildingsIn(tables, world));
  }, [tables, scope]);
  const sites = useMemo(() => siteRows(tables, scope, rows), [tables, scope, rows]);
  const columns = useMemo(() => columnsOf(tables.countries), [tables]);
  const landed = useMemo(() => new Set(sites.map((site) => site.owner)).size, [sites]);

  // What the countries add up to is drawn again for those that a drag left.
  const ids = useNarrowed("country")?.rows;
  const kinds = useMemo(
    () => kindRows(tables, ids ? rows.filter((r) => ids.has(tables.buildings.owner[r])) : rows),
    [tables, ids, rows],
  );
  const shown = useMemo(
    () => (ids ? sites.filter((site) => ids.has(site.owner)) : sites),
    [ids, sites],
  );

  return (
    <Panel
      name={NAME}
      totals={[
        { label: "levels", value: total(countries, (o) => o.levels), form: "count" },
        ...(foreign > 0
          ? [{ label: "more foreign-owned", value: foreign, form: "count" as const }]
          : []),
        ...countsOf(scope, landed),
      ]}
    >
      <Ranking
        countries={tables.countries}
        scope={scope}
        rows={countries}
        columns={columns}
        lead="levels"
        plane={PLANE}
        world={world}
        second={
          <Kinds
            kinds={kinds}
            share={shareHead(scope, ids?.size)}
            of={ofSubjects("country", ids?.size)}
          />
        }
      >
        <Locations
          tables={tables}
          locations={shown}
          columns={SITE_COLUMNS}
          lead="levels"
          first={5}
          of={ofSubjects("country", ids?.size)}
        />
      </Ranking>
      <ModeHistory mode="buildingLevels" scope={scope} countries={tables.countries} />
      {(scope.kind === "world" || (byCountry(scope) && scope.countries.length === 1)) && (
        <BreakdownHistory
          dimension="building"
          countryId={byCountry(scope) ? tables.countries.id[scope.countries[0]] : undefined}
          buildings={tables.buildings}
        />
      )}
    </Panel>
  );
}

function Kinds({
  kinds,
  share,
  of,
}: {
  kinds: readonly KindRow[];
  /** The head of the share, which names its whole */
  share: string;
  of?: string;
}) {
  const columns = useMemo((): Column<KindRow>[] => {
    const all = total(kinds, (kind) => kind.levels);
    return [
      {
        key: "name",
        head: "Building types",
        of,
        form: "text",
        w: 1,
        value: (kind) => kind.name,
      },
      { key: "levels", head: "Levels", form: "count", w: 1, value: (k) => k.levels, sum: "add" },
      {
        key: "workers",
        head: "Workers",
        form: "people",
        w: 1,
        value: (k) => k.workers,
        sum: "add",
      },
      {
        key: "share",
        head: share,
        form: "percent",
        w: 3,
        value: (k) => k.levels / all,
        sum: "add",
      },
    ];
  }, [kinds, share, of]);
  return (
    <DataTable
      rows={kinds}
      columns={columns}
      sort={{ key: "levels" }}
      noun="types"
      first={5}
      other
    />
  );
}
