import { createContext, use, useCallback, useMemo, useReducer, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { formatInt } from "@/lib/format";
import { Flag } from "@/features/eu4/components/avatars";
import { divergingPoles } from "@/components/viz/echartsTheme";
import { useEu4Worker } from "@/features/eu4/worker";
import { useEu4Actions, useMapDay, useSelectedDate } from "@/features/eu4/store";
import type { BattleInfo } from "../../worker/module";
import type { BattleSide } from "@/wasm/wasm_eu4";
import { Tooltip } from "@/components/Tooltip";
import { createColumnHelper } from "@/lib/tanstack-table";
import { Table } from "@/components/Table";
import { DataTable } from "@/components/DataTable";
import { Alert } from "@/components/Alert";
import { LoadingState } from "@/components/LoadingState";
import { SheetExpansion } from "../../components/SheetExpansion";
import { useProvinceOnMap } from "../../hooks/useProvinceOnMap";
import { LandLosses, PeaceProvinces, WarFront } from "./WarFront";
import { markBattles, noFocus, select, shipsLost, shown, sideName, warModel } from "./warModel";
import type { Channel, FrontFocus, Selection, Source, WarModel } from "./warModel";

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
const battleColumns = (naval: boolean, sides: readonly [string, string]) => [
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
          <span className="sr-only">{sides[attackerWon ? 0 : 1]}:</span>
          <Flag size="xs" tag={country.tag} name={country.name} />
        </span>
      );
    },
  }),

  battleHelper.accessor("attacker.losses", {
    sortFn: "basic",
    header: ({ column }) => (
      <Table.ColumnHeader column={column} className="justify-end" title={sides[0]} />
    ),
    cell: ({ row }) => <BattleSideCell side={row.original.attacker} naval={naval} />,
  }),

  battleHelper.accessor("defender.losses", {
    sortFn: "basic",
    header: ({ column }) => (
      <Table.ColumnHeader column={column} className="justify-end" title={sides[1]} />
    ),
    cell: ({ row }) => <BattleSideCell side={row.original.defender} naval={naval} />,
  }),
];

/**
 * The verdict, the winner's spoils on the map and the war's dates, and
 * while the chart's axis is out of view, the map's date if it's in the past
 */
function WarVerdict({
  model,
  axis,
  axisInView,
}: {
  model: WarModel;
  axis: RefObject<HTMLDivElement | null>;
  axisInView: boolean;
}) {
  const { war } = model;
  const onMap = useProvinceOnMap();
  const date = useSelectedDate();
  const { returnToPresent } = useEu4Actions();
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
      {!axisInView && date.kind === "custom" && (
        <>
          {" · "}
          <span className="whitespace-nowrap">
            Map <span className="font-semibold text-gray-900 dark:text-slate-100">{date.text}</span>
          </span>
          {" · "}
          <button
            type="button"
            className="whitespace-nowrap hover:text-gray-900 hover:underline focus-visible:outline-2 focus-visible:outline-sky-600 dark:hover:text-slate-100"
            // Focus goes to the axis, as its own button keeps it there
            onClick={() => {
              void returnToPresent();
              axis.current?.focus();
            }}
          >
            Return to the save date
          </button>
        </>
      )}
    </p>
  );
}

const unfocused: ReadonlySet<BattleInfo> = new Set();

type OnSelect = (channel: Channel, source: Source, selection: Selection | null) => void;

function Battles({
  battles,
  naval,
  sides,
  focus,
  onSelect,
}: {
  battles: BattleInfo[];
  naval: boolean;
  sides: readonly [string, string];
  focus: FrontFocus;
  onSelect: OnSelect;
}) {
  const onMap = useProvinceOnMap();
  const { showMapDay } = useEu4Actions();
  const mapDay = useMapDay();
  const current = shown(focus);
  const mark = current && "mark" in current.selection ? current.selection.mark : null;
  // A table without the battles in focus keeps its dates as they are
  const focused = useMemo(() => {
    const mine = (mark ? markBattles(mark) : []).filter((x) => battles.includes(x));
    return mine.length > 0 ? new Set(mine) : unfocused;
  }, [mark, battles]);
  // The table renders once for its battles, not for each focus, which only its dates follow
  const [attackers, defenders] = sides;
  const columns = useMemo(
    () => battleColumns(naval, [attackers, defenders]),
    [naval, attackers, defenders],
  );
  const table = useMemo(() => {
    // A row in focus rings its mark in the chart
    const ring = (channel: Channel, row: BattleInfo | null) =>
      onSelect(
        channel,
        "table",
        row && { mark: naval ? { kind: "sea", battles: [row] } : { kind: "land", battle: row } },
      );
    return (
      <DataTable
        size="small"
        columns={columns}
        data={battles}
        initialSorting={[{ id: "date", desc: false }]}
        onRow={{
          hover: (row) => {
            onMap.hover(row?.location ?? null);
            ring("hover", row);
          },
          focus: (row) => {
            onMap.focus(row?.location ?? null);
            // A click focuses a row too, but only keyboard focus holds its mark
            const keyboard = document.activeElement?.matches(":focus-visible") !== false;
            ring("focus", keyboard ? row : null);
          },
          // Shift shows the map on the battle's day instead
          press: (row, event) =>
            event.shiftKey ? void showMapDay(mapDay(row.date)) : onMap.go(row.location),
        }}
      />
    );
  }, [battles, columns, naval, onMap, onSelect, showMapDay, mapDay]);
  return (
    <section className="flex flex-col gap-2">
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

const focusing = (state: FrontFocus, action: Parameters<OnSelect> | "reset"): FrontFocus =>
  action === "reset" ? noFocus : select(state, ...action);

function WarReport({
  model,
  axis,
  onAxisInView,
}: {
  model: WarModel;
  axis: RefObject<HTMLDivElement | null>;
  onAxisInView: (inView: boolean) => void;
}) {
  const [focus, dispatch] = useReducer(focusing, noFocus);
  // A war read again, as a watched save changes, lets go of the last one's marks
  const [seen, setSeen] = useState(model);
  if (seen !== model) {
    setSeen(model);
    dispatch("reset");
  }
  const onSelect = useCallback<OnSelect>((...action) => dispatch(action), []);
  const sides = useMemo(() => [sideName(model, true), sideName(model, false)] as const, [model]);
  const tables = { focus, onSelect, sides };
  return (
    <div className="flex flex-col gap-8">
      <WarFront model={model} axis={axis} onAxisInView={onAxisInView} {...tables} />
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
  // The header names the map's date while the chart's axis, which does, is scrolled away
  const axis = useRef<HTMLDivElement>(null);
  const [axisInView, setAxisInView] = useState(true);
  return (
    <SheetExpansion
      title={war ?? fallback?.title}
      subtitle={model && <WarVerdict model={model} axis={axis} axisInView={axisInView} />}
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
        <WarReport key={war} model={model} axis={axis} onAxisInView={setAxisInView} />
      ) : (
        <LoadingState />
      )}
    </SheetExpansion>
  );
}
