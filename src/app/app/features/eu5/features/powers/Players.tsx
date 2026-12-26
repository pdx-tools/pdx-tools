import { useMemo } from "react";
import { dayNumber, startOfYear } from "@/features/timeline/date";
import {
  Change,
  ChartAndTable,
  countOf,
  DataTable,
  Panel,
  PanelWaiting,
  PEOPLE_FLOOR,
  PlayedCountry,
  playedText,
  Scatter,
  useOpen,
  useRemoveCountry,
  useSet,
} from "../../panel";
import type { Axis, Column } from "../../panel";
import { useEu5SaveDate, useEu5Timeline } from "../../store";
import {
  landMoves,
  landOf,
  lastTaken,
  recordChange,
  recordedYears,
  UNKNOWN,
  useTables,
  worldScope,
} from "../../tables";
import type { Scope, Tables, Transfer } from "../../tables";
import { effectiveColumn, incomeColumn, nameColumn, peopleColumn, pointsColumn } from "./columns";
import { incomeSources, playerWars, powersOf } from "./figures";
import type { Power } from "./figures";
import { Income } from "./Income";
import { Wars } from "./Wars";

/** A save marks no sessions, so the panel looks back this far. */
const YEARS = 10;

interface PlayerPower extends Power {
  /** Null when the record does not reach back that far */
  taxBase: number | null;
  /** Locations since the first date; null, as the next three, without the earlier owners */
  gained: number | null;
  lost: number | null;
  net: number | null;
  apart: number | null;
}

/** The axis of the chart over it has the year. */
const taxChange: Column<PlayerPower> = {
  key: "taxBase",
  head: "Tax base change",
  form: "percent",
  w: 1,
  signed: true,
  value: (r) => r.taxBase,
};

/** The figures of the chart first. The tab beside this one has the income of the same countries. */
const standing: Column<PlayerPower>[] = [
  pointsColumn(1),
  peopleColumn(2),
  taxChange,
  incomeColumn(3),
  effectiveColumn(3),
];

const withLand: Column<PlayerPower>[] = [
  {
    key: "net",
    head: "Net",
    form: "count",
    w: 1,
    signed: true,
    value: (r) => r.net,
    cell: (r) => r.net !== null && <Change value={r.net} form="count" judged />,
  },
  // Net says both, and the names of the players need their room.
  { key: "gained", head: "Gained", form: "count", w: 3, value: (r) => r.gained },
  { key: "lost", head: "Lost", form: "count", w: 3, value: (r) => r.lost },
  taxChange,
  incomeColumn(3),
  {
    key: "apart",
    head: "With subjects",
    form: "count",
    w: 3,
    signed: true,
    value: (r) => r.apart,
  },
  pointsColumn(3),
  peopleColumn(4),
  effectiveColumn(4),
];

const landKeys = [
  {
    label: "Also exchanged land with subjects",
    has: (r: PlayerPower) => !!r.apart,
    mark: "ring" as const,
  },
];
const people: Axis<PlayerPower> = {
  label: "Population",
  noun: "people",
  form: "people",
  log: true,
  min: PEOPLE_FLOOR,
  value: (r) => r.people,
};

const nameOf = (r: PlayerPower) => r.name;

/**
 * What the last years did to the countries that people play. Land won and lost needs a
 * save with the earlier owners; another one has the last change of each location.
 */
export function Players({ scope }: { scope: Scope }) {
  const tables = useTables("countries", "locations", "records", "ownership", "wars");
  return tables ? (
    <PlayedPowers tables={tables} scope={scope} />
  ) : (
    <PanelWaiting name="Players" title="Countries" />
  );
}

function PlayedPowers({
  tables,
  scope,
}: {
  tables: Pick<Tables, "countries" | "locations" | "records" | "ownership" | "wars">;
  scope: Scope;
}) {
  const { countries } = tables;
  const { year } = useEu5SaveDate();
  const { start } = useEu5Timeline();
  // The dated owners begin with the campaign.
  const since = Math.max(year - YEARS, start.year);

  const { rows, world, income, wars, change, figures } = useMemo(() => {
    const played = powersOf(tables.countries, landOf(tables, scope), scope);
    // So does the record: the first sample of the player who has the most.
    const [first = 0] = recordedYears(
      tables.records,
      played.map(({ row }) => row),
    );
    const from = Math.max(year - YEARS, first);
    const moves =
      tables.ownership.location.length > 0
        ? landMoves(tables, Math.max(startOfYear(since), dayNumber(start)))
        : null;
    const withChange = (r: Power): PlayerPower => ({
      ...r,
      taxBase: recordChange(tables.records, "taxBase", r.row, from, year)?.ratio ?? null,
      gained: moves && moves.gained[r.row],
      lost: moves && moves.lost[r.row],
      net: moves && moves.gained[r.row] - moves.lost[r.row],
      apart: moves && moves.apart[r.row],
    });
    const rows = played.map(withChange);
    const everywhere = worldScope(tables.locations);
    const world = powersOf(tables.countries, landOf(tables, everywhere), everywhere).map(
      withChange,
    );
    const isPlayer = new Set(rows.map(({ row }) => row));
    const change: Axis<PlayerPower> = {
      label: `Tax base change since ${from}`,
      short: "Tax base",
      form: "percent",
      signed: true,
      bounded: true,
      // A small country's tax base can double with one location.
      value: (r) => (isPlayer.has(r.row) || r.people >= PEOPLE_FLOOR ? r.taxBase : null),
    };
    const figures: Figures = moves
      ? {
          x: {
            label: `Net locations since ${since}`,
            short: "Net locations",
            form: "count",
            signed: true,
            value: (r) => r.net,
          },
          keys: landKeys,
          columns: withLand,
          help: "Net excludes land exchanged with subjects or an overlord.",
          sort: "net",
          since,
          transfers: transferRows(moves.transfers, isPlayer),
        }
      : {
          x: people,
          columns: standing,
          sort: "points",
          since: from,
          transfers: transferRows(lastTaken(tables, startOfYear(from)), isPlayer),
          transfersHelp: "Counts only the latest change of each location.",
        };
    return {
      rows,
      world,
      income: incomeSources(
        tables.countries,
        rows.map(({ row }) => row),
      ),
      wars: playerWars(tables.wars, (row) => isPlayer.has(row)),
      change,
      figures,
    };
  }, [tables, scope, start, since, year]);

  return (
    <Panel
      name="Players"
      scope={countOf("country", rows.length)}
      tabs={[
        {
          id: "countries",
          label: "Countries",
          body: (
            <Countries
              rows={rows}
              world={world}
              change={change}
              figures={figures}
              countries={countries}
              scope={scope}
            />
          ),
        },
        // One player alone has no other to be like.
        ...(income.rows.length > 1
          ? [
              {
                id: "income",
                label: "Income",
                body: <Income countries={countries} income={income} />,
              },
            ]
          : []),
        { id: "wars", label: "Wars", body: <Wars wars={wars} countries={countries} /> },
      ]}
    />
  );
}

