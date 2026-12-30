import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { cx } from "class-variance-authority";
import { scaleLinear } from "d3-scale";
import { useEu4TimelineLocked } from "@/features/eu4/store";
import { isDarkMode } from "@/lib/dark";
import { formatInt, pluralize } from "@/lib/format";
import { palettes, plotMap } from "../../campaign/historyOption";
import type { LaneWar } from "../../campaign/wars";
import { cssShade, dateText, heldOn, landOn } from "./land";
import type { LandModel } from "./land";

const TOP = 8;
const PLOT = 112;
/** The names of the two rows of shades, and the counts. */
const LEFT = 66;
const RIGHT = 8;
/** Between the plot and the first row of shades, and between the rows. */
const GAP = 8;
const SHADE = 12;
const YEARS = 20;
/** The least room between two years. */
const YEAR_ROOM = 40;
/** The pointer this near to a change of the land is on the change's day. */
const SNAP = 5;

/** The land of one shade. */
type Shade = { gained: boolean; period: number };

/**
 * How many provinces the country held on each day, over the shades that its
 * land has on the map. The shades lie under the years that they stand for, so
 * the time axis is their legend.
 */
export function LandChart({
  model,
  day,
  pointed,
  war,
  onDay,
  onPoint,
}: {
  model: LandModel;
  day: number;
  /** The day of the row under the pointer. */
  pointed: number | null;
  /** The war of the open row. */
  war: LaneWar | null;
  onDay: (day: number) => void;
  /** The provinces of the shade under the pointer. */
  onPoint: (provinces: number[] | null) => void;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = wrapper.current!;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const palette = palettes[isDarkMode() ? "dark" : "light"];
  const locked = useEu4TimelineLocked();
  const { start, end, most, changes, periods } = model;
  const values = scaleLinear().domain([0, most]).ticks(3).filter(Number.isInteger);
  const map = useMemo(
    () =>
      plotMap(
        { left: LEFT, top: TOP, width: Math.max(40, width - LEFT - RIGHT), height: PLOT },
        [start, end],
        { lo: 0, hi: Math.max(1, most), ticks: [] },
      ),
    [width, start, end, most],
  );
  const bottom = TOP + PLOT;
  const right = map.left + map.width;
  const line = useMemo(() => {
    const steps = changes.map((x) => `H${map.x(x.day).toFixed(1)}V${map.y(x.after).toFixed(1)}`);
    return `M${map.left} ${map.y(model.heldAtStart.length)}${steps.join("")}H${right}`;
  }, [model, changes, map, right]);

  const shades = [
    { gained: true, name: "Acquired", own: model.gained },
    { gained: false, name: "Lost", own: model.lost },
  ]
    .filter((x) => x.own.length > 0)
    .map((x, i) => ({ ...x, y: bottom + GAP + i * (SHADE + GAP - 2) }));
  const foot = shades.at(-1)!.y + SHADE;
  // The first year stands at the axis' start; the others are centered on theirs.
  const years = periods.reduce<{ x: number; from: number; label: string }[]>((shown, period, i) => {
    const x = map.x(period.from);
    const last = shown.at(-1);
    const room = shown.length === 1 ? YEAR_ROOM * 1.4 : YEAR_ROOM;
    if (!last || x - last.x >= room) shown.push({ x, from: i, label: period.years.split("–")[0] });
    return shown;
  }, []);

  const stops = [start, ...new Set(changes.map((x) => x.day)), end];
  const [pointer, setPointer] = useState<{ x: number; y: number; shade: Shade | null } | null>(
    null,
  );
  const dayAt = (x: number) => {
    const near = stops.reduce((a, b) => (Math.abs(map.x(b) - x) < Math.abs(map.x(a) - x) ? b : a));
    if (Math.abs(map.x(near) - x) < SNAP) return near;
    const day = start + ((x - map.left) / map.width) * (end - start);
    return Math.round(Math.max(start, Math.min(end, day)));
  };
  const provincesOf = (shade: Shade) =>
    [...landOn(model, day)].flatMap(([id, x]) =>
      x.gained === shade.gained && x.period === shade.period ? [id] : [],
    );
  const at = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const shadeAt = ({ x, y }: { x: number; y: number }): Shade | null => {
    const row = shades.find((row) => y >= row.y - 2 && y < row.y + SHADE + 3);
    const period = row?.own.find((i) => x >= map.x(periods[i].from) && x < map.x(periods[i].to));
    return row && period !== undefined ? { gained: row.gained, period } : null;
  };
  const leave = () => {
    setPointer(null);
    onPoint(null);
  };
  // Where the pointer went down, until it moves across: a touch may yet be a scroll.
  const pressed = useRef<number | null>(null);
  const rule = pointer && !pointer.shade ? dayAt(pointer.x) : pointed;

  return (
    <div ref={wrapper} className="relative shrink-0 touch-pan-y" style={{ height: foot + YEARS }}>
      {width > 0 && (
        <svg
          role="slider"
          data-land-chart
          tabIndex={0}
          aria-label="Provinces held"
          aria-valuemin={start}
          aria-valuemax={end}
          aria-valuenow={day}
          aria-valuetext={`${dateText(day)}, ${pluralize("province", heldOn(model, day))}`}
          aria-disabled={locked || undefined}
          className={cx(
            "absolute inset-0 block w-full overflow-visible rounded-md text-xs tabular-nums select-none not-focus-visible:outline-none focus-visible:outline-2 focus-visible:outline-sky-600",
            !locked && "cursor-crosshair",
          )}
          height={foot + YEARS}
          onPointerDown={(event) => {
            if (event.button !== 0 || locked) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            pressed.current = event.clientX;
            if (event.pointerType !== "touch") onDay(dayAt(at(event).x));
          }}
          onPointerMove={(event) => {
            const place = at(event);
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
              if (event.pointerType === "touch") return;
              const shade = shadeAt(place);
              setPointer({ ...place, shade });
              onPoint(shade && provincesOf(shade));
              return;
            }
            if (pressed.current !== null && Math.abs(event.clientX - pressed.current) < 4) return;
            pressed.current = null;
            if (pointer) leave();
            const next = dayAt(place.x);
            if (next !== day) onDay(next);
          }}
          onPointerUp={(event) => {
            if (event.pointerType === "touch" && pressed.current !== null)
              onDay(dayAt(at(event).x));
            pressed.current = null;
          }}
          onPointerCancel={() => {
            pressed.current = null;
          }}
          onPointerLeave={leave}
          onKeyDown={(event) => {
            const to = {
              ArrowLeft: stops.findLast((x) => x < day),
              ArrowRight: stops.find((x) => x > day),
              Home: start,
              End: end,
            }[event.key];
            if (to === undefined || locked) return;
            event.preventDefault();
            onDay(to);
          }}
        >
          {values.map((value) => (
            <g key={value}>
              <line
                x1={map.left}
                x2={right}
                y1={map.y(value)}
                y2={map.y(value)}
                stroke={palette.grid}
              />
              <text x={map.left - 7} y={map.y(value) + 4} textAnchor="end" fill={palette.faint}>
                {formatInt(value)}
              </text>
            </g>
          ))}
          <path
            d={`${line}V${bottom}H${map.left}Z`}
            className="fill-slate-400/25 dark:fill-slate-400/20"
          />
          {war && (
            <rect
              x={map.x(Math.max(start, war.from))}
              width={Math.max(2, map.x(war.to ?? end) - map.x(Math.max(start, war.from)))}
              y={TOP}
              height={PLOT}
              className="fill-sky-500/20"
            />
          )}
          <path d={line} fill="none" stroke={palette.faint} />
          {shades.map(({ name, gained, own, y }) => (
            <g key={name}>
              <text y={y + SHADE - 2} className="fill-gray-900 text-[13px] dark:fill-gray-100">
                {name}
              </text>
              {own.map((period) => (
                <rect
                  key={period}
                  x={map.x(periods[period].from)}
                  width={map.x(periods[period].to) - map.x(periods[period].from)}
                  y={y}
                  height={SHADE}
                  fill={cssShade(model, { gained, period })}
                />
              ))}
            </g>
          ))}
          {years.map(({ x, from, label }) => (
            <text
              key={from}
              x={x}
              y={foot + 15}
              textAnchor={from === 0 ? "start" : "middle"}
              fill={palette.faint}
            >
              {label}
            </text>
          ))}
          {rule !== null && (
            <line
              x1={map.x(rule)}
              x2={map.x(rule)}
              y1={TOP}
              y2={bottom}
              stroke={palette.faint}
              strokeDasharray="2 2"
            />
          )}
          <line
            x1={map.x(day)}
            x2={map.x(day)}
            y1={TOP - 4}
            y2={foot}
            stroke={palette.rule}
            strokeWidth={1.5}
          />
        </svg>
      )}
      {pointer && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-10 rounded-md bg-white px-3 py-1.5 text-[13px] leading-[18px] whitespace-nowrap text-gray-600 tabular-nums shadow-lg ring-1 ring-gray-300 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700"
          style={{
            left: pointer.x + (pointer.x > width / 2 ? -14 : 14),
            top: Math.max(0, pointer.y - 48),
            transform: pointer.x > width / 2 ? "translateX(-100%)" : undefined,
          }}
        >
          {pointer.shade ? (
            <>
              {pointer.shade.gained ? "Acquired" : "Lost"} {periods[pointer.shade.period].years}
              <br />
              {pluralize("province", provincesOf(pointer.shade).length)}
            </>
          ) : (
            <>
              {dateText(dayAt(pointer.x))}
              <br />
              {pluralize("province", heldOn(model, dayAt(pointer.x)))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
