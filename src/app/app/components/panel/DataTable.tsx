import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { cx } from "class-variance-authority";
import { usePlateLayout } from "@/components/atlas/plateLayout";
import { focusRing } from "@/components/game/focusRing";
import { fold } from "@/lib/fold";
import { formatInt } from "@/lib/format";
import { exactCell, onExactCellKeyDown, pressRowName, restoreExactValue } from "./exactCells";
import { change, exactFigure, figure, NOT_RECORDED } from "./forms";
import { Help } from "./Help";
import { Cross } from "./icons";
import { ReadLine } from "./MarkPlot";
import { Quiet, vanishing } from "./names";
import { useKept } from "./nav";
import { ShowAll } from "./ShowAll";
import { scrollBox, setActions, useLit, useNarrowed } from "./set";
import type { SubjectKind } from "./set";
import { nextOrder, orderOf, orderRows, placesOf, sumRows, viewOf } from "./tableModel";
import type { Column, Order, Sort } from "./tableModel";

export type { Column, Sort } from "./tableModel";

export interface DataTableProps<R extends { row: number }> {
  rows: readonly R[];
  /** The first is the name, and its head is the table's title. */
  columns: readonly Column<R>[];
  /** Without it, the rows stand as they are given until the reader chooses a column. */
  sort?: Sort;
  /** What several rows are called, where the title does not say it: "goods" under Shortages */
  noun?: string;
  /** The rows are of this kind: they light their land, and narrow with the set of their kind. */
  subject?: SubjectKind;
  /** The sum of all rows; a narrowed table with Other has it too */
  total?: boolean;
  /** A row for what is folded away */
  other?: boolean;
  /** How many rows a closed table shows */
  first?: number;
  /** A line over each run of rows, in the first order; groups come in the order of `rows`. */
  group?: (row: R) => string;
  /** Rows that are no member of the list, such as "Abroad": after the others, and not counted */
  tail?: (row: R) => boolean;
  /** The row that is marked, and shows with its place also past the first ones */
  own?: number | null;
  /** Its height stays while a drag narrows it, for a chart under it that the drag is in. */
  steady?: boolean;
  /** Takes a row out of the user's selection */
  remove?: (row: R) => void;
  /** What stands in place of no rows: "No subjects." */
  empty?: string;
}

/** The width from which a column shows, measured on the panel or its half */
const FROM = {
  1: "",
  2: "hidden @min-[420px]/panel:table-cell",
  3: "hidden @min-[680px]/panel:table-cell",
  4: "hidden @min-[860px]/panel:table-cell",
  5: "@min-[420px]/inset:@max-[470px]/inset:hidden",
};
/** The sorted column shows at every width; below its own, the last figure gives it its place. */
const AWAY = {
  1: "",
  2: "@max-[420px]/panel:hidden",
  3: "@max-[680px]/panel:hidden",
  4: "@max-[860px]/panel:hidden",
  5: "@min-[420px]/inset:@max-[470px]/inset:hidden",
};

/** Over this many open rows, only those in view are in the page. */
const WINDOWED = 80;
/** Their window moves in steps of this many pixels, and reaches a step past what is in view. */
const STEP = 384;
/** Over this many open rows, a field finds one. */
const FINDABLE = 50;
/** The height of the line over a group in px, less than that of a row */
const GROUP_LINE = 26;
/** A narrowed set of this size stands open. */
const NARROWED_OPEN = 30;

const num =
  "text-right font-game-num tabular-nums pl-3.5 @max-[440px]/panel:pl-[11px] @min-[860px]/panel:pl-5";
const text = "pl-3.5 @min-[860px]/panel:pl-5";

function cellText<R>(column: Column<R>, value: number | string | null): string {
  if (value === null) return NOT_RECORDED;
  if (typeof value === "string" || column.form === "text") return String(value);
  return column.signed ? change(value, column.form) : figure(value, column.form);
}

/** The full value behind a cell's figure, if the figure hides one */
function exactOf<R>(column: Column<R>, row: R): string | undefined {
  const value = column.value(row);
  return typeof value === "number" && column.form !== "text"
    ? exactFigure(value, column.form)
    : undefined;
}

