import { useDeferredValue, useMemo } from "react";
import { yearOf } from "@/features/timeline/date";
import { CampaignBoundary } from "../../history/CampaignBoundary";
import { HistoryCsvButton } from "../../history/csv";
import { HistoryPicker } from "../../history/HistoryPicker";
import type { PickerItem } from "../../history/HistoryPicker";
import { COMPARE_METRICS } from "../../history/measures";
import { useCampaignQuery, useCampaignSaves } from "../../history/useCampaignSeries";
import type { CampaignSaves } from "../../history/useCampaignSeries";
import {
  Columns,
  CountryFlag,
  countryHead,
  middleMark,
  Multiples,
  Say,
  Section,
  useKept,
  useOpen,
} from "../../panel";
import type { SmallChart } from "../../panel";
import type { Tables } from "../../tables";
import { GREAT_POWERS, lastingPowers } from "./figures";
import type { Power } from "./figures";

const PICKER_LIMIT = 8;
const DEFAULT_SHOWN = 8;

interface Props {
  countries: Tables["countries"];
  /** Who has land in the scope. Who fell has no points. */
  powers: readonly Power[];
  /** The own country's row */
  own: number | null;
  /** Whether the panel shows the whole world (vs. a selected set of countries) */
  isWorld: boolean;
}

/**
 * Who rose and who fell across the saves of the campaign, across great power
 * rank and other country metrics, with searchable comparison across all
 * countries seen in the campaign. Nothing with one save.
 */
export function RankHistory(props: Props) {
  const saves = useCampaignSaves();
  if (!saves) return null;
  return (
    <CampaignBoundary saves={saves} failed={<Say>Could not read the earlier saves.</Say>}>
      <CampaignComparison {...props} saves={saves} />
    </CampaignBoundary>
  );
}

