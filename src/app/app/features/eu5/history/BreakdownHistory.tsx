import { useDeferredValue, useMemo } from "react";
import { yearOf } from "@/lib/gameDate";
import type { CountryDimension, GoodRef, ReligionRef } from "@/wasm/wasm_eu5";
import { Eu5Icon } from "../components/icons/Eu5Icon";
import { Say, Section } from "@/components/panel/Panel";
import { Multiples } from "@/components/panel/Series";
import { Swatch } from "@/components/panel/names";
import { useKept } from "@/components/panel/nav";
import { useOpen } from "../panel";
import type { SmallChart } from "@/components/panel/Series";
import type { Form } from "@/components/panel/forms";
import type { Tables } from "../tables";
import { CampaignBoundary } from "./CampaignBoundary";
import { HistoryCsvButton } from "./csv";
import { useCampaignQuery, useCampaignSaves } from "./useCampaignSeries";
import type { CampaignSaves } from "./useCampaignSeries";

const MAX_SERIES = 8;

const humanize = (key: string) =>
  key.replaceAll("_", " ").replace(/\b\w/g, (char) => char.toUpperCase());

const sortWeight = (values: readonly (number | null | undefined)[]) => {
  for (let i = values.length - 1; i >= 0; i--) {
    const v = values[i];
    if (v != null && v > 0) return v;
  }
  return values.reduce<number>((sum, v) => sum + (v ?? 0), 0);
};

interface BreakdownConfig {
  title: string;
  metric: string;
  form: Form;
}

const CONFIG: Record<CountryDimension, BreakdownConfig> = {
  religion: { title: "Religions", metric: "Religion followers", form: "people" },
  material: { title: "Raw materials", metric: "RGO levels by raw material", form: "count" },
  building: { title: "Building types", metric: "Building levels by type", form: "count" },
};

const RELIGION_VIEWS = ["Followers", "% of people"] as const;

type BuildingNames = Pick<Tables["buildings"], "kindKeys" | "kinds">;

/**
 * Breakdown across campaign saves for religion, raw material, or building type,
 * for either the whole world (`countryId` omitted) or one country. Renders
 * nothing with fewer than two analyzed saves.
 */
export function BreakdownHistory({
  dimension,
  countryId,
  religions,
  goods,
  buildings,
}: {
  dimension: CountryDimension;
  countryId?: number;
  /** Optional open-save religion refs for color swatches */
  religions?: readonly ReligionRef[];
  /** Optional open-save good refs for localized names, icons, and click-to-open */
  goods?: readonly GoodRef[];
  /** Optional open-save building table for localized building type names */
  buildings?: BuildingNames;
}) {
  const saves = useCampaignSaves();
  if (!saves) return null;
  return (
    <CampaignBoundary
      saves={saves}
      waiting={<div className="h-[132px]" />}
      failed={<Say>Could not read the other saves of this campaign.</Say>}
    >
      <BreakdownBody
        saves={saves}
        dimension={dimension}
        countryId={countryId}
        religions={religions}
        goods={goods}
        buildings={buildings}
      />
    </CampaignBoundary>
  );
}

function BreakdownBody({
  saves,
  dimension,
  countryId,
  religions,
  goods,
  buildings,
}: {
  saves: CampaignSaves;
  dimension: CountryDimension;
  countryId?: number;
  religions?: readonly ReligionRef[];
  goods?: readonly GoodRef[];
  buildings?: BuildingNames;
}) {
  const open = useOpen();
  const [religionView, setReligionView] = useKept(
    "breakdown:religion",
    RELIGION_VIEWS[0] as string,
  );
  const shownView = useDeferredValue(religionView);
  const asShare = dimension === "religion" && shownView === RELIGION_VIEWS[1];

  const queries = useMemo(
    () => ({
      breakdown: { kind: "countryBreakdown" as const, countryId, dimension },
      population:
        dimension === "religion"
          ? countryId === undefined
            ? { kind: "worldSeries" as const, metric: "population" as const }
            : {
                kind: "countrySeries" as const,
                countryIds: [countryId],
                metric: "population" as const,
              }
          : null,
    }),
    [countryId, dimension],
  );
  const data = useCampaignQuery(saves, queries);
  const at = useMemo(
    () => data.snapshotIds.map((id) => saves.dates[id]),
    [data.snapshotIds, saves.dates],
  );

  const religionByKey = useMemo(() => new Map(religions?.map((r) => [r.key, r])), [religions]);
  const goodByKey = useMemo(
    () => new Map(goods?.map((g, row) => [g.key, { good: g, row }])),
    [goods],
  );
  const buildingByKey = useMemo(
    () => new Map(buildings?.kindKeys.map((key, i) => [key, buildings.kinds[i]] as const)),
    [buildings],
  );

  const population = useMemo((): readonly (number | null)[] | null => {
    const raw = data.result.population;
    if (!asShare || !raw) return null;
    if (countryId !== undefined) {
      const first = raw[0];
      return first && typeof first === "object" && "values" in first
        ? first.values.map((v) => v ?? null)
        : null;
    }
    return raw.map((v) => (typeof v === "number" ? v : null));
  }, [asShare, data.result.population, countryId]);

  const lines = useMemo((): SmallChart[] => {
    const raw = data.result.breakdown;
    const top = [...raw]
      .sort((a, b) => sortWeight(b.values) - sortWeight(a.values))
      .slice(0, MAX_SERIES);
    return top.map((series, row): SmallChart => {
      const values = series.values.map((v, i) => {
        const value = v ?? null;
        if (!asShare || !population) return value;
        const pop = population[i];
        return value != null && pop != null && pop > 0 ? value / pop : null;
      });
      if (dimension === "material") {
        const match = goodByKey.get(series.key);
        return {
          row,
          name: match?.good.name ?? humanize(series.key),
          emblem: <Eu5Icon family="goods" id={series.key} alt="" size="sm" className="shrink-0" />,
          open: match ? () => open.good(match.row) : undefined,
          values,
        };
      }
      if (dimension === "religion") {
        const match = religionByKey.get(series.key);
        return {
          row,
          name: match?.name ?? humanize(series.key),
          emblem: match ? <Swatch color={match.colorHex} /> : undefined,
          values,
        };
      }
      return {
        row,
        name: buildingByKey.get(series.key) ?? humanize(series.key),
        values,
      };
    });
  }, [
    data.result.breakdown,
    asShare,
    population,
    dimension,
    goodByKey,
    religionByKey,
    buildingByKey,
    open,
  ]);

  if (at.length < 2 || lines.length === 0) return null;
  const config = CONFIG[dimension];
  const form: Form = asShare ? "percent" : config.form;

  return (
    <Section
      title={`${config.title} since ${yearOf(at[0])}`}
      choice={
        dimension === "religion"
          ? { options: RELIGION_VIEWS, value: religionView, onChange: setReligionView }
          : undefined
      }
      wide
      action={
        <HistoryCsvButton
          saves={saves}
          snapshotIds={data.snapshotIds}
          series={lines.map((line) => ({ entity: line.name, values: line.values }))}
          metric={asShare ? "Religion share" : config.metric}
        />
      }
    >
      <Multiples at={at} lines={lines} form={form} top={4} />
    </Section>
  );
}