/** A row, and the line over it if it is the first of its group or of those under the floor */
interface Item<R> {
  row: R;
  line: string | null;
}

type ExactStop<R> = { row: R; column: Column<R> } | null;

/** Whether a bar says something of these rows: they differ, and are no changes */
function hasBar<R>(rows: readonly R[], column: Column<R> | undefined, isFirst: boolean) {
  if (!column || column.form === "text" || column.form === "year" || column.signed) return false;
  if (column.cut) return true;
  if (!isFirst || column.bar === false) return false;
  const first = rows.length > 0 ? column.value(rows[0]) : null;
  return rows.some((row) => column.value(row) !== first);
}

/**
 * Which ones, and how much each. It shows its first rows, then all of them in
 * place, with a field to find one. A press on a head sorts all rows.
 */
export function DataTable<R extends { row: number }>({
  rows,
  columns,
  sort: firstSort,
  noun: ownNoun,
  subject,
  total,
  other,
  first = 10,
  group,
  tail,
  own = null,
  steady = false,
  remove,
  empty = "None.",
}: DataTableProps<R>) {
  const [name, ...rest] = columns;
  const title = name.head;
  const [chosen, setSort] = useKept<Sort | null>(`${title}: sort`, null);
  // The columns can change under the reader's order, with the map mode or a narrowed set.
  const sort = columns.some(({ key }) => key === chosen?.key) && chosen ? chosen : firstSort;
  const [open, setOpen] = useKept(`${title}: open`, false);
  const [query, setQuery] = useKept(`${title}: find`, "");
  const wanted = fold(useDeferredValue(query).trim());
  const narrowed = useNarrowed(subject);
  const phone = usePlateLayout() === "phone";
  const root = useRef<HTMLElement>(null);

  const isFirstSort = sort?.key === firstSort?.key && sort?.by === firstSort?.by;
  const grouped = isFirstSort ? group : undefined;
  const ordered = useMemo(
    () => (sort ? orderRows(rows, columns, sort, grouped) : rows),
    [rows, columns, sort, grouped],
  );
  const found = useMemo(() => {
    if (wanted === "") return null;
    const texts = columns.filter((column) => column.form === "text");
    const matches = (row: R) =>
      texts.some((column) => fold(String(column.value(row) ?? "")).includes(wanted));
    return new Set(ordered.filter(matches));
  }, [ordered, columns, wanted]);
  const sorted = columns.find((column) => column.key === sort?.key);
  const members = narrowed ? ordered.filter((row) => narrowed.rows.has(row.row)) : ordered;
  const limit = narrowed && !phone && !steady ? Math.max(first, NARROWED_OPEN) : first;
  const view = viewOf(members, {
    first: limit,
    open,
    tail: narrowed ? undefined : tail,
    own: (row) => row.row === own,
  });
  const count = members.length - (narrowed ? 0 : view.tail.length);
  // A drag can leave too few rows for the field, and its text then takes none of them away.
  const findable = open && view.folds && count > FINDABLE;
  const finding = findable && found !== null;
  const shown = finding ? view.shown.filter((row) => found.has(row)) : view.shown;

  // A place among all rows: of the own one, and of rows that a find or a drag took
  // out of their order. A change has none, since its size is no place.
  const ranked = useMemo(
    () => (tail ? ordered.filter((row) => !tail(row)) : ordered),
    [ordered, tail],
  );
  const placeOf = useMemo(
    () => (sorted && sorted.form !== "text" && !sorted.signed ? placesOf(ranked, sorted) : null),
    [ranked, sorted],
  );
  const inOrder = !narrowed || members.every((row, i) => row === ranked[i]);
  const placed = (row: R) =>
    !name.ranked && (finding || !inOrder || (row.row === own && view.shown.indexOf(row) >= limit));

  const leadColumn = rest.find((column) => column.form !== "text");
  const bar =
    rest.find((column) => column.bar === true) ??
    (hasBar(shown, sorted, sorted === leadColumn) ? sorted : undefined);
  const wholeOf = (row: R) =>
    bar ? (bar.cut ? bar.cut.whole(row) : Math.max(0, Number(bar.value(row)))) : 0;
  const longest = bar ? shown.reduce((max, row) => Math.max(max, wholeOf(row)), 1e-9) : 1;

  const away =
    sorted && sorted.w > 1 && sorted.w < 5
      ? rest.findLast((column) => column.w === 1 && column.form !== "text")
      : undefined;
  const step = (column: Column<R>) =>
    column === sorted ? "" : column === away && sorted ? AWAY[sorted.w] : FROM[column.w];

  const all = useRef<HTMLButtonElement>(null);
  const less = useRef<HTMLButtonElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const tall = useRef(0);
  useLayoutEffect(() => {
    const element = root.current;
    if (!steady || !element) return;
    element.style.minHeight = narrowed && !open ? `${tall.current}px` : "";
    if (!narrowed && !open) tall.current = element.offsetHeight;
  });
  useLayoutEffect(() => {
    const element = table.current;
    if (!element) return;
    const read = () =>
      element.toggleAttribute(
        "data-tight",
        [...element.querySelectorAll<HTMLElement>("[data-place]")].some(isCutOff),
      );
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  });

  const noun = ownNoun ?? title.toLowerCase();
  /** "980", or "980 goods" where the title does not say what they are */
  const counted = (size: number) => [formatInt(size), ownNoun].filter(Boolean).join(" ");
  const press = (column: Column<R>) =>
    setSort({ key: column.key, by: nextOrder(column, column === sorted ? sort : undefined) });

  const { floor } = sorted ?? {};
  const lineOf =
    grouped ?? (floor && ((row: R) => (floor.under(row) ? `Under ${floor.from}` : null)));
  const items: Item<R>[] = shown.map((row, i) => {
    const line = lineOf?.(row) ?? null;
    return { row, line: i > 0 && line === lineOf?.(shown[i - 1]) ? null : line };
  });
  const width = columns.length + (bar ? 1 : 0);
  // Without a row under the floor, nothing else says that the highest rates can be hidden.
  const isFloorHidden = floor && !shown.some(floor.under) && members.some(floor.under);

  const sticky = open && view.folds;
  const headOf = (column: Column<R>) => ({
    column,
    sticky,
    // A table that goes by its names at first is in no order that a reader asks about.
    isPlain: column === name && isFirstSort,
    sort: sort && column === sorted ? orderOf(column, sort) : undefined,
    swatch:
      bar?.cut && column.cut
        ? column.cut.lost
          ? ("lost" as const)
          : ("held" as const)
        : undefined,
    onPress: () => press(column),
  });

  // The table has one tab stop for its exact values: the first of those in the page.
  const stopIn = (drawn: readonly Item<R>[]) => {
    const always = rest.filter((column) => column.form !== "text" && step(column) === "");
    for (const { row } of drawn)
      for (const column of always) if (exactOf(column, row) !== undefined) return { row, column };
    return null;
  };

  const line = ({ row, line }: Item<R>, stop: ExactStop<R>) => {
    const place = placed(row) ? placeOf?.(row) : undefined;
    return (
      <Row
        key={row.row}
        line={line}
        width={width}
        row={row.row}
        subject={subject}
        own={row.row === own}
        remove={remove && (() => remove(row))}
        label={String(name.value(row))}
        name={
          <>
            {name.cell ? (
              name.cell(row)
            ) : (
              <span className="min-w-0 truncate">{String(name.value(row))}</span>
            )}
            {place !== undefined && (
              // Without room for one of them, only the own row has its place.
              <Quiet className={row.row === own ? undefined : "in-data-tight:invisible"}>
                rank{" "}
                <span data-place className="font-game-num tabular-nums">
                  {figure(place, "rank")}
                </span>
              </Quiet>
            )}
          </>
        }
      >
        {bar && <BarCell column={bar} row={row} whole={wholeOf(row) / longest} />}
        {rest.map((column) => (
          <Cell
            key={column.key}
            column={column}
            row={row}
            className={step(column)}
            stop={stop?.row === row && stop.column === column}
          />
        ))}
      </Row>
    );
  };

  const stop = items.length > WINDOWED ? null : stopIn(items);

  const sums = (label: string, of: readonly R[], className: string) => (
    <tr className={className}>
      <th scope="row" className={cx("h-7 whitespace-nowrap", rowHead)}>
        {label}
      </th>
      {bar && <td className="@max-[440px]/panel:hidden" />}
      {rest.map((column) => {
        const sum = sumRows(of, column);
        return (
          <td
            key={column.key}
            className={cx(num, step(column))}
            aria-label={column.sum && sum === null ? "not recorded" : undefined}
          >
            {column.sum && cellText(column, sum)}
          </td>
        );
      })}
    </tr>
  );

  if (rows.length === 0)
    return (
      <section className="min-w-0">
        <h2 className="flex h-8 items-center border-b border-rule text-[14px] font-semibold">
          {title}
        </h2>
        <p className="py-1.5 text-ink-2">{empty}</p>
      </section>
    );

  return (
    <section
      ref={root}
      className={cx(
        "min-w-0",
        // Few columns keep a short line of sight where no other part stands beside them.
        !rest.some((column) => column.w === 3 || column.w === 4) &&
          "@min-[920px]/panel:max-w-[620px]",
      )}
    >
      {/* Under 420 px a table stands over its chart, whose own line is out of sight. A panel without
          a chart can keep what one in another map mode narrowed. */}
      {narrowed && (
        <div className="mt-2 mb-6 hidden text-[12px] leading-4 text-ink-2 not-in-[article:has([data-chart])]:block in-[article:has([data-chart=leads])]:hidden @max-[420px]/inset:block">
          <ReadLine
            shown={narrowed}
            count=""
            hint=""
            onClear={() => setActions.clear(root.current)}
          />
        </div>
      )}
      {open && view.folds && (
        <div className="mb-1.5 flex items-center gap-3.5">
          {findable && (
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                // The row under the pointer can go without the pointer leaving it.
                if (subject) setActions.light(null);
              }}
              placeholder={`Find among ${formatInt(count)} ${noun}`}
              aria-label={`Find among ${noun}`}
              className="h-8 w-full max-w-[260px] min-w-0 border-b border-edge bg-transparent outline-none placeholder:text-ink-2 focus:border-ink focus:shadow-[0_1px_var(--ink)] pointer-coarse:h-11 pointer-coarse:text-base"
            />
          )}
          <span role="status" className="whitespace-nowrap text-ink-2">
            {finding && `${formatInt(shown.length)} found`}
          </span>
          <ShowAll ref={less} open className="ml-auto shrink-0" onClick={close}>
            Show {limit}
          </ShowAll>
        </div>
      )}
      <table
        ref={table}
        aria-label={title}
        className="isolate w-full"
        aria-rowcount={shown.length > WINDOWED ? shown.length + 1 : undefined}
      >
        <thead>
          <tr>
            <Head {...headOf(name)} isTitle from={isFloorHidden ? floor.from : undefined} />
            {bar && <BarHead sticky={sticky} other={otherPart(rest, bar, sorted)} />}
            {rest.map((column) => (
              <Head key={column.key} {...headOf(column)} className={step(column)} />
            ))}
          </tr>
        </thead>
        {items.length > WINDOWED ? (
          <WindowedBody
            items={items}
            line={line}
            columns={rest}
            step={step}
            bar={!!bar}
            stopIn={stopIn}
          />
        ) : (
          <tbody onKeyDown={onExactCellKeyDown} onBlur={restoreExactValue}>
            {items.map((item) => line(item, stop))}
          </tbody>
        )}
        <tbody className="border-b border-rule">
          {other &&
            !narrowed &&
            !open &&
            view.hidden.length > 0 &&
            sums(`Other \u00b7 ${counted(view.hidden.length)}`, view.hidden, "text-ink-2")}
          {view.tail.map((row) => (
            <tr key={row.row} className="border-t border-hair text-ink-2">
              <th scope="row" className={cx("h-7", rowHead)}>
                {name.cell?.(row) ?? String(name.value(row))}
              </th>
              {bar && <td className="@max-[440px]/panel:hidden" />}
              {rest.map((column) => (
                <Cell key={column.key} column={column} row={row} className={step(column)} />
              ))}
            </tr>
          ))}
          {!finding &&
            (total || (narrowed && other)) &&
            members.length > 1 &&
            sums("Total", members, "border-t border-ink font-semibold")}
        </tbody>
      </table>
      {finding && shown.length === 0 && <p className="py-1.5 text-ink-2">No match.</p>}
      {view.folds && !open && (
        <ShowAll
          ref={all}
          open={false}
          aria-label={`Show all ${formatInt(count)} ${noun}`}
          onClick={() => {
            flushSync(() => setOpen(true));
            keepFocus(less.current);
          }}
        >
          Show all {counted(count)}
        </ShowAll>
      )}
    </section>
  );

  /** The heads come back into view, since the rows under the reader's eyes go. */
  function close() {
    root.current?.scrollIntoView({ block: "nearest" });
    flushSync(() => {
      setQuery("");
      setOpen(false);
    });
    keepFocus(all.current);
  }
}