/** What the panel compares, with the earlier owners of the land or without them */
interface Figures {
  x: Axis<PlayerPower>;
  keys?: typeof landKeys;
  /** After the names */
  columns: Column<PlayerPower>[];
  help?: string;
  sort: string;
  /** Null when the save dates no change of owner */
  transfers: TransferRow[] | null;
  /** The first year of the transfers */
  since: number;
  transfersHelp?: string;
}

function Countries({
  rows,
  world,
  change,
  figures: { x, keys, columns, help, sort, transfers, since, transfersHelp },
  countries,
  scope,
}: {
  rows: PlayerPower[];
  world: PlayerPower[];
  change: Axis<PlayerPower>;
  figures: Figures;
  countries: Tables["countries"];
  scope: Scope;
}) {
  useSet("country", "players");
  const open = useOpen();
  const remove = useRemoveCountry(countries, scope);
  const all = useMemo(
    () => [
      { ...nameColumn(countries), help },
      ...columns.filter(({ key }) => key !== "points" || countries.greatPowerPointsRecorded),
    ],
    [countries, columns, help],
  );
  // The strongest first: who gained or lost most stands alone, and has room in any case.
  const label = useMemo(() => rows.map(({ row }) => row), [rows]);
  return (
    <ChartAndTable
      chart={
        <Scatter
          rows={rows}
          subject="country"
          name={nameOf}
          x={x}
          y={change}
          world={world}
          keys={keys}
          label={label}
          open={open.country}
        />
      }
      table={
        <DataTable
          rows={rows}
          columns={all}
          sort={{ key: sort }}
          subject="country"
          first={rows.length}
          remove={remove}
        />
      }
      under={
        transfers && (
          <Transfers rows={transfers} since={since} help={transfersHelp} countries={countries} />
        )
      }
    />
  );
}

interface TransferRow extends Transfer {
  row: number;
  /** Players on both sides */
  both: boolean;
}

/** The transfers that touch a player: those between players first, and last those from nobody knows whom */
function transferRows(transfers: readonly Transfer[] | null, isPlayer: ReadonlySet<number>) {
  if (!transfers) return null;
  const rows = transfers.map((transfer, row): TransferRow & { one: boolean } => {
    const sides = [isPlayer.has(transfer.taker), isPlayer.has(transfer.from)];
    return { ...transfer, row, both: sides.every(Boolean), one: sides.some(Boolean) };
  });
  const others = rows.filter((r) => r.one && !r.both);
  return [
    ...rows.filter((r) => r.both),
    ...others.filter((r) => r.from !== UNKNOWN),
    ...others.filter((r) => r.from === UNKNOWN),
  ];
}

function Transfers({
  rows,
  since,
  help,
  countries,
}: {
  rows: TransferRow[];
  since: number;
  help?: string;
  countries: Tables["countries"];
}) {
  const columns = useMemo((): Column<TransferRow>[] => {
    const side = (key: "taker" | "from") => ({
      key,
      form: "text" as const,
      w: 1 as const,
      value: (r: TransferRow) => playedText(countries, r[key]),
      cell: (r: TransferRow) => (
        <PlayedCountry
          countries={countries}
          row={r[key]}
          {...(key === "from" && { size: "xs", playerFrom: 680 })}
        />
      ),
    });
    return [
      {
        ...side("taker"),
        // As a unit, a phone would drop the year.
        head: `Land taken since ${since}`,
        help,
      },
      { ...side("from"), head: "From" },
      {
        key: "locations",
        head: "Locations",
        form: "count",
        w: 1,
        bar: false,
        value: (r) => r.locations,
        sum: "add",
      },
    ];
  }, [countries, help, since]);
  const between = rows.reduce((sum, r) => sum + (r.both ? r.locations : 0), 0);
  return (
    <DataTable
      rows={rows}
      columns={columns}
      noun="transfers"
      group={(r) =>
        r.both
          ? `Between players, ${countOf("location", between)}`
          : r.from === UNKNOWN
            ? "Former owner unknown"
            : "With other countries"
      }
      other
      empty={"No land taken by or from players."}
    />
  );
}
