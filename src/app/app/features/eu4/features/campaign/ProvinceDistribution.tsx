import { useEffect, useMemo } from "react";
import { useVisualizationDispatch } from "@/components/viz";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { dayNumber, formatIsoDate, formatLongDate, parseDate } from "@/features/timeline/date";
import { isDarkMode } from "@/lib/dark";
import { edgeFor } from "@/components/viz/edgeFor";
import { formatInt, pluralize } from "@/lib/format";
import { check } from "@/lib/isPresent";
import type { CountryLand, HeldProvince } from "@/wasm/wasm_eu4";
import { DEVELOPMENT_GROUPS, developmentDistribution, developmentsAt } from "./distribution";
import { palettes } from "./historyOption";
import { percent } from "./mana";
import { csvLine } from "./model";

const total = (counts: readonly number[]) => counts.reduce((sum, x) => sum + x, 0);

/**
 * How many provinces of the followed country have each development, at the
 * start of the game and at the selected save. A bar is the share of its
 * date's provinces, so a country that grew compares with its smaller self.
 */
export function ProvinceDistribution({
  land,
  provinces,
  at,
  saves,
  selected,
  color,
}: {
  /** The country's land in the open save, which knows the start. */
  land: CountryLand;
  provinces: readonly HeldProvince[];
  /** The reply's snapshot of each column, or -1 for the save that waits for its figures. */
  at: readonly number[];
  /** The save of each column. */
  saves: readonly AnalysisSave[];
  selected: number;
  /** The followed country's color at the selected save. */
  color: string;
}) {
  const start = useMemo(() => {
    const held = new Set(land.heldAtStart);
    const developments = land.provinces.flatMap((x) => (held.has(x.id) ? x.startDevelopment : []));
    return {
      date: check(parseDate(land.start)),
      counts: developmentDistribution(developments),
      selected: false,
    };
  }, [land]);
  const distributions = useMemo(
    () => at.map((x) => (x < 0 ? null : developmentDistribution(developmentsAt(provinces, x)))),
    [provinces, at],
  );
  // One scale for every save, so the bars compare as the selected save moves.
  const longest = useMemo(
    () =>
      Math.max(
        ...[start.counts, ...distributions].map((x) =>
          x ? Math.max(...x) / Math.max(total(x), 1) : 0,
        ),
      ),
    [start, distributions],
  );
  const columns = useMemo(() => {
    const { date } = saves[selected];
    const save = { date, counts: distributions[selected], selected: true };
    return dayNumber(date) === dayNumber(start.date) ? [save] : [start, save];
  }, [start, saves, selected, distributions]);

  const visualizationDispatch = useVisualizationDispatch();
  useEffect(() => {
    visualizationDispatch({
      type: "update-csv-data",
      getCsvData: async () =>
        [
          ["development", ...columns.map((x) => `provinces ${formatIsoDate(x.date)}`)],
          ...DEVELOPMENT_GROUPS.map((group, i) => [
            group,
            ...columns.map((x) => x.counts?.[i] ?? ""),
          ]),
        ]
          .map(csvLine)
          .join(""),
    });
    return () => visualizationDispatch({ type: "update-csv-data", getCsvData: async () => "" });
  }, [visualizationDispatch, columns]);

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
            {columns.map(({ date, counts, selected }) => (
              <th
                key={selected ? "save" : "start"}
                scope="col"
                className="px-2 py-1.5 text-left font-semibold"
              >
                {formatLongDate(date)}{" "}
                {counts && (
                  <span className="font-normal whitespace-nowrap text-gray-600 dark:text-gray-300">
                    {pluralize("province", total(counts))}
                  </span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {DEVELOPMENT_GROUPS.map((group, i) => (
            <tr key={group} className="h-7 border-b border-gray-200 dark:border-gray-700">
              <th scope="row" className="px-2 text-left font-normal">
                {group}
              </th>
              {columns.map(({ counts, selected }) => {
                const key = selected ? "save" : "start";
                if (!counts) return <td key={key} />;
                const count = counts[i];
                const share = count / Math.max(total(counts), 1);
                return (
                  <td key={key} className="px-2">
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      {count > 0 && (
                        <span
                          aria-hidden
                          className="h-4 min-w-0.5 rounded-r-xs bg-gray-400 dark:bg-gray-500"
                          style={{
                            // The longest bar leaves room for its numbers.
                            width: `calc((100% - 4.5rem) * ${share / longest})`,
                            ...(selected && {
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
