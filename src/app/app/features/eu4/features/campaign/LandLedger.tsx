import { Fragment, memo, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { flushSync } from "react-dom";
import { cx } from "class-variance-authority";
import ChevronDownIcon from "@heroicons/react/20/solid/ChevronDownIcon";
import ChevronUpDownIcon from "@heroicons/react/20/solid/ChevronUpDownIcon";
import ChevronRightIcon from "@heroicons/react/24/outline/ChevronRightIcon";
import { prefersReducedMotion } from "@/components/viz/chartMotion";
import { Flag } from "@/features/eu4/components/avatars";
import { mapLink } from "@/features/eu4/hooks/useProvinceOnMap";
import type { useProvinceOnMap } from "@/features/eu4/hooks/useProvinceOnMap";
import { dateFromDayNumber } from "@/features/timeline/date";
import { abbreviateInt, formatInt } from "@/lib/format";
import type { LandProvince } from "@/wasm/wasm_eu4";
import { dateText, landCauses } from "./land";
import type { LandDevelopment, LandSort, LedgerRow } from "./land";
import { signed } from "./mana";
import type { LaneWar } from "./wars";

const COLUMNS =
  "grid grid-cols-[6.5rem_minmax(0,1fr)_5.75rem] md:grid-cols-[7rem_9.5rem_minmax(0,1fr)_6.25rem_6.25rem]";

type RowEvents = {
  onPress: (row: LedgerRow) => void;
  onPoint: (row: LedgerRow | null) => void;
  onFocus: (row: LedgerRow | null) => void;
  onWar: (war: LaneWar) => void;
};

/** Each day that the followed country's land changed, by the other country and the cause. */
export function LandLedger({
  rows,
  development,
  sort,
  onSort,
  day,
  end,
  open,
  tag,
  areaAt,
  onMap,
  scroller,
  ...events
}: RowEvents & {
  rows: readonly LedgerRow[];
  /** Of the same land; null when the save does not record who developed it. */
  development: LandDevelopment | null;
  sort: LandSort;
  onSort: (sort: LandSort) => void;
  day: number;
  /** The open save's day. */
  end: number;
  /** By row ID. */
  open: ReadonlySet<number>;
  /** The followed country, whose flag the land of the start has. */
  tag: string;
  /** How many provinces of each area the country held on a day, by the area's key. */
  areaAt: (day: number) => ReadonlyMap<string, number>;
  onMap: ReturnType<typeof useProvinceOnMap>;
  scroller: RefObject<HTMLDivElement | null>;
}) {
  // The one row in the tab order, with what it holds; arrows move it.
  const [active, setActive] = useState<number | null>(null);
  const tabbable = rows.some((x) => x.id === active) ? active : rows[0]?.id;
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const body = (event.target as HTMLElement).closest("tbody");
    if (!body || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "ArrowDown" ? body.nextElementSibling : body.previousElementSibling;
    next?.querySelector<HTMLElement>("[aria-expanded]")?.focus();
  };

  const head = (key: LandSort["key"], title: string, className?: string) => {
    const on = sort.key === key;
    return (
      <th
        scope="col"
        aria-sort={on ? (sort.descending ? "descending" : "ascending") : undefined}
        className={cx("px-2 font-semibold whitespace-nowrap max-md:pl-0", className)}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1 py-1 focus-visible:outline-2 focus-visible:outline-sky-600"
          onClick={() => {
            onSort({ key, descending: on ? !sort.descending : true });
            scroller.current?.scrollTo({ top: 0 });
          }}
        >
          {title}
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
  };
  return (
    <div className="flex flex-col md:min-h-0 md:flex-1">
      {/* The ledger keeps a pressed row under the pointer, but for what opened out of sight, so
        the browser does not anchor the scroll. */}
      <div
        ref={scroller}
        className="[scrollbar-width:thin] [overflow-anchor:none] md:min-h-0 md:overflow-auto"
      >
        <table
          className="block w-full text-sm tabular-nums"
          aria-label="Changes of the land"
          onKeyDown={onKeyDown}
        >
          {/* A phone scrolls the sheet's body, whose padding is above the head. */}
          <thead className="sticky -top-4 z-10 block bg-white md:top-0 dark:bg-slate-900">
            <tr
              className={cx(
                COLUMNS,
                "h-8 items-center border-b border-gray-300 text-left dark:border-gray-600",
              )}
            >
              {head("day", "Date")}
              <th scope="col" className="px-2 font-semibold max-md:pl-0">
                Country
              </th>
              <th scope="col" className="max-md:hidden">
                <span className="sr-only">How</span>
              </th>
              {head("provinces", "Provinces", "text-right")}
              {head(
                "development",
                `Dev ${dateFromDayNumber(end).year}`,
                "text-right max-md:hidden",
              )}
            </tr>
          </thead>
          {rows.map((row) => {
            const opened = open.has(row.id);
            return (
              <Row
                key={row.id}
                row={row}
                tag={tag}
                // On the save's own day every row is past, and none is marked.
                at={row.day > day ? "later" : row.day === day && day !== end ? "now" : "past"}
                areas={opened ? areaAt(row.day) : null}
                tabbable={row.id === tabbable}
                onActive={setActive}
                onMap={onMap}
                {...events}
              />
            );
          })}
        </table>
      </div>
      {development && <Development {...development} year={dateFromDayNumber(end).year} />}
    </div>
  );
}

/** What the development of the ledger's land is made of, in the open save whatever the day. */
function Development({ held, former, year }: LandDevelopment & { year: number }) {
  if (!held && !former) return null;
  const parts = held
    ? [
        held.start && `${formatInt(held.start)} at start`,
        held.founding && `${formatInt(held.founding)} at founding`,
        held.acquired && `${formatInt(held.acquired)} acquired`,
        `${formatInt(held.developed)} developed`,
      ].filter(Boolean)
    : [`${formatInt(former)} developed in former land`];
  return (
    <p className="shrink-0 text-[13px] leading-5 tabular-nums max-md:order-first max-md:pb-2 md:grid md:h-9 md:grid-cols-[7rem_minmax(0,1fr)_auto] md:items-center md:border-t md:border-gray-300 md:text-sm md:dark:border-gray-600">
      <span className="font-semibold max-md:mr-2 max-md:text-sm md:px-2">Dev {year}</span>{" "}
      {held && (
        <span className="font-semibold max-md:mr-2 max-md:text-sm md:order-last md:px-2">
          {formatInt(held.total)}
        </span>
      )}{" "}
      <span className="md:px-2">
        {parts.map((part, i) => (
          <Fragment key={part}>
            {i > 0 && " · "}
            <span className="whitespace-nowrap">{part}</span>
          </Fragment>
        ))}
        {held && former !== 0 && (
          <>
            , <span className="whitespace-nowrap">{formatInt(former)} more in former land</span>
          </>
        )}
      </span>
    </p>
  );
}

const Row = memo(function Row({
  row,
  tag,
  at,
  areas,
  tabbable,
  onActive,
  onMap,
  onPress,
  onPoint,
  onFocus,
  onWar,
}: RowEvents & {
  row: LedgerRow;
  tag: string;
  /** Where the row is from the day that the map shows. */
  at: "past" | "now" | "later";
  /** The provinces held in each area on the row's day, of an opened row. */
  areas: ReadonlyMap<string, number> | null;
  tabbable: boolean;
  onActive: (id: number) => void;
  onMap: ReturnType<typeof useProvinceOnMap>;
}) {
  const { cause, war, development } = row;
  const { side, label } = landCauses[cause];
  const start = cause === "Start";
  const flag = start ? tag : row.other?.tag;
  const name = start ? label : (row.other?.name ?? "Unowned");
  const count = row.provinces.length;
  const change = start ? formatInt(count) : signed(side === "held" ? count : -count);
  // An opened row names its war below.
  const how = start || (areas && war) ? "" : (war?.name ?? label);
  const cut = war ? how.lastIndexOf(" ") + 1 : 0;
  const cell = "relative truncate px-2 max-md:pl-0";
  const muted = at === "later" ? undefined : "text-gray-600 dark:text-gray-300";
  const tabIndex = tabbable ? 0 : -1;
  return (
    <tbody
      className={cx(
        // Rows out of view are not laid out, as a conqueror has hundreds.
        // The scroll keeps clear of the head and, on a phone, of the sheet's foot of up to two lines.
        "block scroll-mt-8 border-b border-gray-200 [contain-intrinsic-size:auto_56px] [content-visibility:auto] max-md:scroll-mb-20 md:[contain-intrinsic-size:auto_32px] dark:border-gray-700",
        at === "now" && "bg-gray-100 dark:bg-slate-800",
        at === "later" && "text-gray-500 dark:text-slate-400",
      )}
      onFocus={() => onActive(row.id)}
      // Not the line alone, as a row that rose has its provinces under the pointer.
      onMouseEnter={() => onPoint(row)}
      onMouseLeave={() => onPoint(null)}
    >
      <tr
        className={cx(
          COLUMNS,
          "relative cursor-pointer items-center hover:bg-gray-100 dark:hover:bg-slate-700/50",
          how ? "h-14 grid-rows-[1.75rem_1.75rem] md:h-8 md:grid-rows-1" : "h-8",
        )}
        onClick={(event) => {
          const line = event.currentTarget;
          const button = line.querySelector("button")!;
          button.focus({ preventScroll: true });
          const top = line.getBoundingClientRect().top;
          flushSync(() => onPress(row));
          // On a phone the list above has only the day's layers, so the day changes its height.
          line.closest("[data-sheet-body]")!.scrollTop += line.getBoundingClientRect().top - top;
          if (button.getAttribute("aria-expanded") === "false") return;
          line.parentElement!.scrollIntoView({
            block: "nearest",
            behavior: prefersReducedMotion() ? "auto" : "smooth",
          });
        }}
      >
        <td>
          <button
            type="button"
            aria-expanded={areas !== null}
            aria-label={[dateText(row.day), name, change, !start && (war?.name ?? label)]
              .filter(Boolean)
              .join(", ")}
            tabIndex={tabIndex}
            className="absolute inset-0 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600"
            onFocus={() => onFocus(row)}
            onBlur={() => onFocus(null)}
          />
          <div className={cell}>{dateText(row.day)}</div>
        </td>
        <td className={cx(cell, "flex items-center gap-1.5")}>
          {flag && (
            <Flag tag={flag} name={name}>
              <Flag.Image size="mini" />
            </Flag>
          )}
          <span className="truncate" title={name}>
            {name}
          </span>
        </td>
        <td
          className={cx(
            cell,
            "text-[13px]",
            muted,
            how ? "flex max-md:col-span-2 max-md:col-start-2 max-md:row-start-2" : "max-md:hidden",
          )}
        >
          {/* A war's last word tells it from the country's other wars, so the cut comes before it. */}
          <span className="overflow-hidden text-ellipsis whitespace-pre">{how.slice(0, cut)}</span>
          <span className="shrink-0">{how.slice(cut)}</span>
        </td>
        <td className={cx(cell, "text-right max-md:col-start-3 max-md:row-start-1")}>{change}</td>
        <td className={cx(cell, "text-right max-md:hidden")}>{formatInt(development)}</td>
      </tr>
      {areas && (
        <tr className="block">
          <td className="block px-2 pt-0.5 pb-3 text-[13px] max-md:px-0 md:pl-[7.5rem]">
            <Provinces
              row={row}
              held={areas}
              onMap={onMap}
              tabIndex={tabIndex}
              onPoint={onPoint}
              onWar={onWar}
            />
          </td>
        </tr>
      )}
    </tbody>
  );
});

/**
 * The provinces of a row by area, with how much of the area the country held
 * once the day was over, and each province's development in the open save.
 */
function Provinces({
  row,
  held,
  onMap,
  tabIndex,
  onPoint,
  onWar,
}: Pick<RowEvents, "onPoint" | "onWar"> & {
  row: LedgerRow;
  held: ReadonlyMap<string, number>;
  onMap: ReturnType<typeof useProvinceOnMap>;
  tabIndex: number;
}) {
  const areas = new Map<string, LandProvince[]>();
  for (const province of row.provinces) {
    const key = province.area?.key ?? "";
    areas.set(key, [...(areas.get(key) ?? []), province]);
  }
  const { war } = row;
  const yearOf = (day: number) => dateFromDayNumber(day).year;
  return (
    <>
      {war && (
        <p className="mb-1.5 text-gray-600 dark:text-gray-300">
          <button
            type="button"
            aria-label={`${war.name}: open its report`}
            aria-haspopup="dialog"
            tabIndex={tabIndex}
            className="mr-2 -ml-2 inline-flex min-h-[26px] items-center gap-0.5 rounded pr-1 pl-2 text-left text-gray-900 hover:bg-gray-200 focus-visible:outline-2 focus-visible:outline-sky-600 max-md:flex max-md:min-h-8 dark:text-white dark:hover:bg-slate-600"
            onClick={() => onWar(war)}
          >
            {war.name}
            <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 opacity-60" />
          </button>
          {yearOf(war.from)}–{war.to !== null && yearOf(war.to)} · {abbreviateInt(war.casualties)}{" "}
          men lost
        </p>
      )}
      <dl className="grid max-w-[35rem] grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3.5 gap-y-1 md:gap-y-px">
        {[...areas]
          .sort((a, b) => b[1].length - a[1].length)
          .map(([key, provinces]) => {
            const { area } = provinces[0];
            return (
              <div key={key} className="contents">
                <dt className="whitespace-nowrap">
                  {area?.name}
                  {area && (
                    <span className="ml-1 text-xs text-gray-500 dark:text-slate-400">
                      {held.get(key) ?? 0} of {area.provinces}
                    </span>
                  )}
                </dt>
                <dd className="text-gray-600 dark:text-gray-300">
                  {provinces
                    .toSorted((a, b) => b.development - a.development)
                    .map((x, i) => (
                      <span key={x.id}>
                        {i > 0 && ", "}
                        <button
                          type="button"
                          tabIndex={tabIndex}
                          {...mapLink(onMap, [x.id])}
                          onMouseLeave={() => onPoint(row)}
                        >
                          {x.name}
                        </button>
                        {` ${formatInt(x.development)}`}
                      </span>
                    ))}
                </dd>
              </div>
            );
          })}
      </dl>
    </>
  );
}