/** The button that opens or closes a table goes with its press, and the other one takes the focus. */
function keepFocus(button: HTMLElement | null) {
  if (document.activeElement === document.body) button?.focus({ preventScroll: true });
}

/** As the button goes with its row, the focus goes on to that of the next row, or of the one before. */
function passFocus(button: HTMLElement) {
  if (!button.matches(":focus-visible")) return;
  const all = [...(button.closest("table")?.querySelectorAll<HTMLElement>("[data-remove]") ?? [])];
  const at = all.indexOf(button);
  (all[at + 1] ?? all[at - 1])?.focus();
}

/** Whether a quiet word fell to the second line of its box, which is out of sight */
const isCutOff = (word: HTMLElement) => {
  const box = word.closest("[data-quiet]");
  return !!box && word.getBoundingClientRect().top >= box.getBoundingClientRect().bottom;
};

/** The name of a row, in the weight of its row */
const rowHead = "text-left [font-weight:inherit]";
const headCell =
  "h-8 border-b border-rule text-[12px] font-normal whitespace-nowrap text-ink-2 pointer-coarse:h-11";
/** A long list keeps its heads in sight. */
const stuck = "sticky top-0 z-10 bg-paper-2";

/** The column of the other part of a cut bar, unless it shows wherever the bar does */
const otherPart = <R,>(columns: readonly Column<R>[], bar: Column<R>, sorted?: Column<R>) =>
  bar.cut &&
  columns.find(
    (c) => c !== sorted && (c.w === 3 || c.w === 4) && c.cut && !!c.cut.lost !== !!bar.cut?.lost,
  );

