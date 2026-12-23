import { useMemo } from "react";
import { yearOf } from "@/features/timeline/date";
import type { RelationKind, Subject } from "@/wasm/wasm_eu5";
import {
  Columns,
  countryColumn,
  CountryName,
  countryText,
  DataTable,
  Facts,
  figure,
  NameLink,
  NOT_RECORDED,
  Quiet,
  Say,
  useKept,
  useSet,
  Waiting,
} from "../../panel";
import type { Column } from "../../panel";
import { useTables } from "../../tables";
import { CHOSEN_WAR, WarLedger, warYears } from "../war";
import type { OwnWar } from "../war";
import type { CountryTab, DetailTab } from "./CountryPanel";
import { tiesOf, warsOf } from "./figures";
import type { Tie } from "./figures";
import type { World } from "./parts";

export function DiplomacyTab({ world, row, detail }: DetailTab) {
  useSet("country", row);
  const tables = useTables("wars");
  const wars = useMemo(() => (tables ? warsOf(tables.wars, row) : []), [tables, row]);
  if (!detail || !tables) return <Waiting title="Relations" rows={5} />;

  const { countries } = world;
  const ties = tiesOf(detail.relations);
  const { subjects } = detail;
  if (wars.length + ties.length + subjects.length + detail.rivals.length === 0)
    return <Say>No wars, relations, subjects or rivals.</Say>;
  const relations = ties.length > 0 && <Relations world={world} ties={ties} />;
  return (
    <Columns>
      {wars.length > 0 ? <Wars world={world} row={row} wars={wars} /> : relations}
      <div className="grid gap-y-[22px]">
        {wars.length > 0 && relations}
        {subjects.length > 0 && <Subjects world={world} subjects={subjects} />}
        {detail.rivals.length > 0 && (
          <Facts
            title="Rivals"
            rows={[
              {
                label: "Rivals",
                value: (
                  <span className="flex flex-wrap justify-end gap-x-3.5">
                    {detail.rivals.map((country) => (
                      <span key={country} className="flex items-center gap-[7px]">
                        <CountryName country={countries.refs[country]} row={country} size="xs" />
                      </span>
                    ))}
                  </span>
                ),
              },
            ]}
          />
        )}
      </div>
    </Columns>
  );
}

/** The wars of a country, and the ledger of one of them */
function Wars({ world: { countries }, row, wars }: CountryTab & { wars: OwnWar[] }) {
  const [chosen, setChosen] = useKept(CHOSEN_WAR, wars[0].row);
  const columns = useMemo((): Column<OwnWar>[] => {
    const isRecorded = wars.some(({ side }) => side.lost !== null);
    return [
      {
        key: "name",
        head: "Wars",
        form: "text",
        w: 1,
        value: ({ war }) => war.name,
        cell: ({ row, war }) => <NameLink onOpen={() => setChosen(row)}>{war.name}</NameLink>,
      },
      countryText(countries, {
        key: "against",
        head: "Against",
        // Most names of wars say it, and the ledger has it.
        w: 3,
        of: ({ enemy: { side } }) => side.leader ?? null,
      }),
      {
        key: "years",
        head: "Years",
        form: "text",
        w: 2,
        value: ({ war }) => yearOf(war.start),
        cell: ({ war }) => <span className="whitespace-nowrap">{warYears(war)}</span>,
      },
      {
        key: "score",
        head: "Score",
        form: "count",
        w: 1,
        value: ({ side }) => side.score,
        signed: true,
      },
      ...(isRecorded
        ? ([
            {
              key: "own",
              head: "Men lost",
              form: "count",
              w: 1,
              value: ({ own }) => own.men ?? null,
              bar: false,
            },
            {
              key: "side",
              head: "Own side lost",
              form: "count",
              w: 3,
              value: ({ side }) => side.lost,
            },
            {
              key: "enemy",
              head: "Enemy side lost",
              form: "count",
              w: 3,
              value: ({ enemy }) => enemy.lost,
            },
          ] satisfies Column<OwnWar>[])
        : []),
    ];
  }, [countries, wars, setChosen]);
  const shown = wars.find(({ row }) => row === chosen) ?? wars[0];
  return (
    <div className="grid gap-y-[22px]">
      {wars.length > 1 && (
        <DataTable rows={wars} columns={columns} sort={{ key: "own" }} own={shown.row} />
      )}
      <WarLedger war={shown.war} countries={countries} own={row} explainsScore />
    </div>
  );
}

const TIE_NAMES: Record<RelationKind, string> = {
  unionLeader: "Union leader",
  union: "Union",
  alliance: "Alliance",
  guarantee: "Guarantee",
  royalMarriage: "Marriage",
};

function Relations({ world: { countries, land }, ties }: { world: World; ties: Tie[] }) {
  return (
    <DataTable
      rows={ties}
      subject="country"
      columns={[
        countryColumn(countries, { head: "Relations" }),
        {
          key: "kind",
          head: "Kind",
          form: "text",
          w: 1,
          value: ({ ties: [first, ...more] }) =>
            [TIE_NAMES[first.kind], ...more.map(({ kind }) => TIE_NAMES[kind].toLowerCase())].join(
              ", ",
            ),
        },
        {
          key: "since",
          head: "Since",
          form: "year",
          w: 2,
          value: ({ ties: [{ since }] }) => (since === undefined ? null : yearOf(since)),
          // One for each kind, in the same order
          cell: ({ ties }) => (
            <span className="whitespace-nowrap">
              {[
                ...new Set(
                  ties.map(({ since }) => (since === undefined ? NOT_RECORDED : yearOf(since))),
                ),
              ].join(", ")}
            </span>
          ),
        },
        {
          key: "effective",
          head: "Eff. dev.",
          form: "amount",
          w: 3,
          value: ({ row }) => land.effective[row],
          bar: false,
        },
      ]}
    />
  );
}

function Subjects({ world: { countries, land }, subjects }: { world: World; subjects: Subject[] }) {
  const rows = useMemo(
    () => subjects.map((subject) => ({ ...subject, row: subject.country })),
    [subjects],
  );
  const columns: Column<(typeof rows)[number]>[] = [
    {
      key: "name",
      head: "Subjects",
      form: "text",
      w: 1,
      value: ({ row }) => countries.refs[row].country.name,
      cell: ({ row, subjectType, annexingSince, libertyDesire = 0 }) => (
        <>
          <CountryName country={countries.refs[row]} row={row} />
          <Quiet more={annexingSince !== undefined && ` since ${yearOf(annexingSince)}`}>
            {subjectType}
            {/* Most have none, and the save then leaves it out. */}
            {libertyDesire >= 0.05 && `, ${figure(libertyDesire / 100, "percent")} liberty desire`}
            {annexingSince !== undefined && ", being annexed"}
          </Quiet>
        </>
      ),
    },
    {
      key: "since",
      head: "Since",
      form: "year",
      w: 2,
      value: ({ since }) => (since === undefined ? null : yearOf(since)),
    },
    {
      key: "effective",
      head: "Eff. dev.",
      form: "amount",
      w: 1,
      value: ({ row }) => land.effective[row],
      sum: "add",
      bar: false,
    },
    {
      key: "income",
      head: "Income",
      form: "ducats",
      w: 3,
      value: ({ row }) => countries.income[row],
      sum: "add",
    },
  ];
  return (
    <DataTable
      rows={rows}
      subject="country"
      columns={columns}
      sort={{ key: "effective" }}
      total
      other
    />
  );
}
