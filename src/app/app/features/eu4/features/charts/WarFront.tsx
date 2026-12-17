import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import type * as echarts from "echarts/core";
import type { CustomSeriesRenderItemReturn } from "echarts";
import ChevronDownIcon from "@heroicons/react/20/solid/ChevronDownIcon";
import ChevronUpIcon from "@heroicons/react/20/solid/ChevronUpIcon";
import { EChart } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import { divergingPoles } from "@/components/viz/echartsTheme";
import { Tooltip } from "@/components/Tooltip";
import { Flag } from "@/features/eu4/components/avatars";
import type { BattleSide } from "@/wasm/wasm_eu4";
import { GameIconSprite } from "../../components/icons";
import { abbreviateInt, formatInt, formatShare } from "@/lib/format";
import { isDarkMode } from "@/lib/dark";
import type { BattleInfo } from "../../worker/module";
import { mapLink, useProvinceOnMap } from "../../hooks/useProvinceOnMap";
import { useEu4Actions, useMapDay } from "../../store";
import {
  LAND_LINE,
  RMIN,
  ROW,
  SEA_LINE,
  axisLabels,
  battleLeaders,
  sideName,
  pyrrhic,
  forces,
  frontColumns,
  frontLayout,
  frontMarks,
  markBattles,
  menLost,
  pickMark,
  shipsLost,
  shown,
} from "./warModel";
import type {
  Camp,
  Channel,
  Column,
  Figures,
  FrontFocus,
  FrontLayout,
  FrontMarks,
  FrontRow,
  Mark,
  Member,
  Selection,
  Source,
  WarModel,
} from "./warModel";

type OnMap = ReturnType<typeof useProvinceOnMap>;
/** An element that a custom series draws */
type Element = Extract<CustomSeriesRenderItemReturn, { type: "group" }>["children"][number];

const widths: Record<Column, number> = {
  participation: 40,
  // Seven figures in the totals' bold, with a gap; more past a million
  battle: 84,
  attrition: 84,
  ships: 66,
  forts: 34,
  provinces: 56,
};
const labels: Record<Column, string> = {
  participation: "Participation",
  battle: "Battle",
  attrition: "Attrition",
  ships: "Ships lost",
  forts: "Forts",
  provinces: "Provinces",
};
const groups: Partial<Record<Column, string>> = {
  battle: "Men lost",
  attrition: "Men lost",
  provinces: "Peace",
};

const none = <span className="font-normal text-gray-400 dark:text-slate-500">—</span>;

/** A tooltip's list, cut short past a dozen; the map still lights them all */
function TipList({ items }: { items: string[] }) {
  const shown = 12;
  return (
    <ul className="tabular-nums">
      {items.slice(0, shown).map((x, i) => (
        <li key={i}>{x}</li>
      ))}
      {items.length > shown && (
        <li className="text-gray-500 dark:text-slate-400">
          and {formatInt(items.length - shown)} more
        </li>
      )}
    </ul>
  );
}

function ProvinceList({ title, provinces }: { title: string; provinces: Figures["gained"] }) {
  return (
    provinces.length > 0 && (
      <div>
        <div className="font-semibold">{title}</div>
        <TipList items={provinces.map((x) => `${x.name}: ${x.from.name} → ${x.to.name}`)} />
      </div>
    )
  );
}

/** Provinces that changed owner at a peace, which light on the map and are listed, with who, in its tooltip */
export function PeaceProvinces({
  figures: { gained, ceded },
  onMap,
  children,
}: {
  figures: Pick<Figures, "gained" | "ceded">;
  onMap: OnMap;
  children: ReactNode;
}) {
  const ids = [...gained, ...ceded].map((x) => x.province_id);
  return (
    <Tooltip>
      <Tooltip.Trigger {...mapLink(onMap, [...new Set(ids)])}>{children}</Tooltip.Trigger>
      <Tooltip.Content className="flex flex-col gap-2">
        <ProvinceList title="Gained" provinces={gained} />
        <ProvinceList title="Ceded" provinces={ceded} />
      </Tooltip.Content>
    </Tooltip>
  );
}

function FigureCell({
  column,
  figures,
  onMap,
}: {
  column: Column;
  figures: Figures;
  onMap: OnMap;
}) {
  switch (column) {
    case "participation":
      return figures.participation ? formatShare(figures.participation) : none;
    case "battle":
    case "attrition":
    case "ships":
      return figures[column] ? formatInt(figures[column]) : none;
    case "forts": {
      const { forts } = figures;
      if (forts.length === 0) return none;
      return (
        <Tooltip>
          <Tooltip.Trigger {...mapLink(onMap, [...new Set(forts.map((x) => x.provinceId))])}>
            {formatInt(forts.length)}
          </Tooltip.Trigger>
          <Tooltip.Content>
            <TipList
              items={forts.map(
                (x) => `${x.date} ${x.name}: ${x.takenFrom.name} → ${x.takenBy.name}`,
              )}
            />
          </Tooltip.Content>
        </Tooltip>
      );
    }
    case "provinces": {
      const { gained, ceded } = figures;
      if (gained.length + ceded.length === 0) return none;
      const net = gained.length - ceded.length;
      return (
        <PeaceProvinces figures={figures} onMap={onMap}>
          {net > 0 ? "+" : net < 0 ? "−" : ""}
          {formatInt(Math.abs(net))}
        </PeaceProvinces>
      );
    }
  }
}

/** A line of figures in the front's columns, with a rule before the peace */
function FigureRow({
  columns,
  figures,
  onMap,
  total = false,
  className,
}: {
  columns: Column[];
  figures: Figures;
  onMap: OnMap;
  /** A camp's total, whose participation goes without saying */
  total?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cx("grid items-center gap-x-1.5 whitespace-nowrap tabular-nums", className)}
      style={{ gridTemplateColumns: template(columns), height: ROW }}
    >
      {columns.map((column) => (
        <span
          key={column}
          className={cx(
            "text-right",
            column === "provinces" &&
              columns.length > 1 &&
              "self-stretch border-l border-gray-300 pl-1.5 leading-7 dark:border-slate-700",
          )}
        >
          {!(total && column === "participation") && (
            <FigureCell column={column} figures={figures} onMap={onMap} />
          )}
        </span>
      ))}
    </div>
  );
}

