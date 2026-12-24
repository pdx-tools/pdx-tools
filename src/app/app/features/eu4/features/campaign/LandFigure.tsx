import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useVisualizationDispatch } from "@/components/viz";
import {
  useSideBarContainer,
  useSideBarContainerRef,
} from "@/features/eu4/components/SideBarContainer";
import { useProvinceOnMap } from "@/features/eu4/hooks/useProvinceOnMap";
import {
  dateEnabledMapMode,
  useEu4Actions,
  useEu4Context,
  useEu4MapMode,
  useEu4Meta,
  useEu4Timeline,
  useEu4TimelineRequestedDay,
} from "@/features/eu4/store";
import type { Eu4Store } from "@/features/eu4/store/eu4Store";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";
import { SkipEndIcon } from "@/features/timeline/TimelineTransport";
import { dateFromDayNumber, dayNumber } from "@/features/timeline/date";
import { captureException } from "@/lib/captureException";
import { isDarkMode } from "@/lib/dark";
import { formatInt } from "@/lib/format";
import type { ChartCountries, CountryLand } from "@/wasm/wasm_eu4";
import { useFollowedCountry } from "./FollowedCountry";
import { ChartDate } from "./HistoryHeader";
import { LandChart } from "./LandChart";
import { LandLayerList, layerColors } from "./LandLayerList";
import { LandLedger } from "./LandLedger";
import { dateText, landCsv, landLayers, landModel, landOn, ledgerRows, stepAt } from "./land";
import type { LandLayer, LandSort, LandView, LedgerRow } from "./land";
import { CountryMenu } from "./ProvincesFigure";
import type { Eu4Campaign } from "./useEu4Campaign";
import { useCountryNames } from "./view";
import type { LaneWar } from "./wars";

/** The followed country's land since the start, with the menu that picks the country. */
export function LandFigure({
  campaign,
  selection,
  chart,
  view,
  foot,
}: {
  campaign: Eu4Campaign;
  selection: AnalysisSelection;
  chart: ChartCountries;
  view: LandView;
  foot: ReactNode;
}) {
  const { playthroughId } = campaign;
  const { columns, rows, followed, open, tag, color, land, wars, former, focus } =
    useFollowedCountry(campaign, selection, chart);
  const names = useCountryNames();

  // The map moves to the followed country when the figure opens and when another one is
  // followed, never in between, so it stays where the reader moved it.
  const { panToTag } = useEu4Actions();
  const sheet = useSideBarContainer();
  const panned = useRef<string | null>(null);
  useEffect(() => {
    if (!tag || panned.current === tag) return;
    panned.current = tag;
    panToTag(tag, sheet.containerRef.current?.getBoundingClientRect().width).catch((error) =>
      captureException(error, { tags: { msg: "province-pan" } }),
    );
  }, [tag, panToTag, sheet]);

  return (
    <Land
      view={view}
      menu={
        playthroughId &&
        rows.length > 0 && (
          <CountryMenu
            campaignId={playthroughId}
            columns={columns}
            selected={open}
            rows={rows}
            former={former}
            followed={followed?.key ?? null}
            focus={focus}
            names={names}
            format={(value) => `${formatInt(value)} dev`}
          />
        )
      }
      country={tag && land ? { tag, color, land, wars } : null}
      foot={foot}
    />
  );
}

const NO_WARS: readonly LaneWar[] = [];
const NONE_OPEN: ReadonlySet<number> = new Set();
const NO_LAYERS = { held: [], gone: [] };

/**
 * A country's land as a stack of the lands it came from, over a ledger of
 * each change. The map, the stack and the ledger share one day, the map's.
 */
