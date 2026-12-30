import { useDeferredValue, useMemo } from "react";
import { yearOf } from "@/lib/gameDate";
import type { CountryMetric, MapMode } from "@/wasm/wasm_eu5";
import { Facts } from "@/components/panel/Facts";
import { Say, Section } from "@/components/panel/Panel";
import { Multiples, Series } from "@/components/panel/Series";
import { figure } from "@/components/panel/forms";
import { useKept } from "@/components/panel/nav";
import { countryHead, useOpen, useOwnCountry } from "../panel";
import { byCountry } from "../tables";
import type { Scope, Tables } from "../tables";
import { CampaignBoundary } from "./CampaignBoundary";
import { HistoryCsvButton } from "./csv";
import { MODE_PLOTS } from "./measures";
import type { ModePlotOption } from "./measures";
import { useCampaignQuery, useCampaignSaves } from "./useCampaignSeries";
import type { CampaignSaves } from "./useCampaignSeries";

const MAX_COMPARE = 8;

/**
 * Campaign history for a map-mode panel: world total for the whole world, a
 * single country's series when one country is selected, or small multiples
 * comparing selected countries. Renders nothing with fewer than two saves or
 * for partial non-country filters.
 */
export function ModeHistory({
  mode,
  scope,
  countries,
}: {
  mode: MapMode;
  scope: Scope;
  countries: Tables["countries"];
}) {
  const saves = useCampaignSaves();
  const options = MODE_PLOTS[mode];
  const isWorld = scope.kind === "world";
  const countryRows = useMemo(
    () => (byCountry(scope) ? Array.from(scope.countries) : null),
    [scope],
  );
  if (!saves || !options?.length || (!isWorld && !countryRows?.length)) return null;
  return (
    <CampaignBoundary
      saves={saves}
      waiting={<div className="h-[132px]" />}
      failed={<Say>Could not read the other saves of this campaign.</Say>}
    >
      <ModeHistoryBody
        mode={mode}
        saves={saves}
        options={options}
        scope={scope}
        countries={countries}
        countryRows={countryRows}
      />
    </CampaignBoundary>
  );
}

function ModeHistoryBody({
  mode,
  saves,
  options,
  scope,
  countries,
  countryRows,
}: {
  mode: MapMode;
  saves: CampaignSaves;
  options: readonly ModePlotOption[];
  scope: Scope;
  countries: Tables["countries"];
  countryRows: number[] | null;
}) {
  const open = useOpen();
  const own = useOwnCountry(countries, scope);
  const labels = useMemo(() => options.map((o) => o.label), [options]);
  const [chosen, setChosen] = useKept(`mode-history:${mode}`, labels[0]);
  const choiceValue = labels.includes(chosen) ? chosen : labels[0];
  const shownChosen = useDeferredValue(choiceValue);
  const active = options.find((o) => o.label === shownChosen) ?? options[0];
  const countryIds = useMemo(
    () => countryRows?.map((row) => countries.id[row]) ?? null,
    [countryRows, countries.id],
  );
  const queries = useMemo(
    () =>
      Object.fromEntries(
        active.metrics.map((metric) => [
          metric,
          countryIds
            ? ({ kind: "countrySeries", countryIds, metric } as const)
            : ({ kind: "worldSeries", metric } as const),
        ]),
      ),
    [active.metrics, countryIds],
  );
  const data = useCampaignQuery(saves, queries);
  const at = useMemo(
    () => data.snapshotIds.map((id) => saves.dates[id]),
    [data.snapshotIds, saves.dates],
  );
  if (at.length < 2) return null;

  const isMulti = countryRows !== null && countryRows.length > 1;
  const choice =
    options.length > 1 ? { options: labels, value: choiceValue, onChange: setChosen } : undefined;

  if (isMulti && countryRows) {
    const primary = active.lines[0];
    const lastFinite = (values: readonly (number | null)[]) => {
      for (let i = values.length - 1; i >= 0; i--) {
        const v = values[i];
        if (v != null && Number.isFinite(v)) return v;
      }
      return -Infinity;
    };
    const allLines = countryRows
      .map((row, idx) => {
        const read = (metric: CountryMetric, i: number) => {
          const series = data.result[metric];
          if (!Array.isArray(series)) return null;
          const entry = series[idx];
          return entry && typeof entry === "object" && "values" in entry
            ? (entry.values[i] ?? null)
            : null;
        };
        return {
          ...countryHead({ row, ref: countries.refs[row] }, open),
          values: at.map((_, i) => primary.value(read, i)),
          strong: row === own,
        };
      })
      .sort((a, b) => lastFinite(b.values) - lastFinite(a.values) || a.name.localeCompare(b.name));
    const lines = allLines.slice(0, MAX_COMPARE);
    if (own !== null && !lines.some((line) => line.row === own)) {
      const ownLine = allLines.find((line) => line.row === own);
      if (ownLine) lines[lines.length - 1] = ownLine;
    }
    return (
      <Section
        title={`${active.label} since ${yearOf(at[0])}`}
        unit={choice ? undefined : active.unit}
        choice={choice}
        wide
        action={
          <HistoryCsvButton
            saves={saves}
            snapshotIds={data.snapshotIds}
            series={lines.map((line) => ({ entity: line.name, values: line.values }))}
            metric={active.label}
          />
        }
      >
        <Multiples at={at} lines={lines} form={active.form} top={4} />
      </Section>
    );
  }

  const singleRow = countryRows?.[0];
  const entity = singleRow !== undefined ? countries.refs[singleRow].country.name : "World";
  const read = (metric: CountryMetric, i: number): number | null => {
    const result = data.result[metric];
    if (!Array.isArray(result)) return null;
    if (singleRow !== undefined) {
      const entry = result[0];
      return entry && typeof entry === "object" && "values" in entry
        ? (entry.values[i] ?? null)
        : null;
    }
    const value = result[i];
    return typeof value === "number" ? value : null;
  };
  const seriesLines = active.lines.map((line) => ({
    name: line.name,
    values: at.map((_, i) => line.value(read, i)),
  }));
  const ratioValues = active.ratio ? at.map((_, i) => active.ratio!.value(read, i)) : null;
  const firstRatio = ratioValues?.findIndex((v) => v !== null) ?? -1;
  const nowRatio = ratioValues?.at(-1);
  const wasRatio = firstRatio >= 0 ? ratioValues?.[firstRatio] : null;
  const title =
    options.length > 1
      ? `Campaign history since ${yearOf(at[0])}`
      : `${active.label} since ${yearOf(at[0])}`;

  return (
    <Section
      title={title}
      unit={choice ? undefined : active.unit}
      choice={choice}
      wide
      action={
        <HistoryCsvButton
          saves={saves}
          snapshotIds={data.snapshotIds}
          series={seriesLines.map((line) => ({
            entity,
            metric: seriesLines.length > 1 ? line.name : undefined,
            values: line.values,
          }))}
          metric={active.label}
        />
      }
    >
      <Series at={at} form={active.form} lines={seriesLines} />
      {active.ratio && nowRatio != null && wasRatio != null && firstRatio < at.length - 1 && (
        <Facts
          title={active.ratio.label}
          rows={[
            {
              label: active.ratio.label,
              value: nowRatio,
              form: "percent",
              after: `was ${figure(wasRatio, "percent")} in ${yearOf(at[firstRatio])}`,
            },
          ]}
        />
      )}
    </Section>
  );
}
