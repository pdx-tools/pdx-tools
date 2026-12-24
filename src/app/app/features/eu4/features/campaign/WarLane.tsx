import { useLayoutEffect, useRef, useState } from "react";
import { cx } from "class-variance-authority";
import { dateFromDayNumber, formatLongDate } from "@/features/timeline/date";
import { edgeFor } from "@/components/viz/edgeFor";
import { pluralize } from "@/lib/format";
import type { Palette, PlotMap } from "./historyOption";
import { laneWarAt } from "./wars";
import type { LaneBar, LaneWar } from "./wars";

/** From the axis to the lane. */
export const LANE_GAP = 8;
/** The lane's height for one war, or two at once. */
const LANE_HEIGHT = 6;
/** A row of the lane where wars run at once, with a pixel between rows. */
const ROW = (LANE_HEIGHT - 1) / 2;
/** The lane's height: from three wars at once, it grows a row for each, up to its last row. */
const laneHeight = (rows: number) => Math.max(LANE_HEIGHT, rows * (ROW + 1) - 1);
/** What the lane adds under the axis, before the save labels. */
export const laneRoomFor = (rows: number) => LANE_GAP + laneHeight(rows) + 6;
/** The hit band around the lane, and around a bar narrower than it. */
const HIT = 7;

const dateText = (day: number) => formatLongDate(dateFromDayNumber(day));

/** "1498 Dec 17 – 1503 Jul 31", or "since 1525 Jun 2" while the war runs. */
const warDates = (war: LaneWar) =>
  war.to === null ? `since ${dateText(war.from)}` : `${dateText(war.from)} – ${dateText(war.to)}`;

const menText = (men: number) =>
  men >= 1000 ? `${(men / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}K` : `${men}`;

/**
 * The followed country's wars as bars under the time axis, in its line's
 * color. Pointing at a bar, or going to it with the arrow keys, shades the war
 * on the plot and opens a card at the plot's foot with its name, dates and
 * side; a click or Enter opens the war's report.
 */
