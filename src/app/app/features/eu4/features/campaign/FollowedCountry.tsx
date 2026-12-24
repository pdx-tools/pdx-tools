import { useDeferredValue, useMemo } from "react";
import PlayIcon from "@heroicons/react/20/solid/PlayIcon";
import { useSuspenseQueries } from "@tanstack/react-query";
import { Button } from "@/components/Button";
import { Select } from "@/components/Select";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { Flag } from "@/features/eu4/components/avatars";
import { useEu4Meta, useEu4SaveKey } from "@/features/eu4/store";
import { formatInt } from "@/lib/format";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";
import type { ChartCountries } from "@/wasm/wasm_eu4";
import { findKey, isGeneratedTag, subjectOf, valueOf } from "./history";
import type { Focus } from "./history";
import { landCauses } from "./land";
import { alignColumns, lineageKey, lineageRows, nameNear, nameOf, tagAt } from "./model";
import type { CampaignRow, CountryInfo } from "./model";
import { countryLandQuery, countryWarsQuery, useCampaignQuery } from "./queries";
import type { Eu4Campaign } from "./useEu4Campaign";
import { setFocus, useCountryNames, useFocus } from "./view";

/**
 * The country that a figure of one country follows, picked in a menu of the
 * filter's countries and the former owners of its land, with its land and
 * wars as the open save has them. With `runs`, also its provinces'
 * development at the saves of the columns.
 */
export function useFollowedCountry(
  campaign: Eu4Campaign,
  selection: AnalysisSelection,
  chart: ChartCountries,
  runs = false,
) {
  const { playthroughId, saves, waiting } = campaign;
  // A pick of a former owner keeps the figure on screen until the queries answer.
  const focus = useDeferredValue(useFocus(playthroughId));
  // A former owner from the menu is picked by its tag, in the filter or not.
  const picked = focus.subject && /^[A-Z][A-Z0-9]{2}$/.test(focus.subject) ? focus.subject : null;
  const tags = picked && !chart.tags.includes(picked) ? [...chart.tags, picked] : chart.tags;
  const { result, snapshotIds } = useCampaignQuery(selection, {
    series: { kind: "countrySeries", tags, metric: "provinceDevelopment" },
    runs: runs ? { kind: "provinceRuns", tags } : null,
  });
  const { columns, at, rows } = useMemo(() => {
    const { columns, at } = alignColumns(snapshotIds, saves, waiting);
    return { columns, at, rows: lineageRows(result.series, at) };
  }, [result, snapshotIds, saves, waiting]);

  // In multiplayer nothing is followed until a country is picked.
  const multiplayer = useEu4Meta().multiplayer;
  // A country that was gone before every save has no row, but the open save has its land.
  const gone = picked && !findKey(rows, picked) ? picked : null;
  const subject = gone ? null : subjectOf(focus, rows, multiplayer);
  const followed = rows.find((row) => row.key === subject) ?? null;
  const open = columns.findIndex((x) => x.save.isOpen);
  const tag = gone ?? (followed && tagAt(followed, open));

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
    const listed = new Set([
      gone,
      ...rows.flatMap((row) => row.lineage?.tags.map((x) => x.tag) ?? []),
    ]);
    return [...gained]
      .filter(([tag]) => !listed.has(tag) && !isGeneratedTag(tag))
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag);
  }, [land, rows, gone]);

  const names = useCountryNames();
  return {
    columns,
    /** The reply's snapshot of each column, or -1 for the save that waits for its figures. */
    at,
    /** Null also for a country that was gone before every save. */
    followed,
    /** The column of the open save, or -1. */
    open,
    /** The tag that the country holds in the open save. */
    tag,
    color: names.get(tag ?? "")?.color ?? "#808080",
    land,
    wars,
    provinces: gone
      ? []
      : (result.runs?.find((x) => lineageKey(x.lineage) === followed?.key)?.provinces ?? null),
    menu: (selected: number) =>
      playthroughId &&
      rows.length > 0 && (
        <CountryMenu
          campaignId={playthroughId}
          columns={columns}
          selected={selected}
          rows={rows}
          gone={gone}
          former={former}
          followed={gone ?? followed?.key ?? null}
          focus={focus}
          names={names}
          format={(value) => `${formatInt(value)} dev`}
        />
      ),
  };
}

/**
 * The followed country of every figure, whose wars the lane shows: the
 * chart's countries, each with its figure at the selected save or the year
 * of its last save, then in a figure of its land the former owners.
 */
export function CountryMenu({
  campaignId,
  columns,
  selected,
  rows,
  gone,
  former,
  followed,
  focus,
  names,
  format,
}: {
  campaignId: string;
  columns: readonly AnalysisSave[];
  selected: number;
  rows: readonly CampaignRow[];
  /** The tag of a followed country that is in no save, so has no row. */
  gone?: string | null;
  /** The tags that the followed country gained land from, outside the rows. */
  former?: readonly string[];
  followed: string | null;
  focus: Focus;
  names: ReadonlyMap<string, CountryInfo>;
  format: (value: number) => string;
}) {
  const valueAt = (row: CampaignRow) => valueOf(row.cells[selected]);
  const ordered = [...rows].sort((a, b) => (valueAt(b) ?? -1) - (valueAt(a) ?? -1));
  const hint = (row: CampaignRow) => {
    const value = valueAt(row);
    if (value !== null) return format(value);
    if (!columns[selected]?.snapshot) return "";
    const last = row.cells.findLastIndex((x) => x);
    return last >= 0 && last < selected ? `until ${columns[last].date.year}` : "";
  };
  // The trigger shows the chosen item's flag and name.
  const flagged = (tag: string | undefined, name: string) => (
    <span className="flex items-center gap-2">
      {tag && (
        <Flag tag={tag} name={name}>
          <Flag.Image size="micro" />
        </Flag>
      )}
      {name}
    </span>
  );
  return (
    <Select
      value={followed ?? ""}
      onValueChange={(key: string) =>
        setFocus(campaignId, {
          subject: key,
          released: false,
          pins: focus.pins.filter((x) => x !== key),
        })
      }
    >
      <Select.Trigger asChild className="h-8 min-w-32 self-start">
        <Button aria-label="Country" className="gap-2 text-sm">
          <Select.Value placeholder="Follow a country" />
          <Select.Icon asChild>
            <PlayIcon className="h-3 w-3 rotate-90 self-center opacity-50" />
          </Select.Icon>
        </Button>
      </Select.Trigger>
      <Select.Content>
        {ordered.map((row) => (
          <Select.Item key={row.key} value={row.key} hint={hint(row)}>
            {flagged(
              (row.cells[selected] ?? row.cells.findLast((x) => x))?.tag,
              nameNear(row, selected, names),
            )}
          </Select.Item>
        ))}
        {gone && <Select.Item value={gone}>{flagged(gone, nameOf(names, gone))}</Select.Item>}
        {former && former.length > 0 && (
          <Select.Group>
            <Select.Separator />
            <Select.Label>Acquired from</Select.Label>
            {former.map((tag) => (
              <Select.Item key={tag} value={tag}>
                {flagged(tag, nameOf(names, tag))}
              </Select.Item>
            ))}
          </Select.Group>
        )}
      </Select.Content>
    </Select>
  );
}
