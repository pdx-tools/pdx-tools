import {
  Suspense,
  startTransition,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { cx } from "class-variance-authority";
import { Alert } from "@/components/Alert";
import { analysisQuery } from "@/features/campaign/analysis/analysisQuery";
import { eu4Analysis } from "@/features/eu4/analysis/analysisClient";
import { ErrorCatcher } from "@/features/errors";
import { Button } from "@/components/Button";
import { useVisualizationDispatch } from "@/components/viz";
import { dateFromDayNumber, dayNumber, formatLongDate } from "@/features/timeline/date";
import { useEu4History } from "@/features/eu4/analysis/store";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { useEu4Actions, useEu4Meta, useEu4SaveKey, useTagFilter } from "@/features/eu4/store";
import type { ChartCountries, CountryMetric, CountryTag, ManaFigure } from "@/wasm/wasm_eu4";
import { CountryMenu } from "./CountryMenu";
import { ProvinceDistribution } from "./ProvinceDistribution";
import { useWatchStart } from "./useWatchStart";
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
  notCarried,
  notCarriedText,
} from "./mana";
import type { Baseline, ManaView } from "./mana";
import { ManaUse, ManaUseView } from "./ManaUse";
import { ManaViewRow } from "./ManaControls";
import { formatInt, pluralize } from "@/lib/format";
import { isDarkMode } from "@/lib/dark";
import { Collapsible } from "@/components/Collapsible";
import XMarkIcon from "@heroicons/react/16/solid/XMarkIcon";
import { builtFigures, campaignFigures } from "./figures";
import type { CampaignFigure, FigureId, ManaOption } from "./figures";
import { fitView, knownSpan, saveSpacing, subjectOf, valueOf } from "./history";
import { HistoryChart } from "./HistoryChart";
import { HistoryHeader } from "./HistoryHeader";
import {
  alignColumns,
  byKey,
  campaignCsv,
  lineageKey,
  lineageRows,
  nameOf,
  tagAt,
  tagNote,
  unclearTags,
} from "./model";
import type { CampaignData, CampaignRow, CountryInfo } from "./model";
import { AddSaves } from "./AddSaves";
import { LiveStatus } from "./LiveStatus";
import { NextStep, useDropsSaves } from "@/features/eu4/features/campaign/NextStep";
import { useEu4Watch } from "../../campaignWatch";
import { useHistoryModel } from "./useHistoryModel";
import { selectSave, setZoom, useCampaignView, useCountryNames, useFocus, useZoom } from "./view";
import { isGeneratedTag } from "./history";
import { getErrorMessage } from "@/lib/getErrorMessage";
import type { Eu4Campaign } from "./useEu4Campaign";
import { chartCountriesQuery, countryLandQuery, useCampaignQuery } from "./queries";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";

/**
 * A chart of the campaign's saves that are read, with those on their way
 * marked on its axis. One save has its standings, and the plot offers the
 * next step.
 */
export function CampaignHistory({
  figure,
  busy,
  campaign,
}: {
  /** The figure on screen, which follows a switch once the next one has its answers. */
  figure: FigureId;
  /** Another figure is coming. */
  busy: boolean;
  campaign: Eu4Campaign;
}) {
  const { enabled, paused, playthroughId, selection } = campaign;
  // Saves are read without a press, but a paused campaign stays paused.
  useEffect(() => {
    if (playthroughId && !enabled && !paused)
      useEu4History.getState().enableAnalysis(playthroughId);
  }, [playthroughId, enabled, paused]);
  // The selection follows a step to another save, as the open marker does, and a
  // watched write dated before the last, as when the player loaded an older save.
  const open = campaign.saves.find((x) => x.save.isOpen);
  const openKey = open?.save.key ?? null;
  const openDay = open ? dayNumber(open.date) : null;
  useEffect(() => {
    if (!playthroughId || !openKey || openDay === null) return;
    const { lastOpen } = useCampaignView.getState();
    if (
      lastOpen?.campaignId === playthroughId &&
      (lastOpen.saveKey !== openKey || openDay < lastOpen.day)
    )
      selectSave(playthroughId, openKey);
    useCampaignView.setState({
      lastOpen: { campaignId: playthroughId, saveKey: openKey, day: openDay },
    });
  }, [playthroughId, openKey, openDay]);

  const { kind } = campaignFigures[figure];
  const firstMoment = (
    <FirstMoment key={figure} campaign={campaign} figure={campaignFigures[figure]} />
  );
  return (
    // At least as tall as the sheet, so the foot keeps to its bottom edge. A table under a
    // chart fills the sheet and scrolls in place.
    <div
      aria-busy={busy}
      data-campaign-history
      tabIndex={-1}
      className={cx(
        "relative flex min-h-full flex-col outline-none *:grow",
        kind === "distribution" && "h-full",
      )}
    >
      <p role="status" className="sr-only">
        {campaign.status}
      </p>
      {/* Only the first answers show the fallback: later ones come in deferred renders. */}
      <Suspense fallback={firstMoment}>
        {!selection ? (
          firstMoment
        ) : (
          <FigureView
            key={figure}
            campaign={campaign}
            selection={selection}
            figure={campaignFigures[figure]}
          />
        )}
      </Suspense>
    </div>
  );
}

