import { DataTable } from "@/components/panel/DataTable";
import type { Column } from "@/components/panel/DataTable";
import { NameLink, Swatch } from "@/components/panel/names";
import { Columns, Panel } from "@/components/panel/Panel";
import { VersusBars } from "@/components/panel/TwoSidedBars";
import type { VersusRow } from "@/components/panel/TwoSidedBars";
import { useSaveRead } from "@/hooks/useSaveRead";
import { formatPlateDate, MONTH_ABBR } from "@/lib/gameDate";
import type { CityRow, MemberRow, WarRow } from "@/wasm/wasm_hoi4";
import { useOpen } from "../panel";
import { useHoi4 } from "../store/hoi4Store";
import { CountryFlag, CountryName } from "./CountryFlag";
import { FactoriesAvailable } from "./Factories";
import { warName } from "./pages";
import { useColorOf } from "./useColorOf";
import { Stack } from "./World";

/** With fewer ships lost than this by both sides, they say nothing of the war. */
const LEAST_SUNK = 100;

type Group = { title: string; rows: VersusRow[] };

export function WarPanel({ row }: { row: number }) {
  const engine = useHoi4((state) => state.engine);
  const { countries, wars } = useHoi4((state) => state.summary);
  const { data } = useSaveRead(engine, ({ queries }) => queries.getSideFactories(row), [row]);
  const colorOf = useColorOf();
  const open = useOpen();
  const war = wars[row];
  const [left, right] = war.sides;

  const memberOf = (row: number) => ({
    row,
    name: countries[row].name,
    emblem: <CountryFlag country={countries[row]} />,
  });
  /** A measure of each member, whose sum is that of the side unless `totals` says another */
  const measure = (
    label: string,
    of: (member: MemberRow) => number | null,
    more: Partial<VersusRow> & { keptOf?: (member: MemberRow) => number | null } = {},
  ): VersusRow => {
    const { keptOf, ...rest } = more;
    const parts = ({ members }: WarRow["sides"][number]) =>
      members.map((member) => ({
        member: memberOf(member.row),
        amount: of(member) ?? 0,
        kept: keptOf && (keptOf(member) ?? 0),
      }));
    const total = ({ members }: WarRow["sides"][number]) =>
      members.reduce((sum, member) => sum + (of(member) ?? 0), 0);
    return {
      label,
      totals: [total(left), total(right)],
      parts: [parts(left), parts(right)],
      ...rest,
    };
  };
  const withAtLeast = (least: number, rows: VersusRow[]) =>
    rows.filter(({ totals: [a, b] }) => (a ?? 0) + (b ?? 0) >= least);

  const { sunkSince } = war;
  const groups: Group[] = [
    {
      title: "",
      rows: withAtLeast(1, [
        measure("Provinces taken", ({ taken }) => taken, {
          totals: [left.taken, right.taken],
          kept: [left.held ?? 0, right.held ?? 0],
          keptOf: ({ held }) => held,
        }),
      ]),
    },
    {
      title: "All fronts",
      rows: withAtLeast(1, [
        measure("Men in divisions", ({ men }) => men),
        measure("Planes", ({ planes }) => planes),
      ]),
    },
    {
      title: sunkSince ? `At sea since ${MONTH_ABBR[sunkSince.month]} ${sunkSince.year}` : "At sea",
      rows: withAtLeast(LEAST_SUNK, [
        measure("Ships lost", ({ shipsLost }) => shipsLost),
        measure("Convoys lost", ({ convoysLost }) => convoysLost),
      ]),
    },
  ].filter(({ rows }) => rows.length > 0);

  const versus = (groups: Group[]) => {
    const inPart = new Set(
      groups
        .flatMap(({ rows }) => rows.flatMap(({ parts }) => parts.flat()))
        .filter(({ amount }) => amount > 0)
        .map(({ member }) => member.row),
    );
    const side = ({ side: { brief, color, country }, members }: WarRow["sides"][number]) => ({
      name: brief,
      color: colorOf(color),
      members: members.filter(({ row }) => inPart.has(row)).map(({ row }) => memberOf(row)),
      onOpen: country === null ? undefined : () => open.country(country),
    });
    return (
      <VersusBars
        sides={[side(left), side(right)]}
        groups={groups}
        onOpen={(row) => open.country(row)}
      />
    );
  };

  return (
    <Panel name={warName(war)} scope={`Since ${formatPlateDate(war.start)}`}>
      <Columns>
        <Stack>
          {versus([{ title: "", rows: [measure("Men lost", ({ lost }) => lost)] }])}
          <FactoriesAvailable chart={data} kind="side" />
          {groups.length > 0 && versus(groups)}
        </Stack>
        <Stack>
          <Members war={war} />
          {war.cities.length > 0 && <Cities cities={war.cities} />}
        </Stack>
      </Columns>
    </Panel>
  );
}

type SidedMember = MemberRow & { color: string };

function Members({ war }: { war: WarRow }) {
  const { countries, isOwnMap } = useHoi4((state) => state.summary);
  const colorOf = useColorOf();
  const rows = war.sides
    .flatMap(({ side, members }) =>
      members.map((member): SidedMember => ({ ...member, color: colorOf(side.color) })),
    )
    .filter(({ lost, enemyLost, taken }) => lost || enemyLost || taken);
  if (rows.length === 0) return null;
  const columns: Column<SidedMember>[] = [
    {
      key: "name",
      head: "Countries",
      form: "text",
      w: 1,
      value: ({ row }) => countries[row].name,
      cell: ({ row, color }) => (
        <>
          <Swatch color={color} />
          <CountryName row={row} />
        </>
      ),
    },
    {
      key: "lost",
      head: "Losses",
      form: "count",
      w: 1,
      value: ({ lost }) => lost,
      bar: false,
    },
    { key: "enemyLost", head: "Enemy losses", form: "count", w: 1, value: (x) => x.enemyLost },
  ];
  if (isOwnMap)
    columns.push({
      key: "taken",
      head: "Provinces taken",
      form: "count",
      w: 3,
      value: ({ taken }) => taken,
    });
  return (
    <DataTable rows={rows} columns={columns} sort={{ key: "lost" }} subject="country" first={6} />
  );
}

function Cities({ cities }: { cities: readonly CityRow[] }) {
  const { countries } = useHoi4((state) => state.summary);
  const open = useOpen();
  const rows = cities.map((city) => ({ ...city, row: city.location }));
  return (
    <DataTable
      rows={rows}
      columns={[
        {
          key: "name",
          head: "Cities",
          form: "text",
          w: 1,
          value: ({ name }) => name,
          cell: (city) => (
            <NameLink onOpen={() => open.city(city, city.holder)}>{city.name}</NameLink>
          ),
        },
        {
          key: "points",
          head: "Victory points",
          form: "count",
          w: 1,
          value: ({ points }) => points,
          bar: false,
        },
        { key: "takenBy", head: "Taken by", form: "text", w: 1, value: ({ takenBy }) => takenBy },
        {
          key: "holder",
          head: "Held by",
          form: "text",
          w: 1,
          value: ({ holder }) => countries[holder].name,
          cell: ({ holder }) => (
            <>
              <CountryFlag country={countries[holder]} size={24} />
              <span className="truncate">{countries[holder].name}</span>
            </>
          ),
        },
      ]}
      sort={{ key: "points" }}
      first={6}
    />
  );
}
