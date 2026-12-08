import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { cx } from "class-variance-authority";
import { Alert } from "@/components/Alert";
import { Button } from "@/components/Button";
import { useVisualizationDispatch } from "@/components/viz";
import { useAnalysisQuery } from "@/features/campaign/analysis/useAnalysisQuery";
import type { SnapshotSelection } from "@/features/campaign/analysis/session";
import { dateFromDayNumber, dayNumber, formatLongDate } from "@/features/timeline/date";
import { eu4Analysis } from "@/features/eu4/analysis/analysisClient";
import { useEu4History } from "@/features/eu4/analysis/store";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { useEu4Actions, useEu4Countries, useEu4Meta, useTagFilter } from "@/features/eu4/store";
import { getEu4Worker } from "@/features/eu4/worker/getEu4Worker";
import type { ChartCountries, CountryMetric, CountryTag, ManaFigure } from "@/wasm/wasm_eu4";
import { useProvincesFigure } from "./ProvincesFigure";
import { firstSaveIn } from "./provinces";
import { useHeld } from "./useHeld";
import { useWatchStart } from "./useWatchStart";
import { useOpenSlot } from "./useOpenSlot";
import { useCampaignSheet } from "@/features/eu4/store";
import {
  MANA_TYPES,
  MANA_USES,
  baselineOf,
  manaFigure,
  signed,
  shares,
  typeName,
  manaUseColors,
  sinceHead,
  useFullName,
  useName,
  emptyText,
  spentNothing,
  manaReading,
  notCarried,
  nothingText,
  notCarriedText,
} from "./mana";
import type { Baseline, ManaView } from "./mana";
import { ManaUseView } from "./ManaUse";
import { ManaViewRow } from "./ManaControls";
import { formatInt } from "@/lib/format";
import { isDarkMode } from "@/lib/dark";
import { Collapsible } from "@/components/Collapsible";
import XMarkIcon from "@heroicons/react/16/solid/XMarkIcon";
import { builtFigures, campaignFigures } from "./figures";
import type { CampaignFigure, FigureId, ManaOption } from "./figures";
import { axisBounds, fitView, saveSpacing, valueOf } from "./history";
import { HistoryChart } from "./HistoryChart";
import { HistoryHeader } from "./HistoryHeader";
import {
  alignColumns,
  byKey,
  campaignCsv,
  lineageRows,
  nameOf,
  sourceText,
  tagNote,
  unclearTags,
} from "./model";
import type { CampaignData, CampaignRow, CountryInfo } from "./model";
import { nameNear } from "./model";
import { AddSaves } from "./AddSaves";
import { LiveStatus, STORAGE_FULL } from "./LiveStatus";
import { useEu4Watch } from "../../campaignWatch";
import { analysisBands, pauseNote } from "./analysisBand";
import type { Band } from "./analysisBand";
import { PendingMark, byStatus } from "./HistoryOverlay";
import type { PendingSave } from "./HistoryOverlay";
import { NextStep, canWatchFiles } from "@/features/eu4/features/campaign/NextStep";
import { useHistoryModel } from "./useHistoryModel";
import { selectSave, setZoom, useCampaignView, useFocus, useZoom } from "./view";
import { isGeneratedTag, subjectOf } from "./history";
import { captureException } from "@/lib/captureException";
import { getErrorMessage } from "@/lib/getErrorMessage";
import type { Eu4Campaign } from "./useEu4Campaign";
import { laneWars, warWindow, warsAt } from "./wars";
import type { LaneWar } from "./wars";
import { warDates } from "./WarLane";

/** The most countries that a filter gives a chart. */
const COUNTRY_LIMIT = 20;

/**
 * Every save of the campaign: the next step until there are two, then a
 * chart of the saves that are read, with the rest marked on its axis.
 */
export function CampaignHistory({
  figure: id,
  campaign,
}: {
  figure: FigureId;
  campaign: Eu4Campaign;
}) {
  const { enabled, paused, playthroughId } = campaign;
  // Local saves are read without a press; a stopped campaign waits for Resume.
  useEffect(() => {
    if (playthroughId && !enabled && !paused)
      useEu4History.getState().enableAnalysis(playthroughId);
  }, [playthroughId, enabled, paused]);
  const figure = campaignFigures[id];
  return (
    // Provinces' table fills the sheet and scrolls in place.
    <div className={cx("flex flex-col gap-3", figure.kind === "provinces" && "h-full")}>
      <AnalysisBand campaign={campaign} />
      {campaign.saves.length < 2 ? (
        <NextStep
          date={campaign.saves[0]?.date ?? null}
          pause={pauseNote(campaign.pause, campaign.issues)}
          onResume={campaign.resume}
        />
      ) : (
        <FigureView campaign={campaign} figure={figure} />
      )}
    </div>
  );
}

