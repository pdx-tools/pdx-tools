import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { cx } from "class-variance-authority";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import type { Range } from "@tanstack/react-virtual";
import ChevronDownIcon from "@heroicons/react/20/solid/ChevronDownIcon";
import ChevronUpDownIcon from "@heroicons/react/20/solid/ChevronUpDownIcon";
import { Flag } from "@/features/eu4/components/avatars";
import { useSideBarContainer } from "@/features/eu4/components/SideBarContainer";
import { useEu4Actions, useEu4Map } from "@/features/eu4/store";
import { dayNumber, formatLongDate } from "@/features/timeline/date";
import type { DateComponents } from "@/features/timeline/date";
import { formatInt } from "@/lib/format";
import type { MapController } from "@pdx.tools/map";
import type { HeldProvince, ProvincePlace } from "@/wasm/wasm_eu4";
import { signed } from "./mana";
import { nameOf } from "./model";
import type { CountryInfo } from "./model";
import {
  ACQUIRED_SPAN_DAYS,
  provinceRows,
  provinceTotals,
  provincesCsv,
  tableItems,
} from "./provinces";
import type { ProvinceRow, ProvinceSort, SortKey } from "./provinces";

/** Grouped, the area column has only the groups' counts, and the names take its room. */
const WIDTHS = {
  flat: "grid-cols-[minmax(0,1.1fr)_minmax(0,1.6fr)_minmax(0,1.5fr)_4.5rem_7.5rem]",
  grouped: "grid-cols-[minmax(0,2fr)_minmax(0,0.7fr)_minmax(0,1.5fr)_4.5rem_7.5rem]",
};
const HEIGHT = { region: 34, area: 28, province: 30 } as const;

/** The ID of a group row's header, which its provinces name as theirs. */
const headerId = (key: string) => `provinces-${key.replaceAll(" ", "-")}`;

/**
 * The provinces of the followed country at the selected save: one flat list
 * that scrolls in place under its head and above its foot, grouped by region
 * and area when sorted by area. A row with the pointer or focus lights its
 * province on the map, and Enter or a click moves the map there.
 */
