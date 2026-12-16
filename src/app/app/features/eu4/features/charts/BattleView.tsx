import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { formatInt } from "@/lib/format";
import { Flag } from "@/features/eu4/components/avatars";
import { divergingPoles } from "@/components/viz/echartsTheme";
import { useEu4Worker } from "@/features/eu4/worker";
import type { BattleInfo } from "../../worker/module";
import type { BattleSide } from "@/wasm/wasm_eu4";
import { Tooltip } from "@/components/Tooltip";
import { createColumnHelper } from "@/lib/tanstack-table";
import { Table } from "@/components/Table";
import { DataTable } from "@/components/DataTable";
import { Alert } from "@/components/Alert";
import { LoadingState } from "@/components/LoadingState";
import { GameIconSprite } from "../../components/icons";
import { SheetExpansion } from "../../components/SheetExpansion";
import { useProvinceOnMap } from "../../hooks/useProvinceOnMap";
import { PeaceProvinces, WarFront } from "./WarFront";
import { forces, markBattles, shipsLost, warModel } from "./warModel";
import type { FrontFocus, WarModel } from "./warModel";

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

/** A land battle side's men lost of its regiments, whose tooltip has their kinds */
function LandLosses({ side }: { side: BattleSide }) {
  const units = forces(side);
  const force = (
    <Tooltip>
      <Tooltip.Trigger asChild>
        <span>{formatInt(units)}</span>
      </Tooltip.Trigger>
      <Tooltip.Content>
        <ul>
          <UnitCount icon="infantry" count={side.infantry} />
          <UnitCount icon="cavalry" count={side.cavalry} />
          <UnitCount icon="artillery" count={side.artillery} />
        </ul>
      </Tooltip.Content>
    </Tooltip>
  );
  return units > 0 && side.losses >= units ? (
    <>{force} wiped</>
  ) : (
    <>
      {side.losses > 0 && "−"}
      {formatInt(side.losses)} of {force}
    </>
  );
}

