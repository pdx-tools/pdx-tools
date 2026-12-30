import { useEffect, useRef, useState } from "react";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { formatInt } from "@/lib/format";
import type { Subject } from "@/wasm/wasm_eu5";
import { besideTable, ReadLine, usePlace } from "@/components/panel/MarkPlot";
import { figure } from "@/components/panel/forms";
import { usePanelHost } from "@/components/panel/host";
import { setActions, useLitRow } from "@/components/panel/set";
import { useOpen } from "../../panel";
import type { World } from "./parts";

/** Of the highest column, in px */
const HEIGHT = 240;
/** Over the columns, for their figures */
const TOP = 20;
const BETWEEN = 14;
const LINE = 14;
/** Beside an overlord with hardly any men of its own, the other columns would be pressed to nothing. */
const MOST = 4;

const percent = (share: number) => figure(share, "percent");
const whole = (share: number) =>
  share > 0 && share < 0.005 ? "<1%" : `${formatInt(Math.round(share * 100))}%`;

const block = "[--block:color-mix(in_srgb,var(--mark)_60%,var(--paper-2))]";
const figureText = "font-game-num text-[13px] leading-4 font-semibold tabular-nums";

/** What the columns draw, and how many subjects are large enough there to have a name */
export function subjectBlocks(
  { countries, land }: World,
  overlord: number,
  subjects: readonly Subject[],
) {
  // Of nothing there is no share.
  const measures = [
    { name: "Eff. dev.", of: land.effective },
    { name: "Income", of: countries.income },
    { name: "Max manpower", of: countries.maxManpower },
    { name: "Regulars", of: countries.regulars, note: "no levies" },
  ].filter(({ of }) => of[overlord] > 0);
  const all = subjects
    .map((subject) => ({
      ...subject,
      row: subject.country,
      name: countries.refs[subject.country].country.name,
      shares: measures.map(({ of }) => of[subject.country] / of[overlord]),
    }))
    // As the table is at first
    .sort((a, b) => land.effective[b.row] - land.effective[a.row]);
  const sums = measures.map((_, i) => all.reduce((sum, { shares }) => sum + shares[i], 0));
  const high = Math.min(MOST, Math.max(1, ...sums));
  const [large, small] = [true, false].map((isLarge) =>
    all.filter(({ shares }) => Math.max(...shares) * HEIGHT >= (LINE + 1) * high === isLarge),
  );
  const parts = [...large, ...small];
  // Where each part ends in each column, from the ground
  const ends = measures.map((_, i) => {
    let end = 0;
    return [0, ...parts.map(({ shares }) => (end += shares[i]))];
  });
  // One alone is as well a block of its own.
  return { measures, parts, ends, named: small.length > 1 ? large.length : parts.length, high };
}

/**
 * The subjects of a country on each other, beside what it has itself: a column for each
 * measure, all in one order, with a band from column to column for each subject. The pale
 * ground is the overlord's own. The small ones, which no column has room to name, are one block.
 */