/** Until the other part has its column, a bar with room for it names it. */
const untilColumn = (w: Column<never>["w"]) =>
  w === 3 ? "@min-[680px]/panel:hidden" : "@min-[860px]/panel:hidden";

/** The bar is short here. A half of a wide panel measures itself without the margins, and has room. */
const narrowBar = "@max-[470px]/panel:@max-[920px]/inset:hidden";

function BarHead<R>({ sticky, other }: { sticky: boolean; other?: Column<R> }) {
  return (
    <th
      className={cx(
        headCell,
        "pl-3.5 text-left font-game-ui @max-[440px]/panel:hidden",
        sticky && stuck,
      )}
    >
      {other && (
        <span className={cx("inline-flex items-center gap-[3px]", narrowBar, untilColumn(other.w))}>
          <PartKey isLost={!!other.cut?.lost} />
          {other.head}
        </span>
      )}
    </th>
  );
}

/** What a part of a cut bar looks like */
function PartKey({ isLost }: { isLost: boolean }) {
  return (
    <span
      aria-hidden
      className={cx(
        "h-1.5 w-3 @max-[440px]/panel:hidden",
        isLost ? "border border-mark" : "bg-mark",
      )}
    />
  );
}

function Head<R>({
  column,
  isTitle,
  from,
  isPlain,
  sort,
  sticky,
  className,
  swatch,
  onPress,
}: {
  column: Column<R>;
  isTitle?: boolean;
  /** After the title: the floor of the rows that show, "1M people" */
  from?: string;
  isPlain: boolean;
  sort: Order | undefined;
  sticky: boolean;
  className?: string;
  swatch?: "held" | "lost";
  onPress: () => void;
}) {
  const left = isTitle || column.form === "text";
  // The other heads keep its room, so that no column moves. A title has nothing beside it.
  const mark = (!isTitle || (sort && !isPlain)) && (
    <svg
      viewBox="0 0 8 8"
      aria-hidden
      className={cx(
        "size-[7px] shrink-0 fill-current",
        !sort && "invisible",
        sort === "ascending" && "rotate-180",
        // It takes no room of the figures.
        !left && "absolute right-full mr-[3px]",
      )}
    >
      <path d={sort === "size" ? "M0 3.2h8L4 0zM0 4.8h8L4 8z" : "M0 1.5h8L4 7z"} />
    </svg>
  );
  return (
    <th
      scope="col"
      aria-sort={sort === "size" ? "other" : sort}
      className={cx(
        headCell,
        left ? "text-left" : "text-right",
        !isTitle && (left ? text : num),
        className,
        sticky && stuck,
      )}
    >
      <span className={cx("h-full items-center", isTitle ? "flex" : "contents")}>
        <button
          type="button"
          onClick={onPress}
          aria-description={sort && column.floor && `Under ${column.floor.from} come last`}
          className={cx(
            "relative inline-flex h-full items-center gap-[3px] font-game-ui hover:text-ink",
            isTitle && "text-[14px] font-semibold text-ink",
            sort && "text-ink",
            // Its arrow stands before it, and keeps off the head before that.
            sort && !left && "ml-1.5 font-semibold",
            focusRing,
          )}
        >
          {!left && mark}
          {swatch && <PartKey isLost={swatch === "lost"} />}
          <span>
            {column.head}
            {column.unit && (
              <span
                className={cx(
                  isTitle && "text-[12px] font-normal text-ink-2 @max-[440px]/panel:hidden",
                )}
              >
                , {column.unit}
              </span>
            )}
          </span>
          {left && mark}
        </button>
        {column.help && <Help of={column.head}>{column.help}</Help>}
        {isTitle && (column.of || from) && (
          <span className={cx(vanishing, "ml-1 font-game-ui")}>
            {column.of ?? `from\u00a0${from?.replaceAll(" ", "\u00a0")}`}
          </span>
        )}
      </span>
    </th>
  );
}