/** Focus the chart, or the sheet's body without one. */
const focusChart = (body: HTMLElement) =>
  (body.querySelector<HTMLElement>("[data-campaign-chart]") ?? body).focus({ preventScroll: true });

/**
 * Before the first figures: the chart of the selected save with no rows, so
 * its date, axis and marks are where the figures will have them.
 */
function FirstMoment({ campaign, figure }: { campaign: Eu4Campaign; figure: CampaignFigure }) {
  const view = useCampaignSheet().mana;
  const columns = campaign.selected ? [campaign.selected] : [];
  // The chart with the figures takes this one's place, and its focus once it stands.
  useLayoutEffect(
    () => () => {
      const chart = document.activeElement?.closest("[data-campaign-chart]");
      const body = chart?.closest<HTMLElement>("[data-campaign-history]");
      if (body) queueMicrotask(() => focusChart(body));
    },
    [],
  );
  if (figure.kind === "mana" && figure.view === "use")
    return (
      <ManaUse
        campaign={campaign}
        figure={figure}
        view={view}
        columns={columns}
        lines={[]}
        foot={<Foot campaign={campaign} chart={null} unclear={[]} />}
      />
    );
  return (
    <CampaignView
      campaign={campaign}
      figure={figure}
      data={{ columns, rows: [] }}
      chart={null}
      viewRow={figure.kind === "mana" && <ManaViewRow option={figure.view} />}
      // The country menu's room.
      country={() => figure.kind !== "world" && <div className="h-8 w-32" />}
      table={figure.kind === "distribution" ? () => null : undefined}
      mana={
        // The table's columns set the width and height of the plot.
        figure.kind === "mana" && figure.view === "country"
          ? { option: "country", view, spent: null, uses: new Map(), notCarried: [] }
          : undefined
      }
    />
  );
}

type FigureProps<K extends CampaignFigure["kind"] = CampaignFigure["kind"]> = {
  campaign: Eu4Campaign;
  selection: AnalysisSelection;
  figure: Extract<CampaignFigure, { kind: K }>;
};

/** The chart of a figure, by its kind, its failure in its place, and the CSV of the sheet. */
function FigureView({ campaign, selection, figure }: FigureProps) {
  const filter = useDeferredValue(useTagFilter());
  const save = useDeferredValue(useEu4SaveKey());
  const names = useCountryNames();
  const queryClient = useQueryClient();
  const visualizationDispatch = useVisualizationDispatch();
  // The CSV has every figure of the chart's countries, read on the press; Distribution makes its own.
  const ownCsv = figure.kind === "distribution";
  const { saves } = campaign;
  useEffect(() => {
    if (ownCsv) return;
    visualizationDispatch({
      type: "update-csv-data",
      getCsvData: async () => {
        const chart = await queryClient.query(
          chartCountriesQuery(selection.campaignId, save, filter),
        );
        return everyFigureCsv(queryClient, selection, saves, chart.tags, names);
      },
    });
    // Another figure or none: no CSV of a selection that may have ended.
    return () => visualizationDispatch({ type: "update-csv-data", getCsvData: async () => "" });
  }, [ownCsv, queryClient, selection, save, filter, saves, names, visualizationDispatch]);
  const asked = [selection, filter, useFocus(selection.campaignId)];
  return (
    <ErrorCatcher
      fallback={({ error, resetError }) => (
        <FigureFailed error={error} retry={resetError} asked={asked} campaign={campaign} />
      )}
    >
      {figure.kind === "world" ? (
        <WorldFigure campaign={campaign} selection={selection} figure={figure} />
      ) : (
        <CountriesFigure campaign={campaign} selection={selection} figure={figure} />
      )}
    </ErrorCatcher>
  );
}