/** Men lost columns are as wide as the front's `--men` says, for totals in the millions */
const template = (columns: Column[]) =>
  columns
    .map((x) => (x === "battle" || x === "attrition" ? "var(--men)" : `${widths[x]}px`))
    .join(" ");

function ColumnHeads({ columns }: { columns: Column[] }) {
  const spans = columns.flatMap((column, i) => {
    const group = groups[column];
    if (!group || groups[columns[i - 1]] === group) return [];
    const end = columns.findLastIndex((x) => groups[x] === group);
    return [{ group, from: i + 1, to: end + 2 }];
  });
  return (
    <div
      className="grid h-full items-end gap-x-1.5 pb-1.5 text-xs whitespace-nowrap text-gray-500 dark:text-slate-400"
      style={{ gridTemplateColumns: template(columns), gridTemplateRows: "auto auto" }}
    >
      {spans.map((x) => (
        <span
          key={x.group}
          className="row-start-1 mb-0.5 border-b border-gray-300 pb-px text-center dark:border-slate-700"
          style={{ gridColumn: `${x.from} / ${x.to}` }}
        >
          {x.group}
        </span>
      ))}
      {columns.map((column, i) => (
        <span
          key={column}
          className="row-start-2 flex min-w-0 justify-end"
          style={{ gridColumn: i + 1 }}
        >
          {labels[column]}
        </span>
      ))}
    </div>
  );
}

/**
 * A member's flag and name, which open its country; its tooltip has its time
 * in the war. A member's row mutes it once it has left the war.
 */
function MemberName({
  member,
  warEnd,
  muted = false,
}: {
  member: Member;
  warEnd: string | undefined;
  muted?: boolean;
}) {
  const { country, joined, exited } = member;
  return (
    <Flag tag={country.tag} name={country.name}>
      <Tooltip>
        <Tooltip.Trigger asChild>
          <Flag.DrawerTrigger className="max-w-full min-w-0 gap-x-1.5 pr-0.5">
            <Flag.Image size="xs" />
            <Flag.CountryName
              className={cx(
                "block truncate",
                member.leader && "font-semibold",
                muted && "text-gray-500 dark:text-slate-400",
              )}
            />
          </Flag.DrawerTrigger>
        </Tooltip.Trigger>
        <Tooltip.Content className="tabular-nums">
          {country.name} ({country.tag}) · {joined} – {exited ?? warEnd ?? "now"}
        </Tooltip.Content>
      </Tooltip>
    </Flag>
  );
}