function Row({
  line,
  width,
  row,
  subject,
  own,
  remove,
  label,
  name,
  children,
}: {
  line: string | null;
  width: number;
  row: number;
  subject?: SubjectKind;
  own: boolean;
  remove?: () => void;
  /** The name for a reader who hears it */
  label: string;
  name: ReactNode;
  children: ReactNode;
}) {
  const lit = useLit(subject, row);
  const light = subject === undefined ? undefined : () => setActions.light({ kind: subject, row });
  const off = subject === undefined ? undefined : () => setActions.light(null);
  return (
    <>
      {line !== null && (
        <tr>
          <td
            colSpan={width}
            className="pb-[3px] align-bottom text-[12px] text-ink-2"
            style={{ height: GROUP_LINE }}
          >
            {line}
          </td>
        </tr>
      )}
      <tr
        data-row={row}
        aria-current={own || undefined}
        onPointerOver={light}
        onPointerLeave={off}
        onFocus={light}
        onBlur={off}
        onClickCapture={
          remove &&
          ((event) => {
            if (!event.altKey) return;
            event.stopPropagation();
            remove();
          })
        }
        // Shift with a press would select the text up to it.
        onMouseDown={(event) => event.shiftKey && event.preventDefault()}
        onClick={pressRowName}
        className={cx(
          "group/row h-7 border-b border-hair has-[button]:h-8 pointer-coarse:has-[button]:h-11",
          // A row with a link in its name is pressed as a whole.
          "has-[th_[data-row-name]]:cursor-pointer",
          own && "font-semibold",
        )}
      >
        <th
          scope="row"
          className={cx(
            "relative w-full max-w-0",
            rowHead,
            // The shade runs to the panel's edges, behind the row; in a half, to the half's.
            "before:pointer-events-none before:absolute before:inset-y-0 before:-left-4 before:-z-10 before:w-[100cqw]",
            "@min-[920px]/inset:in-data-half:before:left-0",
            subject && "group-focus-within/row:before:bg-hover group-hover/row:before:bg-hover",
            "has-[[data-row-name]]:group-focus-within/row:before:bg-hover has-[[data-row-name]]:group-hover/row:before:bg-hover",
            "has-[[data-row-name]]:group-active/row:before:bg-press",
            lit && "before:bg-hover",
          )}
        >
          <span
            className={cx("flex min-w-0 items-center gap-[9px]", remove && "pointer-coarse:pr-7")}
          >
            {name}
            {remove && (
              <button
                type="button"
                data-remove
                aria-label={`Remove ${label} from selection`}
                title="Remove from selection (Alt+click)"
                onClick={(event) => {
                  event.stopPropagation();
                  passFocus(event.currentTarget);
                  remove();
                }}
                className={cx(
                  // It lies over the end of a long name, which keeps its room.
                  "absolute top-1/2 right-0 grid size-6 -translate-y-1/2 place-items-center bg-paper-3 text-ink-2 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 hover:text-ink pointer-coarse:opacity-100",
                  focusRing,
                )}
              >
                <Cross />
              </button>
            )}
          </span>
        </th>
        {children}
      </tr>
    </>
  );
}