/** A figure of the filter's countries, once they are read. World does not wait for them. */
function CountriesFigure({
  campaign,
  selection,
  figure,
}: FigureProps<"country" | "distribution" | "mana">) {
  const filter = useDeferredValue(useTagFilter());
  const save = useDeferredValue(useEu4SaveKey());
  const chart = useSuspenseQuery(chartCountriesQuery(selection.campaignId, save, filter)).data;
  const shown = { campaign, selection, chart };
  switch (figure.kind) {
    case "country":
      return <CountryFigure {...shown} figure={figure} />;
    case "distribution":
      return <DistributionFigure {...shown} figure={figure} />;
    case "mana":
      return figure.view === "use" ? (
        <ManaUseFigure {...shown} figure={figure} />
      ) : (
        <ManaCountryFigure {...shown} figure={figure} option={figure.view} />
      );
  }
}

/** The queries of the figures, which a failed figure asks again. */
const FIGURE_QUERIES: unknown[] = ["campaign-analysis", "eu4-chart-countries", "eu4-country-land"];

/**
 * A figure's failure in its place. Its failed answers leave the cache, and the
 * figure asks again once what it asks by changes, or on a switch.
 */
function FigureFailed({
  error,
  retry,
  asked,
  campaign,
}: {
  error: unknown;
  retry: () => void;
  asked: readonly unknown[];
  campaign: Eu4Campaign;
}) {
  const queryClient = useQueryClient();
  useEffect(() => {
    // A suspending query keeps its error for the next mount, which would show it again.
    queryClient.removeQueries({
      type: "inactive",
      predicate: (x) => x.state.status === "error" && FIGURE_QUERIES.includes(x.queryKey[0]),
    });
  }, [queryClient]);
  const [failedOn] = useState(asked);
  const changed = asked.some((x, i) => x !== failedOn[i]);
  // In a transition, so the failure stays until the figure is ready.
  useEffect(() => {
    if (changed) startTransition(retry);
  }, [changed, retry]);
  return (
    <div className="flex flex-col gap-3">
      <Alert.Error msg={`The figure could not be drawn: ${getErrorMessage(error)}`} />
      <Foot campaign={campaign} chart={null} unclear={[]} />
    </div>
  );
}

const WORLD_DEVELOPMENT = { kind: "worldDevelopment" } as const;
const WORLD_AUTONOMY_DEVELOPMENT = { kind: "worldAutonomyDevelopment" } as const;
const worldQuery = (figure: Extract<CampaignFigure, { kind: "world" }>) =>
  figure.measure === "raw" ? WORLD_DEVELOPMENT : WORLD_AUTONOMY_DEVELOPMENT;

function WorldFigure({ campaign, selection, figure }: FigureProps<"world">) {
  const { result, snapshotIds } = useCampaignQuery(selection, { world: worldQuery(figure) });
  const data = useMemo(
    () => worldData(result.world, alignColumns(snapshotIds, campaign.saves, campaign.waiting)),
    [result, snapshotIds, campaign.saves, campaign.waiting],
  );
  return <CampaignView campaign={campaign} figure={figure} data={data} chart={null} />;
}