export function Land({
  view,
  menu,
  country,
  foot,
}: {
  view: LandView;
  menu: ReactNode;
  /** Null until one is followed, when the figure keeps its place. */
  country: { tag: string; color: string; land: CountryLand; wars: readonly LaneWar[] } | null;
  foot: ReactNode;
}) {
  const tag = country?.tag ?? null;
  const color = country?.color ?? "#808080";
  const wars = country?.wars ?? NO_WARS;
  const land = country?.land;
  const model = useMemo(() => (land ? landModel(land, wars) : null), [land, wars]);
  const layers = useMemo(() => (model ? landLayers(model, view) : NO_LAYERS), [model, view]);
  const names = useCountryNames();
  const dark = isDarkMode();
  const colors = useMemo(
    () => layerColors(layers, view, names, color, dark),
    [layers, view, names, color, dark],
  );

  // The map's day is the figure's. The requested one, as the map trails a drag.
  const timeline = useEu4Timeline();
  const start = dayNumber(timeline.start);
  const end = start + useEu4Meta().total_days;
  const requested = useEu4TimelineRequestedDay();
  const day = dateEnabledMapMode(useEu4MapMode()) ? start + requested : end;
  const store = useEu4Context();
  const { showMapDay, returnToPresent, setCampaignWar } = useEu4Actions();
  // The store whose day the figure moved, and gives back when it goes or follows another
  // country. Another save has another store, at its own date.
  const moved = useRef<Eu4Store | null>(null);
  const current = useRef(store);
  useLayoutEffect(() => {
    current.current = store;
  }, [store]);
  useEffect(
    () => () => {
      if (moved.current && moved.current === current.current)
        void moved.current.getState().actions.returnToPresent();
      moved.current = null;
    },
    [tag],
  );
  const setDay = (day: number) => {
    moved.current = store;
    void showMapDay(day - start);
  };
  const giveBack = () => {
    moved.current = null;
    void returnToPresent();
  };

  // The opened rows are of one country in one save, and the picked layer of one of its views.
  const [opened, setOpened] = useState({ model, rows: NONE_OPEN });
  const open = opened.model === model ? opened.rows : NONE_OPEN;
  const [pick, setPick] = useState<LandLayer | null>(null);
  const picked = [...layers.held, ...layers.gone].find((x) => x === pick) ?? null;

  const [sort, setSort] = useState<LandSort>({ key: "day", descending: true });
  const rows = useMemo(() => (model ? ledgerRows(model, picked, sort) : []), [model, picked, sort]);
  const ledger = useRef<HTMLDivElement>(null);

  const visualizationDispatch = useVisualizationDispatch();
  useEffect(() => {
    visualizationDispatch({
      type: "update-csv-data",
      getCsvData: async () => landCsv(rows, end),
    });
    return () => visualizationDispatch({ type: "update-csv-data", getCsvData: async () => "" });
  }, [visualizationDispatch, rows, end]);

  const onMap = useProvinceOnMap();
  const [pointed, setPointed] = useState<number | null>(null);
  const scope = useRef<HTMLDivElement>(null);
  /** Back to the open save's day, with every row closed. */
  const present = () => {
    setOpened({ model, rows: NONE_OPEN });
    giveBack();
    // The pressed button, or a name in a closed row, is gone.
    scope.current?.querySelector<SVGElement>("[data-campaign-chart]")?.focus();
  };
  /** Scroll the ledger to the last change up to a day. */
  const reveal = (day: number) => {
    const last = Math.max(...rows.map((x) => x.day).filter((x) => x <= day));
    const list = ledger.current;
    const row = list?.querySelectorAll("tbody")[rows.findIndex((x) => x.day === last)];
    // Under the head and one row
    if (list && row) list.scrollTop = row.offsetTop - 64;
  };
  const pressLayer = (layer: LandLayer) => {
    ledger.current?.scrollTo({ top: 0 });
    if (layer === picked) return setPick(null);
    setPick(layer);
    const now = landOn(layer.stays, day);
    onMap.go(now.length ? now : layer.stays.map((x) => x.province.id));
  };
  const press = (row: LedgerRow) => {
    const next = new Set(open);
    if (open.has(row.id) && day === row.day) {
      next.delete(row.id);
      giveBack();
    } else {
      next.add(row.id);
      setDay(row.day);
      onMap.go(row.provinces.map((x) => x.id));
    }
    setOpened({ model, rows: next });
  };
  const escape = () => {
    if (picked) setPick(null);
    else if (day !== end || open.size) present();
    else return false;
    return true;
  };

  // The rows of a conqueror are many, so their events stay the same while the day moves.
  const latest = useRef({ press, escape });
  useLayoutEffect(() => {
    latest.current = { press, escape };
  });
  const onPress = useCallback((row: LedgerRow) => latest.current.press(row), []);
  const onPointRow = useCallback(
    (row: LedgerRow | null) => {
      onMap.hover(row && row.provinces.map((x) => x.id));
      setPointed(row && row.day);
    },
    [onMap],
  );
  const onFocusRow = useCallback(
    (row: LedgerRow | null) => {
      onMap.focus(row && row.provinces.map((x) => x.id));
      // Only the keyboard's focus points: the pointer has its own.
      setPointed(row && document.activeElement?.matches(":focus-visible") ? row.day : null);
    },
    [onMap],
  );
  // The drawer closes on Escape from the document, so this listens on the window first,
  // while focus is in the sheet. An open menu or report has the focus outside of it.
  const sheet = useSideBarContainerRef();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !sheet.current?.contains(document.activeElement)) return;
      if (latest.current.escape()) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [sheet]);

  if (model?.rows.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        {menu}
        <p className="text-sm text-gray-700 dark:text-gray-200">No land</p>
        {foot}
      </div>
    );
  }
  return (
    <div ref={scope} className="@container/sheet flex flex-col gap-3 md:min-h-0">
      <div className="flex min-h-0 flex-1 flex-col gap-3 md:grid md:grid-rows-[auto_minmax(8rem,1fr)] @[1600px]/sheet:grid-cols-[minmax(0,1fr)_780px] @[1600px]/sheet:grid-rows-1 @[1600px]/sheet:gap-x-6">
        <div className="flex min-h-0 flex-col gap-2">
          {menu}
          <div className="flex items-center gap-1.5 pt-1">
            <ChartDate date={dateFromDayNumber(day)} />
            {day !== end && (
              <button
                type="button"
                aria-label="Return to the save date"
                title={`Save date (${dateText(end)})`}
                className="grid size-8 place-items-center rounded text-gray-700 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-sky-600 dark:text-slate-300 dark:hover:bg-slate-700/50"
                onClick={present}
              >
                <SkipEndIcon />
              </button>
            )}
          </div>
          <div className="flex min-h-0 flex-col gap-2 md:flex-row md:gap-4 @[1600px]/sheet:flex-1">
            <LandChart
              model={model}
              layers={layers}
              view={view}
              colors={colors}
              color={color}
              start={start}
              end={end}
              wars={wars}
              day={day}
              pointed={pointed}
              picked={picked}
              onDay={(day) => {
                setDay(day);
                reveal(day);
              }}
              onPoint={(layer, day) => onMap.hover(layer && landOn(layer.stays, day))}
            />
            {model && (
              <LandLayerList
                layers={layers}
                view={view}
                colors={colors}
                tag={tag!}
                step={stepAt(model.days, day)}
                picked={picked}
                onPick={pressLayer}
                onPoint={(layer) => onMap.hover(layer && landOn(layer.stays, day))}
                onFocus={(layer) => onMap.focus(layer && landOn(layer.stays, day))}
              />
            )}
          </div>
        </div>
        {model ? (
          <LandLedger
            // Another country's starts at its top.
            key={tag}
            rows={rows}
            sort={sort}
            onSort={setSort}
            day={day}
            end={end}
            open={open}
            tag={tag!}
            areaAt={(day) => {
              const held = new Map<string, number>();
              for (const { province, from, to } of model.held.stays) {
                const key = province.area?.key;
                if (key && from <= day && day < to) held.set(key, (held.get(key) ?? 0) + 1);
              }
              return held;
            }}
            onMap={onMap}
            scroller={ledger}
            onPress={onPress}
            onPoint={onPointRow}
            onFocus={onFocusRow}
            onWar={setCampaignWar}
          />
        ) : (
          <div className="grow" />
        )}
      </div>
      {foot}
    </div>
  );
}