export function ProvinceTable({
  provinces,
  at,
  places,
  dates,
  selected,
  from,
  names,
  csv,
}: {
  /** Null while the provinces are coming. */
  provinces: readonly HeldProvince[] | null;
  /** The reply's snapshot of each column. */
  at: readonly number[];
  places: ReadonlyMap<number, ProvincePlace>;
  /** The date of each column. */
  dates: readonly DateComponents[];
  selected: number;
  from: number;
  names: ReadonlyMap<string, CountryInfo>;
  /** Where the figure's CSV reads the table, as sorted. */
  csv: RefObject<() => string>;
}) {
  const rows = useMemo(
    () => (provinces ? provinceRows(provinces, at, selected, from) : null),
    [provinces, at, selected, from],
  );
  const [sort, setSort] = useState<ProvinceSort>({ key: "change", descending: true });
  const items = useMemo(() => tableItems(rows ?? [], places, sort), [rows, places, sort]);
  const countryName = useCallback((tag: string) => nameOf(names, tag), [names]);

  useEffect(() => {
    csv.current = () => provincesCsv({ items, dates, selected, from, countryName });
    return () => {
      csv.current = () => "";
    };
  }, [csv, items, dates, selected, from, countryName]);

  // The one row in the tab order; arrows move it, past the group rows.
  const [active, setActive] = useState(0);
  const firstProvince = items.findIndex((item) => item.kind === "province");
  const tabbable = items[active]?.kind === "province" ? active : firstProvince;
  const scroller = useRef<HTMLDivElement>(null);
  // The region and area above the first row stay rendered, so the rows' headers resolve, and
  // so does the row in the tab order, so it keeps its focus and Tab still reaches the rows.
  const groupAbove = useCallback(
    (range: Range) => {
      const kept = defaultRangeExtractor(range);
      const above = (kind: "region" | "area") =>
        items.findLastIndex((item, i) => i <= range.startIndex && item.kind === kind);
      return [...new Set([above("region"), above("area"), tabbable, ...kept])]
        .filter((i) => i >= 0)
        .sort((a, b) => a - b);
    },
    [items, tabbable],
  );
  // TanStack Virtual manages mutable measurement state for this list.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => HEIGHT[items[i].kind],
    // By key, so a row that moves takes its size along.
    getItemKey: useCallback(
      (i: number) => {
        const item = items[i];
        return item.kind === "province" ? item.row.id : item.key;
      },
      [items],
    ),
    rangeExtractor: groupAbove,
    overscan: 12,
  });

  const map = useMapHighlight();
  const [picked, setPicked] = useState<number | null>(null);
  const focusNext = useRef<number | null>(null);
  const { panTo } = useEu4Actions();
  const sheet = useSideBarContainer();
  const choose = (index: number) => {
    const item = items[index];
    if (item?.kind !== "province" || !item.place) return;
    setPicked(item.row.id);
    map.pick(item.place.colorIndex);
    // Clear of the sheet.
    panTo(item.place.center, sheet.containerRef.current?.getBoundingClientRect().width);
  };
  const onKeyDown = (event: KeyboardEvent, index: number) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(index);
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    let next = index + step;
    while (items[next] && items[next].kind !== "province") next += step;
    if (!items[next]) return;
    setActive(next);
    focusNext.current = next;
    virtualizer.scrollToIndex(next);
  };

  const saveAt = (column: number) => formatLongDate(dates[column]);
  const year = (column: number) => String(dates[column].year);
  const zoomed = from > 0;
  const heads: { key: SortKey; title: string; numeric?: boolean; tip?: string }[] = [
    { key: "name", title: "Province" },
    { key: "area", title: "Area" },
    { key: "acquired", title: "Acquired" },
    {
      key: "development",
      title: year(selected),
      numeric: true,
      tip: `Development in the ${saveAt(selected)} save`,
    },
    {
      key: "change",
      title: "Change",
      numeric: true,
      tip: `Development change while held: since acquired, or since ${zoomed ? `the ${saveAt(from)} save` : "the start"}`,
    },
  ];
  const totals = provinceTotals(rows ?? []);
  const acquiredCell = (row: ProvinceRow) => {
    if (!row.acquired)
      return (
        <span
          className="text-gray-500 dark:text-gray-400"
          title={`Held in the ${saveAt(from)} save`}
        >
          {zoomed ? `≤${year(from)}` : "start"}
        </span>
      );
    const before = row.since - 1;
    const span = dayNumber(dates[row.since]) - dayNumber(dates[before]) > ACQUIRED_SPAN_DAYS;
    const { from: owner, by } = row.acquired;
    const formerName = owner ? countryName(owner) : "Unowned";
    return (
      <span
        className="flex min-w-0 items-center gap-1.5"
        title={`${formerName} in the ${saveAt(before)} save · ${countryName(by)} in the ${saveAt(row.since)} save`}
      >
        <span>{span ? `${year(before)}–${year(row.since)}` : year(row.since)}</span>
        {owner ? (
          <>
            <Flag tag={owner} name={formerName}>
              <Flag.Image size="micro" />
            </Flag>
            <span className="truncate text-gray-600 dark:text-gray-300">{formerName}</span>
          </>
        ) : (
          // An unowned province comes to a country by a colony.
          <span className="text-gray-500 dark:text-gray-400">colonized</span>
        )}
      </span>
    );
  };
  // A complete area reads quietly, so one not yet whole stands out.
  const areaShare = ({ held, of }: { held: number; of: number }) => (
    <span
      className={cx(
        "ml-1.5 text-xs",
        held >= of
          ? "text-gray-500 dark:text-gray-400"
          : "font-medium text-gray-900 dark:text-white",
      )}
    >
      {held} of {of}
    </span>
  );
  const grouped = sort.key === "area";
  const columns = cx("grid items-center", grouped ? WIDTHS.grouped : WIDTHS.flat);
  // The region and area over each province, for its headers.
  const groups = useMemo(() => {
    const over: (string | undefined)[] = [];
    let region = "";
    let area = "";
    items.forEach((item, i) => {
      if (item.kind === "region") region = headerId(item.key);
      else if (item.kind === "area") area = headerId(item.key);
      else if (grouped) over[i] = `${region} ${area}`;
    });
    return over;
  }, [items, grouped]);

  return (
    <div
      ref={scroller}
      className="min-h-0 flex-1 [scrollbar-width:thin] overflow-auto"
      onMouseLeave={() => map.hover(null)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) map.focus(null);
      }}
    >
      <table
        className="grid w-full text-sm"
        aria-label="Provinces"
        aria-rowcount={items.length + 3}
      >
        <thead className="sticky top-0 z-10 grid bg-white dark:bg-slate-900">
          {/* The selected save's development and its change while held, under one head. */}
          <tr aria-rowindex={1} className={cx(columns, "h-5 items-end")}>
            <td colSpan={3} className="col-span-3" />
            <th
              colSpan={2}
              scope="colgroup"
              className="col-span-2 mx-2 border-b border-gray-300 text-center text-xs font-medium text-gray-600 dark:border-gray-600 dark:text-gray-300"
            >
              Development
            </th>
          </tr>
          <tr
            aria-rowindex={2}
            className={cx(columns, "h-8 border-b border-gray-300 dark:border-gray-600")}
          >
            {heads.map((head) => {
              const on = sort.key === head.key;
              return (
                <th
                  key={head.key}
                  aria-sort={on ? (sort.descending ? "descending" : "ascending") : undefined}
                  className={cx(
                    "px-2 font-semibold whitespace-nowrap",
                    head.numeric ? "text-right" : "text-left",
                  )}
                >
                  <button
                    type="button"
                    title={head.tip}
                    className="inline-flex items-center gap-1 py-1"
                    onClick={() => {
                      // A first press sorts names and acquisitions from the earliest, and
                      // numbers from the largest.
                      setSort({
                        key: head.key,
                        descending: on
                          ? !sort.descending
                          : head.key !== "name" && head.key !== "acquired",
                      });
                      // A new order reads from its top.
                      virtualizer.scrollToOffset(0);
                    }}
                  >
                    {head.title}
                    {on ? (
                      <ChevronDownIcon
                        aria-hidden
                        className={cx("size-3.5", !sort.descending && "rotate-180")}
                      />
                    ) : (
                      <ChevronUpDownIcon aria-hidden className="size-3.5 opacity-45" />
                    )}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        {rows === null ? (
          <tbody className="grid" aria-hidden>
            {[96, 70, 110, 84, 64, 90].map((width, i) => (
              <tr
                key={i}
                className={cx(columns, "h-[30px] border-b border-gray-200 dark:border-gray-700")}
              >
                {[width, width + 24, width - 20, 20, 16].map((bar, j) => (
                  <td key={j} className={cx("px-2", j > 2 && "text-right")}>
                    <span
                      className="inline-block h-2.5 rounded-sm bg-gray-200 dark:bg-gray-600"
                      style={{ width: bar }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ) : (
          <tbody className="relative grid" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((virtual) => {
              const item = items[virtual.index];
              const style = {
                position: "absolute" as const,
                top: 0,
                width: "100%",
                height: virtual.size,
                transform: `translateY(${virtual.start}px)`,
              };
              if (item.kind !== "province") {
                const region = item.kind === "region";
                const complete = !region && item.share.held >= item.share.of;
                const weight = region ? "font-semibold" : complete ? "font-normal" : "font-medium";
                return (
                  <tr
                    key={item.key}
                    style={style}
                    aria-rowindex={virtual.index + 3}
                    className={cx(
                      columns,
                      "border-b border-gray-200 tabular-nums dark:border-gray-700",
                      weight,
                      complete && "text-gray-500 dark:text-gray-400",
                      region &&
                        virtual.index > 0 &&
                        "border-t border-t-gray-300 dark:border-t-gray-600",
                    )}
                  >
                    <th
                      scope="rowgroup"
                      id={headerId(item.key)}
                      aria-label={
                        region
                          ? `${item.name}, ${item.share.held} of ${item.share.of}`
                          : `${item.region} › ${item.name}, ${item.share.held} of ${item.share.of}`
                      }
                      className={cx("truncate px-2 text-left", weight, !region && "pl-5")}
                    >
                      {item.name || "—"}
                    </th>
                    <td className="px-2">
                      {item.share.held} of {item.share.of}
                    </td>
                    <td />
                    <td className="px-2 text-right">{formatInt(item.development)}</td>
                    <td className="px-2 text-right">{signed(item.change)}</td>
                  </tr>
                );
              }
              const { row, place, area } = item;
              const zero = Math.round(row.change) === 0;
              return (
                <tr
                  key={row.id}
                  ref={(element) => {
                    if (element && focusNext.current === virtual.index) {
                      focusNext.current = null;
                      element.focus({ preventScroll: true });
                    }
                  }}
                  style={style}
                  aria-rowindex={virtual.index + 3}
                  tabIndex={virtual.index === tabbable ? 0 : -1}
                  data-state={picked === row.id ? "selected" : undefined}
                  className={cx(
                    columns,
                    "cursor-pointer border-b border-gray-200 tabular-nums transition-colors hover:bg-gray-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600 data-[state=selected]:bg-gray-200 dark:border-gray-700 dark:hover:bg-gray-700/40 dark:data-[state=selected]:bg-gray-600/50",
                  )}
                  onMouseEnter={() => place && map.hover(place.colorIndex)}
                  onFocus={() => {
                    setActive(virtual.index);
                    if (place) map.focus(place.colorIndex);
                  }}
                  onClick={() => choose(virtual.index)}
                  onKeyDown={(event) => onKeyDown(event, virtual.index)}
                >
                  <th
                    scope="row"
                    headers={groups[virtual.index]}
                    className={cx("truncate px-2 text-left font-normal", grouped && "pl-8")}
                  >
                    {place?.name ?? row.id}
                  </th>
                  <td className="truncate px-2 text-gray-600 dark:text-gray-300">
                    {!grouped && place?.area && (
                      <>
                        {place.area.name}
                        {area && areaShare(area)}
                      </>
                    )}
                  </td>
                  <td className="px-2">{acquiredCell(row)}</td>
                  <td className="px-2 text-right">{formatInt(row.development)}</td>
                  <td
                    className={cx("px-2 text-right", zero && "text-gray-500 dark:text-gray-400")}
                    title={`Since the ${saveAt(row.since)} save`}
                  >
                    {zero ? "0" : signed(row.change)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        )}
        <tfoot className="sticky bottom-0 grid bg-white font-medium dark:bg-slate-900">
          <tr
            aria-rowindex={items.length + 3}
            className={cx(
              columns,
              "h-9 border-t border-gray-300 tabular-nums dark:border-gray-600",
            )}
          >
            <td className="px-2">
              {rows === null
                ? ""
                : `${totals.count} ${totals.count === 1 ? "province" : "provinces"}`}
            </td>
            {/* The split ends under Acquired and may reach under Area, which the foot leaves empty. */}
            <td className="col-span-2 px-2 text-right font-normal whitespace-nowrap text-gray-600 dark:text-gray-300">
              {rows !== null && (
                <>
                  <b className="font-medium text-gray-900 dark:text-white">
                    {formatInt(totals.atStart)}
                  </b>{" "}
                  {zoomed ? `dev held ≤${year(from)}` : "dev at start"} ·{" "}
                  <b className="font-medium text-gray-900 dark:text-white">
                    {formatInt(totals.acquired)}
                  </b>{" "}
                  dev acquired
                </>
              )}
            </td>
            <td className="px-2 text-right">{rows !== null && formatInt(totals.development)}</td>
            <td className="px-2 text-right">{rows !== null && signed(totals.change)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/**
 * Light the province of the row with the pointer, else of the focused row.
 * The map has one highlight, which province details sets too, so letting go
 * of the rows puts back what was lit before, or the picked province. Only
 * the latest wish waits while the map applies one.
 */
function useMapHighlight() {
  const map = useEu4Map();
  const state = useRef<Highlight>({
    hovered: null,
    focused: null,
    rest: undefined,
    engaged: false,
    shown: undefined,
    busy: false,
  });
  useEffect(() => {
    const s = state.current;
    return () => {
      s.hovered = null;
      s.focused = null;
      applyHighlight(map, s);
    };
  }, [map]);
  return useMemo(
    () => ({
      hover: (colorIndex: number | null) => {
        state.current.hovered = colorIndex;
        applyHighlight(map, state.current);
      },
      focus: (colorIndex: number | null) => {
        state.current.focused = colorIndex;
        applyHighlight(map, state.current);
      },
      /** The rows let go to this province from now on. */
      pick: (colorIndex: number) => {
        state.current.rest = colorIndex;
        applyHighlight(map, state.current);
      },
    }),
    [map],
  );
}

type Highlight = {
  hovered: number | null;
  focused: number | null;
  /** What the map shows once the rows let go: as found, or picked. */
  rest: number | undefined;
  /** The rows have taken the highlight since they last let go. */
  engaged: boolean;
  shown: number | undefined;
  busy: boolean;
};

/** Ask the map for the wanted highlight, one call at a time, so the latest wish wins. */
function applyHighlight(map: MapController, s: Highlight) {
  const lit = s.hovered ?? s.focused;
  if (lit !== null && !s.engaged) {
    s.engaged = true;
    s.rest = map.highlighted;
    s.shown = map.highlighted;
  }
  if (!s.engaged || s.busy) return;
  const want = lit ?? s.rest;
  if (want === s.shown) {
    if (lit === null) s.engaged = false;
    return;
  }
  s.busy = true;
  const done =
    want === undefined ? map.unhighlightProvince() : map.highlightProvince({ colorIndex: want });
  void Promise.resolve(done).finally(() => {
    s.shown = want;
    s.busy = false;
    applyHighlight(map, s);
  });
}
