import { useMemo } from "react";
import {
  countryColumn,
  DataTable,
  ofSubjects,
  Panel,
  PanelWaiting,
  PEOPLE_FLOOR,
  scopeLine,
  shareHead,
  SMALL,
  useNarrowed,
  useSet,
} from "../../panel";
import type { Column } from "../../panel";
import { useScope, useTables, worldBehind } from "../../tables";
import type { Scope, Tables } from "../../tables";
import { Locations } from "./LandPanel";
import { buildingsIn, kindRows, ownerRows, siteRows } from "./levels";
import type { KindRow, OwnerRow, SiteRow } from "./levels";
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
    <PanelWaiting name={NAME} title="Owners" />
  );
}

/** From this share of levels on foreign land on, the head and a narrow table tell home from abroad. */
const MUCH_ABROAD = 0.05;

const PLANE: Plane<OwnerRow> = {
  x: {
    label: "Population",
    noun: "people",
    form: "people",
    log: true,
    value: (o) => o.people,
  },
  from: PEOPLE_FLOOR,
  y: {
    label: "Levels at home",
    unit: "per 1M people",
    short: "Per 1M people",
    form: "perMillion",
    value: (o) => o.perMillion,
  },
  curves: {
    label: "Levels at home",
    form: "count",
    value: (o) => (o.people ? o.home : null),
    y: (value, people) => (value / people) * 1e6,
  },
};

/** A figure of land, for an owner that has none: blank, since nothing is missing */
const ofLand = (owner: OwnerRow) => (owner.people === null ? "" : undefined);

function ownerColumns(countries: Tables["countries"], muchAbroad: boolean): Column<OwnerRow>[] {
  return [
    countryColumn(countries, { head: "Owners" }),
    { key: "levels", head: "Levels", form: "count", w: 1, value: (o) => o.levels, sum: "add" },
    {
      key: "perMillion",
      head: "At home per 1M",
      form: "perMillion",
      w: 1,
      value: (o) => o.perMillion,
      cell: ofLand,
      // Owners without land have levels, but no home to have them at.
      sum: { of: (o) => (o.people ? o.home : 0), per: (o) => (o.people ?? 0) / 1e6 },
      floor: SMALL,
    },
    {
      key: "home",
      head: "At home",
      form: "count",
      w: muchAbroad ? 2 : 3,
      value: (o) => o.home,
      sum: "add",
    },
    { key: "abroad", head: "Abroad", form: "count", w: 3, value: (o) => o.abroad, sum: "add" },
    {
      key: "foreign",
      head: "Foreign-owned",
      form: "count",
      w: 4,
      value: (o) => o.foreign,
      cell: ofLand,
      sum: { of: (o) => o.foreign ?? 0 },
    },
    {
      key: "people",
      head: "Population",
      form: "people",
      w: muchAbroad ? 3 : 2,
      value: (o) => o.people,
      cell: ofLand,
      sum: { of: (o) => o.people ?? 0 },
    },
  ];
}

const SITE_COLUMNS: readonly Column<SiteRow>[] = [
  { key: "levels", head: "Levels", form: "count", w: 1, value: (l) => l.levels },
  { key: "foreign", head: "Foreign-owned", form: "count", w: 3, value: (l) => l.foreign },
  { key: "development", head: "Development", form: "amount", w: 3, value: (l) => l.development },
  { key: "people", head: "Population", form: "people", w: 3, value: (l) => l.people },
];

function Levels({ tables, scope }: { tables: LevelTables; scope: Scope }) {
  const rows = useMemo(() => buildingsIn(tables, scope), [tables, scope]);
  const owners = useMemo(() => ownerRows(tables, scope, rows), [tables, scope, rows]);
  const world = useMemo(() => {
    const world = worldBehind(tables.locations, scope);
    return world && ownerRows(tables, world, buildingsIn(tables, world));
  }, [tables, scope]);
  const sites = useMemo(() => siteRows(tables, scope), [tables, scope]);
  const levels = total(owners, (o) => o.levels);
  const abroad = levels > 0 ? total(owners, (o) => o.abroad) / levels : 0;
  const muchAbroad = abroad >= MUCH_ABROAD;
  const columns = useMemo(() => ownerColumns(tables.countries, muchAbroad), [tables, muchAbroad]);
  const landed = useMemo(() => new Set(sites.map((site) => site.owner)).size, [sites]);

  // What the owners add up to is drawn again for those that a drag left.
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
      scope={scopeLine(scope, { countries: landed, locations: sites.length })}
      totals={[
        { label: "levels", value: levels, form: "count" },
        ...(muchAbroad
          ? [{ label: "on foreign land", value: abroad, form: "percent" as const }]
          : []),
      ]}
    >
      <Ranking
        countries={tables.countries}
        scope={scope}
        rows={owners}
        columns={columns}
        lead="levels"
        plane={PLANE}
        world={world}
        second={
          <Kinds
            kinds={kinds}
            share={shareHead(scope, ids?.size)}
            of={ofSubjects("country", ids?.size)}
            muchAbroad={muchAbroad}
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
    </Panel>
  );
}

function Kinds({
  kinds,
  share,
  of,
  muchAbroad,
}: {
  kinds: readonly KindRow[];
  /** The head of the share, which names its whole */
  share: string;
  of?: string;
  muchAbroad: boolean;
}) {
  const columns = useMemo((): Column<KindRow>[] => {
    const all = total(kinds, (kind) => kind.levels);
    return [
      {
        key: "name",
        head: "Kinds of building",
        of,
        form: "text",
        w: 1,
        value: (kind) => kind.name,
      },
      { key: "levels", head: "Levels", form: "count", w: 1, value: (k) => k.levels, sum: "add" },
      {
        key: "abroad",
        head: "Abroad",
        form: "count",
        w: muchAbroad ? 2 : 3,
        value: (k) => k.abroad,
        sum: "add",
      },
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
  }, [kinds, share, of, muchAbroad]);
  return (
    <DataTable
      rows={kinds}
      columns={columns}
      sort={{ key: "levels" }}
      noun="kinds"
      first={5}
      other
    />
  );
}