function Cell<R>({
  column,
  row,
  className,
  stop = false,
}: {
  column: Column<R>;
  row: R;
  className: string;
  stop?: boolean;
}) {
  const value = column.value(row);
  if (column.form === "text")
    return (
      <td className={cx(text, className)}>
        <span className="flex max-w-[155px] items-center gap-[7px] @min-[420px]/panel:@max-[440px]/panel:max-w-[96px] @min-[680px]/panel:max-w-[220px]">
          {column.cell?.(row) ?? <span className="truncate">{value ?? NOT_RECORDED}</span>}
        </span>
      </td>
    );
  const exact = exactOf(column, row);
  return (
    <td
      className={cx(num, className, exact && exactCell)}
      data-exact={exact}
      aria-description={exact}
      tabIndex={exact ? (stop ? 0 : -1) : undefined}
      aria-label={value === null ? "not recorded" : undefined}
    >
      {column.cell?.(row) ?? cellText(column, value)}
    </td>
  );
}

function BarCell<R>({ column, row, whole }: { column: Column<R>; row: R; whole: number }) {
  const { cut } = column;
  const part = cut ? Number(column.value(row)) / (cut.whole(row) || 1) : 1;
  const solid = "bg-mark group-aria-[current]/row:bg-ink";
  const hollow = "border border-mark group-aria-[current]/row:border-ink";
  return (
    <td aria-hidden className="pl-3.5 @max-[440px]/panel:hidden @min-[860px]/panel:w-2/5">
      <span className="flex h-2 w-10 gap-px @min-[470px]/panel:w-[72px] @min-[860px]/panel:w-full @min-[860px]/panel:max-w-[280px] @min-[860px]/panel:min-w-[72px] @min-[920px]/inset:@max-[860px]/panel:w-[72px]">
        <span className={cut?.lost ? hollow : solid} style={{ width: `${whole * part * 100}%` }} />
        {cut && part < 1 && (
          <span
            className={cut.lost ? solid : hollow}
            style={{ width: `${whole * (1 - part) * 100}%` }}
          />
        )}
      </span>
    </td>
  );
}

