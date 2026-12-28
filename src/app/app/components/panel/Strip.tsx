import { useMemo } from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { formatInt } from "@/lib/format";
import { figure, tick } from "./forms";
import { usePanelHost } from "./host";
import { MarkPlot } from "./MarkPlot";
import type { PlotMark } from "./MarkPlot";
import { stack } from "./marks";
import type { Area } from "./marks";
import {
  axisTitle,
  axisWord,
  inLine,
  limitsOf,
  limitWords,
  median,
  scaleOf,
  within,
} from "./scale";
import type { Axis } from "./scale";
import { countWords, figureOn, layered, sides } from "./Scatter";
import { setActions, useNarrowed } from "./set";
import type { Narrowed, SubjectKind } from "./set";

/** A median of fewer marks than this says nothing of its line. */
const MEDIAN_OF = 5;
/** The width that steps of a line are counted at: one narrower lets a few more marks meet. */
const STACK_WIDTH = 330;

/** How rows spread along one measure within each group, one line for a group */
export function Strip<R extends { row: number }, G extends { name: string }>({
  rows,
  subject,
  name,
  group,
  groupLabel,
  x,
  lines,
  rest,
  emblem,
  open,
  own,
  label,
  chosen,
  of,
  from,
}: {
  /** As in a `Scatter`, the rows, the functions, `x`, `lines` and `label` keep their identity. */
  rows: readonly R[];
  subject: SubjectKind;
  /** The rows that a filter leaves. The others are the world behind them, and set the medians too. */
  chosen?: ReadonlySet<number>;
  /** How many there are, of which `rows`, or the chosen ones, are those with a group */
  of: number;
  /** The floor that `rows` are over: "100K people" */
  from: string;
  name: (row: R) => string;
  group: (row: R) => G;
  /** What the lines are: "State religion" */
  groupLabel: string;
  x: Axis<R>;
  /** The groups that have a line, from the top */
  lines: readonly G[];
  /** The name of a last line for all other groups: "10 other areas". It has no median. */
  rest?: string;
  emblem: (line: G) => ReactNode;
  open: (row: number) => void;
  own: number | null;
  /** The rows to name, in this order */
  label: readonly number[];
}) {
  const noun = usePanelHost().plurals[subject];
  const narrowed = useNarrowed(subject);

  const plot = useMemo(() => {
    const all = [...lines.map((line) => line.name), ...(rest === undefined ? [] : [rest])];
    const drawn = rows.flatMap((row) => {
      const across = figureOn(x, row);
      const found = lines.indexOf(group(row));
      const line = found >= 0 ? found : rest === undefined ? -1 : lines.length;
      return across === null || line < 0 ? [] : { row, across, line };
    });
    const isBehind = ({ row }: R) => chosen !== undefined && !chosen.has(row);
    if (drawn.every(({ row }) => isBehind(row))) return null;
    const scale = scaleOf(
      drawn.map((d) => d.across),
      { ...x, room: true },
    );
    const steps = stack(
      drawn.map((d) => ({ x: scale.at(d.across), line: d.line })),
      STACK_WIDTH,
    );
    const marks = drawn.map(({ row, across, line }, i) => {
      const isOwn = row.row === own;
      const mark: PlotMark = {
        row: row.row,
        name: name(row),
        x: scale.at(across),
        y: 1 - (line + 0.5) / all.length,
        shift: isOwn ? 0 : steps[i],
        look: isBehind(row) ? "pale" : "plain",
        own: isOwn,
        figures: `${figure(across, x.form)} ${axisWord(x)} \u00b7 ${group(row).name}`,
      };
      return { across, line, mark, behind: isBehind(row) };
    });
    const counted = marks.filter(({ behind }) => !behind);
    const byRow = new Map(marks.map(({ mark }) => [mark.row, mark]));
    const wishes = label.flatMap((row) => byRow.get(row) ?? []);
    return {
      all,
      scale,
      marks,
      counted,
      wishes,
      count: countWords(rows, [x], counted.length, noun, {
        all: of,
        only: { text: from, has: () => true },
      }),
      whole: `of ${formatInt(counted.length)} ${noun}`,
      layers: layered(
        marks.map(({ mark }) => mark),
        wishes,
      ),
      medians: lines.map((_, line) => {
        const values = marks.flatMap((d) => (d.line === line ? d.mark.x : []));
        return values.length < MEDIAN_OF ? null : median(values);
      }),
      ticks: scale.ticks.map((value) => ({ at: scale.at(value), text: tick(value, x.form) })),
      yTicks: all.map((_, line) => ({ at: 1 - (line + 0.5) / all.length, text: "" })),
    };
  }, [rows, name, group, x, lines, rest, own, label, noun, chosen, of, from]);

  if (!plot) return null;
  const { all, counted, scale, whole, medians } = plot;

  const pick = (area: Area): Narrowed => {
    const across = limitsOf(scale, ...area.x);
    // A drag takes whole lines.
    const line = (y: number) =>
      Math.min(all.length - 1, Math.max(0, Math.floor((1 - y) * all.length)));
    const first = line(area.y[1]);
    const last = line(area.y[0]);
    const lineWords =
      last - first + 1 === all.length
        ? null
        : first === last
          ? all[first]
          : `${all[first]} to ${all[last]}`;
    const words = [lineWords, limitWords(x, across)].filter(Boolean).join(", ");
    return {
      rows: new Set(
        counted.flatMap((d) =>
          d.line >= first && d.line <= last && within(d.across, across) ? d.mark.row : [],
        ),
      ),
      text: words ? `${whole} \u00b7 ${words}` : whole,
      area: { x: sides(scale, across), y: [1 - (last + 1) / all.length, 1 - first / all.length] },
    };
  };

  const onLine = all.map((_, i) => {
    const y = 1 - (i + 0.5) / all.length;
    return pick({ x: [0, 1], y: [y, y] });
  });
  const longest = Math.max(...all.map((line) => line.length)) * 6.4 + 29;
  return (
    <div
      data-chart
      className="[--line:22px] pointer-coarse:[--line:32px]"
      style={{ "--gut": `clamp(90px, ${Math.ceil(longest)}px, min(160px, 38cqw))` } as object}
    >
      <MarkPlot
        subject={subject}
        title={`${x.label} by ${inLine(groupLabel)}`}
        yTitle={groupLabel}
        xTitle={axisTitle(x, scale.ticks.length)}
        marks={plot.layers}
        wishes={plot.wishes}
        xTicks={plot.ticks}
        yTicks={plot.yTicks}
        lines={all.length}
        count={plot.count}
        hasWorld={chosen !== undefined}
        pick={pick}
        open={open}
        legend={
          medians.some((m) => m !== null) && (
            <span className="whitespace-nowrap">
              <span aria-hidden className="mr-[5px] inline-block h-3 w-0.5 bg-ink align-[-2px]" />
              {chosen ? "World median" : "Median"}
            </span>
          )
        }
        side={
          <div className="absolute left-0 z-10 w-[calc(var(--gut)-6px)]">
            {all.map((line, i) => (
              <button
                key={line}
                type="button"
                // The chart is one tab stop, and Shift with the arrows takes whole lines.
                tabIndex={-1}
                title={line}
                aria-label={`Narrow to ${line}`}
                aria-pressed={narrowed?.text === onLine[i].text}
                onClick={(event) => {
                  const chart = event.currentTarget.closest("[data-chart]");
                  if (narrowed?.text === onLine[i].text) setActions.clear(chart);
                  else setActions.narrow(onLine[i], chart);
                }}
                className={cx(
                  "flex h-(--line) w-full items-center gap-[7px] text-[13px] text-ink hover:bg-hover aria-pressed:font-semibold",
                  focusRing,
                )}
              >
                {i < lines.length && emblem(lines[i])}
                <span className="truncate">{line}</span>
              </button>
            ))}
          </div>
        }
      >
        {medians.map(
          (at, line) =>
            at !== null && (
              <span
                key={lines[line].name}
                aria-hidden
                className="pointer-events-none absolute w-0.5 -translate-1/2 bg-ink"
                style={{
                  left: `${at * 100}%`,
                  top: `${((line + 0.5) / all.length) * 100}%`,
                  height: "calc(var(--line) - 1px)",
                }}
              />
            ),
        )}
      </MarkPlot>
    </div>
  );
}
