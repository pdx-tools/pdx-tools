import {
  Suspense,
  startTransition,
  useDeferredValue,
  useEffect,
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
import { CountryMenu, useProvincesFigure } from "./ProvincesFigure";
import { firstSaveIn } from "./provinces";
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
import { AddSaves } from "./AddSaves";
import { LiveStatus, STORAGE_FULL } from "./LiveStatus";
import { useEu4Watch } from "../../campaignWatch";
import { analysisBands, pauseNote } from "./analysisBand";
import type { Band } from "./analysisBand";
import { PendingMark, byStatus } from "./HistoryOverlay";
import type { PendingSave } from "./HistoryOverlay";
import { NextStep, canWatchFiles } from "@/features/eu4/features/campaign/NextStep";
import { useHistoryModel } from "./useHistoryModel";
import { selectSave, setZoom, useCampaignView, useCountryNames, useFocus, useZoom } from "./view";
import { isGeneratedTag } from "./history";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { useCampaignSelection } from "./useEu4Campaign";
import type { Eu4Campaign } from "./useEu4Campaign";
import { chartCountriesQuery, useCampaignQuery } from "./queries";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";
import { warWindow } from "./wars";
import type { LaneWar } from "./wars";

/**
 * Every save of the campaign: the next step until there are two, then a
 * chart of the saves that are read, with the rest marked on its axis.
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
  const { enabled, paused, playthroughId } = campaign;
  // Local saves are read without a press; a stopped campaign waits for Resume.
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

  // The snapshots are deferred: new ones keep the figure on screen until it has their
  // answers, so the chart never shows empty or half drawn.
  const selection = useDeferredValue(useCampaignSelection(campaign));
  const chart = useDeferredValue(campaign.saves.length >= 2);
  return (
    // Provinces' table fills the sheet and scrolls in place.
    <div
      aria-busy={busy}
      className={cx(
        "relative flex flex-col gap-3",
        campaignFigures[figure].kind === "provinces" && "h-full",
      )}
    >
      <AnalysisBand campaign={campaign} />
      {/* Only the first answers show the fallback: later ones come in deferred renders. */}
      <Suspense>
        {!chart ? (
          <NextStep
            date={campaign.saves[0]?.date ?? null}
            pause={pauseNote(campaign.pause, campaign.issues)}
            onResume={campaign.resume}
          />
        ) : !selection ? (
          <Unread campaign={campaign} />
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

/** Known saves, none of them read yet: the axis marks each one. */
function Unread({ campaign }: { campaign: Eu4Campaign }) {
  const pending = campaign.saves.map((x) => ({ day: dayNumber(x.date), status: x.status }));
  return (
    <div className="flex flex-col gap-3">
      <PendingAxis pending={pending} />
      <Foot campaign={campaign} chart={null} unclear={[]} />
    </div>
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
  // The CSV has every figure of the chart's countries, read on the press; Provinces makes its own.
  const ownCsv = figure.kind === "provinces";
  const { saves } = campaign;
  useEffect(() => {
    if (ownCsv) return;
    visualizationDispatch({
      type: "update-csv-data",
      getCsvData: async () => {
        const chart = await queryClient.fetchQuery(
          chartCountriesQuery(selection.campaignId, save, filter),
        );
        return everyFigureCsv(queryClient, selection, saves, chart.tags, names);
      },
    });
    // Another figure or none: no CSV of a selection that may have ended.
    return () => visualizationDispatch({ type: "update-csv-data", getCsvData: async () => "" });
  }, [ownCsv, queryClient, selection, save, filter, saves, names, visualizationDispatch]);
  // What the figure asks by, besides the figure itself, which mounts anew on a switch.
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
}: FigureProps<"country" | "provinces" | "mana">) {
  const filter = useDeferredValue(useTagFilter());
  const save = useDeferredValue(useEu4SaveKey());
  const chart = useSuspenseQuery(chartCountriesQuery(selection.campaignId, save, filter)).data;
  const shown = { campaign, selection, chart };
  switch (figure.kind) {
    case "country":
      return <CountryFigure {...shown} figure={figure} />;
    case "provinces":
      return <ProvincesFigure {...shown} figure={figure} />;
    case "mana":
      return figure.view === "use" ? (
        <ManaUseFigure {...shown} figure={figure} />
      ) : (
        <ManaCountryFigure {...shown} figure={figure} option={figure.view} />
      );
  }
}

/** The queries of the figures, which a failed figure asks again. */
const FIGURE_QUERIES: unknown[] = ["campaign-analysis", "eu4-chart-countries"];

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

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const WORLD_DEVELOPMENT = { kind: "worldDevelopment" } as const;
const WORLD_AUTONOMY_DEVELOPMENT = { kind: "worldAutonomyDevelopment" } as const;
const worldQuery = (figure: Extract<CampaignFigure, { kind: "world" }>) =>
  figure.measure === "raw" ? WORLD_DEVELOPMENT : WORLD_AUTONOMY_DEVELOPMENT;

function WorldFigure({ campaign, selection, figure }: FigureProps<"world">) {
  const { result, snapshotIds } = useCampaignQuery(selection, { world: worldQuery(figure) });
  const data = useMemo(
    () => worldData(result.world, snapshotIds, campaign.saves),
    [result, snapshotIds, campaign.saves],
  );
  return (
    <CampaignView
      campaign={campaign}
      selection={selection}
      figure={figure}
      data={data}
      chart={null}
    />
  );
}

/** The world total as the one row of the chart. */
function worldData(
  values: readonly (number | undefined)[],
  snapshotIds: readonly string[],
  saves: readonly AnalysisSave[],
): CampaignData {
  const { columns, at } = alignColumns(snapshotIds, saves);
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
function ProvincesFigure({
  campaign,
  selection,
  figure,
  chart,
}: FigureProps<"provinces"> & { chart: ChartCountries }) {
  const { data, country, table } = useProvincesFigure(campaign, selection, chart);
  return (
    <CampaignView
      campaign={campaign}
      selection={selection}
      figure={figure}
      data={data}
      chart={null}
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
  const { result, snapshotIds } = await queryClient.fetchQuery(
    analysisQuery(eu4Analysis, selection, queries),
  );
  const { columns, at } = alignColumns(snapshotIds, saves);
  const data = (table: Table): CampaignData =>
    "world" in table
      ? worldData(result[table.world], snapshotIds, saves)
      : { columns, rows: lineageRows(result[table.series], at) };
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
    const { columns, at } = alignColumns(snapshotIds, campaign.saves);
    return {
      columns,
      rows: lineageRows(result.series, at),
      unclear: unclearTags(result.series),
    };
  }, [result, snapshotIds, campaign.saves]);
  return (
    <CampaignView
      campaign={campaign}
      selection={selection}
      figure={figure}
      data={data}
      chart={chart}
    />
  );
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
    const { columns, at } = alignColumns(snapshotIds, campaign.saves);
    return {
      columns,
      rows: lineageRows(result.figure, at),
      unclear: unclearTags(result.figure),
    };
  }, [result, snapshotIds, campaign.saves]);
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
      selection={selection}
      figure={figure}
      data={data}
      chart={chart}
      viewRow={<ManaViewRow option={option} />}
      mana={{ option, view, ...extras, notCarried: notCarried(result.figure, tags) }}
    />
  );
}

