import { useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { cx } from "class-variance-authority";
import { usePointerDrag } from "@/components/atlas/usePointerDrag";
import { focusRing } from "@/components/game/focusRing";
import { formatInt } from "@/lib/format";
import { change, figure, NOT_RECORDED, tick } from "./forms";
import type { Form } from "./forms";
import { Help } from "./Help";
import { usePanelHost } from "./host";
import { besideTable, ReadLine, SLIP } from "./MarkPlot";
import { nameLine } from "./names";
import { isAdding, useAdd, useKept } from "./nav";
import type { Modifiers } from "./nav";
import { fullTone } from "./scale";
import { ShowAll } from "./ShowAll";
import { setActions, useLitRow, useNarrowed } from "./set";
import type { Narrowed, SubjectKind } from "./set";

export interface Head {
  /** The row of its subject; for a head that is no subject, any number of its own */
  row: number;
  name: string;
  /** Before the name: a flag, a good's picture */
  emblem?: ReactNode;
  /** The page of the row's name. A head without one is no link. */
  open?: () => void;
  /** Joins from 680, so that a narrow grid keeps its rows on the first screen */
  w?: 3;
}

/** How the cells read, and what their tones stand for */
type Shades =
  | {
      form: Form;
      /** A change: less than zero is hatched, and both sides have one scale. */
      signed?: true;
      around?: undefined;
    }
  | {
      /**
       * The value that has no shade, for ratios: more is solid and less is hatched,
       * by their logarithm, so that half and double have the same tone. A cell then
       * reads as its distance from it: "+31%".
       */
      around: number;
      form?: undefined;
      signed?: undefined;
    };

export type ShadedGridProps<R extends Head, C extends Head> = Shades & {
  /** Over the row names, such as "Markets" */
  title: string;
  help?: string;
  /** What a cell is, such as "% of income" */
  measure: string;
  cols: readonly C[];
  /**
   * For columns that are steps of one scale: the values at their edges, each after its number of
   * columns, in place of the heads. Only a screen reader and the lit cell name the full step.
   */
  edges?: readonly { at: number; text: string }[];
  /** Like beside like: a drag over a run of rows narrows to them. */
  rows: readonly R[];
  /** The rows are of this kind, and narrow with the set. */
  subject?: SubjectKind;
  /** Null is `absent`, and zero is an empty cell. */
  value: (row: R, col: C) => number | null;
  /** What a dash in a cell means: "no price" */
  absent?: string;
  /** A quiet word in place of a value, for a cell whose value would mislead: "loss" */
  word?: (row: R, col: C) => string | undefined;
  /** Prints the values. Up to eight columns; the grid is then its own table. */
  figures?: boolean;
  /** One plain figure after the cells */
  end?: { head: string; form: Form; value: (row: R) => number | null };
  /** The whole over its rows, such as "World". It is no member. */
  whole?: { name: string; value: (col: C) => number | null; end?: number };
  /** The rows after these wait behind "Show all". */
  top?: number;
  /** While they wait, a last row for them. Shares do not add up, so the caller has its values. */
  rest?: { name: string; value: (col: C) => number | null; end?: number };
  /** A press on a cell opens what the pair stands for, in place of the row's page. */
  openCell?: (row: R, col: C) => void;
  own?: number | null;
  /** How many there are, where `rows` are only some of them */
  count?: number;
  /** Which ones these are, after their number: "that lose the most" */
  rule?: string;
};

/** A tone from -1 to 1 as a background; under zero it is hatched, so the side shows without color. */
function toneStyle(tone: number, most: number): CSSProperties | undefined {
  if (tone === 0) return undefined;
  const mix = (color: string, part: number) =>
    `color-mix(in srgb, var(--${color}) ${Math.round(part)}%, var(--paper-2))`;
  const part = Math.min(1, Math.abs(tone)) * most;
  return {
    background:
      tone > 0
        ? mix("dear", part)
        : `repeating-linear-gradient(135deg, ${mix("cheap", part)} 0 2px, ${mix("cheap", part * 0.35)} 2px 4px)`,
  };
}

/** The places of the rows and columns that this width shows */
const visible = (grid: Element | null, selector: string, place: "row" | "col") =>
  [...(grid?.querySelectorAll<HTMLElement>(selector) ?? [])].flatMap((element) =>
    element.offsetWidth > 0 ? Number(element.dataset[place]) : [],
  );
const visibleRows = (grid: Element | null) => visible(grid, "tr[data-row]", "row");
const visibleCols = (grid: Element | null) => visible(grid, "thead [data-col]", "col");

const WAY: Record<string, [row: number, col: number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  Home: [-Infinity, 0],
  End: [Infinity, 0],
};

// A grid beside its table waits for the inset to be wide enough for both.
const late =
  "hidden @min-[680px]/panel:table-row [[data-half]_&]:@max-[920px]/inset:hidden [[data-half]_&]:@min-[920px]/inset:table-row";
const lateCell =
  "hidden @min-[680px]/panel:table-cell [[data-half]_&]:@max-[920px]/inset:hidden [[data-half]_&]:@min-[920px]/inset:table-cell";
const lateText =
  "hidden @min-[680px]/panel:inline [[data-half]_&]:@max-[920px]/inset:hidden [[data-half]_&]:@min-[920px]/inset:inline";
const earlyText =
  "@min-[680px]/panel:hidden [[data-half]_&]:@max-[920px]/inset:inline [[data-half]_&]:@min-[920px]/inset:hidden";
const endCell = "w-[60px] text-right font-game-num tabular-nums @max-[420px]/panel:w-11";
const rowHead =
  "overflow-hidden p-0 pr-2 text-left font-normal @max-[420px]/panel:pr-1 @max-[420px]/panel:font-game-num";
const cell = "p-0 text-center font-game-num text-[12px] leading-[14px] tabular-nums";

/** Many by many: one shade for each pair. A table, since its names are text and it prints. */
export function ShadedGrid<R extends Head, C extends Head>({
  title,
  help,
  measure,
  cols,
  edges,
  rows,
  subject,
  value,
  absent = "not recorded",
  word,
  form,
  around,
  signed,
  figures = false,
  end,
  whole,
  top = Infinity,
  rest,
  openCell,
  own = null,
  count = rows.length,
  rule,
}: ShadedGridProps<R, C>) {
  const root = useRef<HTMLElement>(null);
  const cellId = useId();
  const narrowed = useNarrowed(subject);
  const litSubject = useLitRow(subject);
  // The row too, for rows that are no subject, whose light is the grid's own.
  const [at, setAt] = useState<{ row: number; col: number | null } | null>(null);
  const [span, setSpan] = useState<Narrowed | null>(null);
  // What lit a cell last. Esc lets go of one that the keys went to; the pointer lights by chance.
  const [readBy, setReadBy] = useState<"key" | "mouse" | "touch">("key");
  const [open, setOpen] = useKept(`${title} grid: open`, false);
  // Where the pointer went down and the row that it is over, until it is let go or Esc gives the drag up
  const down = useRef<
    | ({
        x: number;
        y: number;
        row: number;
        col: number | null;
        over: number;
        type: string;
      } & Modifiers)
    | null
  >(null);
  const { plurals } = usePanelHost();
  const add = useAdd();

  const { tone, key } = useMemo(() => {
    if (around !== undefined)
      return {
        tone: (v: number) => (v > 0 ? Math.log2(v / around) : -1),
        key: ["≤½x", "≥2x"],
      };
    const { full, over } = fullTone(
      rows.slice(0, top).flatMap((row) => cols.map((col) => Math.abs(value(row, col) ?? 0))),
    );
    const end = tick(full, form);
    return {
      tone: (v: number) => v / full,
      key: signed
        ? [`${over ? "≤" : ""}${tick(-full, form)}`, `${over ? "≥" : ""}+${end}`]
        : ["0", `${over ? "≥" : ""}${end}`],
    };
  }, [rows, cols, value, around, signed, top, form]);

  const most = figures ? 38 : 92;
  const words = (v: number | null) => {
    if (v === null) return NOT_RECORDED;
    if (around !== undefined) return change(v / around - 1, "percent");
    return (signed ? change : figure)(v, form);
  };
  const endText = (v: number | null | undefined) =>
    v == null || !end ? NOT_RECORDED : (signed ? change : figure)(v, end.form);
  // The measure says "%" for all cells, which have room for two digits. A zero is blank.
  const printed = (v: number | null) => {
    if (v === null || !figures) return words(v);
    // A trace of a change is none.
    if (v === 0 || (signed && !/[1-9]/.test(words(v)))) return "";
    if (form !== "percent") return words(v);
    return v < 0.01 ? "<1" : String(Math.round(v * 100));
  };
  // A tone without its figure would look like dirt.
  const shade = (v: number | null) =>
    v === null || printed(v) === "" ? undefined : toneStyle(tone(v), most);

  const shown = span ?? narrowed;
  const noun = subject ? plurals[subject] : title.toLowerCase();
  const drawn = open ? rows : rows.slice(0, top);
  const litRow =
    subject === undefined ? (at?.row ?? -1) : rows.findIndex((row) => row.row === litSubject);
  const litCol = at?.row === litRow ? at.col : null;

  const light = (row: number | null, col: number | null = null) => {
    // The pointer moves many times within one cell, and the grid renders only for another one.
    setAt((old) =>
      row === null ? null : old?.row === row && old.col === col ? old : { row, col },
    );
    if (subject) setActions.light(row === null ? null : { kind: subject, row: rows[row].row });
  };
  const run = (from: number, to: number) => {
    const [first, last] = from < to ? [from, to] : [to, from];
    const all = visibleRows(root.current);
    const names = first === last ? rows[first].name : `${rows[first].name} to ${rows[last].name}`;
    return {
      rows: new Set(all.flatMap((row) => (row >= first && row <= last ? rows[row].row : []))),
      text: `of ${formatInt(all.length)} ${noun}${all.length < count ? " shown" : ""} \u00b7 ${names}`,
    };
  };
  const keep = (narrowed: Narrowed) => {
    setSpan(null);
    light(null);
    setActions.narrow(narrowed, root.current);
  };
  const openAt = (row: number, col: number | null) =>
    openCell && col !== null ? openCell(rows[row], cols[col]) : rows[row].open?.();
  const press = (event: Modifiers, row: number, col: number | null) =>
    (subject && isAdding(event) && add({ kind: subject, row: rows[row].row })) || openAt(row, col);

  const placeAt = (x: number, y: number) => {
    // A captured pointer has the table as its target, so the place asks the page.
    const target = document.elementFromPoint(x, y);
    const row = target?.closest<HTMLElement>("tr[data-row]");
    if (!row || !root.current?.contains(row)) return null;
    const col = target?.closest<HTMLElement>("td[data-col]")?.dataset.col;
    return { row: Number(row.dataset.row), col: col === undefined ? null : Number(col) };
  };
  /** The rows that a drag has at this offset, or null where rows do not narrow and once Esc gave it up */
  const runTo = ({ dx, dy }: { dx: number; dy: number }) => {
    const from = down.current;
    if (!from || !subject) return null;
    // Off the grid, the last row stays.
    from.over = placeAt(from.x + dx, from.y + dy)?.row ?? from.over;
    return run(from.row, from.over);
  };
  const drag = usePointerDrag({
    slip: SLIP,
    onMove: (offset) => {
      const next = runTo(offset);
      if (!next) return;
      light(null);
      setSpan(next);
    },
    onEnd: (offset) => {
      const last = runTo(offset);
      down.current = null;
      if (last) keep(last);
    },
    onCancel: () => {
      down.current = null;
      setSpan(null);
    },
    onPress: () => {
      const at = down.current;
      down.current = null;
      if (!at) return;
      setReadBy(at.type === "touch" ? "touch" : "mouse");
      if (at.type === "touch") light(at.row, at.col);
      else press(at, at.row, at.col);
    },
  });

  const onKeyDown = (event: KeyboardEvent) => {
    // The help in the head has its own keys.
    if (event.target !== event.currentTarget) return;
    if (event.key === "Escape" && span) {
      event.stopPropagation();
      down.current = null;
      return setSpan(null);
    }
    if (event.key === "Escape" && litRow >= 0 && readBy === "key") {
      event.preventDefault();
      return light(null);
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (span) keep(span);
      else if (litRow >= 0) press(event, litRow, litCol);
      return;
    }
    const way = WAY[event.key];
    if (!way) return;
    event.preventDefault();
    setReadBy("key");
    const lines = visibleRows(root.current);
    const columns = visibleCols(root.current);
    const step = (list: number[], from: number, by: number) =>
      list[Math.min(list.length - 1, Math.max(0, list.indexOf(from) + by))];
    const narrows = event.shiftKey && subject !== undefined;
    const keys = shown?.keys;
    const placeOf = (key: number | undefined) => lines.find((row) => rows[row].row === key);
    const end = placeOf(keys?.to);
    const from =
      litRow >= 0
        ? litRow
        : (end ?? lines.find((row) => !narrowed || narrowed.rows.has(rows[row].row)) ?? lines[0]);
    // Without a light, an arrow alone shows where it starts.
    const row = litRow >= 0 || narrows ? step(lines, from, way[0]) : from;
    const col = litCol === null ? columns[0] : step(columns, litCol, way[1]);
    light(row, col);
    // The focus is the table's, so nothing else brings the cell into view.
    document.getElementById(`${cellId}-${row}-${col}`)?.scrollIntoView({ block: "nearest" });
    if (!narrows) setSpan(null);
    else if (row !== from) {
      const first = (from === end ? placeOf(keys?.from) : undefined) ?? from;
      setSpan({ ...run(first, row), keys: { from: rows[first].row, to: rows[row].row } });
    }
  };

  const early = drawn.filter((row) => !row.w).length;
  const share = (size: number) =>
    [size < count && `${formatInt(size)} of ${formatInt(count)} ${noun}`, rule]
      .filter(Boolean)
      .join(", ");
  const lit = litRow >= 0 && !span ? rows[litRow] : undefined;
  const canOpen = lit && (openCell || lit.open);

  return (
    <section
      ref={root}
      data-chart
      data-wide={rows.some((row) => row.w) || cols.some((col) => col.w) || undefined}
      className="min-w-0 text-[12px] leading-4 text-ink-2"
    >
      <div
        className={cx(
          "flex min-h-5 items-center justify-between gap-3 @max-[420px]/panel:mb-1 @max-[420px]/panel:flex-col @max-[420px]/panel:items-start @max-[420px]/panel:gap-0.5",
          besideTable,
        )}
      >
        <span>{measure}</span>
        {/* Printed figures say what the tones do. */}
        {!figures && (
          <span className="inline-flex items-center gap-[5px] font-game-num whitespace-nowrap">
            {key[0]}
            <span aria-hidden className="inline-flex gap-px">
              {(around === undefined && !signed
                ? [0, 0.25, 0.5, 0.75, 1]
                : [-1, -0.5, 0, 0.5, 1]
              ).map((t) => (
                <span
                  key={t}
                  className="h-2.5 w-3.5 shadow-[inset_0_0_0_.5px_var(--edge)]"
                  style={toneStyle(t, most)}
                />
              ))}
            </span>
            {key[1]}
          </span>
        )}
      </div>
      <table
        role="grid"
        data-keys
        tabIndex={0}
        aria-label={`${title}, ${measure}. Arrow keys go from cell to cell${subject ? ", Shift and arrow keys narrow" : ""}, Enter opens.`}
        aria-activedescendant={litRow >= 0 ? `${cellId}-${litRow}-${litCol ?? "name"}` : undefined}
        className={cx(
          "w-full table-fixed border-separate border-spacing-px touch-pan-y touch-pinch-zoom select-none",
          figures && "border-b border-rule",
          focusRing,
        )}
        onKeyDown={onKeyDown}
        // As with the pointer, letting go ends the drag.
        onKeyUp={(event) => {
          if (event.key === "Shift" && span?.keys) keep(span);
        }}
        onBlur={(event) => {
          setSpan(null);
          if (!root.current?.contains(event.relatedTarget)) light(null);
        }}
        {...drag}
        onPointerDown={(event) => {
          const place =
            event.button === 0 && event.isPrimary ? placeAt(event.clientX, event.clientY) : null;
          if (!place) return;
          const { clientX: x, clientY: y, pointerType: type, shiftKey, ctrlKey, metaKey } = event;
          down.current = { x, y, ...place, over: place.row, type, shiftKey, ctrlKey, metaKey };
          drag.onPointerDown(event);
        }}
        onPointerMove={(event) => {
          drag.onPointerMove(event);
          if (down.current || event.pointerType === "touch") return;
          setReadBy("mouse");
          const place = placeAt(event.clientX, event.clientY);
          light(place?.row ?? null, place?.col);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch" && !down.current) light(null);
        }}
      >
        <colgroup>
          <col className="w-32 @max-[420px]/panel:w-[94px]" />
        </colgroup>
        <thead>
          <tr>
            <th
              scope="col"
              className="p-0 pb-1.5 text-left align-bottom text-[14px] font-semibold text-ink"
            >
              {title}
              {help && <Help of={title}>{help}</Help>}
            </th>
            {cols.map((col, c) => (
              <th
                key={col.row}
                scope="col"
                data-col={c}
                className={cx(
                  "p-0 pb-[3px] text-center align-bottom font-game-num font-normal",
                  c === litCol && "font-semibold text-ink",
                  col.w && lateCell,
                  edges && "relative",
                )}
              >
                {edges ? (
                  <>
                    <span className="sr-only">{col.name}</span>
                    {edges.map(
                      ({ at, text }) =>
                        // The last edge has no column after it.
                        (at === c || (at === cols.length && c === at - 1)) && (
                          <span
                            key={at}
                            aria-hidden
                            className={cx(
                              "absolute bottom-1.5 whitespace-nowrap",
                              at > c ? "right-0" : at === 0 ? "left-0" : "left-0 -translate-x-1/2",
                            )}
                          >
                            {text}
                          </span>
                        ),
                    )}
                  </>
                ) : (
                  <span className="inline-flex flex-col items-center gap-1">
                    <span className="rotate-180 leading-[14px] [writing-mode:vertical-rl]">
                      {col.name}
                    </span>
                    {col.emblem}
                  </span>
                )}
              </th>
            ))}
            {end && (
              <th
                scope="col"
                className={cx(endCell, "p-0 pb-1.5 align-bottom font-game-ui font-normal")}
              >
                {end.head}
              </th>
            )}
          </tr>
          {whole && (
            <PlainRow
              {...whole}
              cols={cols}
              printed={printed}
              shade={shade}
              figures={figures}
              end={end && endText(whole.end)}
              className="text-ink *:h-[22px] *:border-b *:border-edge"
            />
          )}
        </thead>
        <tbody>
          {drawn.map((row, r) => {
            const isLit = r === litRow;
            const isOwn = row.row === own;
            return (
              <tr
                key={row.row}
                data-row={r}
                aria-current={isOwn || undefined}
                className={cx(
                  row.w && late,
                  isOwn && "outline-[1.5px] outline-ink",
                  isLit && "outline-[1.5px] outline-ink",
                  shown && !shown.rows.has(row.row) && "opacity-25",
                  (openCell || row.open) && "cursor-pointer",
                )}
              >
                <th
                  scope="row"
                  id={`${cellId}-${r}-name`}
                  className={cx(rowHead, figures ? "h-6" : "h-5", "text-[13px] text-ink")}
                >
                  <span className="flex items-center gap-[7px] @max-[420px]/panel:gap-[5px]">
                    {row.emblem}
                    <span
                      className={cx(
                        "min-w-0 truncate leading-[19px]",
                        row.open && nameLine,
                        (isLit || isOwn) && "font-semibold",
                      )}
                    >
                      {row.name}
                    </span>
                  </span>
                </th>
                {cols.map((col, c) => {
                  const v = value(row, col);
                  const said = word?.(row, col);
                  return (
                    <td
                      key={col.row}
                      id={`${cellId}-${r}-${c}`}
                      data-col={c}
                      aria-label={v === null && !said ? absent : undefined}
                      style={shade(v)}
                      className={cx(
                        cell,
                        figures && "text-ink",
                        col.w && lateCell,
                        isLit && c === litCol && "outline-2 -outline-offset-1 outline-ink",
                      )}
                    >
                      {said ? (
                        <span className="text-ink-2">{said}</span>
                      ) : (
                        <span className={figures || v === null ? undefined : "sr-only"}>
                          {printed(v)}
                        </span>
                      )}
                    </td>
                  );
                })}
                {end && (
                  <td className={cx(endCell, "p-0 text-[13px] text-ink")}>
                    {endText(end.value(row))}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
        {rest && !open && rows.length > top && (
          <tfoot>
            <PlainRow
              {...rest}
              cols={cols}
              printed={printed}
              shade={shade}
              figures={figures}
              end={end && endText(rest.end)}
              className="*:h-6 *:border-t *:border-edge"
            />
          </tfoot>
        )}
      </table>
      {/* A long grid ends out of sight, and what the reader does in it is said here. */}
      <div
        className={cx(
          "pt-2",
          // Its second line stands in the room before the next part, also at the end of the view.
          lit || shown ? "sticky bottom-0 z-10 -mb-5 bg-paper-2 pb-5" : "-mb-2 pb-2",
        )}
      >
        <ReadLine
          lit={
            lit && {
              name: lit.name,
              figures:
                litCol === null
                  ? end
                    ? `${end.head} ${endText(end.value(lit))}`
                    : ""
                  : `${cols[litCol].name} ${word?.(lit, cols[litCol]) ?? words(value(lit, cols[litCol]))}`,
            }
          }
          shown={shown}
          count={
            <>
              <span className={earlyText}>{share(early)}</span>
              <span className={lateText}>{share(drawn.length)}</span>
            </>
          }
          hint={subject ? "Drag over rows to filter" : ""}
          onOpen={readBy === "touch" && canOpen ? () => openAt(litRow, litCol) : undefined}
          onClear={narrowed && !span ? () => setActions.clear() : undefined}
        />
      </div>
      {rows.length > top && (
        <ShowAll
          open={open}
          aria-label={open ? undefined : `Show all ${formatInt(rows.length)} ${noun}`}
          onClick={() => setOpen(!open)}
          // Over the room that the line above keeps for its second line
          className="relative z-10 text-[13px]"
        >
          {open ? `Show ${top}` : `Show all ${formatInt(rows.length)}`}
        </ShowAll>
      )}
    </section>
  );
}

function PlainRow<C extends Head>({
  name,
  value,
  end,
  cols,
  printed,
  shade,
  figures,
  className,
}: {
  name: string;
  value: (col: C) => number | null;
  end?: string;
  cols: readonly C[];
  printed: (value: number | null) => string;
  shade: (value: number | null) => CSSProperties | undefined;
  figures: boolean;
  className: string;
}) {
  return (
    <tr className={className}>
      <th scope="row" className={cx(rowHead, "truncate text-[13px]")}>
        {name}
      </th>
      {cols.map((col) => {
        const v = value(col);
        return (
          <td key={col.row} style={shade(v)} className={cx(cell, col.w && lateCell)}>
            <span className={figures || v === null ? undefined : "sr-only"}>{printed(v)}</span>
          </td>
        );
      })}
      {end !== undefined && <td className={cx(endCell, "p-0 text-[13px]")}>{end}</td>}
    </tr>
  );
}
