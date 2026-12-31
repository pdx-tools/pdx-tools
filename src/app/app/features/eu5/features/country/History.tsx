import { useDeferredValue, useMemo } from "react";
import type { ReactNode } from "react";
import { addMonths, dayNumber, startOfYear, yearOf } from "@/lib/gameDate";
import type { CountryDetail, CountryMetric } from "@/wasm/wasm_eu5";
import { CampaignBoundary } from "../../history/CampaignBoundary";
import { HistoryCsvButton } from "../../history/csv";
import { countryPlots } from "../../history/measures";
import { useCampaignSaves, useCampaignSeries } from "../../history/useCampaignSeries";
import type { CampaignSaves } from "../../history/useCampaignSeries";
import { Facts } from "@/components/panel/Facts";
import { Say, Section } from "@/components/panel/Panel";
import { Series } from "@/components/panel/Series";
import { change, figure } from "@/components/panel/forms";
import { useKept } from "@/components/panel/nav";
import type { SeriesLine } from "@/components/panel/Series";
import type { Form } from "@/components/panel/forms";
import { useEu5SaveDate, useEu5Timeline } from "../../store";
import { NONE, recordedYears, recordIn, useTables } from "../../tables";
import type { CountryTab } from "./CountryPanel";
import { civilWarSince, expensesOf, landJumps, locationsByYear } from "./figures";
import { useLandMoves } from "./parts";

const oneLine = (name: string, values: (number | null)[]) => [{ name, values }];

/** How the country got here: what the save records of it, and with a campaign what its saves do */
export function History({ world, row, detail }: CountryTab & { detail: CountryDetail }) {
  const tables = useTables("records", "wars");
  const { countries } = world;
  const moves = useLandMoves(world, row);
  const saves = useCampaignSaves();
  const saveDate = useEu5SaveDate();
  const timeline = useEu5Timeline();
  const start = dayNumber(timeline.start);
  const [wanted, setWanted] = useKept("History", "");

  const records = useMemo(() => {
    if (!tables || !moves) return [];
    const { records: recorded, wars } = tables;
    // In a civil war the game records the people and the tax base of both sides for each.
    const split = civilWarSince(wars, countries.rebel, row);
    const sampled = recordedYears(recorded, [row]).filter((year) => year <= split);
    // The game writes a sample on the first day of each year.
    const years = sampled.map(startOfYear);
    const valuesOf = (figure: "people" | "taxBase") =>
      sampled.map((year) => recordIn(recorded, figure, row, year));
    const months = detail.monthlyIncome.map((_, i) =>
      dayNumber(addMonths(saveDate, i - detail.monthlyIncome.length + 1)),
    );
    const { changes } = moves;
    const locations = locationsByYear(changes, start, dayNumber(saveDate));
    const plots: { name: string; at: number[]; form: Form; lines: SeriesLine[] }[] = [
      {
        name: "Population",
        at: years,
        form: "people",
        lines: oneLine("Population", valuesOf("people")),
      },
      {
        name: "Tax base",
        at: years,
        form: "amount",
        lines: oneLine("Tax base", valuesOf("taxBase")),
      },
      {
        name: "Income",
        at: months,
        form: "amount",
        lines: [
          { name: "Income", values: detail.monthlyIncome },
          {
            name: "Expenses",
            values: expensesOf(detail),
          },
        ],
      },
    ];
    // Land that came or went at an unknown time makes every year of the line wrong.
    if (changes.length > 0 && changes.every(({ day }) => day !== NONE))
      plots.push({
        name: "Locations",
        at: locations.days,
        form: "count",
        lines: oneLine("Locations", locations.values),
      });
    return plots
      .filter(({ at }) => at.length > 1)
      .map(({ name, ...plot }): [string, ReactNode] => [name, <Series key={name} {...plot} />]);
  }, [tables, countries, moves, saveDate, start, detail, row]);

  const views = new Map(records);
  const plots = saves ? countryPlots : [];
  // The campaign comes last: its saves can be read late, and the chart in view then stays.
  const options = [...new Set([...views.keys(), ...plots.map(({ name }) => name)])];
  const value = options.includes(wanted) ? wanted : (options[0] ?? "");
  const shown = useDeferredValue(value);
  if (options.length === 0) return null;
  const plot = plots.find(({ name }) => name === shown);
  const record = views.get(value);
  return (
    <Section title="History" choice={{ options, value, onChange: setWanted }}>
      {record}
      {saves && plot && (
        <CampaignBoundary
          key="campaign"
          saves={saves}
          waiting={<div className="h-[132px]" />}
          failed={<Say>Could not read the other saves of this campaign.</Say>}
        >
          <CampaignChart
            saves={saves}
            plot={plot}
            id={countries.id[row]}
            countryName={countries.refs[row].country.name}
            underRecord={record !== undefined}
          />
        </CampaignBoundary>
      )}
    </Section>
  );
}

function CampaignChart({
  saves,
  plot: { name: plotName, form, lines: measures, ratio },
  id,
  countryName,
  underRecord,
}: {
  saves: CampaignSaves;
  plot: (typeof countryPlots)[number];
  id: number;
  countryName: string;
  underRecord: boolean;
}) {
  const metrics = measures.map(({ metric }) => metric);
  // The locations are only for the words where a line jumps because of land.
  const { at, snapshotIds, lines } = useCampaignSeries(
    saves,
    [...metrics, "locations"],
    (metric) => ({
      kind: "countrySeries",
      countryIds: [id],
      metric,
    }),
  );
  const valuesOf = (metric: CountryMetric) => lines[metric][0].values;
  const whole = valuesOf(metrics[0]);
  const part = valuesOf(metrics[metrics.length - 1]);
  const ratios = whole.map((value, i) => (value ? (part[i] ?? 0) / value : null));
  const first = ratios.findIndex((value) => value !== null);
  const now = ratios.at(-1);
  const was = ratios[first];
  const seriesLines = measures.map(({ name, metric }) => ({ name, values: valuesOf(metric) }));
  const hasAny = seriesLines.some((line) => line.values.some((v) => v !== null));
  if (!hasAny) {
    return underRecord ? null : <Say>No recorded values across these saves.</Say>;
  }
  return (
    <>
      <div
        className={
          underRecord
            ? "mt-3 flex items-center justify-between text-[12px] text-ink-2"
            : "flex justify-end"
        }
      >
        {underRecord && at.length > 0 && <span>Campaign saves since {yearOf(at[0])}</span>}
        <HistoryCsvButton
          saves={saves}
          snapshotIds={snapshotIds}
          series={seriesLines.map((line) => ({
            entity: countryName,
            metric: seriesLines.length > 1 ? line.name : undefined,
            values: line.values,
          }))}
          metric={plotName}
        />
      </div>
      <Series
        key={plotName}
        at={at}
        form={form}
        lines={seriesLines}
        notes={landJumps(at, valuesOf("locations")).map(({ at, by }) => ({
          at,
          text: `${change(by, "count")} locations`,
        }))}
      />
      {ratio && now != null && was != null && first < at.length - 1 && (
        <Facts
          title={ratio}
          rows={[
            {
              label: ratio,
              value: now,
              form: "percent",
              after: `was ${figure(was, "percent")} in ${yearOf(at[first])}`,
            },
          ]}
        />
      )}
    </>
  );
}