export function WarLane({
  wars,
  bars,
  rows,
  end,
  map,
  top,
  color,
  palette,
  dark,
  casualties,
  onOpen,
  stale = false,
}: {
  wars: readonly LaneWar[];
  /** The wars' bars and rows, and each war's row, from `laneBars`. */
  bars: readonly LaneBar[];
  rows: number;
  /** The open save's day: a running war's bar stops there. */
  end: number;
  map: PlotMap;
  /** The lane's top edge. */
  top: number;
  color: string;
  palette: Palette;
  dark: boolean;
  /** The figure is of casualties, so a war's card adds its own, from the open save. */
  casualties: boolean;
  onOpen: (war: LaneWar) => void;
  /** Another country's or save's wars are coming: these dim if they take a moment. */
  stale?: boolean;
}) {
  const [hovered, setHovered] = useState<number[]>([]);
  const height = laneHeight(rows);
  const left = map.left;
  const right = map.left + map.width;
  const clip = (day: number) => Math.min(right, Math.max(left, map.x(day)));
  // A bar is a mark, not text, so it asks for 3:1 against the ground.
  const edge = edgeFor(color, dark, palette.ground, 3);
  const hits = (x: number) =>
    wars.flatMap((war, i) => {
      const x0 = clip(war.from);
      const x1 = clip(Math.min(war.to ?? end, end));
      if (x1 <= left || x0 >= right) return [];
      const middle = (x0 + x1) / 2;
      return x >= Math.min(x0, middle - HIT) && x <= Math.max(x1, middle + HIT) ? [i] : [];
    });
  // The keyboard takes the wars in view from the earliest.
  const order = wars
    .flatMap((war, i) =>
      map.x(war.from) < right && map.x(Math.min(war.to ?? end, end)) > left ? [i] : [],
    )
    .sort((a, b) => wars[a].from - wars[b].from);
  const [keyed, setKeyed] = useState<LaneWar | null>(null);
  const current = order.find((i) => wars[i] === keyed);
  const goTo = (war: number | undefined) => {
    if (war === undefined) return;
    setKeyed(wars[war]);
    setHovered([war]);
  };
  const pointAt = (event: React.MouseEvent<HTMLDivElement>) =>
    event.clientX - event.currentTarget.getBoundingClientRect().left + left - HIT;
  const rowAt = (event: React.MouseEvent<HTMLDivElement>) => {
    const y = event.clientY - event.currentTarget.getBoundingClientRect().top - HIT;
    return Math.min(rows - 1, Math.max(0, Math.floor((y + LANE_HEIGHT / 2) / (ROW + 1))));
  };
  const shown = hovered.map((i) => wars[i]).filter(Boolean);
  // Many wars at once are listed by name in two columns; their bars and the shade give
  // the dates.
  const many = shown.length > 8;

  // The card is centered over the wars it names, and kept over the plot, clear of the standings.
  const card = useRef<HTMLDivElement>(null);
  const [cardWidth, setCardWidth] = useState(0);
  useLayoutEffect(() => {
    setCardWidth(card.current?.offsetWidth ?? 0);
  }, [hovered]);
  const spanFrom = Math.min(...shown.map((war) => clip(war.from)));
  const spanTo = Math.max(...shown.map((war) => clip(Math.min(war.to ?? end, end))));
  const cardLeft = Math.max(
    0,
    Math.min((spanFrom + spanTo) / 2 - cardWidth / 2, right - cardWidth),
  );

  return (
    <>
      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-visible"
        // Dims only after a delay, so a switch of a few milliseconds never flickers.
        style={{ opacity: stale ? 0.5 : 1, transition: stale ? "opacity 0.2s 0.2s" : undefined }}
        width={right}
        height={top + height}
      >
        {/* One shade over the wars' span, which stays light however many there are. */}
        {shown.length > 0 && (
          <rect
            x={spanFrom}
            y={map.top}
            width={Math.max(1, spanTo - spanFrom)}
            height={map.height}
            fill={color}
            opacity={dark ? 0.16 : 0.1}
          />
        )}
        {bars.map((bar, i) => {
          const x0 = clip(bar.from);
          const x1 = clip(bar.to);
          if (x1 <= left || x0 >= right) return null;
          return (
            <rect
              key={i}
              x={x0}
              y={top + (bar.alone ? 0 : bar.row * (ROW + 1))}
              width={Math.max(1.5, x1 - x0)}
              height={bar.alone ? LANE_HEIGHT : ROW}
              fill={color}
              stroke={edge ?? undefined}
              strokeWidth={edge ? 1 : undefined}
              opacity={hovered.length && !hovered.includes(bar.war) ? 0.4 : 1}
            />
          );
        })}
      </svg>
      <div
        aria-hidden
        className="absolute"
        style={{
          left: left - HIT,
          width: map.width + 2 * HIT,
          top: top + LANE_HEIGHT / 2 - HIT,
          height: height - LANE_HEIGHT + 2 * HIT,
          cursor: hovered.length ? "pointer" : undefined,
        }}
        onMouseMove={(event) => {
          const next = hits(pointAt(event));
          if (next.join() !== hovered.join()) setHovered(next);
        }}
        onMouseLeave={() => setHovered([])}
        onClick={(event) => {
          const war = laneWarAt(wars, bars, hits(pointAt(event)), rowAt(event));
          if (war !== undefined) onOpen(wars[war]);
        }}
      />
      {/* The keyboard's lane is one stop, however many wars; the band above is the mouse's. */}
      {order.length > 0 && (
        <button
          type="button"
          aria-label={
            current === undefined
              ? `${pluralize("war", order.length)}: arrow keys go from war to war`
              : `${wars[current].name}, ${warDates(wars[current])}: open its report`
          }
          aria-haspopup="dialog"
          className="pointer-events-none absolute rounded-xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-600"
          style={{ left, width: map.width, top, height }}
          onFocus={() => goTo(current ?? order[0])}
          onBlur={() => setHovered([])}
          onClick={() => current !== undefined && onOpen(wars[current])}
          onKeyDown={(event) => {
            const at = current === undefined ? -1 : order.indexOf(current);
            const to = {
              ArrowLeft: Math.max(0, at - 1),
              ArrowRight: Math.min(order.length - 1, at + 1),
              Home: 0,
              End: order.length - 1,
            }[event.key];
            if (to === undefined) return;
            event.preventDefault();
            // The chart around the lane has its own use for these keys.
            event.stopPropagation();
            goTo(order[to]);
          }}
        />
      )}
      {shown.length > 0 && (
        <div
          ref={card}
          aria-hidden
          // In the sheet's theme, as the chart's other hover cards are; many wars take two columns.
          className={cx(
            "pointer-events-none absolute z-10 gap-x-5 rounded-md bg-white px-3 py-1.5 text-[13px] leading-[18px] whitespace-nowrap text-gray-700 shadow-lg ring-1 ring-gray-300 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700",
            many && "columns-2",
          )}
          style={{ left: cardLeft, top: map.top + map.height - 6, transform: "translateY(-100%)" }}
        >
          {many && (
            <div className="text-gray-500 [column-span:all] dark:text-slate-400">
              {shown.length} wars{casualties && " · casualties"}
            </div>
          )}
          {shown.map((war) => (
            <div key={war.name}>
              <b className="font-semibold text-gray-950 dark:text-white">{war.name}</b>
              <span className="text-gray-500 dark:text-slate-400">
                {!many && ` · ${warDates(war)}${war.defender ? " · defender" : ""}`}
                {casualties && " · "}
              </span>
              {casualties && `${menText(war.casualties)}${many ? "" : " casualties"}`}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
