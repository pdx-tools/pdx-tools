import { useEffect, useMemo } from "react";
import type { RefObject } from "react";
import { formatIsoDate, formatLongDate } from "@/features/timeline/date";
import type { DateComponents } from "@/features/timeline/date";
import { isDarkMode } from "@/lib/dark";
import { formatInt } from "@/lib/format";
import type { HeldProvince } from "@/wasm/wasm_eu4";
import { edgeFor } from "@/components/viz/edgeFor";
import { palettes } from "./historyOption";
import { percent } from "./mana";
import { csvLine } from "./model";
import { DEVELOPMENT_GROUPS, developmentDistributions } from "./provinces";

const total = (counts: readonly number[]) => counts.reduce((sum, x) => sum + x, 0);

/**
 * How many provinces of the followed country have each development, at the
 * first save in view and at the selected one. A bar is the share of its
 * save's provinces, so a country that grew compares with its smaller self.
 */
export function ProvinceDistribution({
  provinces,
  at,
  dates,
  selected,
  from,
  to,
  color,
  csvRef,
}: {
  provinces: readonly HeldProvince[];
  /** The reply's snapshot of each column, or -1 for the save that waits for its figures. */
  at: readonly number[];
  /** The date of each column. */
  dates: readonly DateComponents[];
  selected: number;
  /** The first column in view. */
  from: number;
  /** The last column in view. */
  to: number;
  /** The followed country's color at the selected save. */
  color: string;
  /** Where the figure's CSV reads the distribution. */
  csvRef: RefObject<() => string>;
}) {
  const distributions = useMemo(() => developmentDistributions(provinces, at), [provinces, at]);
  // One scale for the saves in view, so the bars compare as the selected save moves.
  const longest = useMemo(
    () =>
      Math.max(
        ...distributions.slice(from, to + 1).map((x) => Math.max(...x) / Math.max(total(x), 1)),
      ),
    [distributions, from, to],
  );
  const columns = useMemo(
    () => (selected === from ? [selected] : [from, selected]),
    [selected, from],
  );

  useEffect(() => {
    csvRef.current = () =>
      [
        ["development", ...columns.map((x) => `provinces ${formatIsoDate(dates[x])}`)],
        ...DEVELOPMENT_GROUPS.map((group, i) => [
          group,
          ...columns.map((x) => distributions[x][i]),
        ]),
      ]
        .map(csvLine)
        .join("");
    return () => {
      csvRef.current = () => "";
    };
  }, [csvRef, columns, dates, distributions]);

  const dark = isDarkMode();
  const edge = edgeFor(color, dark, palettes[dark ? "dark" : "light"].ground, 3);
  return (
    <div className="min-h-0 flex-1 [scrollbar-width:thin] overflow-auto">
      <table
        className="w-full table-fixed text-sm tabular-nums"
        aria-label="Provinces by development"
      >
        <colgroup>
          <col className="w-16" />
          <col />
          <col />
        </colgroup>
        <thead className="sticky top-0 z-10 bg-white dark:bg-slate-900">
          <tr className="border-b border-gray-300 align-bottom dark:border-gray-600">
            <th scope="col" className="px-2 py-1.5 text-left font-semibold">
              Dev
            </th>
            {columns.map((column) => {
              const count = total(distributions[column]);
              return (
                <th key={column} scope="col" className="px-2 py-1.5 text-left font-semibold">
                  {formatLongDate(dates[column])}{" "}
                  {at[column] >= 0 && (
                    <span className="font-normal whitespace-nowrap text-gray-600 dark:text-gray-300">
                      {formatInt(count)} {count === 1 ? "province" : "provinces"}
                    </span>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {DEVELOPMENT_GROUPS.map((group, i) => (
            <tr key={group} className="h-7 border-b border-gray-200 dark:border-gray-700">
              <th scope="row" className="px-2 text-left font-normal">
                {group}
              </th>
              {columns.map((column) => {
                if (at[column] < 0) return <td key={column} />;
                const count = distributions[column][i];
                const share = count / Math.max(total(distributions[column]), 1);
                return (
                  <td key={column} className="px-2">
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      {count > 0 && (
                        <span
                          aria-hidden
                          className="h-4 min-w-0.5 rounded-r-xs bg-gray-400 dark:bg-gray-500"
                          style={{
                            // The longest bar leaves room for its numbers.
                            width: `calc((100% - 4.5rem) * ${share / longest})`,
                            ...(column === selected && {
                              background: color,
                              boxShadow: edge ? `inset 0 0 0 1px ${edge}` : undefined,
                            }),
                          }}
                        />
                      )}
                      {count > 0 ? (
                        <>
                          {formatInt(count)}
                          <span className="text-gray-600 dark:text-gray-300">{percent(share)}</span>
                        </>
                      ) : (
                        <span className="text-gray-500 dark:text-gray-400">0</span>
                      )}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
