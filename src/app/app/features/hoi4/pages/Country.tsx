import { cx } from "class-variance-authority";
import { DataTable } from "@/components/panel/DataTable";
import type { Column } from "@/components/panel/DataTable";
import { Facts } from "@/components/panel/Facts";
import type { Fact } from "@/components/panel/Facts";
import { figure } from "@/components/panel/forms";
import { NameLink } from "@/components/panel/names";
import { useKept } from "@/components/panel/nav";
import { Columns, Panel, Section, Value } from "@/components/panel/Panel";
import { useSaveRead } from "@/hooks/useSaveRead";
import { formatPlateDate } from "@/lib/gameDate";
import type { CountryPage, CountryRow, EnemyRow, Figure, LostLandRow } from "@/wasm/wasm_hoi4";
import { useOpen } from "../panel";
import { useHoi4 } from "../store/hoi4Store";
import { CountryFlag, CountryName } from "./CountryFlag";
import { FactoriesAvailable } from "./Factories";
import { playersOf } from "./pages";
import type { City } from "./pages";
import { Wars } from "./Wars";
import { Stack } from "./World";

export function CountryPanel({ row }: { row: number }) {
  const engine = useHoi4((state) => state.engine);
  const country = useHoi4((state) => state.summary.countries[row]);
  const { data } = useSaveRead(engine, ({ queries }) => queries.getCountryPage(row), [row]);
  const [city] = useKept<City | null>("city", null);
  const head = {
    name: country.name,
    emblem: <CountryFlag country={country} size={48} />,
    scope: useStanding(country),
    about: city && (
      <>
        <b className="text-[15px] font-semibold text-ink">{city.name}</b> {"\u00b7"}{" "}
        {figure(city.points, "count")} victory points
      </>
    ),
  };
  if (!data) return <Panel {...head} />;
  const summary = <Summary country={country} page={data} />;
  if (data.enemies.length === 0) return <Panel {...head}>{summary}</Panel>;
  return (
    <Panel
      {...head}
      tabs={[
        { id: "summary", label: "Summary", body: summary },
        { id: "enemies", label: "Enemies", body: <Enemies enemies={data.enemies} /> },
      ]}
    />
  );
}

/** Who plays it, whose it is and what became of it. Null when there is nothing to say. */
function useStanding(country: CountryRow) {
  const summary = useHoi4((state) => state.summary);
  const { countries } = summary;
  const open = useOpen();
  const { row, overlord, faction, capitulated } = country;
  const players = playersOf(summary, row);
  const parts = [
    ...(players.length > 0 ? [players.join(", ")] : []),
    ...(overlord === null
      ? []
      : [
          <>
            Subject of{" "}
            <NameLink onOpen={() => open.country(overlord)}>{countries[overlord].name}</NameLink>
          </>,
        ]),
    ...(faction ? [faction] : []),
    ...(capitulated ? [`Capitulated ${formatPlateDate(capitulated)}`] : []),
  ];
  if (parts.length === 0) return null;
  return parts.map((part, i) => (
    <span key={i}>
      {i > 0 && " \u00b7 "}
      {part}
    </span>
  ));
}

function Summary({ country, page }: { country: CountryRow; page: CountryPage }) {
  const engine = useHoi4((state) => state.engine);
  const { wars } = useHoi4((state) => state.summary);
  const open = useOpen();
  const { row } = country;
  const { mainEnemy, lostLand } = page;
  const { data: chart } = useSaveRead(
    engine,
    ({ queries }) => queries.getCountryFactories(mainEnemy === null ? [row] : [row, mainEnemy]),
    [row, mainEnemy],
  );
  const short = shortages(page);
  return (
    <Columns>
      <Stack>
        <Wars wars={page.wars.map((war) => wars[war])} lit={row} />
        <Forces page={page} />
      </Stack>
      <Stack>
        {short.length > 0 && (
          <Section title="Shortages">
            <Facts title="Shortages" rows={short} />
          </Section>
        )}
        <FactoriesAvailable chart={chart} kind="country" />
        {lostLand.length > 0 && <LostLand rows={lostLand} />}
        <p className="text-ink-2">
          <NameLink onOpen={() => open.script(row)}>Script values</NameLink>
        </p>
      </Stack>
    </Columns>
  );
}

function shortages({ menMissing, fuel, missing }: CountryPage): Fact[] {
  const count = (value: number) => figure(value, "count");
  return [
    ...(menMissing === null ? [] : [{ label: "Men", value: menMissing, form: "count" as const }]),
    ...(fuel === null
      ? []
      : [{ label: "Fuel left", value: `${count(fuel.left)} of ${count(fuel.capacity)}` }]),
    ...(missing.length === 0
      ? []
      : [
          {
            label: "Resources",
            value: missing
              .map(({ name, units }) => `${count(units)} ${name.toLowerCase()}`)
              .join(", "),
          },
        ]),
  ];
}