/** How many battles a camp won, whose provinces light on the map when it can light them */
function WonCount({
  battles,
  label,
  onMap,
}: {
  battles: BattleInfo[];
  label: string;
  onMap?: OnMap;
}) {
  const provinces = [...new Set(battles.map((x) => x.location))];
  return (
    <span>
      {battles.length === 0 ? (
        "No"
      ) : !onMap ? (
        formatInt(battles.length)
      ) : (
        <button type="button" {...mapLink(onMap, provinces)}>
          {formatInt(battles.length)}
        </button>
      )}{" "}
      {label}
    </span>
  );
}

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
export function LandLosses({ side }: { side: BattleSide }) {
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

const campColor = (attacking: boolean) => (attacking ? divergingPoles.warm : divergingPoles.cool);
const campName = (attacking: boolean) => (attacking ? "Attackers" : "Defenders");
const muted = "text-gray-500 dark:text-slate-400";

let measurer: CanvasRenderingContext2D | null | undefined;
/** A text's width in a font, as the chart's canvas draws it */
const textWidth = (font: string) => (text: string) => {
  measurer ??= document.createElement("canvas").getContext("2d");
  if (!measurer) return text.length * 7;
  measurer.font = font;
  return measurer.measureText(text).width;
};

/** The element that scrolls the front, whose right edge is the last that shows */
function scroller(el: HTMLElement) {
  for (let x = el.parentElement; x; x = x.parentElement) {
    const style = getComputedStyle(x);
    if (/auto|scroll/.test(style.overflowX + style.overflowY)) return x;
  }
  return document.documentElement;
}

/** The left and right edges of what shows of the front, in the cell's own pixels */
function shownEdges(cell: HTMLElement) {
  const left = scroller(cell).getBoundingClientRect().left;
  const at = cell.getBoundingClientRect().left;
  return { left: left - at, right: left + scroller(cell).clientWidth - at };
}

/** How much of the numbers' column beside a chart's cell shows */
const numbersRoom = (cell: HTMLElement) => shownEdges(cell).right - cell.offsetWidth - 12;

/** The provinces of a mark that the map can light: a naval battle's sea zone isn't one */
const markProvinces = (mark: Mark) =>
  mark.kind === "land"
    ? [mark.battle.location]
    : mark.kind === "forts"
      ? [...new Set(mark.falls.map((x) => x.provinceId))]
      : null;

/** The provinces that a press on a mark goes to on the map */
const markPlaces = (mark: Mark) =>
  markProvinces(mark) ?? [...new Set(markBattles(mark).map((x) => x.location))];

/** A mark as the chart draws it now, for its ring and its tooltip */
function resolveMark(marks: FrontMarks, mark: Mark) {
  switch (mark.kind) {
    case "land": {
      const circle = marks.circles.find((x) => x.battle === mark.battle);
      return circle && { x: circle.x, y: circle.y, r: circle.r, mark };
    }
    case "sea": {
      const group = marks.sea.find((x) => x.battles.includes(mark.battles[0]));
      const y = group && (group.y0 + group.y1) / 2;
      return group && { x: group.x, y: y!, r: 3, mark: { ...mark, battles: group.battles } };
    }
    case "forts": {
      const group = marks.forts.find(
        (x) => x.lane === mark.lane && x.falls.includes(mark.falls[0]),
      );
      return (
        group && { x: group.x, y: group.y, r: 6, mark: { ...mark, falls: group.falls }, group }
      );
    }
  }
}

/** One side of a battle: who led it, its losses and, on land, its general */
function TipSide({
  side,
  attacking,
  naval,
  leader,
  name,
}: {
  name: string;
  side: BattleInfo["attacker"];
  attacking: boolean;
  naval: boolean;
  leader: Member | undefined;
}) {
  const stats = side.commander_stats;
  return (
    <div>
      <div className="flex flex-wrap justify-between gap-x-4">
        <span>
          {/* The dot's color and the order name the side, which the header names in full */}
          <span style={{ color: campColor(attacking) }}>●</span>{" "}
          <span className="sr-only">{name}, </span>
          led by {side.country.name}
          {!leader && <span className={muted}> (not listed as a member)</span>}
        </span>
        <span className="ml-auto tabular-nums">
          {naval ? shipsLost(side.losses) : <LandLosses side={side} />}
        </span>
      </div>
      {!naval && side.commander && (
        <div className={cx("pl-3.5 tabular-nums", muted)}>
          {side.commander}
          {stats && ` · ${stats.fire}/${stats.shock}/${stats.maneuver}`}
        </div>
      )}
    </div>
  );
}

function BattleTip({
  battle,
  naval,
  model,
}: {
  battle: BattleInfo;
  naval: boolean;
  model: WarModel;
}) {
  const leaders = battleLeaders(model, battle);
  return (
    <>
      <div>
        <b>{battle.name}</b> <span className={muted}>{battle.date}</span>
      </div>
      <div className={cx("mb-1", muted)}>
        {naval && "Naval battle · "}
        {!naval && pyrrhic(battle) ? "Pyrrhic victory" : "Victory"} for{" "}
        {(battle.attackerWon ? battle.attacker : battle.defender).country.name}
        {!naval && ` · ${formatInt(menLost(battle))} casualties`}
      </div>
      <TipSide
        side={battle.attacker}
        attacking
        naval={naval}
        leader={leaders.attacker}
        name={sideName(model, true)}
      />
      <TipSide
        side={battle.defender}
        attacking={false}
        naval={naval}
        leader={leaders.defender}
        name={sideName(model, false)}
      />
    </>
  );
}

/** A mark's details: a battle's, a tick's naval battles or a lane's forts */
function MarkTip({ mark, model }: { mark: Mark; model: WarModel }) {
  const shown = 12;
  const more = (n: number) =>
    n > shown && <div className={muted}>and {formatInt(n - shown)} more</div>;
  switch (mark.kind) {
    case "land":
      return <BattleTip battle={mark.battle} naval={false} model={model} />;
    case "sea": {
      const { battles } = mark;
      if (battles.length === 1) return <BattleTip battle={battles[0]} naval model={model} />;
      const lost = (x: number) => `${x > 0 ? "−" : ""}${formatInt(x)}`;
      return (
        <>
          <div className={cx("mb-1", muted)}>
            {formatInt(battles.length)} naval battles · {sideName(model, battles[0].attackerWon)}{" "}
            won all
          </div>
          <div className={cx("text-right", muted)}>
            ships lost: {model.war.attackers.original.name} · {model.war.defenders.original.name}
          </div>
          {battles.slice(0, shown).map((x, i) => (
            <div key={i} className="flex justify-between gap-x-4">
              <span>
                <b>{x.name}</b> <span className={muted}>{x.date}</span>
              </span>
              <span className="tabular-nums">
                {lost(x.attacker.losses)} · {lost(x.defender.losses)}
              </span>
            </div>
          ))}
          {more(battles.length)}
        </>
      );
    }
    case "forts": {
      const { falls } = mark;
      return (
        <>
          {falls.slice(0, shown).map((x, i) => (
            <div key={i} className="mb-1 last:mb-0">
              <div>
                <b>{x.name}</b> <span className={muted}>{x.date}</span>
              </div>
              <div className={muted}>
                {x.retaken ? "Retaken" : "Taken"} by {x.takenBy.name} from {x.takenFrom.name}
              </div>
            </div>
          ))}
          {more(falls.length)}
        </>
      );
    }
  }
}

/** What a screen reader hears of the battle that the keyboard is on, as its tooltip reads */
function describe(model: WarModel, battle: BattleInfo) {
  const leaders = battleLeaders(model, battle);
  const side = (x: BattleInfo["attacker"], attacking: boolean, leader: Member | undefined) => {
    const units = forces(x);
    const lost =
      units > 0 && x.losses >= units
        ? `${formatInt(units)} wiped`
        : `lost ${formatInt(x.losses)} of ${formatInt(units)}`;
    const unlisted = leader ? "" : " (not listed as a member)";
    return `${sideName(model, attacking)}, led by ${x.country.name}${unlisted}: ${lost}`;
  };
  return (
    `${battle.name}, ${battle.date}. ${pyrrhic(battle) ? "Pyrrhic victory" : "Victory"} for ` +
    `${sideName(model, battle.attackerWon)}, led by ${(battle.attackerWon ? battle.attacker : battle.defender).country.name}. ` +
    `${formatInt(menLost(battle))} casualties. ` +
    `${side(battle.attacker, true, leaders.attacker)}. ${side(battle.defender, false, leaders.defender)}.`
  );
}

/** A small number of men, to two figures */
const roughly = (x: number) =>
  x >= 1000 ? `${Number((x / 1000).toPrecision(2))}K` : formatInt(Number(x.toPrecision(2)));

/**
 * The swarm's legend: the hollow marks that this war has, or while a member
 * is picked out, the battles that it led
 */
function SwarmLegend({
  model,
  marks,
  member,
}: {
  model: WarModel;
  marks: FrontMarks;
  member: Member | null;
}) {
  const led = member
    ? model.war.battles.filter((x) => {
        const leaders = battleLeaders(model, x);
        return leaders.attacker === member || leaders.defender === member;
      }).length
    : 0;
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
      {member ? (
        <span>
          {member.country.name} led {led === 0 ? "no" : formatInt(led)}{" "}
          {led === 1 ? "battle" : "battles"}
        </span>
      ) : (
        <>
          {model.landBattles.some(pyrrhic) && (
            <span className="inline-flex items-center gap-1">
              <KeyCircle r={4} />
              pyrrhic victory
            </span>
          )}
          {marks.forts.some((x) => x.falls.some((fall) => fall.retaken)) && (
            <span className="inline-flex items-center gap-1">
              <svg width="10" height="10" aria-hidden>
                <path d="M5 1 9 5 5 9 1 5Z" fill="none" stroke="currentColor" strokeWidth="1.1" />
              </svg>
              fort retaken
            </span>
          )}
        </>
      )}
    </div>
  );
}