/** The world total as the one row of the chart. */
function worldData(
  values: readonly (number | undefined)[],
  { columns, at }: ReturnType<typeof alignColumns>,
): CampaignData {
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

/** The followed country's development, over how many provinces it has of each development. */
function DistributionFigure({
  campaign,
  selection,
  figure,
  chart,
}: FigureProps<"distribution"> & { chart: ChartCountries }) {
  const { playthroughId, saves, waiting } = campaign;
  const { result, snapshotIds } = useCampaignQuery(selection, {
    series: { kind: "countrySeries", tags: chart.tags, metric: "provinceDevelopment" },
    runs: { kind: "provinceRuns", tags: chart.tags },
  });
  const { columns, at, rows } = useMemo(() => {
    const { columns, at } = alignColumns(snapshotIds, saves, waiting);
    return { columns, at, rows: lineageRows(result.series, at) };
  }, [result, snapshotIds, saves, waiting]);

  // In multiplayer nothing is followed until a country is picked.
  const multiplayer = useEu4Meta().multiplayer;
  // A pick keeps the last country on screen until its land is read.
  const focus = useDeferredValue(useFocus(playthroughId));
  const subject = subjectOf(focus, rows, multiplayer);
  const followed = rows.find((row) => row.key === subject) ?? null;
  const provinces = result.runs.find((x) => lineageKey(x.lineage) === subject)?.provinces;
  const tag =
    followed &&
    tagAt(
      followed,
      columns.findIndex((x) => x.save.isOpen),
    );
  // The land has the development of the start.
  const save = useDeferredValue(useEu4SaveKey());
  const land = useSuspenseQuery(countryLandQuery(save, tag)).data;
  const names = useCountryNames();
  const data = useMemo(
    (): CampaignData => ({ columns, rows: followed ? [followed] : [] }),
    [columns, followed],
  );
  return (
    <CampaignView
      campaign={campaign}
      figure={figure}
      data={data}
      chart={null}
      country={(selected) =>
        playthroughId &&
        rows.length > 0 && (
          <CountryMenu
            campaignId={playthroughId}
            columns={columns}
            selected={selected}
            rows={rows}
            followed={subject}
            focus={focus}
            names={names}
            format={(value) => `${figure.format(value)} dev`}
          />
        )
      }
      table={(selected) =>
        land &&
        provinces && (
          <ProvinceDistribution
            land={land}
            provinces={provinces}
            at={at}
            saves={columns}
            selected={selected}
            color={
              names.get((followed && tagAt(followed, selected)) ?? tag ?? "")?.color ?? "#808080"
            }
          />
        )
      }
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
  queryClient: QueryClient,
  selection: AnalysisSelection,
  saves: readonly AnalysisSave[],
  tags: readonly CountryTag[],
  names: ReadonlyMap<string, CountryInfo>,
) {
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
      // Mana has its own tables, by type and use, below; Distribution is of one country.
      case "mana":
      case "distribution":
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
  const { result, snapshotIds } = await queryClient.query(
    analysisQuery(eu4Analysis, selection, queries),
  );
  const aligned = alignColumns(snapshotIds, saves);
  const data = (table: Table): CampaignData =>
    "world" in table
      ? worldData(result[table.world], aligned)
      : { columns: aligned.columns, rows: lineageRows(result[table.series], aligned.at) };
  return campaignCsv(
    tables.map((table) => ({ figure: table.figure, data: data(table) })),
    names,
  );
}

function CountryFigure({
  campaign,
  selection,
  figure,
  chart,
}: FigureProps<"country"> & { chart: ChartCountries }) {
  const { result, snapshotIds } = useCampaignQuery(selection, {
    series: { kind: "countrySeries", tags: chart.tags, metric: figure.metric },
  });
  const data = useMemo((): CampaignData => {
    const { columns, at } = alignColumns(snapshotIds, campaign.saves, campaign.waiting);
    return {
      columns,
      rows: lineageRows(result.series, at),
      unclear: unclearTags(result.series),
    };
  }, [result, snapshotIds, campaign.saves, campaign.waiting]);
  return <CampaignView campaign={campaign} figure={figure} data={data} chart={chart} />;
}

/** By use: the use view, with the sheet's foot of the chart's countries. */
function ManaUseFigure({ chart, ...props }: FigureProps<"mana"> & { chart: ChartCountries }) {
  const names = useCountryNames();
  return (
    <ManaUseView
      {...props}
      tags={chart.tags}
      foot={(notCarried, unclear) => (
        <Foot
          campaign={props.campaign}
          chart={chart}
          unclear={unclear.map((tag) => tagNote(names, tag))}
          notes={notCarried ? [notCarried] : []}
        />
      )}
    />
  );
}

/** By country and Banked: a mana figure of each country, with the since column. */
function ManaCountryFigure({
  campaign,
  selection,
  figure,
  option,
  chart,
}: FigureProps<"mana"> & { option: Exclude<ManaOption, "use">; chart: ChartCountries }) {
  // A toggle keeps the figure on screen until the answers of the new view.
  const view = useDeferredValue(useCampaignSheet().mana);
  const { tags } = chart;
  // Banked sets the same type's spend beside the pool, and By country the uses.
  const { result, snapshotIds } = useCampaignQuery(selection, {
    figure: { kind: "manaSeries", tags, figure: manaFigure(option, view) },
    spent:
      option === "banked"
        ? {
            kind: "manaSeries",
            tags,
            figure: { kind: "spent", types: [view.pool], uses: [...MANA_USES] },
          }
        : null,
    uses: option === "country" ? { kind: "manaUses", tags, types: [...MANA_TYPES] } : null,
  });
  const data = useMemo((): CampaignData => {
    const { columns, at } = alignColumns(snapshotIds, campaign.saves, campaign.waiting);
    return {
      columns,
      rows: lineageRows(result.figure, at),
      unclear: unclearTags(result.figure),
    };
  }, [result, snapshotIds, campaign.saves, campaign.waiting]);
  // What Mana draws beside the rows, aligned to the same columns.
  const extras = useMemo(
    () => ({
      spent: result.spent
        ? byKey(result.spent, snapshotIds, data.columns, (x, i) => valueOf(x.values[i]))
        : null,
      uses: result.uses
        ? byKey(result.uses, snapshotIds, data.columns, (x, i) => x.values[i] ?? null)
        : null,
    }),
    [result, snapshotIds, data.columns],
  );
  return (
    <CampaignView
      campaign={campaign}
      figure={figure}
      data={data}
      chart={chart}
      viewRow={<ManaViewRow option={option} />}
      empty={emptyText({ view })}
      mana={{ option, view, ...extras, notCarried: notCarried(result.figure, tags) }}
    />
  );
}

function CampaignView({
  campaign,
  figure,
  data,
  chart,
  viewRow,
  empty,
  mana,
  country,
  table,
}: {
  campaign: Eu4Campaign;
  figure: CampaignFigure;
  data: CampaignData;
  chart: ChartCountries | null;
  /** The controls of the figure's view, first in the body. */
  viewRow?: React.ReactNode;
  /** What stands in the chart's place when the selected save is read and no save gives a row. */
  empty?: string;
  /** The picker of the one country that the figure follows, first in the body. */
  country?: (selected: number) => React.ReactNode;
  /**
   * A table of the selected save, which the chart shrinks to sit above, or
   * beside when there is room.
   */
  table?: (selected: number) => React.ReactNode;
  /** By country and Banked: the view, and the spend and split of each row by key. */
  mana?: {
    option: Exclude<ManaOption, "use">;
    view: ManaView;
    spent: Map<string, (number | null)[]> | null;
    uses: Map<string, (number[] | null)[]> | null;
    /** The chart's countries that no save carries mana for. */
    notCarried: readonly string[];
  };
}) {
  const { playthroughId } = campaign;
  const { columns } = data;
  // A chart of one line, with no standings.
  const world = figure.kind === "world" || figure.kind === "distribution";
  const watching = useEu4Watch((state) => state.watching !== null);
  const names = useCountryNames();
  const unclear = (data.unclear ?? []).map((tag) => tagNote(names, tag));

  const selected = campaign.selected ? columns.indexOf(campaign.selected) : -1;
  const waiting = campaign.waiting ? selected : -1;
  const days = useMemo(() => columns.map((x) => dayNumber(x.date)), [columns]);
  const watchStart = useWatchStart(columns);
  const baseline = mana ? baselineOf(selected, watchStart) : null;
  const spacing = useMemo(() => saveSpacing(days), [days]);
  const zoom = useZoom(playthroughId);
  const last = days[days.length - 1];
  // A view that reached the latest save moves along with each newer one, as a player
  // watching the last years while playing expects.
  const view = useMemo((): [number, number] | null => {
    const shift = zoom?.latest === undefined ? 0 : last - zoom.latest;
    return zoom?.view && shift > 0
      ? [zoom.view[0] + shift, zoom.view[1] + shift]
      : (zoom?.view ?? null);
  }, [zoom, last]);
  // A selection that leaves the view, such as a step to another open save, shows every save again.
  const outOfView =
    !!view && selected >= 0 && (days[selected] < view[0] || days[selected] > view[1]);
  useEffect(() => {
    if (outOfView && playthroughId) setZoom(playthroughId, null);
  }, [outOfView, playthroughId]);
  const select = (column: number) => {
    const save = columns[column];
    if (!save || !playthroughId) return;
    selectSave(playthroughId, save.save.key);
  };

  // Other players of a multiplayer campaign may be filtered out, so none is followed by default.
  const multiplayer = useEu4Meta().multiplayer;
  const { rows } = data;
  const model = useHistoryModel({
    playthroughId,
    rows,
    columns,
    names,
    world,
    selected,
    waiting,
    multiplayer,
    format: figure.format,
    fine: figure.fine,
  });
  const { subject, pointed, focus } = model;
  // The drawer closes on Escape from the document, so this listens on the window first,
  // while focus is in the chart.
  const scope = useRef<HTMLDivElement>(null);
  const escape = model.escape;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !scope.current?.contains(document.activeElement)) return;
      if (escape.current()) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [escape]);
  // The rows go with the selected save's figures. A removed row sends no event, so its
  // highlight is let go here, and its focus moves to the chart.
  const chartFocus = useRef<HTMLDivElement>(null);
  const rowFocused = useRef(false);
  const { setPointerKey, setFocusKey } = model;
  const rowless = waiting >= 0;
  useLayoutEffect(() => {
    if (!rowless) return;
    setPointerKey(null);
    setFocusKey(null);
    if (rowFocused.current) chartFocus.current?.focus({ preventScroll: true });
  }, [rowless, setPointerKey, setFocusKey]);
  const trackRow = {
    onFocus: (event: React.FocusEvent) => {
      rowFocused.current = !!event.target.closest("[role=row], tbody tr");
    },
    onBlur: () => {
      rowFocused.current = false;
    },
  };

  const openSave = campaign.saves.find((x) => x.save.isOpen);
  const openColumn = columns.findIndex((x) => x === openSave);
  const selectedSave = columns[selected];

  // The lane of the followed country's wars, under every figure of countries, from the open
  // save. Distribution follows its one row.
  const laneShown = figure.kind !== "world";
  const laneKey = figure.kind === "distribution" ? (rows[0]?.key ?? null) : subject;
  const laneRow = rows.find((row) => row.key === laneKey);
  const laneTag = laneRow ? tagAt(laneRow, openColumn) : null;
  const laneEnd = openSave ? dayNumber(openSave.date) : (days.at(-1) ?? 0);
  const { setCampaignWar } = useEu4Actions();

  // The filter's countries that have no mana figures.
  const filterTags = new Set(chart?.tags ?? []);
  const missing = (mana?.notCarried ?? []).filter(
    (tag) => !isGeneratedTag(tag) && filterTags.has(tag),
  );
  const notes =
    mana && missing.length
      ? [{ text: notCarriedText(missing.map((tag) => nameOf(names, tag))), count: missing.length }]
      : [];
  if (!columns.length || selected < 0 || (empty && !rows.length && !rowless)) {
    return (
      <div className="flex flex-col gap-3">
        {viewRow || country?.(selected)}
        {empty && <p className="text-sm text-gray-700 dark:text-gray-200">{empty}</p>}
        <Foot campaign={campaign} chart={chart} unclear={unclear} notes={notes} />
      </div>
    );
  }

  const standingRows = mana
    ? manaStandingRows(model.standingRows, rows, selected, baseline, mana)
    : model.standingRows;
  // The axis spans every known save, read or not: "whole" and the clamps follow it.
  const axis = knownSpan(campaign.saves);
  /** The player's zoom, which every figure shares. */
  const zoomTo = (wanted: [number, number] | null) => {
    if (!playthroughId) return;
    const next = fitView(wanted, days, axis, spacing.median);
    setZoom(playthroughId, next, next && next[1] >= axis[1] ? axis[1] : undefined);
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
  const years = view && `${yearOfDay(view[0])}–${yearOfDay(view[1])}`;
  const chips = years && (
    <Button
      className="h-8 gap-1 px-2 py-0 text-sm"
      aria-label={`Show the whole campaign, ${yearOfDay(axis[0])} to ${yearOfDay(axis[1])}; now ${years}`}
      onClick={() => zoomTo(null)}
    >
      {years}
      <XMarkIcon className="size-4" aria-hidden />
    </Button>
  );
  const inView = (column: number) => !view || (days[column] >= view[0] && days[column] <= view[1]);
  const step = (by: number) => {
    let at = selected + by;
    while (at >= 0 && at < columns.length && !inView(at)) at += Math.sign(by);
    if (at >= 0 && at < columns.length) select(at);
  };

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
  // The plot of one save has room for the actions that add more; a table leaves it too little.
  const starts = campaign.saves.length === 1 && !watching && !table;
  const historyChart = (
    <HistoryChart
      next={starts && <NextStep />}
      days={days}
      session={mana && watchStart >= 0 ? days[watchStart] : null}
      lines={model.lines}
      rows={standingRows}
      values={model.standingValues}
      world={world}
      selected={selected}
      waiting={waiting}
      open={openColumn}
      view={view}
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
      onZoom={zoomTo}
      marks={campaign.marks}
      axis={axis}
      known={campaign.saves.length}
      fill={!!table}
      lane={
        laneShown
          ? {
              tag: laneTag,
              end: laneEnd,
              key: laneKey,
              // On Casualties, a war's card adds its own count.
              casualties: figure.kind === "country" && figure.metric === "menLost",
              onOpen: setCampaignWar,
            }
          : null
      }
    />
  );
  // The followed country, whose wars the lane shows, is chosen here as well as on the chart.
  const menu = country
    ? country(selected)
    : !world &&
      playthroughId && (
        <CountryMenu
          campaignId={playthroughId}
          columns={columns}
          selected={selected}
          rows={rows}
          followed={subject}
          focus={focus}
          names={names}
          format={figure.format}
        />
      );
  const top = (
    <>
      {viewRow ? (
        <div className="flex flex-wrap items-center gap-2">
          {menu}
          {viewRow}
        </div>
      ) : (
        menu
      )}
      {chart && !(rowless && !rows.length) && (
        <ChartCountriesNote chart={chart} count={rows.length} />
      )}
    </>
  );
  const chartGroup = (
    <div
      ref={chartFocus}
      role="group"
      data-campaign-chart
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
        } else if (key === "0") zoomTo(null);
        else return;
        event.preventDefault();
      }}
    >
      <HistoryHeader save={selectedSave} waiting={rowless} />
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
      {mana?.option === "country" && mana.uses && standingRows.length > 0 && <UseLegend />}
      <Foot
        campaign={campaign}
        chart={chart}
        unclear={unclear}
        chips={chips}
        notes={notes}
        adds={!starts}
      />
    </>
  );
  if (table) {
    return (
      <div ref={scope} {...trackRow} className="@container/sheet flex min-h-0 flex-1 flex-col">
        <div className="grid min-h-0 flex-1 grid-rows-[auto_auto_minmax(16rem,1fr)_auto] gap-3 @[1168px]/sheet:grid-cols-[minmax(0,1fr)_720px] @[1168px]/sheet:grid-rows-[auto_minmax(0,1fr)_auto] @[1168px]/sheet:gap-x-6">
          <div className="flex flex-col gap-3 @[1168px]/sheet:col-span-2">{top}</div>
          {chartGroup}
          <div className="flex min-h-0 flex-col @[1168px]/sheet:row-span-2">{table(selected)}</div>
          <div className="flex flex-col gap-3">{after}</div>
        </div>
      </div>
    );
  }
  return (
    <div ref={scope} {...trackRow} className="flex flex-col gap-3">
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

/** Says when the filter gives one country, or none. */
function ChartCountriesNote({ chart, count }: { chart: ChartCountries; count: number }) {
  const { updateTagFilter } = useEu4Actions();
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
 * Add saves, the saves that the chart lacks and the buttons that get them,
 * and what it leaves out, folded into one line.
 */
function Foot({
  campaign,
  chart,
  unclear,
  chips,
  notes = [],
  adds = true,
}: {
  campaign: Eu4Campaign;
  /** Countries that the chart leaves out, and why, with how many. */
  notes?: readonly { text: string; count: number }[];
  chart: ChartCountries | null;
  /** The zoom's chips, beside Add saves. */
  chips?: React.ReactNode;
  /** The names of the tags whose holders cannot be told apart. */
  unclear: readonly string[];
  /** False where the plot has Add saves and Watch. */
  adds?: boolean;
}) {
  const { saves, issues, paused, missing, nav } = campaign;
  const dropsSaves = useDropsSaves();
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
    // In a paused campaign it can be why the reading stopped, which the foot's line says.
    ...(paused
      ? []
      : issues.filter((issue) => !unreadable.some((x) => issue.startsWith(`${x.save.name}:`)))),
  ];
  const dateEntries = [...sameDate].map(
    ([date, { kept, others }]) => `${date}: ${others.join(", ")} (shows ${kept})`,
  );
  const tags = chart?.leftOut ?? [];
  const entries = [
    ...saveEntries,
    ...dateEntries,
    ...(tags.length ? [`${tags.join(", ")}: tags reused, not followed`] : []),
    ...(unclear.length ? [`${unclear.join(", ")}: holders can't be told apart`] : []),
    ...notes.map((note) => note.text),
    ...(nav?.truncated ? ["Only the latest 200 uploads are listed."] : []),
  ];
  const countryCount = tags.length + unclear.length + notes.reduce((n, x) => n + x.count, 0);
  const parts = [
    saveEntries.length > 0 && pluralize("save", saveEntries.length),
    sameDateCount > 0 && pluralize("same-date save", sameDateCount),
    countryCount > 0 && (countryCount === 1 ? "1 country" : `${countryCount} countries`),
  ].filter(Boolean);
  if (!adds && !chips && !missing && !entries.length) return null;
  // The pressed button goes, so focus moves to the chart.
  const press = (action: () => void) => (event: React.MouseEvent<HTMLElement>) => {
    const body = event.currentTarget.closest<HTMLElement>("[data-campaign-history]");
    if (body) focusChart(body);
    action();
  };
  return (
    // Pinned to the sheet's bottom edge, where it grows upward, so the chart never moves and
    // the watch never scrolls away.
    <Collapsible className="sticky bottom-0 z-10 -mx-4 mt-auto flex min-h-[49px] flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-gray-200 bg-white px-4 py-2 text-sm dark:border-slate-700 dark:bg-slate-900">
      <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {adds && (
          <>
            <span className="flex items-center">
              <AddSaves quiet />
              {dropsSaves && <span>, or drop them on the page.</span>}
            </span>
            <LiveStatus />
          </>
        )}
        {chips}
      </span>
      {(missing || entries.length > 0) && (
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {missing && (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {missing.text}
              {missing.tryAgain && (
                <Button
                  className="h-8 px-3 py-0 text-sm font-normal"
                  onClick={press(campaign.tryAgain)}
                >
                  Try again
                </Button>
              )}
              {missing.more > 0 && (
                <Button
                  className="h-8 px-3 py-0 text-sm font-normal"
                  onClick={press(campaign.readMore)}
                >
                  Read {missing.more} more
                </Button>
              )}
            </span>
          )}
          {entries.length > 0 && (
            <Collapsible.Trigger className="w-auto! gap-1.5 font-normal text-gray-600 dark:text-gray-300">
              Not shown{parts.length ? `: ${parts.join(", ")}` : ""}
            </Collapsible.Trigger>
          )}
        </span>
      )}
      {entries.length > 0 && (
        <Collapsible.Content className="basis-full">
          <ul className="mt-1 list-disc pl-5 text-gray-600 dark:text-gray-300">
            {entries.map((entry, i) => (
              <li key={i}>{entry}</li>
            ))}
          </ul>
        </Collapsible.Content>
      )}
    </Collapsible>
  );
}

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