function CampaignComparison({
  countries,
  powers,
  own,
  isWorld,
  saves,
}: Props & { saves: CampaignSaves }) {
  const open = useOpen();
  const metricLabels = useMemo(() => COMPARE_METRICS.map((m) => m.label), []);
  const [metricLabel, setMetricLabel] = useKept("powers:history-metric", metricLabels[0]);
  const [pickedIds, setPickedIds] = useKept<number[]>("powers:history-countries", []);
  const shownLabel = useDeferredValue(metricLabel);
  const shownPicked = useDeferredValue(pickedIds);
  const choiceValue = metricLabels.includes(metricLabel) ? metricLabel : metricLabels[0];
  const active = COMPARE_METRICS.find((m) => m.label === shownLabel) ?? COMPARE_METRICS[0];
  const ownId = own === null ? null : countries.id[own];

  const { rowById, pickerBase } = useMemo(() => {
    const rowById = new Map<number, number>();
    countries.id.forEach((id, row) => {
      if (row < countries.refs.length) rowById.set(id, row);
    });
    return { rowById, pickerBase: countries.refs };
  }, [countries.id, countries.refs]);

  const askedIds = useMemo(() => {
    if (!isWorld) {
      const base = powers.slice(0, DEFAULT_SHOWN).map(({ row }) => countries.id[row]);
      const seen = new Set(base);
      for (const id of shownPicked) {
        if (!seen.has(id)) {
          seen.add(id);
          base.push(id);
        }
      }
      return base;
    }
    if (shownPicked.length > 0) return shownPicked;
    if (active.metric === "greatPowerRank") {
      return powers.map(({ row }) => countries.id[row]);
    }
    const top = powers.slice(0, DEFAULT_SHOWN).map(({ row }) => countries.id[row]);
    if (ownId !== null && !top.includes(ownId)) top.push(ownId);
    return top;
  }, [shownPicked, active.metric, isWorld, powers, countries.id, ownId]);

  const queries = useMemo(
    () => ({
      catalog: { kind: "analyticsCatalog" as const },
      series: {
        kind: "countrySeries" as const,
        countryIds: askedIds,
        metric: active.metric,
      },
    }),
    [askedIds, active.metric],
  );
  const data = useCampaignQuery(saves, queries);
  const at = useMemo(
    () => data.snapshotIds.map((id) => saves.dates[id]),
    [data.snapshotIds, saves.dates],
  );

  const { pickerItems, tagById } = useMemo(() => {
    const tagById = new Map<number, string>();
    const raw = data.result.catalog.countries.map(({ countryId, tag }) => {
      tagById.set(countryId, tag);
      const row = rowById.get(countryId);
      const ref = row !== undefined ? pickerBase[row] : undefined;
      return { countryId, tag, baseName: ref?.country.name ?? tag, ref };
    });
    const counts = new Map<string, number>();
    for (const entry of raw) counts.set(entry.baseName, (counts.get(entry.baseName) ?? 0) + 1);
    const pickerItems: PickerItem[] = raw
      .map(({ countryId, tag, baseName, ref }) => ({
        hasRef: ref !== undefined,
        item: {
          id: countryId,
          name: (counts.get(baseName) ?? 0) > 1 ? `${baseName} (#${countryId})` : baseName,
          keywords: [tag],
          emblem: ref ? <CountryFlag country={ref} size="xs" /> : undefined,
        } satisfies PickerItem,
      }))
      .sort(
        (a, b) => Number(!a.hasRef) - Number(!b.hasRef) || a.item.name.localeCompare(b.item.name),
      )
      .map(({ item }) => item);
    return { pickerItems, tagById };
  }, [data.result.catalog.countries, rowById, pickerBase]);

  const rawLines = useMemo(
    () =>
      data.result.series.map(({ key, values }) => ({
        id: key,
        values: values.map((v) => v ?? null),
      })),
    [data.result.series],
  );

  const selectedLines = useMemo(() => {
    if (shownPicked.length > 0 && isWorld) return rawLines;
    if (active.metric === "greatPowerRank" && isWorld) {
      return lastingPowers(rawLines, ownId);
    }
    return rawLines.filter(
      (line) => shownPicked.includes(line.id) || line.values.some((v) => v !== null),
    );
  }, [shownPicked, rawLines, active.metric, isWorld, ownId]);

  const charts = useMemo(
    (): SmallChart[] =>
      selectedLines.map(({ id, values }) => {
        const row = rowById.get(id);
        if (row !== undefined) {
          return {
            ...countryHead({ row, ref: countries.refs[row] }, open),
            values,
            strong: row === own,
          };
        }
        return {
          row: -id - 1,
          name: tagById.get(id) ?? `#${id}`,
          values,
        };
      }),
    [selectedLines, rowById, countries.refs, open, own, tagById],
  );

  if (at.length < 2) return null;
  const mark =
    active.metric === "greatPowerRank" ? GREAT_POWERS : middleMark(charts, active.form, active.log);
  const title =
    active.metric === "greatPowerRank"
      ? `Great power rank since ${yearOf(at[0])}`
      : `${active.label} since ${yearOf(at[0])}`;

  return (
    <Columns>
      <Section
        title={title}
        wide
        choice={{ options: metricLabels, value: choiceValue, onChange: setMetricLabel }}
        action={
          <>
            <HistoryPicker
              label="Compare countries"
              trigger={pickedIds.length > 0 ? `Compare (${pickedIds.length})` : "Compare"}
              searchPlaceholder="Search countries or tags..."
              emptyText="No countries match."
              items={pickerItems}
              selected={pickedIds}
              limit={PICKER_LIMIT}
              onChange={setPickedIds}
            />
            <HistoryCsvButton
              saves={saves}
              snapshotIds={data.snapshotIds}
              series={charts.map((line) => ({ entity: line.name, values: line.values }))}
              metric={active.label}
            />
          </>
        }
      >
        {charts.length > 0 ? (
          <Multiples at={at} form={active.form} log={active.log} mark={mark} lines={charts} />
        ) : (
          <Say>No recorded values across these saves.</Say>
        )}
      </Section>
    </Columns>
  );
}