function KeyCircle({ r, fill = false }: { r: number; fill?: boolean }) {
  return (
    <svg width={2 * r + 2} height={2 * r + 2} aria-hidden className="shrink-0">
      <circle
        cx={r + 1}
        cy={r + 1}
        r={r}
        fill={fill ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={fill ? 0 : 1}
      />
    </svg>
  );
}

/**
 * The swarm's sizes: the floor that the smallest circles are drawn at, when
 * some are, a quarter of the largest battle and the largest
 */
function SizeKey({ layout, wide }: { layout: FrontLayout; wide: boolean }) {
  const { model, swarm } = layout;
  const { peak, rmax, radius } = swarm;
  const floor = peak * (RMIN / rmax) ** 2;
  const quarter = peak / 4;
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, quarter)));
  const ref = Math.round(quarter / magnitude) * magnitude;
  const caption = "casualties";
  return (
    <>
      <div className="flex h-6 items-center gap-x-1 whitespace-nowrap">
        {model.landBattles.some((x) => menLost(x) <= floor) && (
          <>
            <KeyCircle r={RMIN} fill />
            <span>≤{roughly(floor)}</span>
          </>
        )}
        {ref >= 2 * floor && ref < peak && (
          <>
            <KeyCircle r={radius(ref)} />
            <span>{abbreviateInt(ref)}</span>
          </>
        )}
        <KeyCircle r={rmax} />
        <span>{abbreviateInt(peak)}</span>
        {wide && <span className="ml-0.5">{caption}</span>}
      </div>
      {!wide && <div>{caption}</div>}
    </>
  );
}

/**
 * The war as two camps across a front: each camp's members, with their time
 * in the war on the shared time axis and their figures beside it, and between
 * the camps, a swarm of the land battles, each on its victor's side.
 */
