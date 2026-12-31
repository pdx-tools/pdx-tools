import { useMemo } from "react";
import { dayNumber, startOfYear } from "@/lib/gameDate";
import { DataTable } from "@/components/panel/DataTable";
import { Change } from "@/components/panel/Facts";
import { Columns, Panel } from "@/components/panel/Panel";
import { useSet } from "@/components/panel/set";
import { countOf, PanelWaiting, CountryCell, ownerName, useRemoveCountry } from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import { useEu5SaveDate, useEu5Timeline } from "../../store";
import {
  landMoves,
  landOf,
  lastTaken,
  recordChange,
  recordedYears,
  UNKNOWN,
  useTables,
} from "../../tables";
import type { Scope, Tables, Transfer } from "../../tables";
import { effectiveColumn, incomeColumn, nameColumn, peopleColumn, pointsColumn } from "./columns";
import { Courses } from "./Courses";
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

/** Over the last so many years */
const taxChange = (years: number): Column<PlayerPower> => ({
  key: "taxBase",
  head: `Tax base, ${years} yr`,
  form: "percent",
  w: 1,
  signed: true,
  value: (r) => r.taxBase,
});

const standing = (years: number): Column<PlayerPower>[] => [
  pointsColumn(1),
  incomeColumn(2),
  taxChange(years),
  peopleColumn(3),
  effectiveColumn(3),
];

const withLand = (years: number, taxYears: number): Column<PlayerPower>[] => [
  {
    key: "net",
    head: `Land, ${years} yr`,
    form: "count",
    w: 1,
    signed: true,
    value: (r) => r.net,
    cell: (r) => r.net !== null && <Change value={r.net} form="count" judged />,
  },
  // Net says both, and the names of the players need their room.
  { key: "gained", head: "Gained", form: "count", w: 3, value: (r) => r.gained },
  { key: "lost", head: "Lost", form: "count", w: 3, value: (r) => r.lost },
  taxChange(taxYears),
  incomeColumn(2),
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

/**
 * How the countries that people play did against each other. Land won and lost needs a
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

  const { rows, income, wars, figures } = useMemo(() => {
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
    const isPlayer = new Set(rows.map(({ row }) => row));
    const figures: Figures = moves
      ? {
          columns: withLand(year - since || 1, year - from || 1),
          since,
          transfers: transferRows(moves.transfers, isPlayer),
        }
      : {
          columns: standing(year - from || 1),
          sort: "points",
          since: from,
          transfers: transferRows(lastTaken(tables, startOfYear(from)), isPlayer),
          transfersHelp: "Counts only the latest change of each location.",
        };
    return {
      rows,
      income: incomeSources(
        tables.countries,
        rows.map(({ row }) => row),
      ),
      wars: playerWars(tables.wars, (row) => isPlayer.has(row)),
      figures,
    };
  }, [tables, scope, start, since, year]);

  return (
    <Panel
      name="Players"
      count={countOf("country", rows.length)}
      tabs={[
        {
          id: "countries",
          label: "Countries",
          body: <Countries rows={rows} figures={figures} countries={countries} scope={scope} />,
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
  /** After the names */
  columns: Column<PlayerPower>[];
  /** By rank without it */
  sort?: string;
  /** Null when the save dates no change of owner */
  transfers: TransferRow[] | null;
  /** The first year of the transfers */
  since: number;
  transfersHelp?: string;
}

function Countries({
  rows,
  figures: { columns, sort, transfers, since, transfersHelp },
  countries,
  scope,
}: {
  rows: PlayerPower[];
  figures: Figures;
  countries: Tables["countries"];
  scope: Scope;
}) {
  useSet("country", "players");
  const remove = useRemoveCountry(scope);
  const all = useMemo(
    () => [
      nameColumn(countries),
      ...columns.filter(({ key }) => key !== "points" || countries.greatPowerPointsRecorded),
    ],
    [countries, columns],
  );
  return (
    <Columns>
      <Courses rows={rows} own={null} of="players" />
      <DataTable
        rows={rows}
        columns={all}
        sort={sort === undefined ? undefined : { key: sort }}
        subject="country"
        first={rows.length}
        remove={remove}
      />
      {transfers && (
        <Transfers rows={transfers} since={since} help={transfersHelp} countries={countries} />
      )}
    </Columns>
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
      value: (r: TransferRow) => ownerName(countries, r[key]),
      cell: (r: TransferRow) => (
        <CountryCell countries={countries} row={r[key]} size={key === "from" ? "xs" : undefined} />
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