/** The chart of a figure, by its kind. */
function FigureView({ campaign, figure }: { campaign: Eu4Campaign; figure: CampaignFigure }) {
  switch (figure.kind) {
    case "country":
      return <CountryFigure campaign={campaign} figure={figure} metric={figure.metric} />;
    case "world":
      return <WorldFigure campaign={campaign} figure={figure} />;
    case "provinces":
      return <ProvincesFigure campaign={campaign} figure={figure} />;
    case "mana":
      return figure.view === "use" ? (
        <ManaUseFigure campaign={campaign} figure={figure} />
      ) : (
        <ManaCountryFigure campaign={campaign} figure={figure} option={figure.view} />
      );
    default:
      return figure satisfies never;
  }
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const WORLD_DEVELOPMENT = { kind: "worldDevelopment" } as const;
const WORLD_AUTONOMY_DEVELOPMENT = { kind: "worldAutonomyDevelopment" } as const;
const worldQuery = (figure: Extract<CampaignFigure, { kind: "world" }>) =>
  figure.measure === "raw" ? WORLD_DEVELOPMENT : WORLD_AUTONOMY_DEVELOPMENT;
const PLAYED_COUNTRIES = { kind: "playedCountries" } as const;

function WorldFigure({
  campaign,
  figure,
}: {
  campaign: Eu4Campaign;
  figure: Extract<CampaignFigure, { kind: "world" }>;
}) {
  const queries = useMemo(() => ({ world: worldQuery(figure) }), [figure]);
  const { result, snapshotIds, error } = useAnalysisQuery(
    eu4Analysis,
    useEu4History,
    campaign.playthroughId,
    queries,
    useShownSnapshots(campaign),
  );
  const data = useMemo(
    () => worldData(result?.world ?? null, snapshotIds, campaign.saves),
    [result, snapshotIds, campaign.saves],
  );
  // The CSV has the figures of the countries too.
  const { chart: countries } = useChartCountries(campaign.playthroughId);
  return (
    <CampaignView
      campaign={campaign}
      figure={figure}
      data={data}
      error={error}
      chart={null}
      csvTags={countries?.tags ?? []}
    />
  );
}

/** The world total as the one row of the chart. */
function worldData(
  result: readonly (number | undefined)[] | null,
  snapshotIds: readonly string[],
  saves: readonly AnalysisSave[],
): CampaignData {
  const { columns, at } = alignColumns(snapshotIds, saves);
  const values = result ?? [];
  return {
    columns,
    rows: [
      {
        key: "world",
        lineage: null,
        played: false,
        cells: at.map((i) => {
          const value = values[i];
          return value === null || value === undefined
            ? null
            : { kind: "value" as const, tag: "", held: 0, value };
        }),
      },
    ],
  };
}

/** The followed country's provinces, drawn in the sheet's chart and table. */
function ProvincesFigure({ campaign, figure }: { campaign: Eu4Campaign; figure: CampaignFigure }) {
  const { chart, error: chartError } = useChartCountries(campaign.playthroughId);
  const shown = useShownSnapshots(campaign);
  const { data, error, country, table } = useProvincesFigure(campaign, chart, shown);
  return (
    <CampaignView
      campaign={campaign}
      figure={figure}
      data={data}
      error={error ?? chartError}
      chart={null}
      csvTags={null}
      country={country}
      table={table}
    />
  );
}

/** A query whose answer is a series of each lineage. */
type Eu4SeriesQuery =
  | { kind: "countrySeries"; tags: CountryTag[]; metric: CountryMetric }
  | { kind: "manaSeries"; tags: CountryTag[]; figure: ManaFigure };

/**
 * Every figure of these countries and the world, as one CSV. The figures are
 * asked of the worker now, so the CSV has each one, not only the chart's.
 */
async function everyFigureCsv(
  campaign: Eu4Campaign,
  tags: readonly CountryTag[],
  names: ReadonlyMap<string, CountryInfo>,
) {
  const { playthroughId: campaignId, saves } = campaign;
  if (!campaignId) return campaignCsv([], names);
  type Figure = { title: string; unit: string };
  type Table = { figure: Figure } & ({ world: `world ${string}` } | { series: `series ${string}` });
  // The query of each table, under its own name, so that all are one batch.
  const queries: Record<`world ${string}`, ReturnType<typeof worldQuery>> &
    Record<`series ${string}`, Eu4SeriesQuery> = {};
  const tables: Table[] = [];
  const addSeries = (figure: Figure, query: Eu4SeriesQuery) => {
    const key = `series ${tables.length}` as const;
    queries[key] = query;
    tables.push({ figure, series: key });
  };
  for (const id of builtFigures) {
    const figure = campaignFigures[id];
    switch (figure.kind) {
      case "country":
        addSeries(figure, { kind: "countrySeries", tags: [...tags], metric: figure.metric });
        break;
      case "world": {
        const key = `world ${tables.length}` as const;
        queries[key] = worldQuery(figure);
        tables.push({ figure, world: key });
        break;
      }
      // Mana has its own tables, by type and use, below; Provinces is a table of one country.
      case "mana":
      case "provinces":
        break;
      default:
        figure satisfies never;
    }
  }
  // Mana: each type's pool, and its spend on each use, of the countries a save carries.
  for (const ty of MANA_TYPES) {
    const type = typeName[ty];
    addSeries(
      { title: `${type} mana banked`, unit: "mana points" },
      { kind: "manaSeries", tags: [...tags], figure: { kind: "pool", type: ty } },
    );
    for (const use of MANA_USES)
      addSeries(
        { title: `${type} mana spent: ${useFullName[use]}`, unit: "mana points" },
        {
          kind: "manaSeries",
          tags: [...tags],
          figure: { kind: "spent", types: [ty], uses: [use] },
        },
      );
  }
  const reply = await eu4Analysis.query({
    campaignId,
    identity: "csv",
    sequence: 0,
    selection: shownSelection(saves),
    queries,
  });
  // Another read or a watched write started a new session of the figures.
  if (reply.outcome.status !== "ok")
    throw Error("The figures changed while the CSV was made. Try again.");
  const answers = reply.outcome.value;
  const { columns, at } = alignColumns(reply.snapshotIds, saves);
  const data = (table: Table): CampaignData =>
    "world" in table
      ? worldData(answers[table.world], reply.snapshotIds, saves)
      : { columns, rows: lineageRows(answers[table.series], at) };
  return campaignCsv(
    tables.map((table) => ({ figure: table.figure, data: data(table) })),
    names,
  );
}

function CountryFigure({
  campaign,
  figure,
  metric,
}: {
  campaign: Eu4Campaign;
  figure: CampaignFigure;
  metric: CountryMetric;
}) {
  const { chart, error: chartError } = useChartCountries(campaign.playthroughId);
  const shown = useShownSnapshots(campaign);
  const tags = chart?.tags ?? null;
  const queries = useMemo(
    () => ({ series: tags ? { kind: "countrySeries" as const, tags, metric } : null }),
    [tags, metric],
  );
  const {
    result: answers,
    snapshotIds,
    error,
  } = useAnalysisQuery(eu4Analysis, useEu4History, campaign.playthroughId, queries, shown);
  const result = answers?.series ?? null;
  const data = useMemo((): CampaignData => {
    const { columns, at } = alignColumns(snapshotIds, campaign.saves);
    return {
      columns,
      rows: result ? lineageRows(result, at) : [],
      unclear: result ? unclearTags(result) : [],
    };
  }, [result, snapshotIds, campaign.saves]);
  // Held by the figure, so a wait for more countries keeps its lines.
  // The rows are held with the chart they belong to, so a filter change draws neither
  // the old rows as the world total nor the new filter's notes beside them.
  const now = useMemo(() => ({ data, chart }), [data, chart]);
  const { data: kept, chart: keptChart } = useHeld(now, !!result, `country ${metric}`);
  const leftOutPlayed = useLeftOutPlayed(campaign, keptChart, shown);
  return (
    <CampaignView
      campaign={campaign}
      figure={figure}
      data={kept}
      error={error ?? chartError}
      chart={keptChart}
      leftOutPlayed={leftOutPlayed}
      loaded={kept.columns.length > 0}
      csvTags={chart?.tags ?? []}
    />
  );
}

/** By use: the chart's countries and the sheet's parts around the use view. */
function ManaUseFigure({ campaign, figure }: { campaign: Eu4Campaign; figure: CampaignFigure }) {
  const { chart, error: chartError } = useChartCountries(campaign.playthroughId);
  const shown = useShownSnapshots(campaign);
  const countries = useEu4Countries();
  const names = useMemo(() => new Map(countries.map((x) => [x.tag, x])), [countries]);
  const tags = chart?.tags ?? null;
  const leftOutPlayed = useLeftOutPlayed(campaign, chart, shown);
  const visualizationDispatch = useVisualizationDispatch();
  useEffect(() => {
    visualizationDispatch({
      type: "update-csv-data",
      getCsvData: () => everyFigureCsv(campaign, tags ?? [], names),
    });
  }, [campaign, tags, names, visualizationDispatch]);
  return (
    <ManaUseView
      campaign={campaign}
      figure={figure}
      tags={tags}
      countriesError={chartError}
      selection={shown}
      names={names}
      foot={(notCarried, unclear) => (
        <Foot
          campaign={campaign}
          chart={chart}
          unclear={unclear.map((tag) => tagNote(names, tag))}
          leftOutPlayed={leftOutPlayed}
          notes={notCarried ? [notCarried] : []}
        />
      )}
    />
  );
}

/** The generated tags that the chart leaves out, with the saves that say they were played. */
function useLeftOutPlayed(
  campaign: Eu4Campaign,
  chart: ChartCountries | null,
  shown: SnapshotSelection,
): LeftOutPlayed[] {
  const wanted = !!chart?.leftOut.length;
  const queries = useMemo(() => ({ played: wanted ? PLAYED_COUNTRIES : null }), [wanted]);
  const { result, snapshotIds } = useAnalysisQuery(
    eu4Analysis,
    useEu4History,
    campaign.playthroughId,
    queries,
    shown,
  );
  const played = result?.played;
  return useMemo(() => {
    if (!chart || !played) return [];
    const { columns, at } = alignColumns(snapshotIds, campaign.saves);
    return chart.leftOut.flatMap((tag) => {
      const saves = at.flatMap((i, k) => (played[i]?.includes(tag) ? [columns[k]] : []));
      return saves.length ? [{ tag, saves }] : [];
    });
  }, [chart, played, snapshotIds, campaign.saves]);
}

/** By country and Banked: a mana figure of each country, with the since column. */
function ManaCountryFigure({
  campaign,
  figure,
  option,
}: {
  campaign: Eu4Campaign;
  figure: CampaignFigure;
  option: Exclude<ManaOption, "use">;
}) {
  const view = useCampaignSheet().mana;
  const { chart, error: chartError } = useChartCountries(campaign.playthroughId);
  const shown = useShownSnapshots(campaign);
  const tags = chart?.tags ?? null;
  // Banked sets the same type's spend beside the pool, and By country the uses.
  const queries = useMemo(
    () => ({
      figure: tags ? { kind: "manaSeries" as const, tags, figure: manaFigure(option, view) } : null,
      spent:
        tags && option === "banked"
          ? {
              kind: "manaSeries" as const,
              tags,
              figure: manaFigure("country", { ...view, types: view.pool, use: "all" }),
            }
          : null,
      uses:
        tags && option === "country"
          ? { kind: "manaUses" as const, tags, types: [...MANA_TYPES] }
          : null,
    }),
    [tags, option, view],
  );
  const {
    result: answers,
    snapshotIds,
    error,
    loading: queryLoading,
  } = useAnalysisQuery(eu4Analysis, useEu4History, campaign.playthroughId, queries, shown);
  const result = answers?.figure ?? null;
  const data = useMemo((): CampaignData => {
    const { columns, at } = alignColumns(snapshotIds, campaign.saves);
    return {
      columns,
      rows: result ? lineageRows(result, at) : [],
      unclear: result ? unclearTags(result) : [],
    };
  }, [result, snapshotIds, campaign.saves]);
  // A country that spent nothing on the use is not a row; Not shown names it. The
  // followed country stays. Pointing at a country keeps the same rows.
  const multiplayer = useEu4Meta().multiplayer;
  const focus = useFocus(campaign.playthroughId);
  const withoutNothing = useMemo(() => {
    const nothing =
      option === "country" ? spentNothing(data.rows, subjectOf(focus, data.rows, multiplayer)) : [];
    const rows = data.rows.filter((row) => !nothing.includes(row));
    return { data: nothing.length ? { ...data, rows } : data, nothing };
  }, [data, option, focus, multiplayer]);
  // The rows and what Mana draws beside them, aligned to the same columns and held
  // together, so a wait for more countries keeps every column of the chart.
  const bundle = useMemo(
    () => ({
      ...withoutNothing,
      chart,
      spent: answers?.spent
        ? byKey(answers.spent, snapshotIds, data.columns, (x, i) => valueOf(x.values[i]))
        : null,
      uses: answers?.uses
        ? byKey(answers.uses, snapshotIds, data.columns, (x, i) => x.values[i] ?? null)
        : null,
      notCarried: notCarried(result, tags),
      hasResult: !!result,
    }),
    [withoutNothing, data.columns, chart, answers, result, tags, snapshotIds],
  );
  const {
    data: kept,
    chart: keptChart,
    ...extras
  } = useHeld(bundle, !!result, JSON.stringify(manaFigure(option, view)));
  const leftOutPlayed = useLeftOutPlayed(campaign, keptChart, shown);
  return (
    <CampaignView
      campaign={campaign}
      figure={figure}
      data={kept}
      error={error ?? chartError}
      chart={keptChart}
      leftOutPlayed={leftOutPlayed}
      loaded={kept.columns.length > 0}
      csvTags={chart?.tags ?? []}
      viewRow={<ManaViewRow option={option} />}
      mana={{
        option,
        view,
        ...extras,
        reading: manaReading({
          countriesLoading: !tags && !chartError,
          queryLoading,
          campaignReading: !!campaign.progress,
          hasResult: !!result,
        }),
      }}
    />
  );
}

/**
 * The snapshots of the saves that the chart shows. A snapshot that the
 * campaign list left out, such as of a date it shows another save of, adds
 * no tag switches.
 */
function useShownSnapshots(campaign: Eu4Campaign): SnapshotSelection {
  const ids = shownSelection(campaign.saves).ids.join("\n");
  return useMemo(() => ({ kind: "ids", ids: ids ? ids.split("\n") : [] }), [ids]);
}

function shownSelection(saves: readonly AnalysisSave[]) {
  return { kind: "ids" as const, ids: saves.flatMap((x) => (x.snapshot ? [x.snapshot.id] : [])) };
}

/**
 * The countries of the filter, pinned so that opening another save keeps them,
 * or why they could not be read.
 */
function useChartCountries(campaignId: string | null) {
  const filter = useTagFilter();
  const key = JSON.stringify(filter);
  const current = useCampaignView((state) =>
    state.pinned && state.pinned.campaignId === campaignId && state.pinned.filter === key
      ? state.pinned.countries
      : null,
  );
  const asked = `${campaignId} ${key}`;
  const [failed, setFailed] = useState<{ asked: string; error: string } | null>(null);
  useEffect(() => {
    if (current || !campaignId) return;
    let cancelled = false;
    void getEu4Worker()
      .eu4ChartCountries(filter, COUNTRY_LIMIT)
      .then((countries) => {
        if (!cancelled)
          useCampaignView.setState({ pinned: { campaignId, filter: key, countries } });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        captureException(error, { tags: { msg: "chart-countries" } });
        setFailed({
          asked,
          error: `The chart's countries could not be read: ${getErrorMessage(error)}`,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [current, campaignId, filter, key, asked]);
  // A chart that loaded after a failure clears it.
  return { chart: current, error: failed?.asked === asked && !current ? failed.error : null };
}

const NO_WARS: readonly LaneWar[] = [];

/**
 * The wars of a country, by the tag it holds in the open save, which keeps
 * every war. Another open save asks again, and the last wars show meanwhile.
 */
function useLaneWars(tag: string | null): readonly LaneWar[] {
  const save = useEu4Meta();
  const [found, setFound] = useState<{ tag: string; wars: readonly LaneWar[] } | null>(null);
  useEffect(() => {
    if (!tag) return;
    let cancelled = false;
    getEu4Worker()
      .eu4CountryWars(tag)
      .then((wars) => {
        if (!cancelled) setFound({ tag, wars: laneWars(wars) });
      })
      // Without its wars, the lane stays empty.
      .catch((error: unknown) => captureException(error, { tags: { msg: "campaign-wars" } }));
    return () => {
      cancelled = true;
    };
  }, [tag, save]);
  return found && found.tag === tag ? found.wars : NO_WARS;
}

/** A generated tag that the chart leaves out, and the saves that say it was played. */
type LeftOutPlayed = { tag: string; saves: AnalysisSave[] };

function CampaignView({
  campaign,
  figure,
  data,
  error,
  chart,
  leftOutPlayed = [],
  loaded = true,
  csvTags,
  viewRow,
  mana,
  country,
  table,
}: {
  campaign: Eu4Campaign;
  figure: CampaignFigure;
  data: CampaignData;
  error: string | null;
  chart: ChartCountries | null;
  leftOutPlayed?: readonly LeftOutPlayed[];
  /** False while the values are still coming. */
  loaded?: boolean;
  /** The countries whose figures the CSV has; null when the figure makes its own CSV. */
  csvTags: readonly CountryTag[] | null;
  /** The controls of the figure's view, first in the body. */
  viewRow?: React.ReactNode;
  /** The picker of the one country that the figure follows, first in the body. */
  country?: (selected: number) => React.ReactNode;
  /**
   * A table of the selected save, which the chart shrinks to sit above, or
   * beside when there is room. `from` is the first column in view.
   */
  table?: (scope: { selected: number; from: number }) => React.ReactNode;
  /** By country and Banked: the view, and the spend and split of each row by key. */
  mana?: {
    option: Exclude<ManaOption, "use">;
    view: ManaView;
    spent: Map<string, (number | null)[]> | null;
    uses: Map<string, (number[] | null)[]> | null;
    /** The chart's countries that no save carries mana for. */
    notCarried: readonly string[];
    /** By country's rows of countries that spent nothing on the use, which `data` leaves out. */
    nothing: readonly CampaignRow[];
    hasResult: boolean;
    /** Something can still give figures: see `manaReading`. */
    reading: boolean;
  };
}) {
  const { playthroughId } = campaign;
  const { columns } = data;
  const world = !chart;
  const countries = useEu4Countries();
  const names = useMemo(() => new Map(countries.map((x) => [x.tag, x])), [countries]);
  const unclear = (data.unclear ?? []).map((tag) => tagNote(names, tag));
  const visualizationDispatch = useVisualizationDispatch();
  useEffect(() => {
    if (!csvTags) return;
    visualizationDispatch({
      type: "update-csv-data",
      getCsvData: () => everyFigureCsv(campaign, csvTags, names),
    });
  }, [campaign, csvTags, names, visualizationDispatch]);

  // Only saves with values can be selected. The latest one is selected at first.
  const selectedKey = useCampaignView((state) =>
    state.selected?.campaignId === playthroughId ? state.selected.saveKey : null,
  );
  const found = columns.findIndex((x) => x.save.key === selectedKey);
  const selected = found >= 0 ? found : columns.length - 1;
  const days = useMemo(() => columns.map((x) => dayNumber(x.date)), [columns]);
  const watchStart = useWatchStart(columns);
  const baseline = mana ? baselineOf(selected, watchStart) : null;
  const spacing = useMemo(() => saveSpacing(days), [days]);
  const zoom = useZoom(playthroughId);
  // A view that Mana sets on its own: Banked's opening window, By country's whole run. It
  // stays in this chart and never writes the shared zoom, so other figures keep the
  // player's; a zoom of the player's own replaces it.
  const [auto, setAuto] = useState<{ view: [number, number] | null } | null>(null);
  const view = auto ? auto.view : (zoom?.view ?? null);
  const fitted = !auto && !!zoom?.fitted && view !== null;
  // A selection that leaves the view, such as a step to another open save, shows every save again.
  const outOfView =
    !!view && selected >= 0 && (days[selected] < view[0] || days[selected] > view[1]);
  if (outOfView && auto) setAuto({ view: null });
  useEffect(() => {
    if (outOfView && !auto && playthroughId) setZoom(playthroughId, null, false);
  }, [outOfView, playthroughId, auto]);
  // Banked opens on the watched session, else the last ten years, and keeps to the newest
  // save while the game writes and the newest is selected.
  const option = mana?.option ?? null;
  const last = days.length ? days[days.length - 1] : null;
  const atEnd = selected === columns.length - 1;
  // The option and newest save last seen, whatever was selected then.
  const [seen, setSeen] = useState<{ option: string | null; last: number | null }>({
    option: null,
    last: null,
  });
  if (last !== null && (seen.option !== option || seen.last !== last)) {
    setSeen({ option, last });
    const from = watchStart >= 0 && watchStart < days.length - 1 ? days[watchStart] : last - 3653;
    const opening = { view: from > days[0] ? ([from, last] as [number, number]) : null };
    if (seen.option !== option)
      setAuto(option === "banked" ? opening : option === "country" ? { view: null } : null);
    // A new save seen with the newest selected moves an automatic window along.
    else if (option === "banked" && atEnd && auto) setAuto(opening);
  }
  /** The player's own zoom, which ends any automatic view, and the war it shows. */
  const setPlayerZoom = (next: [number, number] | null, fit: boolean, war?: string) => {
    if (!playthroughId) return;
    setAuto(null);
    setZoom(playthroughId, next, fit, war);
  };
  const select = (column: number) => {
    const save = columns[column];
    if (!save || !playthroughId) return;
    selectSave(playthroughId, save.save.key);
  };

  // Other players of a multiplayer campaign may be filtered out, so none is followed by default.
  const multiplayer = useEu4Meta().multiplayer;
  const { rows } = data;
  const nothing = mana?.nothing ?? [];
  const model = useHistoryModel({
    playthroughId,
    rows,
    columns,
    names,
    world,
    selected,
    multiplayer,
    format: figure.format,
    fine: figure.fine,
  });
  const { subject, pins, pointed, compared, focus } = model;
  // The drawer closes on Escape from the document, so this listens on the window first,
  // while focus is in the chart.
  const scope = useRef<HTMLDivElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const escape = model.escape;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !scope.current?.contains(document.activeElement)) return;
      if (escape.current()) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [escape]);

  const openColumn = campaign.open
    ? columns.findIndex((x) => x.save.key === campaign.open!.save.key)
    : -1;
  const selectedSave = columns[selected];
  const { openSlot, changed } = useOpenSlot(campaign, selectedSave);

  // The lane of the followed country's wars, under every figure of countries, from the open
  // save. Provinces follows its one row.
  const laneShown = figure.kind !== "world";
  const laneKey = figure.kind === "provinces" ? (rows[0]?.key ?? null) : subject;
  const laneRow = rows.find((row) => row.key === laneKey);
  const laneTag =
    (openColumn >= 0 ? laneRow?.cells[openColumn]?.tag : undefined) ??
    laneRow?.cells.findLast(Boolean)?.tag ??
    null;
  const wars = useLaneWars(laneShown ? laneTag : null);
  const laneEnd = openColumn >= 0 ? days[openColumn] : (days.at(-1) ?? 0);

  // Until every known save is read, the axis marks each save: filled once read.
  const pending = useMemo(
    () =>
      campaign.saves.some((x) => x.status !== "ready")
        ? campaign.saves.map((x) => ({ day: dayNumber(x.date), status: x.status }))
        : null,
    [campaign.saves],
  );
  // The filter's countries that have no mana figures.
  const filterTags = new Set(chart?.tags ?? []);
  const missing = (mana?.notCarried ?? []).filter(
    (tag) => !isGeneratedTag(tag) && filterTags.has(tag),
  );
  const notes = mana
    ? [
        ...(nothing.length
          ? [
              {
                text: nothingText(
                  mana.view,
                  nothing.map((row) => nameAtLast(names, row)),
                ),
                count: nothing.length,
              },
            ]
          : []),
        ...(missing.length
          ? [
              {
                text: notCarriedText(missing.map((tag) => nameOf(names, tag))),
                count: missing.length,
              },
            ]
          : []),
      ]
    : [];
  if (!columns.length || selected < 0 || (mana && !rows.length)) {
    const empty =
      mana &&
      emptyText({
        reading: mana.reading,
        failed: !!error,
        hasResult: mana.hasResult,
        allSpentNothing: nothing.length > 0 && !rows.length,
        view: mana.view,
      });
    return (
      <div className="flex flex-col gap-3">
        {viewRow ?? country?.(selected)}
        <Alert.Error msg={error} />
        {empty && <p className="text-sm text-gray-700 dark:text-gray-200">{empty}</p>}
        {pending && <PendingAxis pending={pending} />}
        <Foot
          campaign={campaign}
          chart={chart}
          unclear={unclear}
          leftOutPlayed={leftOutPlayed}
          notes={notes}
        />
      </div>
    );
  }

  const dateText = (column: number) => formatLongDate(columns[column].date);
  const standingRows = mana
    ? manaStandingRows(model.standingRows, rows, selected, baseline, mana)
    : model.standingRows;
  const laneColor =
    model.lines.find((line) => line.key === laneKey)?.colors.findLast(Boolean) ?? null;
  const atWars = laneShown && laneKey ? warsAt(wars, days[selected], laneEnd) : [];
  // A war's window: its saves, with the first after the peace selected, as Provinces counts
  // what was taken up to the selected save.
  const openWar = (war: LaneWar) => {
    const { from, to } = warWindow(days, war, openColumn);
    select(to);
    if (to > from) {
      const next: [number, number] = [days[from], days[to]];
      const whole = next[0] <= axis[0] && next[1] >= axis[1];
      setPlayerZoom(whole ? null : next, fitted, whole ? undefined : war.name);
    } else zoomTo([war.from, war.to ?? laneEnd]);
    group.current?.focus();
  };
  const warLine = atWars.length > 0 && (
    <span className="flex items-center gap-2 whitespace-nowrap">
      <span
        aria-hidden
        className="inline-block h-1.5 w-3 shrink-0 rounded-xs"
        style={{ background: laneColor ?? undefined }}
      />
      {atWars.map((war, i) => (
        <Fragment key={war.name}>
          {i > 0 && " · "}
          <button
            type="button"
            className="truncate font-semibold text-gray-900 underline-offset-2 hover:underline focus-visible:underline dark:text-white"
            title="Show the war's saves"
            onClick={() => openWar(war)}
          >
            {war.name}
          </button>
          {atWars.length === 1 && (
            <span className="text-gray-600 dark:text-gray-300">{warDates(war)}</span>
          )}
        </Fragment>
      ))}
    </span>
  );
  const sentence = promptSentence({
    rows: world ? [] : rows,
    names,
    subject,
    pointed,
    selected,
    wars: warLine || null,
    hint: !world && !!focus.subject && !compared && pins.length === 0,
  });
  // The axis spans every known save, read or not: "whole" and the clamps follow it.
  const axis = axisBounds(days, pending);
  const zoomTo = (wanted: [number, number] | null, fit = fitted) => {
    if (!playthroughId) return;
    const next = fitView(wanted, days, axis, spacing.median);
    setPlayerZoom(next, fit);
    // The selection stays in view.
    if (next && (days[selected] < next[0] || days[selected] > next[1])) {
      let best = -1;
      days.forEach((day, i) => {
        if (day < next![0] || day > next![1]) return;
        if (best < 0 || Math.abs(day - days[selected]) < Math.abs(days[best] - days[selected]))
          best = i;
      });
      if (best >= 0) select(best);
    }
  };
  const onZoom = (next: [number, number] | null) => zoomTo(next);
  // A war's window is named for its war, as the cursor now stands past it.
  const zoomWar = !auto ? zoom?.war : undefined;
  const chips = view && (
    <span className="flex items-center gap-2 text-sm">
      <Button
        className="h-8 gap-1 px-2 py-0"
        aria-label={`Show the whole campaign; now ${yearOfDay(axis[0])} to ${yearOfDay(axis[1])} is cut to ${zoomWar ?? `${yearOfDay(view[0])} to ${yearOfDay(view[1])}`}`}
        onClick={() => zoomTo(null, false)}
      >
        {zoomWar ?? `${yearOfDay(view[0])}–${yearOfDay(view[1])}`}
        <XMarkIcon className="size-4" aria-hidden />
      </Button>
      <Button
        className="h-8 px-2 py-0"
        aria-pressed={fitted}
        title="Fitted scales the value axis to the saves in view; full keeps the scale of the whole campaign."
        onClick={() => setPlayerZoom(view, !fitted, zoomWar)}
      >
        Scale: {fitted ? "fitted" : "full"}
      </Button>
    </span>
  );
  const inView = (column: number) => !view || (days[column] >= view[0] && days[column] <= view[1]);
  const step = (by: number) => {
    let at = selected + by;
    while (at >= 0 && at < columns.length && !inView(at)) at += Math.sign(by);
    if (at >= 0 && at < columns.length) select(at);
  };
  const earlier = selected > 0 && inView(selected - 1) ? dateText(selected - 1) : null;
  const later =
    selected < columns.length - 1 && inView(selected + 1) ? dateText(selected + 1) : null;

  // A table of more than one value column has heads over its columns; the since head
  // names its baseline.
  const baseHead = baseline ? sinceHead(columns, baseline, watchStart) : null;
  const since =
    !mana || !baseHead ? null : mana.option === "banked" ? `spent ${baseHead}` : baseHead;
  const heads =
    mana && (since || (mana.option === "country" && mana.uses))
      ? {
          figure: mana.option === "banked" ? "banked" : "to date",
          ...(since && { since }),
          ...(mana.option === "country" && mana.uses && { split: "uses" }),
        }
      : null;
  const historyChart = (
    <HistoryChart
      days={days}
      session={mana && watchStart >= 0 ? days[watchStart] : null}
      lines={model.lines}
      rows={standingRows}
      values={model.standingValues}
      world={world}
      dots
      selected={selected}
      open={openColumn}
      view={view}
      fitted={fitted}
      sparse={spacing.sparse}
      long={spacing.long}
      subject={subject}
      pointed={pointed}
      comparison={model.comparison}
      format={figure.format}
      fine={figure.fine}
      tick={figure.tick}
      dateOf={dateOfDay}
      label={`${figure.title}, ${formatLongDate(selectedSave.date)}`}
      heads={heads}
      focusKey={model.focusKey ?? subject}
      focused={model.focusKey}
      onSelect={select}
      onPick={model.pick}
      onPoint={model.setPointerKey}
      onFocusRow={model.setFocusKey}
      onZoom={onZoom}
      pending={pending}
      axis={axis}
      fill={!!table}
      total={!!figure.total}
      lane={
        laneShown
          ? { wars: laneKey ? wars : NO_WARS, end: laneEnd, key: laneKey, onOpen: openWar }
          : null
      }
    />
  );
  const top = (
    <>
      {viewRow ?? country?.(selected)}
      <Alert.Error msg={error} />
      {changed}
      {chart && (
        <ChartCountriesNote chart={chart} count={rows.length + nothing.length} loaded={loaded} />
      )}
    </>
  );
  const chartGroup = (
    <div
      ref={group}
      role="group"
      tabIndex={0}
      aria-label="Campaign chart. Left and right arrows select an earlier or a later save; plus and minus zoom; Escape lets go of pinned countries."
      className={cx(
        "@container rounded-md focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:outline-none",
        table && "flex min-h-0 flex-col",
      )}
      onKeyDown={(event) => {
        const key = event.key;
        if (key === "ArrowLeft" || key === "ArrowRight") step(key === "ArrowLeft" ? -1 : 1);
        else if (key === "Home" || key === "End") {
          const visible = columns.flatMap((_, i) => (inView(i) ? [i] : []));
          select(key === "Home" ? visible[0] : visible.at(-1)!);
        } else if (key === "+" || key === "=" || key === "-") {
          const whole = axis[1] - axis[0];
          const now = view ? view[1] - view[0] : whole;
          // Never narrower than a few of the campaign's own gaps between saves.
          const half = Math.max(spacing.median * 1.5, 1, (key === "-" ? now * 2 : now / 2) / 2);
          const from = Math.max(axis[0], days[selected] - half);
          const to = Math.min(axis[1], days[selected] + half);
          zoomTo(from <= axis[0] && to >= axis[1] ? null : [from, to]);
        } else if (key === "0") zoomTo(null, false);
        else return;
        event.preventDefault();
      }}
    >
      <HistoryHeader
        date={selectedSave.date}
        title={`${selectedSave.save.name} · ${sourceText(selectedSave.save)}`}
        earlier={earlier}
        later={later}
        onStep={step}
        sentence={sentence}
        openSlot={openSlot}
      />
      {table ? (
        // Beside the table, the chart fills the left column.
        <div className="h-40 @[1168px]/sheet:h-auto @[1168px]/sheet:min-h-0 @[1168px]/sheet:flex-1">
          {historyChart}
        </div>
      ) : (
        historyChart
      )}
    </div>
  );
  const after = (
    <>
      {mana?.option === "country" && mana.uses && <UseLegend />}
      <p aria-live="polite" aria-atomic className="sr-only">
        Selected {formatLongDate(selectedSave.date)}, {selectedSave.save.name}
      </p>
      <Foot
        campaign={campaign}
        chart={chart}
        unclear={unclear}
        leftOutPlayed={leftOutPlayed}
        chips={chips}
        notes={notes}
      />
    </>
  );
  if (table) {
    // Zoomed, the table counts from the first save in view.
    const from = firstSaveIn(days, view);
    return (
      <div ref={scope} className="@container/sheet flex min-h-0 flex-1 flex-col">
        <div className="grid min-h-0 flex-1 grid-rows-[auto_auto_minmax(16rem,1fr)_auto] gap-3 @[1168px]/sheet:grid-cols-[minmax(0,1fr)_720px] @[1168px]/sheet:grid-rows-[auto_minmax(0,1fr)_auto] @[1168px]/sheet:gap-x-6">
          <div className="flex flex-col gap-3 @[1168px]/sheet:col-span-2">{top}</div>
          {chartGroup}
          <div className="flex min-h-0 flex-col @[1168px]/sheet:row-span-2">
            {table({ selected, from })}
          </div>
          <div className="flex flex-col gap-3">{after}</div>
        </div>
      </div>
    );
  }
  return (
    <div ref={scope} className="flex flex-col gap-3">
      {top}
      {chartGroup}
      {after}
    </div>
  );
}

function yearOfDay(day: number) {
  return String(dateFromDayNumber(day).year);
}

function dateOfDay(day: number) {
  return formatLongDate(dateFromDayNumber(day));
}

/**
 * The header's line: only how to use the chart, never what the figures mean.
 * Pointing at a country offers to follow it; else it names the followed
 * country's wars at the selected save; else a followed country offers a
 * comparison.
 */
function promptSentence({
  rows,
  names,
  subject,
  pointed,
  selected,
  wars,
  hint,
}: {
  rows: readonly CampaignRow[];
  names: ReadonlyMap<string, CountryInfo>;
  subject: string | null;
  pointed: string | null;
  selected: number;
  /** The followed country's wars at the selected save, or null. */
  wars: React.ReactNode;
  /** The reader chose the followed country and compares none yet. */
  hint: boolean;
}) {
  const at = !rows.some((x) => x.key === subject) && rows.find((x) => x.key === pointed);
  if (at) {
    return (
      <>
        Click to follow{" "}
        <b className="font-semibold text-gray-900 dark:text-white">
          {nameNear(at, selected, names)}
        </b>
        .
      </>
    );
  }
  if (wars) return wars;
  return hint ? <>Click another country to compare it; Escape lets go.</> : null;
}

/** Says when the filter gives one country, or none. */
function ChartCountriesNote({
  chart,
  count,
  loaded,
}: {
  chart: ChartCountries;
  count: number;
  loaded: boolean;
}) {
  const { updateTagFilter } = useEu4Actions();
  if (!loaded) return null;
  if (count === 1)
    return (
      <p className="flex items-center gap-2 text-sm">
        Only 1 country shown.
        <Button
          shape="none"
          variant="ghost"
          className="underline"
          aria-label="Add great powers"
          onClick={() => void updateTagFilter({ ai: "great" })}
        >
          + Greats
        </Button>
      </p>
    );
  if (count === 0 && chart.leftOut.length === 0)
    return <p className="text-sm">No country of the filter has a value in these saves.</p>;
  return null;
}

/**
 * One band while reading runs, stopped or can't go on: a count and one
 * action. Local saves are read without a press; only uploads wait for one.
 */
function AnalysisBand({ campaign }: { campaign: Eu4Campaign }) {
  const { saves, progress, pause, waitingUploads, nav } = campaign;
  const bands = analysisBands({
    saves,
    identifying: nav?.pending ?? 0,
    reading: progress ? { downloading: !!progress.downloading } : null,
    pause,
    waitingUploads,
  });
  const actions: Record<Band["kind"], React.ReactNode> = {
    reading: <Button onClick={campaign.stop}>Stop reading</Button>,
    stopped: (
      <Button variant="primary" onClick={campaign.resume}>
        Resume
      </Button>
    ),
    lost: <Button onClick={campaign.readUploads}>Retry</Button>,
    uploads: (
      <Button variant="primary" onClick={campaign.readUploads}>
        Read uploads
      </Button>
    ),
    full: null,
  };
  return bands.map(({ kind, text }) => (
    <div
      key={kind}
      className="-mx-4 -mt-4 mb-1 flex min-h-12 items-center gap-3 border-b border-gray-200 px-4 py-2 text-sm dark:border-slate-700"
    >
      <span role="status" className="grow">
        {text}
      </span>
      {actions[kind]}
    </div>
  ));
}

/** The saves on the axis before any is read: hollow until read, red when a read failed. */
function PendingAxis({ pending }: { pending: readonly PendingSave[] }) {
  const first = Math.min(...pending.map((x) => x.day));
  const last = Math.max(...pending.map((x) => x.day), first + 1);
  return (
    <div className="relative mx-6 mt-6 h-10 border-t border-gray-300 dark:border-slate-600">
      {byStatus(pending).map((x, i) => (
        <span
          key={i}
          className="absolute top-0 -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${((x.day - first) / (last - first)) * 100}%` }}
        >
          <PendingMark status={x.status} />
        </span>
      ))}
    </div>
  );
}

/** "the 1691, 1723 and 1761 saves", by date where two saves share a year. */
function yearsText(saves: readonly AnalysisSave[], all: readonly AnalysisSave[]) {
  const labels = saves.map((x) =>
    all.some((y) => y !== x && y.date.year === x.date.year)
      ? formatLongDate(x.date)
      : String(x.date.year),
  );
  const list =
    labels.length <= 1 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
  return `the ${list} ${saves.length === 1 ? "save" : "saves"}`;
}

/** Add saves, and what the chart leaves out, folded into one line. */
function Foot({
  campaign,
  chart,
  unclear,
  leftOutPlayed,
  chips,
  notes = [],
}: {
  campaign: Eu4Campaign;
  /** Countries that the chart leaves out, and why, with how many. */
  notes?: readonly { text: string; count: number }[];
  chart: ChartCountries | null;
  /** The zoom's chips, beside Add saves. */
  chips?: React.ReactNode;
  /** The names of the tags whose holders cannot be told apart. */
  unclear: readonly string[];
  leftOutPlayed: readonly LeftOutPlayed[];
}) {
  const { saves, issues, nav } = campaign;
  const unreadable = saves.filter((x) => x.status === "failed" && !x.retry);
  // Saves of a date that the chart already shows: in multiplayer, often each player's copy.
  const sameDate = new Map<string, { kept: string; others: string[] }>();
  const leftOut = [...(nav?.leftOut ?? [])].sort(
    (a, b) => dayNumber(a.save.date) - dayNumber(b.save.date),
  );
  for (const { save, kept } of leftOut) {
    const date = formatLongDate(save.date);
    const entry = sameDate.get(date) ?? { kept: kept.name, others: [] };
    entry.others.push(save.name);
    sameDate.set(date, entry);
  }
  const sameDateCount = nav?.leftOut.length ?? 0;
  const saveEntries = [
    ...unreadable.map((x) => `${x.save.name}: can't be read`),
    // A notice names a save that analysis left out, such as one of another campaign.
    ...issues.filter((issue) => !unreadable.some((x) => issue.startsWith(`${x.save.name}:`))),
  ];
  const dateEntries = [...sameDate].map(
    ([date, { kept, others }]) => `${date}: ${others.join(", ")} (shows ${kept})`,
  );
  // The open save may give a generated tag to another country than the one played, so only its kind is named.
  const kindOf = (tag: string) =>
    ({
      C: "a colonial nation",
      E: "an estate country",
      F: "a federation",
      K: "a client state",
      T: "a trade company",
    })[tag[0]] ?? "a generated country";
  const playedTags = new Set(leftOutPlayed.map((x) => x.tag));
  const tags = (chart?.leftOut ?? []).filter((tag) => !playedTags.has(tag));
  const entries = [
    ...saveEntries,
    ...dateEntries,
    ...leftOutPlayed.map(
      ({ tag, saves: played }) =>
        `${tag} (${kindOf(tag)}, played in ${yearsText(played, campaign.saves)}): tag reused, not followed`,
    ),
    ...(tags.length ? [`${tags.join(", ")}: tags reused, not followed`] : []),
    ...(unclear.length ? [`${unclear.join(", ")}: holders can't be told apart`] : []),
    ...notes.map((note) => note.text),
    ...(nav?.truncated ? ["Only the latest 200 uploads are listed."] : []),
  ];
  const countryCount =
    tags.length + leftOutPlayed.length + unclear.length + notes.reduce((n, x) => n + x.count, 0);
  const parts = [
    saveEntries.length > 0 && plural(saveEntries.length, "save", "saves"),
    sameDateCount > 0 && `${plural(sameDateCount, "more save", "more saves")} of shown dates`,
    countryCount > 0 && plural(countryCount, "country", "countries"),
  ].filter(Boolean);
  return (
    // Pinned to the sheet's bottom edge, so the watch never scrolls away.
    <Collapsible className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-gray-200 bg-white px-4 py-2 text-sm dark:border-slate-700 dark:bg-slate-900">
      <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="flex items-center">
          <AddSaves quiet />
          {/* Without file handles, a save the game writes comes in only by a drop. */}
          {!canWatchFiles() && <span>, or drop them on the page.</span>}
        </span>
        <LiveStatus />
        <StoreTrouble campaignId={campaign.playthroughId} />
        {chips}
      </span>
      {entries.length > 0 && (
        <>
          <Collapsible.Trigger className="w-auto! gap-1.5 font-normal text-gray-600 dark:text-gray-300">
            Not shown{parts.length ? `: ${parts.join(", ")}` : ""}
          </Collapsible.Trigger>
          <Collapsible.Content className="basis-full">
            <ul className="mt-1 list-disc pl-5 text-gray-600 dark:text-gray-300">
              {entries.map((entry, i) => (
                <li key={i}>{entry}</li>
              ))}
            </ul>
          </Collapsible.Content>
        </>
      )}
    </Collapsible>
  );
}

/**
 * The kept figures, only when they fail: full, not all loaded, or a browser
 * that keeps nothing. While watching, the watch line says full.
 */
function StoreTrouble({ campaignId }: { campaignId: string | null }) {
  const state = useEu4History((x) => (x.stored?.campaignId === campaignId ? x.stored.state : null));
  const watching = useEu4Watch((x) => !!x.watching);
  const amber = "text-amber-700 dark:text-amber-400";
  if (state === "unavailable")
    return <span className={amber}>This browser doesn&apos;t keep figures between visits</span>;
  if (state === "full" && !watching) return <span className={amber}>{STORAGE_FULL}</span>;
  if (state === "partial")
    return (
      <span className={amber}>Analysis is full: the earliest kept saves didn&apos;t load</span>
    );
  return null;
}

/** A row's name by the last tag it held in the chart. */
const nameAtLast = (names: ReadonlyMap<string, CountryInfo>, row: CampaignRow) =>
  nameOf(names, row.cells.findLast((x) => x)?.tag ?? row.key);

/** What the split bars' colors mean, in stack order. */
function UseLegend() {
  const useColor = manaUseColors(isDarkMode());
  return (
    <p className="flex flex-wrap justify-end gap-x-3 text-xs text-gray-600 dark:text-gray-300">
      <span>Uses of all mana:</span>
      {MANA_USES.map((use) => (
        <span key={use} className="flex items-center gap-1" title={useFullName[use]}>
          <span
            aria-hidden
            className="inline-block size-2.5 rounded-sm"
            style={{ background: useColor[use] }}
          />
          {useName[use]}
        </span>
      ))}
    </p>
  );
}

type ManaRows = NonNullable<Parameters<typeof CampaignView>[0]["mana"]>;

/** By country and Banked rows: the since column, and By country's split of all its mana. */
function manaStandingRows(
  standings: ReturnType<typeof useHistoryModel>["standingRows"],
  rows: readonly CampaignRow[],
  selected: number,
  baseline: Baseline | null,
  mana: ManaRows,
) {
  // Every row's bar has the same colors, looked up once.
  const palette = manaUseColors(isDarkMode());
  const colors = MANA_USES.map((x) => palette[x]);
  return standings.map((standing) => {
    const row = rows.find((x) => x.key === standing.key);
    const series =
      mana.option === "banked"
        ? (mana.spent?.get(standing.key) ?? [])
        : (row?.cells.map((cell) => valueOf(cell)) ?? []);
    const now = series[selected] ?? null;
    const before = baseline ? (series[baseline.column] ?? null) : null;
    const since = !baseline
      ? undefined
      : standing.gone || now === null || before === null
        ? ""
        : mana.option === "banked"
          ? formatInt(now - before)
          : signed(now - before);
    const uses = mana.option === "country" ? mana.uses?.get(standing.key)?.[selected] : null;
    return {
      ...standing,
      since,
      split:
        uses && !standing.gone
          ? {
              shares: shares(uses),
              colors,
              labels: MANA_USES.map((x) => useFullName[x]),
            }
          : undefined,
    };
  });
}
