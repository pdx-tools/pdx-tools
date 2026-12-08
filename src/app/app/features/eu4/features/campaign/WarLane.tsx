import { useLayoutEffect, useRef, useState } from "react";
import { dateFromDayNumber, formatLongDate } from "@/features/timeline/date";
import { edgeFor } from "./historyOption";
import type { Palette, PlotMap } from "./historyOption";
import type { LaneBar, LaneWar } from "./wars";

/** From the axis to the lane. */
export const LANE_GAP = 8;
/** The lane's height for one war, or two at once. */
const LANE_HEIGHT = 6;
/** A row of the lane where wars run at once, with a pixel between rows. */
const ROW = (LANE_HEIGHT - 1) / 2;
/** The lane's height: from three wars at once, it grows a row for each. */
const laneHeight = (rows: number) => Math.max(LANE_HEIGHT, rows * (ROW + 1) - 1);
/** What the lane adds under the axis, before the save labels. */
export const laneRoomFor = (rows: number) => LANE_GAP + laneHeight(rows) + 6;
/** The hit band around the lane, and around a bar narrower than it. */
const HIT = 7;

const dateText = (day: number) => formatLongDate(dateFromDayNumber(day));

/** "1498 Dec 17 – 1503 Jul 31", or "since 1525 Jun 2" while the war runs. */
export const warDates = (war: LaneWar) =>
  war.to === null ? `since ${dateText(war.from)}` : `${dateText(war.from)} – ${dateText(war.to)}`;

const menText = (men: number) =>
  men >= 1000 ? `${(men / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}K` : `${men}`;

/**
 * The followed country's wars as bars under the time axis, in its line's
 * color. Pointing at a bar, or tabbing to it, shades the war on the plot and
 * opens a card at the plot's foot; a click or Enter opens the war's window.
 */
export function WarLane({
  wars,
  bars,
  rows,
  end,
  map,
  top,
  width,
  color,
  palette,
  dark,
  onOpen,
}: {
  wars: readonly LaneWar[];
  /** The wars' bars and rows, from `laneBars`. */
  bars: readonly LaneBar[];
  rows: number;
  /** The open save's day: a running war's bar stops there. */
  end: number;
  map: PlotMap;
  /** The lane's top edge. */
  top: number;
  /** The chart's width, which the card stays within. */
  width: number;
  color: string;
  palette: Palette;
  dark: boolean;
  onOpen: (war: LaneWar) => void;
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
  // The keyboard takes the wars from the earliest.
  const order = wars.map((_, i) => i).sort((a, b) => wars[a].from - wars[b].from);
  const pointAt = (event: React.MouseEvent<HTMLDivElement>) =>
    event.clientX - event.currentTarget.getBoundingClientRect().left + left - HIT;
  const shown = hovered.map((i) => wars[i]).filter(Boolean);

  // The card is centered over the wars it names, and kept inside the chart.
  const card = useRef<HTMLDivElement>(null);
  const [cardWidth, setCardWidth] = useState(0);
  useLayoutEffect(() => {
    setCardWidth(card.current?.offsetWidth ?? 0);
  }, [hovered]);
  const spanFrom = Math.min(...shown.map((war) => clip(war.from)));
  const spanTo = Math.max(...shown.map((war) => clip(Math.min(war.to ?? end, end))));
  const cardLeft = Math.max(
    0,
    Math.min((spanFrom + spanTo) / 2 - cardWidth / 2, width - cardWidth),
  );

  return (
    <>
      <svg
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-visible"
        width={right}
        height={top + height}
      >
        {shown.map((war) => (
          <rect
            key={war.name}
            x={clip(war.from)}
            y={map.top}
            width={Math.max(1, clip(Math.min(war.to ?? end, end)) - clip(war.from))}
            height={map.height}
            fill={color}
            opacity={dark ? 0.16 : 0.1}
          />
        ))}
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
          const found = hits(pointAt(event));
          // Where two wars run at once, the shorter one, as the longer has room of its own.
          const span = (i: number) => (wars[i].to ?? end) - wars[i].from;
          const war = found.sort((a, b) => span(a) - span(b))[0];
          if (war !== undefined) onOpen(wars[war]);
        }}
      />
      {/* The keyboard reaches each war in view here; the band above is the mouse's. */}
      {order.map((i) => {
        const war = wars[i];
        const x0 = clip(war.from);
        const x1 = clip(Math.min(war.to ?? end, end));
        if (x1 <= left || x0 >= right) return null;
        return (
          <button
            key={i}
            type="button"
            aria-label={`${war.name}, ${warDates(war)}: show the war's saves`}
            className="pointer-events-none absolute rounded-xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-600"
            style={{ left: x0, width: Math.max(1.5, x1 - x0), top, height }}
            onFocus={() => setHovered([i])}
            onBlur={() => setHovered([])}
            onClick={() => onOpen(war)}
          />
        );
      })}
      {shown.length > 0 && (
        <div
          ref={card}
          aria-hidden
          className="pointer-events-none absolute z-10 rounded-md bg-slate-900/95 px-3 py-1.5 text-[13px] leading-[18px] whitespace-nowrap text-slate-200 shadow-lg ring-1 ring-slate-700 dark:bg-slate-800/95"
          style={{ left: cardLeft, top: map.top + map.height - 6, transform: "translateY(-100%)" }}
        >
          {shown.map((war) => (
            <div key={war.name}>
              <b className="font-semibold text-white">{war.name}</b>
              <span className="text-slate-400">
                {" · "}
                {warDates(war)}
                {war.defender ? " · defender" : ""}
                {" · "}
              </span>
              {menText(war.menLost)} men lost
            </div>
          ))}
        </div>
      )}
    </>
  );
}