export function WarFront({
  model,
  focus,
  onSelect,
}: {
  model: WarModel;
  focus: FrontFocus;
  onSelect: (channel: Channel, source: Source, selection: Selection | null) => void;
}) {
  const [expanded, setExpanded] = useState({ attackers: false, defenders: false });
  const [width, setWidth] = useState(0);
  const [room, setRoom] = useState(Infinity);
  const layout = useMemo(() => frontLayout(model, expanded, width), [model, expanded, width]);
  const marks = useMemo(() => frontMarks(layout), [layout]);
  const columns = frontColumns([model.attackers, model.defenders]);
  const totals = [model.attackers.total, model.defenders.total];
  const men = totals.some((x) => Math.max(x.battle, x.attrition) >= 1_000_000) ? 92 : widths.battle;
  const numbersWidth =
    columns.reduce((acc, x) => acc + (x === "battle" || x === "attrition" ? men : widths[x]), 0) +
    6 * (columns.length - 1);
  // The counts' own user of the highlight; the chart's marks have another
  const onMap = useProvinceOnMap();
  const onChartMap = useProvinceOnMap();

  // The swarm packs to the chart's width, and the key fits what shows of the numbers
  const plotCell = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const cell = plotCell.current;
    if (!cell) return;
    const measure = () => {
      setWidth(cell.clientWidth);
      setRoom(numbersRoom(cell));
    };
    measure();
    const box = scroller(cell);
    const observer = new ResizeObserver(measure);
    observer.observe(cell);
    observer.observe(box);
    // A narrow sheet scrolls sideways, showing more of the numbers
    const target = box === document.documentElement ? window : box;
    target.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      target.removeEventListener("scroll", measure);
    };
  }, [layout.chart]);

  const current = shown(focus);
  const selected = current && "mark" in current.selection ? current.selection.mark : null;
  const member = current && "member" in current.selection ? current.selection.member : null;
  // The chart's own marks: the tooltip's, and the keyboard's
  const fromChart = current?.source === "chart" ? selected : null;
  const keyboard =
    focus.focus?.source === "chart" && "mark" in focus.focus.selection
      ? focus.focus.selection.mark
      : null;
  const keyed = keyboard?.kind === "land" ? keyboard.battle : null;

  // The chart's mark lights on the map, by pointer or keyboard; the map can't light a sea zone
  const pointed =
    focus.hover?.source === "chart" && "mark" in focus.hover.selection
      ? focus.hover.selection.mark
      : null;
  useEffect(() => {
    onChartMap.hover(pointed && markProvinces(pointed));
    onChartMap.focus(keyboard && markProvinces(keyboard));
  }, [pointed, keyboard, onChartMap]);

  // Leaving the marks lets go after a moment, so the gaps between them don't flicker
  const grace = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(grace.current), []);
  const point = (next: Mark | null) => {
    if (next) {
      clearTimeout(grace.current);
      grace.current = undefined;
      onSelect("hover", "chart", { mark: next });
    } else if (grace.current === undefined) {
      grace.current = setTimeout(() => {
        grace.current = undefined;
        onSelect("hover", "chart", null);
      }, 120);
    }
  };
  // A press goes to the mark's place, and with Shift, to its day: a group's last
  const { showMapDay } = useEu4Actions();
  const mapDay = useMapDay();
  const press = (next: Mark, shift: boolean) => {
    if (!shift) return onChartMap.go(markPlaces(next));
    const dates = (next.kind === "forts" ? next.falls : markBattles(next)).map((x) => x.date);
    void showMapDay(mapDay(dates.reduce((a, b) => (a > b ? a : b))));
  };

  // The keyboard steps through the land battles by date, and across to the other camp's
  const byDate = useMemo(
    () => model.landBattles.toSorted((a, b) => a.date.localeCompare(b.date)),
    [model],
  );
  // A step lets go of the pointer's mark, which would otherwise show over it
  const step = (battle: BattleInfo | undefined) => {
    if (!battle) return;
    clearTimeout(grace.current);
    grace.current = undefined;
    onSelect("hover", "chart", null);
    onSelect("focus", "chart", { mark: { kind: "land", battle } });
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const at = keyed ? byDate.indexOf(keyed) : -1;
    switch (event.key) {
      case "ArrowRight":
        step(byDate[Math.min(at + 1, byDate.length - 1)]);
        break;
      case "ArrowLeft":
        step(byDate[at < 0 ? byDate.length - 1 : Math.max(at - 1, 0)]);
        break;
      // Claimed here, or the map's timeline would take them and jump its date
      case "Home":
        step(byDate[0]);
        break;
      case "End":
        step(byDate.at(-1));
        break;
      case "ArrowUp":
      case "ArrowDown": {
        const attacking = event.key === "ArrowUp";
        if (keyed?.attackerWon === attacking) break;
        const near = Date.parse(keyed?.date ?? model.war.startDate);
        const distance = (x: BattleInfo) => Math.abs(Date.parse(x.date) - near);
        const camp = byDate.filter((x) => x.attackerWon === attacking);
        step(
          camp.reduce<BattleInfo | undefined>(
            (a, b) => (a && distance(a) <= distance(b) ? a : b),
            undefined,
          ),
        );
        break;
      }
      case "Enter":
      case " ":
        if (keyboard) press(keyboard, event.shiftKey);
        break;
      case "Escape":
        onSelect("focus", "chart", null);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  // Members that led the battles in focus
  const leaders = new Set(
    (selected ? markBattles(selected) : []).flatMap((x) => {
      const { attacker, defender } = battleLeaders(model, x);
      return [attacker, defender];
    }),
  );
  const leads = (row: FrontRow) =>
    row.kind === "total"
      ? !!row.camp.single && leaders.has(row.camp.single)
      : row.kind === "camp" &&
        (row.row.kind === "member"
          ? leaders.has(row.row.member)
          : row.row.kind === "others" && row.row.members.some((x) => leaders.has(x)));
  const memberOf = (row: FrontRow) =>
    row.kind === "camp" && row.row.kind === "member"
      ? row.row.member
      : row.kind === "total"
        ? row.camp.single
        : null;
  // A member's row, its name or its figures, picks out the battles it led
  const memberRow = (row: FrontRow) => {
    const of = memberOf(row);
    return (
      of && {
        onMouseEnter: () => onSelect("hover", "member", { member: of }),
        onMouseLeave: () => onSelect("hover", "member", null),
        onFocus: () => onSelect("focus", "member", { member: of }),
        onBlur: (event: React.FocusEvent<HTMLDivElement>) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            onSelect("focus", "member", null);
          }
        },
      }
    );
  };

  const landWon = ({ landWon: won }: Camp) => {
    const one = won.length === 1;
    const label =
      model.navalBattles.length > 0
        ? one
          ? "win on land"
          : "wins on land"
        : one
          ? "battle won"
          : "battles won";
    return <WonCount battles={won} onMap={onMap} label={label} />;
  };
  const seaWon = ({ seaWon: won }: Camp) => (
    // The map can't light a sea zone
    <WonCount battles={won} label={won.length === 1 ? "win at sea" : "wins at sea"} />
  );

  // Expanding by keyboard reveals members far above the toggle, so focus goes to the first of them
  const front = useRef<HTMLDivElement>(null);
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (revealed.current === null) return;
    front.current
      ?.querySelector<HTMLElement>(`[data-member="${revealed.current}"] button`)
      ?.focus();
    revealed.current = null;
  }, [expanded]);

  const toggle = (camp: Camp, open: boolean, label: ReactNode, reveals?: string) => (
    <button
      type="button"
      aria-expanded={open}
      className="-mx-1.5 flex h-6 items-center gap-1.5 rounded px-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-sky-600 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
      onClick={(event) => {
        setExpanded((x) => ({ ...x, [camp.attacking ? "attackers" : "defenders"]: !open }));
        // A click by pointer has a count; the keyboard's has none
        revealed.current = event.detail === 0 ? (reveals ?? null) : null;
      }}
    >
      {open ? <ChevronUpIcon className="size-3.5" /> : <ChevronDownIcon className="size-3.5" />}
      {label}
    </button>
  );

  const name = (row: FrontRow): ReactNode => {
    switch (row.kind) {
      case "head":
      case "front":
        return null;
      case "camp":
        switch (row.row.kind) {
          case "member":
            return (
              <MemberName
                member={row.row.member}
                warEnd={model.war.endDate}
                muted={row.row.member.left}
              />
            );
          case "others":
            return toggle(
              row.camp,
              false,
              `${formatInt(row.row.members.length)} others`,
              row.row.members[0].country.tag,
            );
          case "collapse":
            return toggle(row.camp, true, "Collapse");
        }
        break;
      case "total": {
        const { camp } = row;
        // A lone member is its camp, which keeps its name above it
        return camp.single ? (
          <div className="relative flex min-w-0 font-semibold">
            <span className={cx("absolute bottom-full text-xs leading-none font-normal", muted)}>
              {campName(camp.attacking)}
            </span>
            <MemberName member={camp.single} warEnd={model.war.endDate} />
          </div>
        ) : (
          <span className="font-semibold">{campName(camp.attacking)}</span>
        );
      }
      case "half": {
        const kinds = row.camp.attacking ? layout.gutter.attacking : layout.gutter.defending;
        return (
          <div
            className={cx(
              "flex h-full w-full flex-col text-sm",
              row.camp.attacking ? "justify-end" : "justify-start",
            )}
          >
            {kinds.map((kind) =>
              kind === "land" ? (
                <div key={kind} className="flex items-center" style={{ height: LAND_LINE }}>
                  {landWon(row.camp)}
                </div>
              ) : (
                <div
                  key={kind}
                  className={cx("flex items-center text-xs", muted)}
                  style={{ height: SEA_LINE }}
                >
                  {seaWon(row.camp)}
                </div>
              ),
            )}
          </div>
        );
      }
    }
  };

  const figures = (row: FrontRow): ReactNode => {
    switch (row.kind) {
      case "head":
        return <ColumnHeads columns={columns} />;
      case "camp":
        return (
          row.row.kind !== "collapse" && (
            <FigureRow
              columns={columns}
              onMap={onMap}
              figures={row.row.kind === "member" ? row.row.member.figures : row.row.figures}
              className={cx(row.row.kind === "others" && muted)}
            />
          )
        );
      case "total":
        return (
          <FigureRow
            columns={columns}
            onMap={onMap}
            figures={row.camp.total}
            total
            className="font-semibold"
          />
        );
      // The swarm's key: its legend above the axis and its sizes below, or
      // without sizes for a few battles, its legend on the axis's row
      case "half":
      case "front": {
        if (!layout.chart || (row.kind === "front" ? layout.sized : !layout.sized)) return null;
        const shows = Math.min(numbersWidth, room);
        return (
          <div
            className={cx(
              "flex h-full flex-col text-xs",
              muted,
              row.kind === "front"
                ? "justify-center"
                : row.camp.attacking
                  ? "justify-end pb-0.5"
                  : "pt-0.5",
            )}
            style={{ maxWidth: shows }}
          >
            {row.kind === "half" && !row.camp.attacking ? (
              <SizeKey layout={layout} wide={shows >= 290} />
            ) : (
              <SwarmLegend model={model} marks={marks} member={member} />
            )}
          </div>
        );
      }
    }
  };

  // A row's key stays with the camp's toggle as it moves, so it keeps focus
  const key = (row: FrontRow, i: number) =>
    row.kind === "camp"
      ? row.row.kind === "member"
        ? `member-${row.row.member.country.tag}`
        : `toggle-${row.camp.attacking}`
      : `${row.kind}-${i}`;

  // The tooltip goes in the numbers' column at the mark's height, between
  // the camps' rows, where enough of the column shows, else beside the mark
  const tip = useRef<HTMLDivElement>(null);
  const at = fromChart && resolveMark(marks, fromChart);
  useLayoutEffect(() => {
    const el = tip.current;
    const cell = plotCell.current;
    if (!el || !cell || !at) return;
    const visible = numbersRoom(cell);
    const numbers = cell.offsetLeft + cell.offsetWidth + 12;
    const inColumn = at.mark.kind !== "forts" && visible >= 300;
    el.style.maxWidth = inColumn ? `${Math.min(numbersWidth + 16, visible)}px` : "";
    const { offsetWidth: w, offsetHeight: h } = el;
    // Clear of the camps' totals: between them, or past them on the mark's side
    const top = layout.totals.attacking.y + ROW;
    const bottom = layout.totals.defending.y;
    const upper = at.y < layout.front.y + layout.front.h / 2;
    const y =
      at.mark.kind === "forts"
        ? at.y + 12 + h > layout.height
          ? at.y - 12 - h
          : at.y + 12
        : h <= bottom - top
          ? Math.min(Math.max(top, at.y - h / 2), bottom - h)
          : upper && layout.totals.attacking.y >= h
            ? layout.totals.attacking.y - h
            : bottom + ROW;
    const edges = shownEdges(cell);
    const [left, right] = [cell.offsetLeft + edges.left + 4, cell.offsetLeft + edges.right - 4];
    const x = cell.offsetLeft + at.x;
    // Beside the mark, on whichever side it fits, else clear of it above or below
    const beside =
      x + at.r + 14 + w <= right
        ? x + at.r + 14
        : x - at.r - 14 - w >= left
          ? x - at.r - 14 - w
          : null;
    el.style.top = `${
      inColumn || beside !== null ? y : upper ? at.y + at.r + 10 : at.y - at.r - 10 - h
    }px`;
    el.style.left = `${
      inColumn
        ? Math.max(numbers - 4, Math.min(numbers + numbersWidth + 16, right) - w)
        : (beside ?? Math.max(left, Math.min(x - w / 2, right - w)))
    }px`;
  });

  return (
    // The timeline keeps room on a narrow screen, where the sheet scrolls across
    <div
      ref={front}
      className={cx(
        "relative grid gap-x-3",
        layout.chart ? "grid-cols-[128px_minmax(240px,1fr)_auto]" : "grid-cols-[128px_auto]",
      )}
    >
      <div className="min-w-0 text-sm">
        {layout.rows.map((row, i) => (
          <div
            key={key(row, i)}
            className={cx(
              "flex min-w-0 items-center rounded-sm",
              leads(row) && "bg-gray-200/70 dark:bg-slate-700/60",
            )}
            style={{ height: row.h }}
            data-member={
              row.kind === "camp" && row.row.kind === "member"
                ? row.row.member.country.tag
                : undefined
            }
            {...memberRow(row)}
          >
            {name(row)}
          </div>
        ))}
      </div>
      {layout.chart && (
        <div
          ref={plotCell}
          className="group relative outline-none"
          // Escape lets go of the mark before it closes the sheet
          data-takes-escape={keyboard ? "" : undefined}
          tabIndex={byDate.length > 0 ? 0 : undefined}
          role="group"
          aria-roledescription="battle chart"
          aria-label="Land battles: left and right arrows step through them by date, Home and End go to the first and last, up and down switch camp, Enter goes to one on the map and Shift+Enter shows the map on its day, Escape lets go"
          onKeyDown={byDate.length > 0 ? onKeyDown : undefined}
          onFocus={(event) => {
            if (event.target !== event.currentTarget || !event.target.matches(":focus-visible"))
              return;
            if (!keyed) step(byDate[0]);
          }}
          onBlur={() => onSelect("focus", "chart", null)}
        >
          {width > 0 && (
            <FrontChart
              layout={layout}
              marks={marks}
              selection={current?.selection ?? null}
              onPoint={point}
              onPress={press}
            />
          )}
          {/* The keyboard's ring goes around the swarm, between the camps' rows */}
          <div
            aria-hidden
            className="pointer-events-none absolute -inset-x-1 hidden rounded outline-2 outline-sky-600 group-focus-visible:block"
            style={{
              top: layout.totals.attacking.y + ROW,
              height: layout.totals.defending.y - layout.totals.attacking.y - ROW,
            }}
          />
          <div className="sr-only" aria-live="polite">
            {keyed ? describe(model, keyed) : ""}
          </div>
        </div>
      )}
      <div style={{ "--men": `${men}px` } as React.CSSProperties}>
        {layout.rows.map((row, i) => (
          <div
            key={key(row, i)}
            style={{ height: row.h }}
            className={cx(leads(row) && "rounded-sm bg-gray-200/70 dark:bg-slate-700/60")}
            {...memberRow(row)}
          >
            {figures(row)}
          </div>
        ))}
      </div>
      {at && (
        <div
          ref={tip}
          className="pointer-events-none absolute z-20 flex w-max flex-col rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs text-gray-900 shadow-lg dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <MarkTip mark={at.mark} model={model} />
        </div>
      )}
    </div>
  );
}

