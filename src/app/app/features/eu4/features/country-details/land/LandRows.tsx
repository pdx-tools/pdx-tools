import { memo, useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import { cx } from "class-variance-authority";
import ChevronRightIcon from "@heroicons/react/24/outline/ChevronRightIcon";
import { Flag } from "@/features/eu4/components/avatars";
import { mapLink } from "@/features/eu4/hooks/useProvinceOnMap";
import type { useProvinceOnMap } from "@/features/eu4/hooks/useProvinceOnMap";
import { dateFromDayNumber } from "@/features/timeline/date";
import { formatInt } from "@/lib/format";
import type { LocalizedTag } from "@/wasm/wasm_eu4";
import { signed } from "../../campaign/mana";
import type { LaneWar } from "../../campaign/wars";
import { cssShade, dateText, rowDay, rowProvinces } from "./land";
import type { LandModel, LandRow } from "./land";

const COLUMNS =
  "grid grid-cols-[6rem_minmax(0,1fr)_5.5rem_2.75rem] md:grid-cols-[6.25rem_minmax(0,17rem)_11.5rem_minmax(6rem,1fr)_3rem]";

type RowEvents = {
  onPress: (row: LandRow) => void;
  onPoint: (row: LandRow | null) => void;
  onFocus: (row: LandRow | null) => void;
  onWar: (war: LaneWar) => void;
};

/** The wars that moved the country's land, and its changes outside war, in order. */
export function LandRows({
  model,
  day,
  open,
  onMap,
  scroller,
  ...events
}: RowEvents & {
  model: LandModel;
  day: number;
  open: LandRow | null;
  onMap: ReturnType<typeof useProvinceOnMap>;
  scroller: RefObject<HTMLDivElement | null>;
}) {
  // The one row in the tab order, with what it holds; arrows move it.
  const [active, setActive] = useState(0);
  const tabbable = Math.min(active, model.rows.length - 1);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const row = (event.target as HTMLElement).closest("li");
    if (!row || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "ArrowDown" ? row.nextElementSibling : row.previousElementSibling;
    next?.querySelector<HTMLElement>("[aria-expanded]")?.focus();
  };
  return (
    <div
      ref={scroller}
      className="relative [scrollbar-width:thin] text-[13px] tabular-nums md:min-h-0 md:flex-1 md:overflow-auto"
    >
      {/* A phone scrolls the sheet's body, whose padding is above the head. */}
      <div
        aria-hidden
        className={cx(
          COLUMNS,
          "sticky -top-4 z-10 h-8 items-center gap-x-2 border-b border-gray-300 bg-white px-2 text-sm font-semibold md:top-0 dark:border-gray-600 dark:bg-slate-900",
        )}
      >
        <span>Date</span>
        <span>War</span>
        <span className="max-md:hidden">Country</span>
        <span className="col-span-2 text-right">Provinces</span>
      </div>
      <ol aria-label="Changes of the land" onKeyDown={onKeyDown}>
        {model.rows.map((row, i) => (
          <Row
            key={row.id}
            row={row}
            model={model}
            later={row.changes[0].day > day}
            opened={row === open}
            tabbable={i === tabbable}
            index={i}
            onActive={setActive}
            onMap={onMap}
            {...events}
          />
        ))}
      </ol>
    </div>
  );
}

const Row = memo(function Row({
  row,
  model,
  index,
  later,
  opened,
  tabbable,
  onActive,
  onMap,
  onPress,
  onPoint,
  onFocus,
  onWar,
}: RowEvents & {
  row: LandRow;
  model: LandModel;
  index: number;
  /** The day that the map shows is before the row. */
  later: boolean;
  opened: boolean;
  tabbable: boolean;
  onActive: (index: number) => void;
  onMap: ReturnType<typeof useProvinceOnMap>;
}) {
  const { changes, gained, war } = row;
  const others = [...Map.groupBy(changes, (x) => x.other?.tag).values()].map((same) => ({
    other: same[0].other,
    count: same.reduce((sum, x) => sum + x.provinces.length, 0),
  }));
  const count = rowProvinces(row).length;
  const change = signed(gained ? count : -count);
  const share = (provinces: number) => `${(provinces / model.most) * 100}%`;
  const low = Math.min(...changes.map((x) => Math.min(x.before, x.after)));
  const high = Math.max(...changes.map((x) => Math.max(x.before, x.after)));
  return (
    <li
      // Rows out of view are not laid out, as a conqueror has hundreds.
      className="scroll-mt-8 [contain-intrinsic-size:auto_24px] [content-visibility:auto] max-md:border-b max-md:border-gray-200 max-md:dark:border-gray-700"
      onFocus={() => onActive(index)}
      onMouseEnter={() => onPoint(row)}
      onMouseLeave={() => onPoint(null)}
    >
      <div
        className={cx(
          COLUMNS,
          "relative items-center gap-x-2 rounded-sm px-2 hover:bg-gray-100 dark:hover:bg-slate-700/50",
          war ? "h-12 grid-rows-2 md:h-6 md:grid-rows-1" : "h-6 max-md:h-7",
          opened && "bg-gray-100 dark:bg-slate-700/50",
          later && "opacity-45",
        )}
      >
        <span className={cx(war && "max-md:row-start-2")}>{dateText(rowDay(row))}</span>
        <span
          className={cx("truncate max-md:col-span-3 max-md:row-start-1", !war && "max-md:hidden")}
          title={war?.name}
        >
          {war?.name}
        </span>
        <span
          className={cx("flex items-center gap-1.5 overflow-hidden", war && "max-md:row-start-2")}
        >
          {others.length === 1 ? (
            <Other other={others[0].other} />
          ) : (
            others.map(({ other, count }) => (
              <span key={other?.tag} className="flex items-center gap-0.5" title={other?.name}>
                {other && (
                  <Flag tag={other.tag} name={other.name}>
                    <Flag.Image size="mini" />
                  </Flag>
                )}
                {others.length <= 4 && (
                  <span className={cx(others.length > 2 && "max-md:hidden")}>
                    {formatInt(count)}
                  </span>
                )}
              </span>
            ))
          )}
        </span>
        <span className={cx("relative mr-9 h-4", war && "max-md:row-start-2")}>
          <span
            className="absolute inset-y-0 left-0 bg-slate-400/25 dark:bg-slate-400/20"
            style={{ width: share(low) }}
          />
          {changes.map((x, i) => (
            <span
              key={i}
              className="absolute inset-y-0 min-w-0.5 shadow-[inset_0_0_0_1px_rgb(15_23_42/0.22)]"
              style={{
                left: share(Math.min(x.before, x.after)),
                width: share(x.provinces.length),
                background: cssShade(model, x),
              }}
            />
          ))}
          <span
            className="absolute -top-0.5 pl-1.5 text-xs leading-5 text-gray-600 dark:text-gray-300"
            style={{ left: share(high) }}
          >
            {formatInt(changes.at(-1)!.after)}
          </span>
        </span>
        <span
          className={cx("text-right font-semibold", war && "max-md:col-start-4 max-md:row-start-1")}
        >
          {change}
        </span>
        <button
          type="button"
          aria-expanded={opened}
          aria-label={[
            dateText(rowDay(row)),
            war?.name,
            others.map((x) => x.other?.name ?? "Unowned").join(", "),
            change,
          ]
            .filter(Boolean)
            .join(", ")}
          tabIndex={tabbable ? 0 : -1}
          className="absolute inset-0 cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-600"
          onClick={() => onPress(row)}
          onFocus={() => onFocus(row)}
          onBlur={() => onFocus(null)}
        />
      </div>
      {opened && (
        <div className="flex flex-col gap-1 px-2 pt-1.5 pb-3 md:pl-[7.25rem]">
          {war && (
            <p className="text-gray-600 dark:text-gray-300">
              <button
                type="button"
                aria-label={`${war.name}: open its report`}
                aria-haspopup="dialog"
                className="mr-2 -ml-2 inline-flex min-h-[26px] items-center gap-0.5 rounded pr-1 pl-2 text-left font-medium text-gray-900 hover:bg-gray-200 focus-visible:outline-2 focus-visible:outline-sky-600 max-md:min-h-8 dark:text-white dark:hover:bg-slate-600"
                onClick={() => onWar(war)}
              >
                War report
                <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 opacity-60" />
              </button>
              {dateFromDayNumber(war.from).year}–{war.to !== null && dateFromDayNumber(war.to).year}
            </p>
          )}
          {changes.map((x, i) => (
            <div
              key={i}
              className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-2 md:grid-cols-[6rem_10rem_minmax(0,1fr)]"
            >
              <span>{dateText(x.day)}</span>
              <span className="flex min-w-0 items-center gap-1.5 self-start">
                <Other other={x.other} />
              </span>
              <p className="max-md:col-span-2">
                {x.provinces
                  .toSorted((a, b) => a.name.localeCompare(b.name))
                  .map((province, i) => (
                    <span key={province.id}>
                      {i > 0 && ", "}
                      <button
                        type="button"
                        {...mapLink(onMap, [province.id])}
                        onMouseLeave={() => onPoint(row)}
                      >
                        {province.name}
                      </button>
                    </span>
                  ))}
              </p>
            </div>
          ))}
        </div>
      )}
    </li>
  );
});

function Other({ other }: { other: LocalizedTag | null }) {
  if (!other) return "Unowned";
  return (
    <>
      <Flag tag={other.tag} name={other.name}>
        <Flag.Image size="mini" />
      </Flag>
      <span className="truncate" title={other.name}>
        {other.name}
      </span>
    </>
  );
}