const FIGURES: Record<Figure, { label: string; group?: string }> = {
  divisions: { label: "Divisions" },
  men: { label: "Men in divisions" },
  planes: { label: "Planes" },
  ships: { label: "Ships" },
  civilian: { label: "Civilian", group: "Factories" },
  military: { label: "Military", group: "Factories" },
  dockyards: { label: "Dockyards", group: "Factories" },
  tanks: { label: "Tanks", group: "Made" },
  fighters: { label: "Fighters", group: "Made" },
  artillery: { label: "Artillery", group: "Made" },
  infantry: { label: "Infantry equipment", group: "Made" },
};

/** What the country has beside what its main enemy has, and its rank among all */
function Forces({ page: { forces, mainEnemy } }: { page: CountryPage }) {
  const { countries } = useHoi4((state) => state.summary);
  if (forces.length === 0) return null;
  const enemy = mainEnemy === null ? null : countries[mainEnemy].name;
  const head = "h-8 border-b border-rule text-[12px] font-normal text-ink-2";
  const right = "max-w-[112px] truncate pl-3.5 text-right font-game-num tabular-nums";
  return (
    <table className="w-full">
      <thead>
        <tr>
          <th
            scope="col"
            className={cx(head, "w-full text-left text-[14px]! font-semibold! text-ink!")}
          >
            Forces
          </th>
          <th scope="col" className={cx(head, right)}>
            <span className={cx(enemy === null && "sr-only")}>Own</span>
          </th>
          {enemy !== null && (
            <th scope="col" className={cx(head, right)}>
              {enemy}
            </th>
          )}
          <th scope="col" className={cx(head, right, "whitespace-nowrap")}>
            Rank
          </th>
        </tr>
      </thead>
      <tbody className="border-b border-rule">
        {forces.map(({ figure: key, own, enemy: theirs, rank }, i) => {
          const { label, group } = FIGURES[key];
          const isFirst = group && (i === 0 || FIGURES[forces[i - 1].figure].group !== group);
          return [
            isFirst && (
              <tr key={group}>
                <th
                  colSpan={enemy === null ? 3 : 4}
                  scope="rowgroup"
                  className="h-[26px] border-b border-hair text-left text-[12px] font-normal text-ink-2"
                >
                  {group}
                </th>
              </tr>
            ),
            <tr key={key} className="h-7 border-b border-hair last:border-0">
              <th scope="row" className="text-left font-normal whitespace-nowrap">
                {label}
              </th>
              <td className={right}>
                <Value value={own} form="count" />
              </td>
              {enemy !== null && (
                <td className={right}>
                  <Value value={theirs} form="count" />
                </td>
              )}
              <td className={right}>
                <Value value={rank} form="rank" />
              </td>
            </tr>,
          ];
        })}
      </tbody>
    </table>
  );
}

function LostLand({ rows }: { rows: LostLandRow[] }) {
  const { countries, isOwnMap } = useHoi4((state) => state.summary);
  const factories: Column<LostLandRow> = {
    key: "factories",
    head: "Factories",
    form: "count",
    w: 1,
    value: (x) => x.factories,
  };
  return (
    <DataTable
      rows={rows}
      columns={[
        {
          key: "name",
          head: "Occupied by",
          form: "text",
          w: 1,
          value: ({ row }) => countries[row].name,
          cell: ({ row }) => <CountryName row={row} />,
        },
        {
          key: "places",
          head: isOwnMap ? "Provinces" : "States",
          form: "count",
          w: 1,
          value: ({ places }) => places,
          bar: false,
        },
        ...(rows.some(({ factories }) => factories !== null) ? [factories] : []),
      ]}
      sort={{ key: "places" }}
      noun="countries"
      subject="country"
      first={8}
    />
  );
}

function Enemies({ enemies }: { enemies: EnemyRow[] }) {
  const { countries, isOwnMap } = useHoi4((state) => state.summary);
  const columns: Column<EnemyRow>[] = [
    {
      key: "name",
      head: "Enemies",
      form: "text",
      w: 1,
      value: ({ row }) => countries[row].name,
      cell: ({ row }) => <CountryName row={row} />,
    },
    { key: "lost", head: "Own losses", form: "count", w: 1, value: (x) => x.lost, bar: false },
    { key: "enemyLost", head: "Their losses", form: "count", w: 1, value: (x) => x.enemyLost },
  ];
  if (isOwnMap)
    columns.push(
      { key: "taken", head: "Provinces taken", form: "count", w: 3, value: (x) => x.taken },
      { key: "takenFrom", head: "Provinces lost", form: "count", w: 3, value: (x) => x.takenFrom },
    );
  return (
    <DataTable
      rows={enemies}
      columns={columns}
      sort={{ key: "lost" }}
      subject="country"
      first={14}
    />
  );
}