/** The rows in view and some around them, between two spaces of the height of the rest */
function WindowedBody<R>({
  items,
  line,
  columns,
  step,
  bar,
  stopIn,
}: {
  items: Item<R>[];
  line: (item: Item<R>, stop: ExactStop<R>) => ReactNode;
  stopIn: (drawn: readonly Item<R>[]) => ExactStop<R>;
  columns: readonly Column<R>[];
  step: (column: Column<R>) => string;
  bar: boolean;
}) {
  const body = useRef<HTMLTableSectionElement>(null);
  /** Of a row, as the first one in the page has it */
  const [height, setHeight] = useState(32);
  /** The part of the table that is drawn, in pixels from its first row, which is there from the start */
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(1);

  useLayoutEffect(() => {
    const top = body.current;
    const scroller = scrollBox(top);
    if (!top || !scroller) return;
    const measure = () => {
      const row = top.querySelector("[data-row]");
      if (row) setHeight(row.getBoundingClientRect().height);
      const start = scroller.getBoundingClientRect().top - top.getBoundingClientRect().top;
      setFrom((Math.floor(start / STEP) - 1) * STEP);
      setTo((Math.ceil((start + scroller.clientHeight) / STEP) + 1) * STEP);
    };
    measure();
    // Without the flush, a long jump shows a frame of empty rows.
    const onScroll = () => flushSync(measure);
    scroller.addEventListener("scroll", onScroll, { passive: true });
    // What stands above can grow without a render of this table. One of the boxes around
    // both then grows too, but not all: a longer column beside theirs hides it from the rest.
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    for (
      let around = top.parentElement;
      around && around !== scroller;
      around = around.parentElement
    )
      observer.observe(around);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, []);

  const lines = useMemo(() => items.flatMap(({ line }, i) => (line === null ? [] : i)), [items]);
  const topOf = (i: number) => i * height + lines.filter((at) => at < i).length * GROUP_LINE;
  // The lines over the groups push a row down by less than as many rows.
  const first = Math.max(0, Math.min(items.length, Math.floor(from / height) - lines.length));
  const last = Math.max(first, Math.min(items.length, Math.ceil(to / height)));
  const drawn = items.slice(first, last);
  const stop = stopIn(drawn);

  // The longest text of each column, so that columns hold still as rows come and go
  const widest = useMemo(
    () =>
      columns.map((column) => {
        let longest = "";
        let low = Infinity;
        let high = -Infinity;
        let whole = 0;
        for (const { row } of items) {
          const value = column.value(row);
          if (typeof value === "string") {
            if (value.length > longest.length) longest = value;
          } else if (value !== null) {
            low = Math.min(low, value);
            high = Math.max(high, value);
            // Four digits are wider than most figures with a unit.
            if (value < 9_999.5) whole = Math.max(whole, value);
          }
        }
        if (longest || high === -Infinity) return longest;
        return [low, whole, high]
          .map((value) => cellText(column, value))
          .reduce((a, b) => (b.length > a.length ? b : a));
      }),
    [items, columns],
  );

  return (
    <tbody ref={body} onKeyDown={onExactCellKeyDown} onBlur={restoreExactValue}>
      <tr aria-hidden className="invisible">
        <td className="h-0 p-0" />
        {bar && <td className="p-0 @max-[440px]/panel:hidden" />}
        {columns.map((column, i) => (
          <td key={column.key} className={cx(column.form === "text" ? text : num, step(column))}>
            <div className="h-0 overflow-hidden">{widest[i]}</div>
          </td>
        ))}
      </tr>
      <Gap height={topOf(first)} />
      {drawn.map((item) => line(item, stop))}
      <Gap height={topOf(items.length) - topOf(last)} />
    </tbody>
  );
}

/**
 * The room of the rows that are not drawn. After a jump into it, the browser
 * would keep it where it stands, and scroll by the rows that take its place.
 */
const Gap = ({ height }: { height: number }) => (
  <tr aria-hidden className="[overflow-anchor:none]" style={{ height }} />
);