function CampaignView({
  campaign,
  selection,
  figure,
  data,
  chart,
  viewRow,
  mana,
  country,
  table,
}: {
  campaign: Eu4Campaign;
  /** The snapshots that `data` answers. */
  selection: AnalysisSelection;
  figure: CampaignFigure;
  data: CampaignData;
  chart: ChartCountries | null;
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
  };
}) {
  const { playthroughId } = campaign;
  const { columns } = data;
  const world = !chart;
  const names = useCountryNames();
  const unclear = (data.unclear ?? []).map((tag) => tagNote(names, tag));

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
  const last = days[days.length - 1];
  // A view that reached the latest save moves along with each newer one, as a player
  // watching the last years while playing expects.
  const view = useMemo((): [number, number] | null => {
    const shift = zoom?.latest === undefined ? 0 : last - zoom.latest;
    return zoom?.view && shift > 0
      ? [zoom.view[0] + shift, zoom.view[1] + shift]
      : (zoom?.view ?? null);
  }, [zoom, last]);
  const fitted = !!zoom?.fitted && view !== null;
  // A selection that leaves the view, such as a step to another open save, shows every save again.
  const outOfView =
    !!view && selected >= 0 && (days[selected] < view[0] || days[selected] > view[1]);
  useEffect(() => {
    if (outOfView && playthroughId) setZoom(playthroughId, null, false);
  }, [outOfView, playthroughId]);
  /** The player's zoom, which every figure shares, and the war it shows. */
  const setPlayerZoom = (next: [number, number] | null, fit: boolean, war?: string) => {
    if (playthroughId)
      setZoom(playthroughId, next, fit, war, next && !war && next[1] >= last ? last : undefined);
  };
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
    multiplayer,
    format: figure.format,
    fine: figure.fine,
  });
  const { subject, pointed, focus } = model;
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

  // The lane of the followed country's wars, under every figure of countries, from the open
  // save. Provinces follows its one row.
  const laneShown = figure.kind !== "world";
  const laneKey = figure.kind === "provinces" ? (rows[0]?.key ?? null) : subject;
  const laneRow = rows.find((row) => row.key === laneKey);
  const laneTag =
    (openColumn >= 0 ? laneRow?.cells[openColumn]?.tag : undefined) ??
    laneRow?.cells.findLast(Boolean)?.tag ??
    null;
  const laneEnd = openColumn >= 0 ? days[openColumn] : (days.at(-1) ?? 0);

  // Until every known save is read and asked of, the axis marks each save: filled once read. A
  // save read since the answers on screen were asked stays a mark, and holds the axis, until
  // the next answers come.
  const pending = useMemo(() => {
    const asked = new Set(selection.ids);
    return campaign.saves.some((x) => !x.snapshot || !asked.has(x.snapshot.id))
      ? campaign.saves.map((x) => ({ day: dayNumber(x.date), status: x.status }))
      : null;
  }, [campaign.saves, selection]);
  // The filter's countries that have no mana figures.
  const filterTags = new Set(chart?.tags ?? []);
  const missing = (mana?.notCarried ?? []).filter(
    (tag) => !isGeneratedTag(tag) && filterTags.has(tag),
  );
  const notes =
    mana && missing.length
      ? [{ text: notCarriedText(missing.map((tag) => nameOf(names, tag))), count: missing.length }]
      : [];
  if (!columns.length || selected < 0 || (mana && !rows.length)) {
    const empty = mana && emptyText({ view: mana.view });
    return (
      <div className="flex flex-col gap-3">
        {viewRow ?? country?.(selected)}
        {empty && <p className="text-sm text-gray-700 dark:text-gray-200">{empty}</p>}
        {pending && <PendingAxis pending={pending} />}
        <Foot campaign={campaign} chart={chart} unclear={unclear} notes={notes} />
      </div>
    );
  }

  const standingRows = mana
    ? manaStandingRows(model.standingRows, rows, selected, baseline, mana)
    : model.standingRows;
  // A war's window: its saves, with the first after the peace selected, as Provinces counts
  // what was acquired up to the selected save. A window of one save is only selected.
  const openWar = (war: LaneWar) => {
    const { from, to } = warWindow(days, war, openColumn);
    select(to);
    if (to > from) {
      const next: [number, number] = [days[from], days[to]];
      const whole = next[0] <= axis[0] && next[1] >= axis[1];
      setPlayerZoom(whole ? null : next, fitted, whole ? undefined : war.name);
    }
    group.current?.focus();
  };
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
  const zoomWar = zoom?.war;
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
      lane={
        laneShown
          ? {
              tag: laneTag,
              end: laneEnd,
              key: laneKey,
              // On Casualties, a war's card adds its own count.
              casualties: figure.kind === "country" && figure.metric === "menLost",
              onOpen: openWar,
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
      {chart && <ChartCountriesNote chart={chart} count={rows.length} />}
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
      <Foot campaign={campaign} chart={chart} unclear={unclear} chips={chips} notes={notes} />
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

/** Add saves, and what the chart leaves out, folded into one line. */
function Foot({
  campaign,
  chart,
  unclear,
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