export function SubjectColumns({
  own,
  blocks,
}: {
  /** The overlord's name */
  own: string;
  blocks: ReturnType<typeof subjectBlocks>;
}) {
  const open = useOpen();
  const { paint } = usePanelHost();
  const field = useRef<HTMLDivElement>(null);
  const width = usePlace(field)?.width ?? 0;
  const litRow = useLitRow("country");
  const [onOthers, setOnOthers] = useState(false);
  const [byTouch, setByTouch] = useState(false);

  const { measures, parts, ends, named, high } = blocks;

  const lit = parts.findIndex(({ row }) => row === litRow);
  /** The lit parts, from the first one until the last one */
  const [first, last] = lit >= 0 ? [lit, lit + 1] : onOthers ? [named, parts.length] : [0, 0];
  const others = `${parts.length - named} ${named > 0 ? "others" : "subjects"}`;
  const shown = parts
    .slice(0, named)
    .map(({ name }, i) => ({ name, from: i, to: i + 1 }))
    .concat(named < parts.length ? { name: others, from: named, to: parts.length } : []);

  // The outline of one country is hard to find among the colors of all.
  useEffect(() => {
    const rows = new Set(parts.slice(first, last).map(({ row }) => row));
    paint.narrow?.(rows.size > 0 ? { kind: "country", rows } : null);
  }, [paint, parts, first, last]);
  useEffect(() => () => paint.narrow?.(null), [paint]);

  const light = (from: number | null) => {
    setOnOthers(from !== null && from === named);
    setActions.light(
      from === null || from === named ? null : { kind: "country", row: parts[from].row },
    );
  };
  const blockAt = (target: EventTarget) => {
    const from = (target as Element).closest<SVGElement>("[data-from]")?.dataset.from;
    return from === undefined ? null : Number(from);
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (lit >= 0) open.country(parts[lit].row);
      return;
    }
    if (event.key === "Escape" && (lit >= 0 || onOthers)) {
      event.preventDefault();
      light(null);
      return;
    }
    const by = { ArrowUp: 1, ArrowDown: -1, Home: -Infinity, End: Infinity }[event.key];
    if (by === undefined) return;
    event.preventDefault();
    setByTouch(false);
    setOnOthers(false);
    // Without a light, an arrow shows where it starts.
    const to = lit < 0 ? 0 : Math.min(parts.length - 1, Math.max(0, lit + by));
    setActions.light({ kind: "country", row: parts[to].row });
  };

  const y = (share: number) => TOP + HEIGHT * (1 - Math.min(share, high) / high);
  const wide = (width - BETWEEN * (measures.length - 1)) / measures.length;
  const x = (column: number) => column * (wide + BETWEEN);
  const isCut = ends.some((column) => column[parts.length] > high);

  /** These parts in all columns, and the bands between them */
  const draw = (from: number, to: number) =>
    ends.map((column, i) => {
      const [bottom, top] = [y(column[from]), y(column[to])];
      const [left, right] = [x(i) + wide, x(i + 1)];
      const middle = (left + right) / 2;
      const next = ends.at(i + 1);
      const [nextBottom, nextTop] = next ? [y(next[from]), y(next[to])] : [bottom, top];
      return (
        <g key={measures[i].name}>
          {i + 1 < ends.length && (bottom > top || nextBottom > nextTop) && (
            <path
              d={`M${left},${top}C${middle},${top} ${middle},${nextTop} ${right},${nextTop}V${nextBottom}C${middle},${nextBottom} ${middle},${bottom} ${left},${bottom}Z`}
              fillOpacity={0.4}
              className="stroke-paper-2"
            />
          )}
          {/* The gap between two blocks is of the lower one. */}
          <rect x={x(i)} y={top} width={wide} height={Math.max(0, bottom - top - 1)} />
        </g>
      );
    });

  if (measures.length === 0) return null;
  const title = `Subjects, % of ${own}`;
  return (
    <section data-chart="leads" className={cx("min-w-0 text-[12px] leading-4 text-ink-2", block)}>
      <h2 className="sr-only">{title}</h2>
      <div className={cx("mb-1 flex min-h-5 items-center justify-between gap-3", besideTable)}>
        <span>{title}</span>
        <span className="flex items-center gap-[5px] whitespace-nowrap">
          <span aria-hidden className="w-3.5 border-t border-dashed border-ink" />
          {own}
        </span>
      </div>
      <div
        ref={field}
        // The arrows are the chart's own, so a screen reader hands them over.
        role="application"
        data-keys
        aria-roledescription="chart"
        aria-label={`${title}. ${measures.map(({ name, note }, i) => `${name}${note ? ` ${note}` : ""} ${whole(ends[i][parts.length])}`).join(", ")}. Arrow keys go from subject to subject, Enter opens.`}
        tabIndex={0}
        className={cx("relative select-none", lit >= 0 && "cursor-pointer", focusRing)}
        style={{ height: TOP + HEIGHT + 38 }}
        onPointerMove={(event) => {
          if (event.pointerType === "touch") return;
          setByTouch(false);
          light(blockAt(event.target));
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") light(null);
        }}
        onClick={(event) => {
          const from = blockAt(event.target);
          const isTouch = (event.nativeEvent as PointerEvent).pointerType === "touch";
          setByTouch(isTouch);
          if (isTouch || from === null) light(from);
          else if (from < named) open.country(parts[from].row);
        }}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          // The name under the chart opens it for a finger.
          if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) light(null);
        }}
      >
        {width > 0 && (
          <>
            <svg aria-hidden width={width} height={TOP + HEIGHT} className="absolute block">
              {measures.map(({ name }, i) => (
                <rect
                  key={name}
                  x={x(i)}
                  y={y(1)}
                  width={wide}
                  height={y(0) - y(1)}
                  className="fill-hair"
                />
              ))}
              {shown.map(({ from, to }) => (
                <g key={from} data-from={from} className="fill-(--block)">
                  {draw(from, to)}
                </g>
              ))}
              {first < last && <g className="pointer-events-none fill-ink">{draw(first, last)}</g>}
              {ends.map(
                (column, i) =>
                  column[parts.length] > high && (
                    <rect
                      key={measures[i].name}
                      x={x(i)}
                      y={TOP + 6}
                      width={wide}
                      height={3}
                      className="fill-paper-2"
                    />
                  ),
              )}
              <line
                x2={width}
                y1={y(1)}
                y2={y(1)}
                strokeDasharray="3 3"
                className="pointer-events-none stroke-ink"
              />
            </svg>
            <div aria-hidden className="pointer-events-none">
              {measures.map(({ name, note }, i) => {
                const column = ends[i];
                const place = { left: x(i), width: wide };
                const top = y(column[parts.length]);
                // No figure stands on the dashed line.
                const sumTop = (top > y(1) && top - 17 < y(1) ? y(1) : top) - 18;
                const [litTop, litBottom] = [y(column[last]), y(column[first])];
                const isInside = litBottom - litTop > LINE + 1;
                return (
                  <div key={name}>
                    {shown.map(({ name, from, to }) => {
                      const [top, bottom] = [y(column[to]), y(column[from])];
                      const height = bottom - top - 1;
                      const isLit = first < last && first >= from && first < to;
                      const isCovered =
                        first < last && !isInside && Math.abs((top + bottom) / 2 - litTop + 9) < 15;
                      if (height < LINE || isLit || isCovered) return null;
                      return (
                        <span
                          key={from}
                          className="absolute flex items-center px-1 leading-[14px] text-ink"
                          style={{ ...place, top, height }}
                        >
                          {/* Its ground keeps the dashed line from running through it. */}
                          <span
                            className={cx(
                              "min-w-0 bg-(--block) font-game-num",
                              height < 2 * LINE ? "truncate" : "line-clamp-2",
                            )}
                          >
                            {name}
                          </span>
                        </span>
                      );
                    })}
                    {first < last && (
                      <span
                        className={cx("absolute text-center", figureText)}
                        style={{
                          ...place,
                          top: isInside ? (litTop + litBottom - 1) / 2 - 8 : litTop - 17,
                        }}
                      >
                        {/* In the ink of its block, so that it is not read as the figure of the column */}
                        <span className="bg-ink px-1 text-paper-2">
                          {percent(column[last] - column[first])}
                        </span>
                      </span>
                    )}
                    {/* The figure of the lit part can need its room. */}
                    {(first === last || isInside || litTop - 17 > sumTop + 16) && (
                      <span
                        className={cx("absolute text-center text-ink", figureText)}
                        style={{ ...place, top: sumTop }}
                      >
                        {whole(column[parts.length])}
                      </span>
                    )}
                    <span
                      className="absolute text-center whitespace-nowrap"
                      style={{ ...place, top: y(0) + 5 }}
                    >
                      {name}
                      {note && <span className="block">{note}</span>}
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
      <div className="mt-0.5 flex">
        <ReadLine
          lit={
            lit >= 0
              ? { name: parts[lit].name, figures: noteOf(parts[lit]) }
              : onOthers
                ? { name: others, figures: named > 0 ? `of ${parts.length} subjects` : "" }
                : undefined
          }
          shown={null}
          count={isCut ? `Columns are cut at ${whole(MOST)}` : ""}
          hint=""
          onOpen={byTouch && lit >= 0 ? () => open.country(parts[lit].row) : undefined}
        />
        <span role="status" className="sr-only">
          {first < last &&
            measures
              .map(({ name }, i) => `${name} ${percent(ends[i][last] - ends[i][first])}`)
              .join(", ")}
        </span>
      </div>
    </section>
  );
}

const noteOf = ({ subjectType, libertyDesire, annexingSince }: Subject) =>
  [
    subjectType,
    libertyDesire !== undefined && `${percent(libertyDesire / 100)} liberty desire`,
    annexingSince !== undefined && "being annexed",
  ]
    .filter(Boolean)
    .join(", ");
