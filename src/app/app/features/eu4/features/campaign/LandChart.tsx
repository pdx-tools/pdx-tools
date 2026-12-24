import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { cx } from "class-variance-authority";
import { scaleLinear } from "d3-scale";
import { useEu4Actions, useEu4TimelineLocked } from "@/features/eu4/store";
import { isDarkMode } from "@/lib/dark";
import { formatInt, pluralize } from "@/lib/format";
import { campaignFigures } from "./figures";
import { palettes, plotMap } from "./historyOption";
import { dateText, layerName, stepAt } from "./land";
import type { LandLayer, LandLayers, LandModel, LandView } from "./land";
import type { LayerColor } from "./LandLayerList";
import { timeTicks } from "./timeTicks";
import { WarLane, laneRoomFor } from "./WarLane";
import { laneBars } from "./wars";
import type { LaneWar } from "./wars";

/** Room for the cursor's head. */
const TOP = 14;
const LEFT = 42;
const RIGHT = 8;
/** Between the plot and the lane. */
const GAP = 11;
/** The years, under the lane. */
const YEARS = 18;
/** A country of a few provinces takes a strip, and leaves the room to the ledger. */
const MOST_PER_PROVINCE = 16;
/** The pointer this near to a change of the land is on the change's day. */
const SNAP = 7;

type Band = {
  layer: LandLayer;
  /** The edge toward the line and the one away from it at each step, negative under the line. */
  from: number[];
  to: number[];
};

function stack({ held, gone }: LandLayers): Band[] {
  return [held, gone].flatMap((layers) => {
    let from: number[] | null = null;
    return layers.map((layer) => {
      const base: number[] = from ?? layer.counts.map(() => 0);
      const to = base.map((x, i) => x + layer.counts[i] * (layer.side === "held" ? 1 : -1));
      from = to;
      return { layer, from: base, to };
    });
  });
}

/**
 * The land of the followed country as a stack: over the line what it held on
 * each day, by where that came from, and under it what it had lost, by who
 * took it. The wars share its axis, which ends at the open save, as that save
 * can't tell of later days.
 */
