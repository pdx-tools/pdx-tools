import { useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { cx } from "class-variance-authority";
import { EChart } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import { useChartChrome } from "@/components/viz/echartsTheme";
import { formatInt } from "@/lib/format";
import { figure, tick } from "./forms";
import type { Form } from "./forms";
import { nameWidth, usePlace } from "./MarkPlot";
import { axisTitle, countBars, median, scaleOf, step } from "./scale";
import type { Scale } from "./scale";
import { PointBox } from "./Series";

const BARS = 24;
/** At most so many bars with round edges */
const ROUND_BARS = 16;

/** The bars of a linear scale have round edges; those of a log one part it evenly. */
function barsOf(values: readonly number[], form: Form, log?: true): { scale: Scale; bars: number } {
  const scale = scaleOf(values, { form, log });
  if (log) return { scale, bars: BARS };
  const lo = Math.min(...values);
  const every = step(Math.max(...values) - lo || 1, ROUND_BARS);
  const start = Math.floor(lo / every + 1e-9) * every;
  const bars = Math.max(1, Math.floor((Math.max(...values) - start) / every + 1e-9) + 1);
  const end = start + bars * every;
  return {
    bars,
    scale: {
      log: false,
      ticks: scale.ticks.filter((v) => v >= start - 1e-9 && v <= end + 1e-9),
      at: (value) => (value - start) / (end - start),
      from: (fraction) => Number((start + fraction * (end - start)).toPrecision(10)),
      ends: [0, 1],
    },
  };
}

/** Where values pile up: how many have each value, and the middle one */
export function Distribution({
  values,
  label,
  noun,
  form,
  log,
  reference,
}: {
  /** At least one, and nothing at or under zero with `log` */
  values: readonly number[];
  /** What the value is, under the plot: "Ducats a month" */
  label: string;
  /** What has them: "locations" */
  noun: string;
  form: Form;
  log?: true;
  reference?: { value: number; label: string };
}) {
  const field = useRef<HTMLDivElement>(null);
  const place = usePlace(field);
  const chrome = useChartChrome();
  const [bar, setBar] = useState<number | null>(null);

  const plot = useMemo(() => {
    const { scale, bars } = barsOf(values, form, log);
    return { scale, counts: countBars(values, scale, bars), middle: median(values) };
  }, [values, form, log]);

  const option = useMemo(
    (): EChartsOption => ({
      animation: false,
      grid: { left: 0, right: 0, top: 0, bottom: 0, outerBoundsMode: "none" },
      xAxis: { type: "category", show: false, data: plot.counts.map((_, i) => i) },
      yAxis: { type: "value", min: 0, max: Math.max(...plot.counts), show: false },
      series: [
        {
          type: "bar",
          silent: true,
          barCategoryGap: 1,
          barMinHeight: 1,
          // A bar without a row has no height, not the least one.
          data: plot.counts.map((count, i) => ({
            value: count === 0 ? "-" : count,
            itemStyle: { color: i === bar ? chrome.ink.selection : chrome.mark },
          })),
        },
      ],
    }),
    [plot, bar, chrome],
  );

  const { scale, counts, middle } = plot;
  const width = place?.width ?? 0;
  const labels = [
    { at: scale.at(middle), label: "Median", text: figure(middle, form), dashed: false },
    ...(reference
      ? [
          {
            at: scale.at(reference.value),
            label: reference.label,
            text: figure(reference.value, form),
            dashed: true,
          },
        ]
      : []),
  ]
    .filter(({ at }) => at >= 0 && at <= 1)
    .sort((a, b) => a.at - b.at)
    .map((mark, i, all) => {
      const wide = nameWidth(`${mark.label} ${mark.text}`, true) + 12;
      // Two labels read away from each other while each has room.
      const wantsLeft = all.length > 1 ? i === 0 : mark.at > 0.6;
      const left = wantsLeft ? mark.at * width > wide : mark.at * width + wide > width;
      const from = mark.at * width - (left ? wide : 0);
      return { ...mark, left, from, to: from + wide };
    });
  // Where they still meet, the one whose label the other's line would cross stands above.
  const meet = labels.length > 1 && labels[0].to > labels[1].from;
  const head = meet ? 36 : 18;
  const above = labels[1]?.left ? 1 : 0;
  const top = (i: number) => (meet && i === above ? 0 : head - 18);
  const most = Math.max(...counts);
  const bars = counts.length;
  const light = (event: PointerEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = Math.floor(((event.clientX - box.left) / box.width) * bars);
    setBar(Math.min(bars - 1, Math.max(0, at)));
  };

  return (
    <figure className="pl-[38px] text-[12px] leading-4 text-ink-2">
      <div className="relative" style={{ paddingTop: head }}>
        {labels.map(({ label, text, at, left, dashed }, i) => (
          <span
            key={label}
            className={cx("absolute bottom-0 border-l border-ink", dashed && "border-dashed")}
            style={{ left: `${at * 100}%`, top: top(i) }}
          >
            <span
              className={cx(
                "absolute top-0 px-[5px] whitespace-nowrap text-ink",
                left && "right-0",
              )}
            >
              {label} <b className="font-game-num font-semibold tabular-nums">{text}</b>
            </span>
          </span>
        ))}
        <div
          ref={field}
          role="img"
          aria-label={`${label}${log ? " on a log scale" : ""}: ${formatInt(values.length)} ${noun}, median ${figure(middle, form)}`}
          className="relative h-[76px] touch-pan-y touch-pinch-zoom border-y border-t-hair border-b-edge"
          onPointerDown={light}
          onPointerMove={light}
          // The finger scrolls the panel, and does not read.
          onPointerCancel={() => setBar(null)}
          onPointerLeave={(event) => {
            if (event.pointerType !== "touch") setBar(null);
          }}
        >
          <span
            aria-hidden
            className="absolute top-0 right-full mr-1.5 -translate-y-1/2 font-game-num"
          >
            {formatInt(most)}
          </span>
          <span
            aria-hidden
            className="absolute top-full right-full mr-1.5 -translate-y-1/2 font-game-num"
          >
            0
          </span>
          <EChart option={option} className="absolute inset-0" style={{}} />
          {bar !== null && place && (
            <PointBox x={((bar + 0.5) / bars) * width} width={width}>
              {`${figure(scale.from(bar / bars), form)} to ${figure(scale.from((bar + 1) / bars), form)}: ${formatInt(counts[bar])} ${noun}`}
            </PointBox>
          )}
        </div>
      </div>
      <div aria-hidden className="relative h-[18px] font-game-num leading-[18px] tabular-nums">
        {scale.ticks.map((v) => {
          const at = scale.at(v);
          return (
            <span
              key={v}
              className="absolute"
              style={{
                left: `${at * 100}%`,
                transform: `translateX(${at < 0.02 ? 0 : at > 0.98 ? -100 : -50}%)`,
              }}
            >
              {tick(v, form)}
            </span>
          );
        })}
      </div>
      <figcaption className="text-right">
        {axisTitle({ label, log }, scale.ticks.length)}
      </figcaption>
    </figure>
  );
}
