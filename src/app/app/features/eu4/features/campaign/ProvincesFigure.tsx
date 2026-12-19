import { useDeferredValue, useEffect, useMemo, useRef } from "react";
import PlayIcon from "@heroicons/react/20/solid/PlayIcon";
import { Button } from "@/components/Button";
import { Select } from "@/components/Select";
import { useVisualizationDispatch } from "@/components/viz";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { Flag } from "@/features/eu4/components/avatars";
import { useSideBarContainer } from "@/features/eu4/components/SideBarContainer";
import { useEu4Actions, useEu4Meta } from "@/features/eu4/store";
import { captureException } from "@/lib/captureException";
import { formatInt } from "@/lib/format";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";
import type { ChartCountries } from "@/wasm/wasm_eu4";
import { findKey, isGeneratedTag, subjectOf, valueOf } from "./history";
import type { Focus } from "./history";
import { nameNear, nameOf } from "./model";
import type { CampaignData, CampaignRow, CountryInfo } from "./model";
import { ProvinceTable } from "./ProvinceTable";
import { ProvinceDistribution } from "./ProvinceDistribution";
import { provincesData } from "./provinces";
import { useCampaignQuery } from "./queries";
import type { Eu4Campaign } from "./useEu4Campaign";
import { setFocus, useCountryNames, useFocus } from "./view";

/**
 * The followed country's development, as a chart of its one line over a
 * table of its provinces at the selected save, or over how many it has of each
 * development. A menu of the filter's countries, and of the provinces' former
 * owners, picks the country. The sheet draws the chart from `data`, with the
 * menu and the table.
 */
export function useProvincesFigure(
  campaign: Eu4Campaign,
  selection: AnalysisSelection,
  chart: ChartCountries,
  view: "table" | "distribution",
) {
  const { playthroughId, saves, waiting } = campaign;
  // A pick of a former owner keeps the figure on screen until its lineage answers.
  const focus = useDeferredValue(useFocus(playthroughId));
  // A former owner from the menu is followed by its tag, from outside the filter.
  const extra =
    focus.subject && /^[A-Z][A-Z0-9]{2}$/.test(focus.subject) && !chart.tags.includes(focus.subject)
      ? focus.subject
      : null;
  // The provinces of every country come with the chart's series, so a table and its
  // chart always read the same saves, and a pick of another country waits for nothing.
  const tags = extra ? [...chart.tags, extra] : chart.tags;
  const { result, snapshotIds } = useCampaignQuery(selection, {
    series: { kind: "countrySeries", tags, metric: "provinceDevelopment" },
    runs: { kind: "provinceRuns", tags },
  });
  const { columns, rows, provinces, at } = useMemo(
    () => provincesData(result, snapshotIds, saves, waiting),
    [result, snapshotIds, saves, waiting],
  );

  const multiplayer = useEu4Meta().multiplayer;
  // A former owner shows once its lineage answers, and never another country in its place.
  const subject = extra && !findKey(rows, extra) ? null : subjectOf(focus, rows, multiplayer);
  const followed = rows.find((row) => row.key === subject) ?? null;
  // In multiplayer nothing is followed until a country is picked.
  const held = useMemo(
    () => (followed ? (provinces.get(followed.key) ?? []) : []),
    [followed, provinces],
  );
  // The countries that the followed one acquired provinces from, most provinces first.
  const former = useMemo(() => {
    const acquired = new Map<string, number>();
    for (const { runs } of held) {
      runs.forEach((run, i) => {
        const before = runs[i - 1];
        if (run.held && before && !before.held && before.owner)
          acquired.set(before.owner, (acquired.get(before.owner) ?? 0) + 1);
      });
    }
    const listed = new Set(rows.flatMap((row) => row.lineage?.tags.map((x) => x.tag) ?? []));
    return [...acquired]
      .filter(([tag]) => !listed.has(tag) && !isGeneratedTag(tag))
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag);
  }, [held, rows]);

  // The map moves to the followed country when the figure opens and when another one is
  // followed, never in between, so it stays where the reader moved it.
  const { panToTag } = useEu4Actions();
  const sheet = useSideBarContainer();
  const panned = useRef<string | null>(null);
  const followedKey = followed?.key ?? null;
  const lastTag = followed?.cells.findLast((x) => x)?.tag ?? null;
  useEffect(() => {
    if (!followedKey || !lastTag || panned.current === followedKey) return;
    panned.current = followedKey;
    panToTag(lastTag, sheet.containerRef.current?.getBoundingClientRect().width).catch((error) =>
      captureException(error, { tags: { msg: "province-pan" } }),
    );
  }, [followedKey, lastTag, panToTag, sheet]);

  const names = useCountryNames();
  const data = useMemo(
    (): CampaignData => ({ columns, rows: followed ? [followed] : [] }),
    [columns, followed],
  );
  const dates = useMemo(() => columns.map((x) => x.date), [columns]);
  // The view gives the CSV, the table as sorted; there is none until it shows.
  const csvRef = useRef(() => "");
  const visualizationDispatch = useVisualizationDispatch();
  useEffect(() => {
    visualizationDispatch({ type: "update-csv-data", getCsvData: async () => csvRef.current() });
  }, [visualizationDispatch]);
  return {
    data,
    country: (selected: number) =>
      playthroughId &&
      rows.length > 0 && (
        <CountryMenu
          campaignId={playthroughId}
          columns={columns}
          selected={selected}
          rows={rows}
          former={former}
          followed={followed?.key ?? null}
          focus={focus}
          names={names}
          format={(value) => `${formatInt(value)} dev`}
        />
      ),
    table: ({ selected, from, to }: { selected: number; from: number; to: number }) => {
      const shown = { provinces: held, at, dates, selected, from, csvRef };
      return view === "table" ? (
        <ProvinceTable {...shown} names={names} />
      ) : (
        <ProvinceDistribution
          {...shown}
          to={to}
          color={names.get(followed?.cells[selected]?.tag ?? "")?.color ?? "#808080"}
        />
      );
    },
  };
}

/**
 * The followed country of every figure, whose wars the lane shows: the
 * chart's countries, each with its figure at the selected save or the year
 * of its last save, then on Provinces the former owners of its provinces.
 */
export function CountryMenu({
  campaignId,
  columns,
  selected,
  rows,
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
  /** The tags that the followed country acquired provinces from, outside the rows. */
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