export function LandChart({
  model,
  layers,
  view,
  colors,
  color,
  start,
  end,
  wars,
  day,
  pointed,
  picked,
  onDay,
  onPoint,
}: {
  /** Null until a country is followed, when only the axis shows. */
  model: LandModel | null;
  layers: LandLayers;
  view: LandView;
  colors: ReadonlyMap<string, LayerColor>;
  /** The followed country's. */
  color: string;
  start: number;
  /** The open save's day, which the stack reaches. */
  end: number;
  wars: readonly LaneWar[];
  day: number;
  /** The day of the ledger row under the pointer. */
  pointed: number | null;
  picked: LandLayer | null;
  onDay: (day: number) => void;
  /** The layer under the pointer, and the day there. */
  onPoint: (layer: LandLayer | null, day: number) => void;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = wrapper.current!;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const dark = isDarkMode();
  const palette = palettes[dark ? "dark" : "light"];
  const { setCampaignWar } = useEu4Actions();
  const locked = useEu4TimelineLocked();
  const lane = useMemo(() => laneBars(wars, end), [wars, end]);
  const under = GAP + laneRoomFor(lane.rows) + YEARS;
  const up = model ? Math.max(1, ...model.held.counts) : 0;
  const down = model ? Math.max(...model.gone.counts) : 0;
  const room = Math.max(40, size.height - TOP - under);
  const height = model ? Math.min(room, MOST_PER_PROVINCE * (up + down)) : room;

  const values = useMemo(() => {
    if (up + down === 0) return [];
    const scale = scaleLinear().domain([-down, up]);
    return scale.ticks(Math.max(2, Math.min(6, height / 45))).filter(Number.isInteger);
  }, [down, up, height]);
  const map = useMemo(
    () =>
      plotMap(
        { left: LEFT, top: TOP, width: Math.max(40, size.width - LEFT - RIGHT), height },
        [start, end],
        { lo: -down, hi: up || 1, ticks: values },
      ),
    [size.width, height, start, end, down, up, values],
  );
  const bottom = TOP + height;
  const right = map.left + map.width;
  const { ticks, label, room: labelRoom } = timeTicks(start, end);
  const every = Math.max(1, Math.ceil((labelRoom * ticks.length) / map.width));
  const years = ticks.filter((_, i) => i % every === 0);

  const bands = useMemo(() => stack(layers), [layers]);
  const shapes = useMemo(() => {
    const steps = model?.days ?? [];
    const x = [...steps, end].map((day) => map.x(day).toFixed(1));
    return bands.map(({ layer, from, to }) => {
      const y = (value: number) => map.y(value).toFixed(1);
      // One outline for each stretch of days that the layer has land: the far edge
      // forward, then the near one back.
      let d = "";
      for (let i = 0; i < steps.length; i++) {
        if (!layer.counts[i]) continue;
        const first = i;
        d += `M${x[i]} ${y(from[i])}`;
        for (; layer.counts[i]; i++) d += `V${y(to[i])}H${x[i + 1]}`;
        for (let back = i - 1; back >= first; back--) d += `V${y(from[back])}H${x[back]}`;
        d += "Z";
      }
      return { layer, d };
    });
  }, [bands, model, end, map]);

  const stops = [...(model?.days ?? []), end];
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const dayAt = (x: number) => {
    const near = stops.reduce((a, b) => (Math.abs(map.x(b) - x) < Math.abs(map.x(a) - x) ? b : a));
    if (Math.abs(map.x(near) - x) < SNAP) return near;
    const day = start + ((x - map.left) / map.width) * (end - start);
    return Math.round(Math.max(start, Math.min(end, day)));
  };
  const pointedLayer = ({ x, y }: { x: number; y: number }) => {
    const step = stepAt(model?.days ?? [], dayAt(x));
    return (
      bands.find(({ from, to }) => {
        const [a, b] = [map.y(from[step]), map.y(to[step])];
        return y >= Math.min(a, b) && y < Math.max(a, b);
      })?.layer ?? null
    );
  };
  const point = (at: { x: number; y: number }) => {
    setPointer(at);
    onPoint(pointedLayer(at), dayAt(at.x));
  };
  const leave = () => {
    setPointer(null);
    onPoint(null, day);
  };
  const at = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  // Where the pointer went down, until it moves across: a touch may yet be a scroll.
  const pressed = useRef<number | null>(null);

  const step = stepAt(model?.days ?? [], day);
  const rule = pointer ? dayAt(pointer.x) : pointed;
  return (
    <div
      ref={wrapper}
      className="relative h-[13.5rem] min-w-0 shrink-0 touch-pan-y md:h-80 md:flex-1 @[1600px]/sheet:h-auto"
      style={model ? { maxHeight: TOP + MOST_PER_PROVINCE * (up + down) + under } : undefined}
    >
      {size.width > 0 && (
        <>
          <svg
            role="slider"
            data-campaign-chart
            tabIndex={0}
            aria-label={campaignFigures[`land-${view}`].title}
            aria-valuemin={start}
            aria-valuemax={end}
            aria-valuenow={day}
            aria-valuetext={`${dateText(day)}, ${pluralize("province", model?.held.counts[step] ?? 0)}`}
            aria-disabled={locked || undefined}
            className={cx(
              // The last year's label can pass the plot's end.
              "absolute inset-x-0 top-0 block w-full overflow-visible rounded-md select-none not-focus-visible:outline-none focus-visible:outline-2 focus-visible:outline-sky-600",
              model && !locked && "cursor-crosshair",
            )}
            height={bottom + under}
            onPointerDown={(event) => {
              if (event.button !== 0 || !model || locked) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              pressed.current = event.clientX;
              if (event.pointerType !== "touch") onDay(dayAt(at(event).x));
            }}
            onPointerMove={(event) => {
              if (!model) return;
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
                if (event.pointerType !== "touch") point(at(event));
                return;
              }
              if (pressed.current !== null && Math.abs(event.clientX - pressed.current) < 4) return;
              pressed.current = null;
              if (pointer) leave();
              const next = dayAt(at(event).x);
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
              if (to === undefined || !model || locked) return;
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
                <text
                  x={map.left - 7}
                  y={map.y(value) + 4}
                  textAnchor="end"
                  className="text-xs tabular-nums"
                  fill={palette.faint}
                >
                  {formatInt(Math.abs(value))}
                </text>
              </g>
            ))}
            {shapes.map(({ layer, d }) => (
              <path
                key={layer.id}
                d={d}
                className="transition-opacity motion-reduce:transition-none"
                strokeWidth={0.75}
                strokeLinejoin="round"
                style={{
                  fill: colors.get(layer.id)?.fill,
                  stroke: colors.get(layer.id)?.edge,
                  opacity: picked && picked !== layer ? 0.22 : 1,
                }}
              />
            ))}
            {down > 0 && (
              <line
                x1={map.left}
                x2={right}
                y1={map.y(0)}
                y2={map.y(0)}
                stroke={palette.rule}
                strokeWidth={1.5}
              />
            )}
            {years.map((day) => (
              <text
                key={day}
                x={map.x(day)}
                y={bottom + under - 6}
                textAnchor="middle"
                className="text-xs tabular-nums"
                fill={palette.faint}
              >
                {label(day)}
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
            <g transform={`translate(${map.x(day)} 0)`}>
              <line y1={TOP - 4} y2={bottom + 4} stroke={palette.rule} strokeWidth={1.5} />
              <path d={`M-5 ${TOP - 12}h10l-5 7z`} fill={palette.rule} />
            </g>
          </svg>
          <WarLane
            wars={wars}
            bars={lane.bars}
            rows={lane.rows}
            end={end}
            map={map}
            top={bottom + GAP}
            color={color}
            palette={palette}
            dark={dark}
            casualties={false}
            onOpen={setCampaignWar}
          />
          {pointer && model && (
            <Tooltip
              x={pointer.x}
              y={pointer.y}
              flip={pointer.x > size.width / 2}
              layer={pointedLayer(pointer)}
              model={model}
              day={dayAt(pointer.x)}
            />
          )}
        </>
      )}
    </div>
  );
}

function Tooltip({
  x,
  y,
  flip,
  layer,
  model,
  day,
}: {
  x: number;
  y: number;
  /** Left of the pointer, so that it stays over the chart. */
  flip: boolean;
  layer: LandLayer | null;
  model: LandModel;
  day: number;
}) {
  const step = stepAt(model.days, day);
  const strong = "font-semibold text-gray-950 dark:text-white";
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute z-10 rounded-md bg-white px-3 py-1.5 text-[13px] leading-[18px] whitespace-nowrap text-gray-600 tabular-nums shadow-lg ring-1 ring-gray-300 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700"
      style={{
        left: flip ? x - 14 : x + 14,
        top: Math.max(0, y - 48),
        transform: flip ? "translateX(-100%)" : undefined,
      }}
    >
      {layer && (
        <div>
          <b className={strong}>{layerName(layer)}</b> {formatInt(layer.counts[step])}
        </div>
      )}
      {layer ? dateText(day) : <b className={strong}>{dateText(day)}</b>} ·{" "}
      {formatInt(model.held.counts[step])} held
    </div>
  );
}
