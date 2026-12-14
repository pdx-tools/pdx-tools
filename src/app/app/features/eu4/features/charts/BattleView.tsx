import { useCallback, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type * as echarts from "echarts/core";
import { cx } from "class-variance-authority";
import { formatFloat, formatInt } from "@/lib/format";
import { Flag } from "@/features/eu4/components/avatars";
import { useEu4Worker } from "@/features/eu4/worker";
import type { BattleInfo, WarInfo, WarParticipant } from "../../worker/module";
import type { BattleSide, FortFall, ProvinceConquer } from "@/wasm/wasm_eu4";
import { Tooltip } from "@/components/Tooltip";
import { createColumnHelper } from "@/lib/tanstack-table";
import { Table } from "@/components/Table";
import { DataTable } from "@/components/DataTable";
import { Alert } from "@/components/Alert";
import { LoadingState } from "@/components/LoadingState";
import { ToggleGroup } from "@/components/ToggleGroup";
import { GameIconSprite } from "../../components/icons";
import { useProvinceOnMap } from "../../hooks/useProvinceOnMap";
import { WarSideLeader } from "./WarSideLeader";
import { BattleTimeline } from "./BattleTimeline";
import { divergingPoles } from "@/components/viz/echartsTheme";
import { addDays, formatIsoDate, parseDate } from "@/features/timeline/date";
import { check } from "@/lib/isPresent";

const noFortFalls: FortFall[] = [];
const noBattles: BattleInfo[] = [];
const month = (date: string) => date.slice(0, date.lastIndexOf("-"));

type OnMap = ReturnType<typeof useProvinceOnMap>;

/** A button's props that light provinces on the map and go to them when pressed. */
const mapLink = (onMap: OnMap, provinces: number[]) => ({
  className:
    "cursor-pointer underline decoration-dotted underline-offset-2 hover:decoration-solid focus-visible:outline-2 focus-visible:outline-sky-600",
  onMouseEnter: () => onMap.hover(provinces),
  onMouseLeave: () => onMap.hover(null),
  onFocus: () => onMap.focus(provinces),
  onBlur: () => onMap.focus(null),
  onClick: () => onMap.go(provinces),
});

function MapCount({
  provinces,
  count,
  onMap,
}: {
  provinces: number[];
  count: number;
  onMap: OnMap;
}) {
  if (provinces.length === 0) {
    return formatInt(count);
  }

  return (
    <button type="button" {...mapLink(onMap, provinces)}>
      {formatInt(count)}
    </button>
  );
}

function ProvinceCount({ provinces, onMap }: { provinces: ProvinceConquer[]; onMap: OnMap }) {
  if (provinces.length === 0) {
    return "—";
  }

  return (
    <Tooltip>
      <Tooltip.Trigger
        {...mapLink(
          onMap,
          provinces.map((x) => x.province_id),
        )}
      >
        {formatInt(provinces.length)}
      </Tooltip.Trigger>
      <Tooltip.Content>
        <ul>
          {provinces.map((x) => (
            <li key={x.province_id}>{x.name}</li>
          ))}
        </ul>
      </Tooltip.Content>
    </Tooltip>
  );
}

function ShareBar({ share, children }: { share: number; children: ReactNode }) {
  return (
    <Tooltip>
      <Tooltip.Trigger className="flex w-full items-center gap-2">
        <span className="h-1.5 grow rounded-full bg-gray-200 dark:bg-gray-700">
          <span
            className="block h-1.5 rounded-full bg-gray-500 dark:bg-gray-400"
            style={{ width: `${share * 100}%` }}
          />
        </span>
        <span className="w-10 text-right tabular-nums">{formatInt(share * 100)}%</span>
      </Tooltip.Trigger>
      <Tooltip.Content>{children}</Tooltip.Content>
    </Tooltip>
  );
}

type ParticipantRow = WarParticipant & {
  side: "Attackers" | "Defenders";
  rowSpan: number;
  lossesShare: number;
  gains: ProvinceConquer[];
  /** Where the member's time in the war starts and ends, as fractions of the war */
  span: [number, number];
  partial: boolean;
};

function WarSpan({ row }: { row: ParticipantRow }) {
  const { joined, exited, span, partial } = row;
  return (
    <Tooltip>
      <Tooltip.Trigger className="flex flex-col items-start gap-1">
        <span className="relative h-1.5 w-24 shrink-0 rounded-full bg-gray-200 dark:bg-gray-700">
          <span
            className={cx("absolute h-1.5 min-w-1.5 rounded-full", !partial && "opacity-40")}
            style={{
              left: `${span[0] * 100}%`,
              width: `${(span[1] - span[0]) * 100}%`,
              backgroundColor: row.side === "Attackers" ? divergingPoles.warm : divergingPoles.cool,
            }}
          />
        </span>
        {partial && (
          <span className="text-xs text-gray-500 tabular-nums dark:text-gray-400">
            {month(joined)} – {exited ? month(exited) : ""}
          </span>
        )}
      </Tooltip.Trigger>
      <Tooltip.Content>
        {joined} – {exited ?? ""}
      </Tooltip.Content>
    </Tooltip>
  );
}

const participantHelper = createColumnHelper<ParticipantRow>();
const participantColumns = (onMap: OnMap) => [
  participantHelper.accessor("side", {
    header: "Side",
    meta: { className: "align-top" },
  }),

  participantHelper.accessor("country.name", {
    header: "Country",
    cell: ({ row }) => (
      <Flag size="xs" tag={row.original.country.tag} name={row.original.country.name} />
    ),
  }),

  participantHelper.accessor("joined", {
    header: "In war",
    meta: { className: "no-break" },
    cell: ({ row }) => <WarSpan row={row.original} />,
  }),

  participantHelper.group({
    header: "Share of side",
    columns: [
      participantHelper.accessor("participationPercent", {
        header: "Participation",
        meta: { className: "w-32" },
        cell: ({ row }) => (
          <ShareBar share={row.original.participationPercent}>
            {formatFloat(row.original.participation)}
          </ShareBar>
        ),
      }),

      participantHelper.accessor("lossesShare", {
        header: "Losses",
        meta: { className: "w-32" },
        cell: ({ row }) => (
          <ShareBar share={row.original.lossesShare}>
            <p>Battle: {formatInt(row.original.losses.landTotalBattle)}</p>
            <p>Attrition: {formatInt(row.original.losses.landTotalAttrition)}</p>
          </ShareBar>
        ),
      }),
    ],
  }),

  participantHelper.accessor((x) => x.gains.length, {
    id: "provinces",
    header: "Provinces",
    meta: { className: "text-right" },
    cell: ({ row }) => <ProvinceCount provinces={row.original.gains} onMap={onMap} />,
  }),
];

function UnitCount({
  icon,
  count,
}: {
  icon: Parameters<typeof GameIconSprite>[0]["src"];
  count: number;
}) {
  return count > 0 ? (
    <li className="flex items-center gap-2">
      <GameIconSprite src={icon} />
      {formatInt(count)}
    </li>
  ) : null;
}

function BattleSideCell({ side, naval }: { side: BattleSide; naval: boolean }) {
  const forces = naval
    ? side.heavy_ship + side.light_ship + side.galley + side.transport
    : side.infantry + side.cavalry + side.artillery;
  const stats = side.commander_stats;
  const force = (
    <Tooltip>
      <Tooltip.Trigger>{formatInt(forces)}</Tooltip.Trigger>
      <Tooltip.Content>
        <ul>
          {naval ? (
            <>
              <UnitCount icon="heavy_ship" count={side.heavy_ship} />
              <UnitCount icon="light_ship" count={side.light_ship} />
              <UnitCount icon="galley" count={side.galley} />
              <UnitCount icon="transport" count={side.transport} />
            </>
          ) : (
            <>
              <UnitCount icon="infantry" count={side.infantry} />
              <UnitCount icon="cavalry" count={side.cavalry} />
              <UnitCount icon="artillery" count={side.artillery} />
            </>
          )}
        </ul>
      </Tooltip.Content>
    </Tooltip>
  );
  return (
    <div className="flex flex-col items-end">
      <div className="no-break tabular-nums">
        {forces > 0 && side.losses >= forces ? (
          <>{force} wiped</>
        ) : (
          <>
            −{formatInt(side.losses)} of {force}
          </>
        )}
      </div>
      {side.commander && !stats && (
        <span className="text-xs text-gray-500 dark:text-gray-400">{side.commander}</span>
      )}
      {side.commander && stats && (
        <Tooltip>
          <Tooltip.Trigger className="text-xs text-gray-500 dark:text-gray-400">
            {side.commander}{" "}
            <span className="whitespace-nowrap tabular-nums">
              {stats.fire}/{stats.shock}/{stats.maneuver}
            </span>
          </Tooltip.Trigger>
          <Tooltip.Content>
            <dl className="grid grid-cols-[auto_auto] gap-x-3">
              <dt>Fire</dt>
              <dd className="text-right">{stats.fire}</dd>
              <dt>Shock</dt>
              <dd className="text-right">{stats.shock}</dd>
              <dt>Maneuver</dt>
              <dd className="text-right">{stats.maneuver}</dd>
            </dl>
          </Tooltip.Content>
        </Tooltip>
      )}
    </div>
  );
}

const isNaval = (x: BattleInfo) =>
  x.attacker.infantry + x.attacker.cavalry + x.attacker.artillery === 0;

const battleHelper = createColumnHelper<BattleInfo>();
const battleColumns = [
  battleHelper.accessor("date", {
    sortFn: "alphanumeric",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Date" />,
    meta: { className: "no-break" },
  }),

  battleHelper.accessor("name", {
    sortFn: "text",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Province" />,
  }),

  battleHelper.accessor((x) => (x.attackerWon ? x.attacker : x.defender).country.name, {
    id: "victor",
    sortFn: "text",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Victor" />,
    cell: ({ row }) => {
      const { country } = row.original.attackerWon ? row.original.attacker : row.original.defender;
      return <Flag size="xs" tag={country.tag} name={country.name} />;
    },
  }),

  battleHelper.accessor("attacker.losses", {
    sortFn: "basic",
    header: ({ column }) => (
      <Table.ColumnHeader column={column} className="justify-end" title="Attackers" />
    ),
    cell: ({ row }) => (
      <BattleSideCell side={row.original.attacker} naval={isNaval(row.original)} />
    ),
  }),

  battleHelper.accessor("defender.losses", {
    sortFn: "basic",
    header: ({ column }) => (
      <Table.ColumnHeader column={column} className="justify-end" title="Defenders" />
    ),
    cell: ({ row }) => (
      <BattleSideCell side={row.original.defender} naval={isNaval(row.original)} />
    ),
  }),
];

function participantRows(
  war: WarInfo,
  end: string,
  side: ParticipantRow["side"],
  members: WarParticipant[],
): ParticipantRow[] {
  const sideLosses = members.reduce((acc, x) => acc + x.losses.landTotal, 0);
  const [start, stop] = [Date.parse(war.startDate), Date.parse(end)];
  const fraction = (date: string) =>
    Math.min(1, Math.max(0, (Date.parse(date) - start) / (stop - start)));
  return members
    .toSorted((a, b) => b.participationPercent - a.participationPercent)
    .map((x, i) => ({
      ...x,
      side,
      rowSpan: i === 0 ? members.length : 0,
      lossesShare: sideLosses > 0 ? x.losses.landTotal / sideLosses : 0,
      gains: war.provinceChanges.filter((change) => change.to.tag === x.country.tag),
      span: [fraction(x.joined), x.exited ? fraction(x.exited) : 1],
      partial: x.joined > war.startDate || (x.exited !== undefined && x.exited < end),
    }));
}

function WarReport({ war }: { war: WarInfo }) {
  const onMap = useProvinceOnMap();
  const columns = useMemo(() => participantColumns(onMap), [onMap]);
  const timeline = useRef<echarts.ECharts | null>(null);
  const end = war.endDate ?? formatIsoDate(addDays(check(parseDate(war.startDate)), war.days));
  const landBattles = war.battles.filter((x) => !isNaval(x));
  const navalBattles = war.battles.filter(isNaval);
  const hasLand = landBattles.length > 0 || war.fortFalls.length > 0;
  const [domain, setDomain] = useState(hasLand ? "land" : "naval");
  const battles = domain === "land" ? landBattles : navalBattles;
  const fortFalls = domain === "land" ? war.fortFalls : noFortFalls;
  // Too few battles to chart leaves the timeline its fort lane
  const charted = battles.length >= 3 ? battles : noBattles;

  const sides = [war.attackers, war.defenders].map((side, i) => {
    const tags = new Set(side.members.map((x) => x.country.tag));
    const sum = (f: (x: WarParticipant) => number) =>
      side.members.reduce((acc, x) => acc + f(x), 0);
    const forts = war.fortFalls.filter((x) => tags.has(x.takenBy.tag));
    const won = (x: BattleInfo) => x.attackerWon === (i === 0);
    return {
      side,
      battlesWon: war.battles.filter(won).length,
      battleProvinces: [...new Set(landBattles.filter(won).map((x) => x.location))],
      forts: forts.length,
      fortProvinces: [...new Set(forts.map((x) => x.provinceId))],
      battleLosses: sum((x) => x.losses.landTotalBattle),
      attritionLosses: sum((x) => x.losses.landTotalAttrition),
      shipsLost: sum((x) => x.losses.navyTotal),
      provinces: war.provinceChanges.filter((x) => tags.has(x.to.tag)),
    };
  });

  const measures: [string, (x: (typeof sides)[number]) => ReactNode][] = [
    [
      "Battles won",
      (x) => <MapCount provinces={x.battleProvinces} count={x.battlesWon} onMap={onMap} />,
    ],
    [
      "Forts captured",
      (x) => <MapCount provinces={x.fortProvinces} count={x.forts} onMap={onMap} />,
    ],
    ["Provinces taken", (x) => <ProvinceCount provinces={x.provinces} onMap={onMap} />],
    ["Men lost in battle", (x) => formatInt(x.battleLosses)],
    ["Men lost to attrition", (x) => formatInt(x.attritionLosses)],
    ...(sides.some((x) => x.shipsLost > 0)
      ? [["Ships lost", (x) => formatInt(x.shipsLost)] satisfies (typeof measures)[number]]
      : []),
  ];

  const participants = [
    ...participantRows(war, end, "Attackers", war.attackers.members),
    ...participantRows(war, end, "Defenders", war.defenders.members),
  ];

  return (
    <div className="flex flex-col gap-8">
      <p className="tabular-nums">
        {war.startDate} – {war.endDate}
        {war.outcome === "WhitePeace" && " · White peace"}
        {war.outcome === "AttackerWon" && ` · ${war.attackers.original.name} won`}
        {war.outcome === "DefenderWon" && ` · ${war.defenders.original.name} won`}
      </p>

      <Table>
        <Table.Header>
          <Table.Row>
            <Table.Head />
            {sides.map(({ side }) => (
              <Table.Head key={side.original.tag}>
                <div className="flex justify-end">
                  <WarSideLeader side={side} />
                </div>
              </Table.Head>
            ))}
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {measures.map(([label, value]) => (
            <Table.Row key={label}>
              <Table.Cell>{label}</Table.Cell>
              {sides.map((x) => (
                <Table.Cell key={x.side.original.tag} className="text-right tabular-nums">
                  {value(x)}
                </Table.Cell>
              ))}
            </Table.Row>
          ))}
        </Table.Body>
      </Table>

      <section className="flex flex-col gap-2">
        <h3 className="text-lg">Participants</h3>
        <DataTable columns={columns} data={participants} enableSorting={false} />
      </section>

      {(war.battles.length > 0 || war.fortFalls.length > 0) && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center gap-4">
            <h3 className="text-lg">Battles</h3>
            {hasLand && navalBattles.length > 0 && (
              <ToggleGroup
                type="single"
                className="inline-flex rounded-md bg-gray-100 p-1 dark:bg-slate-800"
                value={domain}
                onValueChange={(value) => value && setDomain(value)}
                aria-label="Battle kind"
              >
                <ToggleGroup.Item variant="segment" value="land">
                  Land
                </ToggleGroup.Item>
                <ToggleGroup.Item variant="segment" value="naval">
                  Naval
                </ToggleGroup.Item>
              </ToggleGroup>
            )}
          </div>
          {(charted.length > 0 || fortFalls.length > 0) && (
            <BattleTimeline
              key={`timeline-${domain}`}
              war={war}
              end={end}
              battles={charted}
              fortFalls={fortFalls}
              onMap={onMap}
              chartRef={timeline}
            />
          )}
          {battles.length > 0 && (
            <DataTable
              key={domain}
              columns={battleColumns}
              data={battles}
              initialSorting={[{ id: "date", desc: false }]}
              onRow={{
                hover: (row) => {
                  onMap.hover(row?.location ?? null);
                  // Only charted battles have a tip, and hiding one lets go
                  // of the map, so an uncharted row leaves the chart be
                  const dataIndex = row ? charted.indexOf(row) : -1;
                  if (!row) {
                    timeline.current?.dispatchAction({ type: "hideTip" });
                  } else if (dataIndex >= 0) {
                    timeline.current?.dispatchAction({
                      type: "showTip",
                      seriesIndex: 0,
                      dataIndex,
                    });
                  }
                },
                focus: (row) => onMap.focus(row?.location ?? null),
                press: (row) => onMap.go(row.location),
              }}
            />
          )}
        </section>
      )}
    </div>
  );
}

export const BattleView = ({ warName }: { warName: string }) => {
  const { data, error } = useEu4Worker(
    useCallback((worker) => worker.eu4GetWarInfo(warName), [warName]),
  );

  if (error) {
    return <Alert.Error msg={error} />;
  }

  return data?.name === warName ? <WarReport key={warName} war={data} /> : <LoadingState />;
};
