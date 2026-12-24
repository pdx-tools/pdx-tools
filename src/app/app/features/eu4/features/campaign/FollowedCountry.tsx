import { useDeferredValue, useMemo } from "react";
import { useSuspenseQueries } from "@tanstack/react-query";
import { useEu4Meta, useEu4SaveKey } from "@/features/eu4/store";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";
import type { ChartCountries } from "@/wasm/wasm_eu4";
import { findKey, isGeneratedTag, subjectOf } from "./history";
import { landCauses } from "./land";
import { alignColumns, lineageRows, tagAt } from "./model";
import { countryLandQuery, countryWarsQuery, useCampaignQuery } from "./queries";
import type { Eu4Campaign } from "./useEu4Campaign";
import { useCountryNames, useFocus } from "./view";

/**
 * The country that a figure of one country follows, among the filter's
 * countries and the former owners of its land, with its land and wars as the
 * open save has them.
 */
export function useFollowedCountry(
  campaign: Eu4Campaign,
  selection: AnalysisSelection,
  chart: ChartCountries,
) {
  const { playthroughId, saves, waiting } = campaign;
  // A pick of a former owner keeps the figure on screen until its lineage answers.
  const focus = useDeferredValue(useFocus(playthroughId));
  // A former owner from the menu is followed by its tag, from outside the filter.
  const extra =
    focus.subject && /^[A-Z][A-Z0-9]{2}$/.test(focus.subject) && !chart.tags.includes(focus.subject)
      ? focus.subject
      : null;
  const tags = extra ? [...chart.tags, extra] : chart.tags;
  const { result, snapshotIds } = useCampaignQuery(selection, {
    series: { kind: "countrySeries", tags, metric: "provinceDevelopment" },
  });
  const { columns, at, rows } = useMemo(() => {
    const { columns, at } = alignColumns(snapshotIds, saves, waiting);
    return { columns, at, rows: lineageRows(result.series, at) };
  }, [result, snapshotIds, saves, waiting]);

  // In multiplayer nothing is followed until a country is picked.
  const multiplayer = useEu4Meta().multiplayer;
  // A former owner shows once its lineage answers, and never another country in its place.
  const subject = extra && !findKey(rows, extra) ? null : subjectOf(focus, rows, multiplayer);
  const followed = rows.find((row) => row.key === subject) ?? null;
  const open = columns.findIndex((x) => x.save.isOpen);
  const tag = followed && tagAt(followed, open);

  const save = useDeferredValue(useEu4SaveKey());
  const [{ data: land }, { data: wars }] = useSuspenseQueries({
    queries: [countryLandQuery(save, tag), countryWarsQuery(save, tag)],
  });
  // The countries that the followed one gained land from, most provinces first.
  const former = useMemo(() => {
    const gained = new Map<string, number>();
    for (const { how, other, provinces } of land?.changes ?? []) {
      if (other && landCauses[how].side === "held")
        gained.set(other.tag, (gained.get(other.tag) ?? 0) + provinces.length);
    }
    const listed = new Set(rows.flatMap((row) => row.lineage?.tags.map((x) => x.tag) ?? []));
    return [...gained]
      .filter(([tag]) => !listed.has(tag) && !isGeneratedTag(tag))
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag);
  }, [land, rows]);

  const color = useCountryNames().get(tag ?? "")?.color ?? "#808080";
  return {
    /** What the campaign's saves are asked for. */
    tags,
    columns,
    /** The reply's snapshot of each column, or -1 for the save that waits for its figures. */
    at,
    rows,
    followed,
    /** The column of the open save, or -1. */
    open,
    /** The tag that the country holds in the open save. */
    tag,
    color,
    land,
    wars,
    former,
    focus,
  };
}