function BattleSideCell({ side, naval }: { side: BattleSide; naval: boolean }) {
  const stats = side.commander_stats;
  return (
    <div className="flex flex-col items-end text-right">
      <div className="no-break tabular-nums">
        {naval ? shipsLost(side.losses) : <LandLosses side={side} />}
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

/** The battles in the front's focus, whose rows stand out */
const FocusedBattles = createContext<ReadonlySet<BattleInfo>>(new Set());

/** A battle's date, which marks its row while the battle is in focus */
function BattleDate({ battle }: { battle: BattleInfo }) {
  const focused = use(FocusedBattles).has(battle);
  return <span data-focused={focused || undefined}>{battle.date}</span>;
}

const battleHelper = createColumnHelper<BattleInfo>();
const battleColumns = (naval: boolean) => [
  battleHelper.accessor("date", {
    sortFn: "alphanumeric",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Date" />,
    cell: ({ row }) => <BattleDate battle={row.original} />,
    meta: { className: "no-break" },
  }),

  battleHelper.accessor("name", {
    sortFn: "text",
    header: ({ column }) => (
      <Table.ColumnHeader column={column} title={naval ? "Sea zone" : "Province"} />
    ),
    // The map can go to a sea zone but can't light one, so it isn't dotted
    cell: ({ row }) =>
      naval ? (
        row.original.name
      ) : (
        <span className="underline decoration-dotted underline-offset-2">{row.original.name}</span>
      ),
  }),

  battleHelper.accessor((x) => (x.attackerWon ? x.attacker : x.defender).country.name, {
    id: "victor",
    sortFn: "text",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Victor" />,
    // A dot in the chart's color of the victor's camp
    cell: ({ row }) => {
      const { attackerWon } = row.original;
      const { country } = attackerWon ? row.original.attacker : row.original.defender;
      return (
        <span className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: attackerWon ? divergingPoles.warm : divergingPoles.cool }}
          />
          <span className="sr-only">{attackerWon ? "Attackers:" : "Defenders:"}</span>
          <Flag size="xs" tag={country.tag} name={country.name} />
        </span>
      );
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
function WarVerdict({ model }: { model: WarModel }) {
  const { war } = model;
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
  // The winners' provinces, net of any that a member ceded at a separate peace
  const spoils = camp ? camp.total.gained.length - camp.total.ceded.length : 0;
  return (
    <p className="tabular-nums">
      {verdict && (
        <span className="font-semibold text-gray-900 dark:text-slate-100">{verdict}</span>
      )}
      {verdict && " · "}
      {camp && spoils > 0 && (
        <>
          <PeaceProvinces figures={camp.total} onMap={onMap}>
            {formatInt(spoils)} {spoils === 1 ? "province" : "provinces"}
          </PeaceProvinces>
          {" · "}
        </>
      )}
      <span className="whitespace-nowrap">{war.startDate}</span> –{" "}
      <span className="whitespace-nowrap">{war.endDate ?? "now"}</span>
    </p>
  );
}

function Battles({
  battles,
  naval,
  focus,
  onFocus,
  revealed,
}: {
  battles: BattleInfo[];
  naval: boolean;
  focus: FrontFocus | null;
  onFocus: Dispatch<SetStateAction<FrontFocus | null>>;
  /** Battles pressed in the chart, whose row comes into view */
  revealed: BattleInfo[] | null;
}) {
  const onMap = useProvinceOnMap();
  const section = useRef<HTMLElement>(null);
  const focused = useMemo(
    () => new Set(focus && "mark" in focus ? markBattles(focus.mark) : []),
    [focus],
  );
  useEffect(() => {
    if (!revealed?.some((x) => battles.includes(x))) return;
    section.current
      ?.querySelector("[data-focused]")
      ?.closest("tr")
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [revealed, battles]);
  // The table renders once for its battles, not for each focus, which only its dates follow
  const table = useMemo(() => {
    // A row in focus rings its mark in the chart
    const ring = (row: BattleInfo | null) =>
      onFocus((x) =>
        row
          ? {
              mark: naval ? { kind: "sea", battles: [row] } : { kind: "land", battle: row },
              via: "table",
            }
          : x && "mark" in x && x.via === "table"
            ? null
            : x,
      );
    return (
      <DataTable
        size="small"
        columns={naval ? navalColumns : landColumns}
        data={battles}
        initialSorting={[{ id: "date", desc: false }]}
        onRow={{
          hover: (row) => {
            onMap.hover(row?.location ?? null);
            ring(row);
          },
          focus: (row) => {
            onMap.focus(row?.location ?? null);
            ring(row);
          },
          press: (row) => onMap.go(row.location),
        }}
      />
    );
  }, [battles, naval, onMap, onFocus]);
  return (
    <section ref={section} className="flex flex-col gap-2">
      <h3 className="text-lg">
        {naval ? "Naval battles" : "Land battles"}{" "}
        <span className="text-sm text-gray-500 tabular-nums dark:text-slate-400">
          {formatInt(battles.length)}
        </span>
      </h3>
      <FocusedBattles value={focused}>{table}</FocusedBattles>
    </section>
  );
}

function WarReport({ model }: { model: WarModel }) {
  const [focus, setFocus] = useState<FrontFocus | null>(null);
  const [revealed, setRevealed] = useState<BattleInfo[] | null>(null);
  const tables = { focus, onFocus: setFocus, revealed };
  return (
    <div className="flex flex-col gap-8">
      <WarFront model={model} focus={focus} onFocus={setFocus} onPress={setRevealed} />
      {model.landBattles.length > 0 && (
        <Battles battles={model.landBattles} naval={false} {...tables} />
      )}
      {model.navalBattles.length > 0 && (
        <Battles battles={model.navalBattles} naval={true} {...tables} />
      )}
    </div>
  );
}

/**
 * A war's report in a sheet over the drawer, open while a war is picked.
 * Without a war, it shows the fallback, if any, and stays open for it.
 */
export function WarReportSheet({
  war,
  from,
  onClose,
  onBack,
  fallback,
}: {
  war: string | null;
  /** The country the report was opened from, kept in sight in its camp */
  from?: string;
  onClose: () => void;
  onBack?: () => void;
  /** What the sheet shows without a war, by a key that changes with it */
  fallback?: { key: string; title: ReactNode; body: ReactNode };
}) {
  const { data, error } = useEu4Worker(
    useCallback(
      (worker) => (war === null ? Promise.resolve(null) : worker.eu4GetWarInfo(war)),
      [war],
    ),
  );
  const current = war !== null && data?.name === war ? data : null;
  const model = useMemo(() => current && warModel(current, from), [current, from]);
  return (
    <SheetExpansion
      title={war ?? fallback?.title}
      subtitle={model && <WarVerdict model={model} />}
      open={war !== null || fallback !== undefined}
      onOpenChange={(open) => !open && onClose()}
      onBack={onBack}
      shows={war ?? fallback?.key}
    >
      {war === null ? (
        fallback?.body
      ) : error ? (
        <Alert.Error msg={error} />
      ) : model ? (
        <WarReport key={war} model={model} />
      ) : (
        <LoadingState />
      )}
    </SheetExpansion>
  );
}