const chartColors = (isDark: boolean) => ({
  ink: isDark ? "#94a3b8" : "#6b7280",
  line: isDark ? "#334155" : "#d1d5db",
  surface: isDark ? "#0f172a" : "#fff",
  fg: isDark ? "#e2e8f0" : "#111827",
});

/**
 * Every mark of the front in one chart: the lanes and their forts, the
 * swarm of land battles, the naval ticks and the years. It draws in the
 * row table's pixels, from the same layout as the names and figures beside
 * it, and picks the mark nearest the pointer itself. What's in focus draws
 * on a layer of its own over it, so a hover redraws only that.
 */
function FrontChart({
  layout,
  marks,
  selection,
  onPoint,
  onPress,
}: {
  layout: FrontLayout;
  marks: FrontMarks;
  selection: Selection | null;
  onPoint: (mark: Mark | null) => void;
  /** A press on a mark, with Shift or not */
  onPress: (mark: Mark, shift: boolean) => void;
}) {
  const isDark = isDarkMode();
  const top = layout.head.y + layout.head.h;

  // The chart's handlers outlive a render, so they read the latest through a ref
  const latest = useRef({ layout, marks, onPoint, onPress });
  useEffect(() => {
    latest.current = { layout, marks, onPoint, onPress };
  });

  const option = useMemo((): EChartsOption => {
    const { model, front, plot } = layout;
    const ongoing = !model.war.endDate;
    const { ink, line, surface } = chartColors(isDark);
    const Y = (y: number) => y - top;
    const font = `12px "Public Sans", system-ui, sans-serif`;

    const hline = (y: number) => ({
      type: "line" as const,
      shape: { x1: plot.x0, y1: Y(y), x2: plot.x1, y2: Y(y) },
      style: { stroke: line, lineWidth: 1 },
    });
    const children: Element[] = [hline(front.y), hline(front.y + front.h)];

    for (const lane of marks.lanes) {
      const color = campColor(lane.attacking);
      const y = Y(lane.y);
      const from = lane.member ? layout.X(lane.member.joined) : plot.x0;
      const to = lane.member?.exited ? layout.X(lane.member.exited) : plot.x1;
      // A camp's lane is the war's, faint under its members' forts
      const faint = lane.member === null;
      const opacity = lane.member?.left ? 0.4 : 1;
      const cap = (x: number) => ({
        type: "line" as const,
        shape: { x1: x, y1: y - 5, x2: x, y2: y + 5 },
        style: { stroke: color, lineWidth: 2, opacity: faint ? 0.5 : opacity },
      });
      children.push(
        {
          type: "line",
          shape: { x1: from, y1: y, x2: to, y2: y },
          style: {
            stroke: color,
            lineWidth: faint ? 1 : 1.5,
            opacity: faint ? 0.45 : 0.9 * opacity,
          },
        },
        cap(from),
        ...(lane.member?.exited || !ongoing ? [cap(to)] : []),
      );
    }

    for (const group of marks.forts) {
      const color = campColor(group.attacking);
      const y = Y(group.y);
      group.falls.forEach((fall, i) => {
        const x = group.xs[i];
        if (group.rug) {
          // A retaken fort is a shorter tick
          const h = fall.retaken ? 2.5 : 6;
          children.push({
            type: "line",
            z2: 2,
            shape: { x1: x, y1: y - h, x2: x, y2: y + h },
            style: { stroke: color, lineWidth: 1, opacity: 0.95 },
          });
        } else {
          const s = 4.5;
          children.push({
            type: "polygon",
            z2: 2,
            shape: {
              points: [
                [x, y - s],
                [x + s, y],
                [x, y + s],
                [x - s, y],
              ],
            },
            style: fall.retaken
              ? { fill: surface, stroke: color, lineWidth: 1.25 }
              : { fill: color, stroke: surface, lineWidth: 1 },
          });
        }
      });
    }

    for (const circle of marks.circles) {
      const color = campColor(circle.attacking);
      const [cx, cy] = [circle.x, Y(circle.y)];
      children.push(
        // A pyrrhic win is hollow
        pyrrhic(circle.battle)
          ? {
              type: "circle",
              z2: 5,
              shape: { cx, cy, r: Math.max(1.5, circle.r - 0.75) },
              style: { fill: surface, stroke: color, lineWidth: 1.5 },
            }
          : {
              type: "circle",
              z2: 5,
              shape: { cx, cy, r: circle.r },
              // The camps' fills at a matched lightness
              style: {
                fill: color,
                opacity: circle.attacking ? 0.95 : 0.8,
                stroke: surface,
                lineWidth: 1,
              },
            },
      );
    }

    for (const group of marks.sea) {
      children.push({
        type: "line",
        z2: 4,
        shape: { x1: group.x, y1: Y(group.y0), x2: group.x, y2: Y(group.y1) },
        style: { stroke: campColor(group.attacking), lineWidth: 2 },
      });
    }

    // The years, haloed over the naval ticks, with a small tick under those between the ends
    const middle = Y(front.y + front.h / 2);
    for (const label of axisLabels(model, plot, textWidth(font))) {
      children.push({
        type: "text",
        z2: 10,
        x: label.x,
        y: middle,
        style: {
          text: label.text,
          fill: ink,
          font,
          align: label.align,
          verticalAlign: "middle",
          stroke: surface,
          lineWidth: 3,
        },
      });
      if (label.align === "center") {
        const bottom = Y(front.y + front.h);
        children.push({
          type: "line",
          z2: 3,
          shape: { x1: label.x, y1: bottom - 3, x2: label.x, y2: bottom },
          style: { stroke: ink, lineWidth: 1 },
        });
      }
    }
    return {
      animation: false,
      grid: { left: 0, right: 0, top: 0, bottom: 0 },
      xAxis: { type: "value", min: 0, max: plot.x1 + plot.x0, show: false },
      yAxis: { type: "value", inverse: true, min: 0, max: layout.height - top, show: false },
      series: [
        {
          type: "custom",
          silent: true,
          clip: false,
          data: [[0, 0]],
          // Fresh children each draw, as reused ones kept stale transforms
          renderItem: () => ({ type: "group", $mergeChildren: false, children }),
        },
      ],
    };
  }, [layout, marks, top, isDark]);

  const onInit = (chart: echarts.ECharts) => {
    const zr = chart.getZr();
    const pick = (x: number, y: number) => {
      const { layout, marks } = latest.current;
      // A finger is less precise than a pointer
      const coarse = matchMedia("(pointer: coarse)").matches;
      return pickMark(layout, marks, x, y + top, coarse ? { sea: 22, forts: 22 } : undefined);
    };
    zr.on("mousemove", (e) => {
      const mark = pick(e.offsetX, e.offsetY);
      zr.setCursorStyle(mark ? "pointer" : "default");
      latest.current.onPoint(mark);
    });
    zr.on("globalout", () => latest.current.onPoint(null));
    zr.on("click", (e) => {
      const mark = pick(e.offsetX, e.offsetY);
      if (mark) latest.current.onPress(mark, (e.event as MouseEvent).shiftKey);
    });
  };

  const style = { top, height: layout.height - top };
  return (
    <>
      <EChart option={option} onInit={onInit} className="absolute inset-x-0" style={style} />
      <FrontFocusLayer layout={layout} marks={marks} selection={selection} style={style} />
    </>
  );
}

