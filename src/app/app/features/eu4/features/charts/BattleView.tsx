import { useCallback, useMemo } from "react";
import type { ReactNode } from "react";
import { formatInt } from "@/lib/format";
import { Flag } from "@/features/eu4/components/avatars";
import { useEu4Worker } from "@/features/eu4/worker";
import type { BattleInfo, WarInfo } from "../../worker/module";
import type { BattleSide } from "@/wasm/wasm_eu4";
import { Tooltip } from "@/components/Tooltip";
import { createColumnHelper } from "@/lib/tanstack-table";
import { Table } from "@/components/Table";
import { DataTable } from "@/components/DataTable";
import { Alert } from "@/components/Alert";
import { LoadingState } from "@/components/LoadingState";
import { GameIconSprite } from "../../components/icons";
import { SheetExpansion } from "../../components/SheetExpansion";
import { mapLink, useProvinceOnMap } from "../../hooks/useProvinceOnMap";
import { WarFront } from "./WarFront";
import { forces, warModel } from "./warFront";
import type { WarModel } from "./warFront";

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
  const units = forces(side, naval);
  const stats = side.commander_stats;
  const force = (
    <Tooltip>
      <Tooltip.Trigger asChild>
        <span>
          {formatInt(units)}
          {naval && (units === 1 ? " ship" : " ships")}
        </span>
      </Tooltip.Trigger>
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
        {units > 0 && side.losses >= units ? (
          <>{force} wiped</>
        ) : (
          <>
            {side.losses > 0 && "−"}
            {formatInt(side.losses)} of {force}
          </>
        )}
      </div>
      {side.commander && !stats && (
        <span className="text-xs text-gray-500 dark:text-gray-400">{side.commander}</span>
      )}
      {side.commander && stats && (
        <Tooltip>
          <Tooltip.Trigger asChild>
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {side.commander}{" "}
              <span className="whitespace-nowrap tabular-nums">
                {stats.fire}/{stats.shock}/{stats.maneuver}
              </span>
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

const battleHelper = createColumnHelper<BattleInfo>();
const battleColumns = (naval: boolean) => [
  battleHelper.accessor("date", {
    sortFn: "alphanumeric",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Date" />,
    meta: { className: "no-break" },
  }),

  battleHelper.accessor("name", {
    sortFn: "text",
    header: ({ column }) => (
      <Table.ColumnHeader column={column} title={naval ? "Sea zone" : "Province"} />
    ),
    cell: ({ row }) => (
      <span className="underline decoration-dotted underline-offset-2">{row.original.name}</span>
    ),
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
    cell: ({ row }) => <BattleSideCell side={row.original.attacker} naval={naval} />,
  }),

  battleHelper.accessor("defender.losses", {
    sortFn: "basic",
    header: ({ column }) => (
      <Table.ColumnHeader column={column} className="justify-end" title="Defenders" />
    ),
    cell: ({ row }) => <BattleSideCell side={row.original.defender} naval={naval} />,
  }),
];
const landColumns = battleColumns(false);
const navalColumns = battleColumns(true);

/** The verdict, the winner's spoils on the map and the war's dates */
function WarVerdict({ war, model }: { war: WarInfo; model: WarModel }) {
  const onMap = useProvinceOnMap();
  const [side, camp] =
    war.outcome === "AttackerWon"
      ? [war.attackers, model.attackers]
      : war.outcome === "DefenderWon"
        ? [war.defenders, model.defenders]
        : [null, null];
  const verdict = side
    ? `${side.original.name} won`
    : war.outcome === "WhitePeace"
      ? "White peace"
      : war.endDate
        ? null
        : "Ongoing";
  const spoils = camp?.total.gained.map((x) => x.province_id) ?? [];
  return (
    <p className="tabular-nums">
      {verdict && (
        <span className="font-semibold text-gray-900 dark:text-slate-100">{verdict}</span>
      )}
      {verdict && " · "}
      {spoils.length > 0 && (
        <>
          <button type="button" {...mapLink(onMap, spoils)}>
            {formatInt(spoils.length)} {spoils.length === 1 ? "province" : "provinces"}
          </button>
          {" · "}
        </>
      )}
      {war.startDate} – {war.endDate ?? "now"}
    </p>
  );
}

function Battles({ battles, naval }: { battles: BattleInfo[]; naval: boolean }) {
  const onMap = useProvinceOnMap();
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-lg">
        {naval ? "Naval battles" : "Land battles"}{" "}
        <span className="text-sm text-gray-500 tabular-nums dark:text-slate-400">
          {formatInt(battles.length)}
        </span>
      </h3>
      <DataTable
        columns={naval ? navalColumns : landColumns}
        data={battles}
        initialSorting={[{ id: "date", desc: false }]}
        onRow={{
          hover: (row) => onMap.hover(row?.location ?? null),
          focus: (row) => onMap.focus(row?.location ?? null),
          press: (row) => onMap.go(row.location),
        }}
      />
    </section>
  );
}

function WarReport({ war, model }: { war: WarInfo; model: WarModel }) {
  return (
    <div className="flex flex-col gap-8">
      <WarFront war={war} model={model} />
      {model.landBattles.length > 0 && <Battles battles={model.landBattles} naval={false} />}
      {model.navalBattles.length > 0 && <Battles battles={model.navalBattles} naval={true} />}
    </div>
  );
}

/**
 * A war's report in a sheet over the drawer, open while a war is picked.
 * Without a war, it shows the fallback, if any, and stays open for it.
 */
export function WarReportSheet({
  war,
  onClose,
  onBack,
  opener,
  fallback,
}: {
  war: string | null;
  onClose: () => void;
  onBack?: () => void;
  /** What pressed for the war, for focus to go back to on close */
  opener?: HTMLElement;
  fallback?: { title: ReactNode; body: ReactNode };
}) {
  const { data, error } = useEu4Worker(
    useCallback(
      (worker) => (war === null ? Promise.resolve(null) : worker.eu4GetWarInfo(war)),
      [war],
    ),
  );
  const current = war !== null && data?.name === war ? data : null;
  const model = useMemo(() => current && warModel(current), [current]);
  const report = current && model && { war: current, model };
  return (
    <SheetExpansion
      title={war ?? fallback?.title}
      subtitle={report && <WarVerdict {...report} />}
      open={war !== null || fallback !== undefined}
      onOpenChange={(open) => !open && onClose()}
      onBack={onBack}
      opener={opener}
    >
      {war === null ? (
        fallback?.body
      ) : error ? (
        <Alert.Error msg={error} />
      ) : report ? (
        <WarReport key={war} {...report} />
      ) : (
        <LoadingState />
      )}
    </SheetExpansion>
  );
}