/**
 * What's in focus over the chart, so a hover draws only this: the battles
 * that stand out over a veil on the rest, and a lane's forts in a ring.
 */
function FrontFocusLayer({
  layout,
  marks,
  selection,
  style,
}: {
  layout: FrontLayout;
  marks: FrontMarks;
  selection: Selection | null;
  style: { top: number; height: number };
}) {
  const on = selection && "mark" in selection ? selection.mark : null;
  const member = selection && "member" in selection ? selection.member : null;
  const { ink, surface, fg } = chartColors(isDarkMode());
  const Y = (y: number) => y - style.top;
  const width = layout.plot.x1 + layout.plot.x0;
  const focused = new Set(on ? markBattles(on) : []);
  const standsOut = (x: BattleInfo) => {
    if (!member) return focused.has(x);
    const { attacker, defender } = battleLeaders(layout.model, x);
    return attacker === member || defender === member;
  };
  // Battles in focus stand out and the rest dim, but not for a lane's forts
  const dims = member !== null || on?.kind === "land" || on?.kind === "sea";
  const at = on && resolveMark(marks, on);
  const group = at && "group" in at ? at.group : undefined;
  if (!dims && !at) return null;
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-x-0 overflow-visible"
      width={width}
      style={style}
    >
      {dims && (
        <>
          {/* A veil dims what's under it as a 0.3 opacity would over the surface */}
          {[layout.halves.attacking, layout.halves.defending].map((half, i) => (
            <rect
              key={i}
              x={0}
              y={Y(half.y)}
              width={width}
              height={half.h}
              fill={surface}
              opacity={0.7}
            />
          ))}
        </>
      )}
      {/* The date of the mark in focus, through every lane, over the veil */}
      {at && (
        <line
          x1={at.x}
          y1={0}
          x2={at.x}
          y2={style.height}
          stroke={ink}
          strokeWidth={1}
          strokeDasharray="3 3"
        />
      )}
      {dims && (
        <>
          {marks.circles
            .filter((x) => standsOut(x.battle))
            .map(({ battle, attacking, x, y, r }, i) => {
              const color = campColor(attacking);
              return (
                <g key={i}>
                  {pyrrhic(battle) ? (
                    <circle
                      cx={x}
                      cy={Y(y)}
                      r={Math.max(1.5, r - 0.75)}
                      fill={surface}
                      stroke={color}
                      strokeWidth={1.5}
                    />
                  ) : (
                    <circle
                      cx={x}
                      cy={Y(y)}
                      r={r}
                      fill={color}
                      fillOpacity={attacking ? 0.95 : 0.8}
                      stroke={surface}
                      strokeWidth={1}
                    />
                  )}
                  <circle cx={x} cy={Y(y)} r={r + 2} fill="none" stroke={fg} strokeWidth={1.5} />
                </g>
              );
            })}
          {marks.sea.map((x, i) => {
            const out = x.battles.some(standsOut);
            return (
              <line
                key={i}
                x1={x.x}
                y1={Y(x.y0)}
                x2={x.x}
                y2={Y(x.y1)}
                stroke={out ? fg : surface}
                strokeWidth={2}
                opacity={out ? 1 : 0.7}
              />
            );
          })}
        </>
      )}
      {group && (
        <rect
          x={group.xs[0] - 7}
          y={Y(group.y) - 8}
          width={group.xs.at(-1)! - group.xs[0] + 14}
          height={16}
          rx={4}
          fill="none"
          stroke={fg}
          strokeWidth={1.25}
        />
      )}
    </svg>
  );
}
