import { check } from "@/lib/isPresent";
import type { MapController } from "@pdx.tools/map";
import { pdxApi } from "@/services/appApi";
import { useCallback, useMemo } from "react";
import { createStore } from "zustand";
import type { StoreApi } from "zustand";
import { mapModes } from "../types/map";
import { webgl2Capabilities } from "../features/map/resources";
import type { MapPayload } from "../types/map";
import type {
  CountryMatcher,
  AchievementsScore,
  EnhancedCountryInfo,
  CountryTag,
} from "../types/models";
import { getEu4Worker } from "../worker/getEu4Worker";
import type { EnhancedMeta, MapTimelapseItem } from "../worker/module";
import type { TimelineData, TimelineKind } from "@/wasm/wasm_eu4";
import { emitEvent } from "@/lib/events";
import {
  addDays,
  addMonths,
  addYears,
  daysBetween,
  formatIsoDate,
  parseDate,
} from "@/lib/gameDate";
import { TIMELAPSE_FPS, timelapsePlan } from "@pdx.tools/timelapse";
import type { TimelapseFile, TimelapseOptions } from "@pdx.tools/timelapse";
import { readDatePlateColors, readDatePlateFonts } from "@/features/timeline/datePlate";
import type {
  TimelapseProgress,
  TimelinePlayback,
  TimelineStepUnit,
} from "@/features/timeline/controller";
import { log } from "@/lib/log";
import type { Eu4Carry } from "../campaignCarry";
import type { VizModules } from "../types/visualizations";
import { figureOf } from "../features/campaign/figures";
import type { FamilyId, FigureId } from "../features/campaign/figures";
import { DEFAULT_MANA_VIEW } from "../features/campaign/mana";
import type { ManaView } from "../features/campaign/mana";
import type { Direction, FacetKey } from "../features/charts/health/facets";
import type { LandChange } from "../features/country-details/land/land";
import { replaceInput } from "@/features/engine/engineStore";
import { localSaveName } from "@/features/campaign/types";
import type { FileVersion } from "@/features/campaign/types";
import { useEu4Store } from "./context";
import type { Eu4SaveInput } from "./useLoadEu4";

export const emptyEu4CountryFilter: CountryMatcher = {
  players: "none",
  ai: "none",
  include: [],
  exclude: [],
  includeSubjects: false,
};

export const initialEu4CountryFilter: CountryMatcher = {
  ...emptyEu4CountryFilter,
  players: "all",
  ai: "alive",
};

type Eu4StateProps = {
  save: {
    meta: EnhancedMeta;
    achievements: AchievementsScore;
    countries: EnhancedCountryInfo[];
    defaultSelectedCountry: string;
    saveInfo: { kind: "sync"; data: string } | { kind: "async"; saveId: string };
    /** The file or upload that the save was read from. */
    input: Eu4SaveInput;
    fileVersion: FileVersion | null;
    initialPoliticalMapColors: Uint8Array;
  };
  map: MapController;
};

export type Eu4State = Eu4StateProps & {
  /** Which save the save worker holds: each load and each update counts on from the last. */
  saveSerial: number;
  mapMode: MapPayload["kind"];
  /** The mode without a date that `showMapDay` replaced, which the save's date brings back. */
  modeBeforeDay: MapPayload["kind"] | null;
  /**
   * The country whose land over time is open. Its land has the map in place of
   * the map mode's colors, until a mode is picked. `movedDay` is whether it
   * moved the map's day, which closing it gives back.
   */
  mapLand: { land: MapLand | null; movedDay: boolean } | null;
  showSecondaryColor: boolean;
  paintSubjectInOverlordHue: boolean;
  countryFilter: CountryMatcher;
  renderTerrain: boolean;
  showProvinceBorders: boolean;
  showCountryBorders: boolean;
  showMapModeBorders: boolean;
  selectedTag: string;
  countryDrawerVisible: boolean;
  /**
   * The war whose report is open over the country drawer, from the side of the
   * tag that the country had in it. A campaign step closes it.
   */
  countryWar: { name: string; tag: string } | null;
  /** The world charts drawer. A campaign step keeps it. */
  charts: ChartDrawer;
  /** The campaign sheet: watching and every save of the campaign. A campaign step keeps it. */
  campaignSheet: CampaignSheet;
  /** The overview's lens and reference */
  health: HealthView;
  /**
   * The war whose report is open over the campaign sheet, with the tag that the
   * followed country held in it. A campaign step closes it.
   */
  campaignWar: { name: string; tag: string } | null;
  /**
   * The political timeline is read with the save; the others are read on
   * the first switch to their map mode. All three span the same dates.
   */
  timelines: { political: TimelineData } & Partial<Record<TimelineKind, TimelineData>>;
  /** Days after the timeline start the user asked for. */
  requestedDay: number;
  /** Days after the timeline start the map shows; trails `requestedDay`. */
  mapDayOffset: number;
  playback: TimelinePlayback;
  locked: boolean;
  timelapse: TimelapseProgress;
  showOneTimeLineItems: boolean;
  prefereredValueFormat: "absolute" | "percent";
  /** The user's corrections of development cost modifiers in this save */
  developmentCostAdjustments: {
    countries: ReadonlyMap<CountryTag, number>;
    provinces: ReadonlyMap<number, number>;
  };
  /** What the user typed that countries pay to expand infrastructure */
  expandInfrastructureCosts: ReadonlyMap<CountryTag, number>;
  actions: {
    setCountryDrawer: (open: boolean) => void;
    setCountryWar: (war: Eu4State["countryWar"]) => void;
    setCharts: (charts: Partial<ChartDrawer>) => void;
    /** Open a chart from a link, over the drawer that has the link. */
    openChart: (chart: Chart) => void;
    setCampaignSheet: (sheet: Partial<CampaignSheet>) => void;
    setHealth: (view: Partial<HealthView>) => void;
    setCampaignWar: (war: Eu4State["campaignWar"]) => void;
    panToTag: (tag: string, offset?: number) => Promise<void>;
    /** Move the map to a province, `offset` pixels clear of the left. */
    panToProvince: (provinces: number | readonly number[], offset?: number) => Promise<void>;
    nextMapMode: () => void;
    setMapMode: (mode: Eu4State["mapMode"]) => Promise<void>;
    /** Show a country's land. One that is open already, and lost the map to a mode, stays without. */
    openMapLand: (land: MapLand) => Promise<void>;
    /** Show the land on a day, also after a mode was picked. */
    showMapLandDay: (land: MapLand, day: number) => Promise<void>;
    closeMapLand: () => Promise<void>;
    setMapShowStripes: (enabled: boolean) => Promise<void>;
    setPaintSubjectInOverlordHue: (enabled: boolean) => Promise<void>;
    setShowProvinceBorders: (enabled: boolean) => void;
    setShowCountryBorders: (enabled: boolean) => void;
    setShowMapModeBorders: (enabled: boolean) => void;
    setTerrainOverlay: (enabled: boolean) => Promise<void> | undefined;
    setPrefersPercents: (enabled: boolean) => void;
    setShowOneTimeLineItems: (enabled: boolean) => void;
    setSelectedTag: (tag: string) => void;
    setSelectedDateDay: (days: number) => Promise<void>;
    /**
     * Show the map on a day, as a pressed date does: playback pauses, and a
     * mode without a date shows political until the save's date.
     */
    showMapDay: (day: number) => Promise<void>;
    returnToPresent: () => Promise<void>;
    pauseTimeline: () => void;
    stepTimeline: (unit: TimelineStepUnit, direction: 1 | -1) => void;
    toggleTimelinePlayback: () => void;
    recordTimelapse: (options: TimelapseOptions) => Promise<TimelapseFile | null>;
    stopTimelapse: () => void;
    adjustCountryDevelopmentCost: (tag: CountryTag, value: number | undefined) => void;
    adjustProvinceDevelopmentCost: (provinceId: number, value: number | undefined) => void;
    setExpandInfrastructureCost: (tag: CountryTag, value: number | undefined) => void;
    updateProvinceColors: (options?: { countryColors?: Uint8Array }) => Promise<void>;
    updateMap: (frame: MapTimelapseItem) => void;
    updateTagFilter: (matcher: Partial<CountryMatcher>) => Promise<void>;
    updateSave: (save: {
      meta: EnhancedMeta;
      achievements: AchievementsScore;
      countries: EnhancedCountryInfo[];
      fileVersion: FileVersion | null;
      input: Eu4SaveInput;
    }) => Promise<void>;
    zoomIn: () => void;
    zoomOut: () => void;
  };
};

/** A chart of the drawer. The province table can start on the provinces of one owner. */
type Chart = { kind: Exclude<VizModules, "provinces"> } | { kind: "provinces"; owner?: CountryTag };

export type ChartDrawer = {
  open: boolean;
  chart: Chart;
  expanded: boolean;
  /** How many times a link has opened a chart, each time over what was open. */
  linked: number;
};
export type MapLand = {
  /** The colors by color index on a day after the timeline's start, from those of the map mode. */
  paint: (days: number, colors: Uint8Array) => Uint8Array<ArrayBuffer>;
  /** The changes of a province up to a day. */
  changesOf: (province: number, days: number) => readonly LandChange[];
};
export type HealthView = {
  /** The facet that orders the rows, best-first or trouble-first */
  facet: FacetKey;
  dir: Direction;
  /** What the rows are measured against: the median, or the pinned nation */
  ref: "median" | "pin";
  /** The pinned nation of this save; none picked is the save's player */
  pin?: string;
};
export type CampaignSheet = {
  open: boolean;
  family: FamilyId;
  /** The figure last chosen in each family. */
  figures: Partial<Record<FamilyId, FigureId>>;
  /** The Mana family's types, use and pool. */
  mana: ManaView;
  expanded: boolean;
};

/** An input that names the save on screen, so the page input that changes to it is not a load. */
let shownInput: Eu4SaveInput | null = null;

/**
 * Counts the saves given to the save worker. It outlives each store, as the
 * query cache does, so a key of one save never names another.
 */
let saveCount = 0;

/** Whether `input` is the save on screen. Any other input is a load, which ends the mark. */
export function isShownInput(input: Eu4SaveInput): boolean {
  if (input === shownInput) return true;
  shownInput = null;
  return false;
}

export type Eu4Store = StoreApi<Eu4State>;
type Eu4StoreInit = Eu4StateProps & {
  store: Eu4Store | null;
  settings: PersistedMapSettings;
  /** View state restored during campaign navigation. */
  carry?: Eu4Carry | null;
};

export const createEu4Store = async ({
  store: prevStore,
  save,
  map,
  settings,
  carry,
}: Eu4StoreInit) => {
  const carriedTag =
    carry && save.countries.some((x) => x.tag === carry.selectedTag) ? carry.selectedTag : null;
  const worker = getEu4Worker();
  const politicalTimeline = await worker.eu4GetTimeline("political");
  let playbackFrame: number | null = null;
  let rewindTimer: ReturnType<typeof setTimeout> | null = null;
  let timelapseStopped = false;
  /** What a recording keeps of the view it began with, and whether the map then goes to the present. */
  let film: { land: MapLand | null; day: number; toPresent: boolean } | null = null;
  const defaults = {
    mapMode: "political",
    paintSubjectInOverlordHue: false,
    showSecondaryColor: true,
    showOneTimeLineItems: true,
    prefereredValueFormat: "absolute",
    countryFilter: initialEu4CountryFilter,
    showProvinceBorders: true,
    showCountryBorders: true,
    showMapModeBorders: false,
    countryDrawerVisible: false,
    charts: {
      open: false,
      chart: { kind: "overview" },
      expanded: false,
      linked: 0,
    } as ChartDrawer,
    campaignSheet: {
      open: false,
      family: "development",
      figures: {},
      mana: DEFAULT_MANA_VIEW,
      expanded: false,
    } as CampaignSheet,
    health: { facet: "greatPower", dir: "best", ref: "median" } as HealthView,
  } as const;

  /** Move the map to a point, `offset` pixels clear of the left, `zoom` times a province's view. */
  const panTo = (pos: readonly [number, number], offset?: number, zoom = 1) => {
    map.setScaleOfMax(0.5 * zoom);
    map.moveCameraTo({ x: pos[0], y: pos[1], offsetX: offset });
    map.redrawViewport();
  };

  const syncMapSettings = (state: Eu4State, options?: { draw?: boolean }) => {
    const gpu = webgl2Capabilities();
    state.map.update(
      {
        renderTerrain: state.renderTerrain && gpu !== null && !gpu.performanceCaveat,
        showProvinceBorders: state.showProvinceBorders,
        showCountryBorders: selectShowCountryBorders(state),
        showMapModeBorders: state.showMapModeBorders,
      },
      options,
    );

    persistMapSettings({
      renderTerrain: state.renderTerrain,
      showProvinceBorders: state.showProvinceBorders,
      showCountryBorders: state.showCountryBorders,
      showMapModeBorders: state.showMapModeBorders,
    });
  };

  const switchMapMode = async (mode: Eu4State["mapMode"]) => {
    const { getState: get, setState: set } = store;
    if (get().locked) return;
    if (dateEnabledMapMode(mode)) await ensureTimeline(timelineKindForMode(mode));
    const countryColors =
      !dateEnabledMapMode(mode) && dateEnabledMapMode(get().mapMode)
        ? new Uint8Array(get().save.initialPoliticalMapColors)
        : undefined;
    // A mode without a date hides the timeline, so it can't play unseen
    if (!dateEnabledMapMode(mode)) get().actions.pauseTimeline();
    set({ mapMode: mode, modeBeforeDay: null });
    emitEvent({ kind: "Map mode switch", mode });
    syncMapSettings(get());
    await get().actions.updateProvinceColors({ countryColors });
    get().map.redrawMap();
  };

  const paintMap = (
    days: number,
    primary: Uint8Array,
    secondary: Uint8Array,
    country: Uint8Array | undefined,
  ) => {
    const { map, mapLand, showSecondaryColor } = store.getState();
    const land = (film ?? mapLand)?.land?.paint(days, primary);
    const stripes = showSecondaryColor ? secondary : primary;
    map.updateProvinceColors(land ?? primary, land ?? stripes, { country });
  };

  /**
   * One worker round trip at a time. A drag fires a request per pointer
   * event; while one is out, only the newest waits, and the rest are
   * dropped, so the map lands on the pointer instead of chasing it.
   */
  let advancing: Promise<void> | null = null;
  let pendingDay: number | null = null;
  const advanceMap = (day: number): Promise<void> => {
    // A recording steps the same cursor; a nudge now would land in the film.
    if (store.getState().locked) return Promise.resolve();
    pendingDay = day;
    if (advancing !== null) return advancing;
    advancing = (async () => {
      try {
        while (pendingDay !== null) {
          const next = pendingDay;
          pendingDay = null;
          const kind = timelineKindForMode(store.getState().mapMode);
          const item = await worker.eu4TimelineAdvance(kind, next);
          // A switch of mode meanwhile makes the frame stale, and the new
          // mode has asked for its own colors
          const mode = store.getState().mapMode;
          if (!dateEnabledMapMode(mode) || timelineKindForMode(mode) !== kind) continue;
          store.getState().actions.updateMap(item);
          store.getState().map.redrawMap();
        }
      } finally {
        advancing = null;
      }
    })();
    return advancing;
  };

  /** Show a change of the map's colors. A film's next frame shows it by itself. */
  const repaintMap = async () => {
    if (store.getState().locked) return;
    await store.getState().actions.updateProvinceColors();
    store.getState().map.redrawMap();
  };

  const ensureTimeline = async (kind: TimelineKind) => {
    if (store.getState().timelines[kind] !== undefined) return;
    const timeline = await worker.eu4GetTimeline(kind);
    store.setState({ timelines: { ...store.getState().timelines, [kind]: timeline } });
  };

  // The map is the new store's from here, so the last one has no land to close
  prevStore?.setState({ mapLand: null });
  const store = createStore<Eu4State>()((set, get) => ({
    ...defaults,
    ...prevStore?.getState(),
    save,
    saveSerial: ++saveCount,
    map,
    // The lens and reference last the session; a pin is one save's, or one campaign's
    health: carry?.health ?? {
      ...(prevStore?.getState().health ?? defaults.health),
      pin: undefined,
    },
    ...settings,
    selectedTag: carriedTag ?? save.defaultSelectedCountry,
    modeBeforeDay: null,
    mapLand: null,
    countryWar: null,
    campaignWar: null,
    ...(carry && {
      mapMode: carry.mapMode,
      countryDrawerVisible: carry.countryDrawerVisible && carriedTag !== null,
      countryFilter: carry.countryFilter,
      charts: carry.charts,
      campaignSheet: carry.campaignSheet,
    }),
    timelines: { political: politicalTimeline },
    requestedDay: save.meta.total_days,
    mapDayOffset: save.meta.total_days,
    playback: "paused",
    locked: false,
    timelapse: { status: "idle", frame: 0, frames: 0 },
    developmentCostAdjustments: { countries: new Map(), provinces: new Map() },
    expandInfrastructureCosts: new Map(),
    actions: {
      setCountryDrawer: (open: boolean) =>
        set(
          open ? { countryDrawerVisible: true } : { countryDrawerVisible: false, countryWar: null },
        ),
      setCountryWar: (war) => set({ countryWar: war }),
      setCharts: (charts) => set({ charts: { ...get().charts, ...charts } }),
      openChart: (chart) =>
        get().actions.setCharts({ open: true, chart, linked: get().charts.linked + 1 }),
      setHealth: (view) => set({ health: { ...get().health, ...view } }),
      setCampaignSheet: (sheet) => {
        if (sheet.open && !get().campaignSheet.open) emitEvent({ kind: "Campaign sheet opened" });
        set({
          campaignSheet: { ...get().campaignSheet, ...sheet },
          ...(sheet.open === false && { campaignWar: null }),
        });
      },
      setCampaignWar: (war) => set({ campaignWar: war }),
      panToTag: async (tag, offset?: number) => {
        panTo(await getEu4Worker().eu4MapPositionOf(tag), offset);
      },
      panToProvince: async (provinces, offset) => {
        const worker = getEu4Worker();
        const ids = typeof provinces === "number" ? [provinces] : provinces;
        const found = await Promise.all(ids.map((id) => worker.eu4MapPositionOfProvince(id)));
        const positions = found.filter((x) => x !== null);
        if (positions.length === 0) return;
        if (positions.length === 1) return panTo(positions[0], offset);
        const xs = positions.map((x) => x[0]);
        const ys = positions.map((x) => x[1]);
        const [left, right] = [Math.min(...xs), Math.max(...xs)];
        const [top, bottom] = [Math.min(...ys), Math.max(...ys)];

        // Zoom out from a single province's view until the provinces, and a
        // margin, fit in the part of the map clear of the sheet.
        map.setScaleOfMax(0.5);
        const { world, viewport } = await map.getViewport();
        const canvasWidth = map.canvas.getBoundingClientRect().width;
        // A sheet as wide as the map leaves nothing clear; fit as if a fifth were.
        const clear =
          canvasWidth > 0 ? Math.max(0.2, (canvasWidth - (offset ?? 0)) / canvasWidth) : 1;
        const fit = Math.min(
          1,
          (clear * viewport.width) / ((right - left) * 1.2),
          viewport.height / ((bottom - top) * 1.2),
        );
        const zoom = Math.max(fit, viewport.width / world.width, viewport.height / world.height);
        panTo([(left + right) / 2, (top + bottom) / 2], offset, zoom || 1);
      },
      nextMapMode: () => {
        const index = mapModes.indexOf(get().mapMode);
        get().actions.setMapMode(mapModes[index + 1] ?? mapModes[0]);
      },
      setMapMode: async (mode: Eu4State["mapMode"]) => {
        if (get().locked) return;
        const { mapLand } = get();
        set({ mapLand: mapLand && { ...mapLand, land: null, movedDay: false } });
        await switchMapMode(mode);
      },
      openMapLand: async (land) => {
        const open = get().mapLand;
        if (open?.land === null) return;
        set({ mapLand: { land, movedDay: open?.movedDay ?? false } });
        await repaintMap();
      },
      showMapLandDay: async (land, day) => {
        if (get().locked) return;
        set({ mapLand: { land, movedDay: true } });
        await get().actions.showMapDay(day);
      },
      closeMapLand: async () => {
        const open = get().mapLand;
        set({ mapLand: null });
        if (open?.movedDay) await get().actions.returnToPresent();
        else if (open?.land) await repaintMap();
      },
      setMapShowStripes: async (show: boolean) => {
        set({ showSecondaryColor: show });
        await get().actions.updateProvinceColors();
        get().map.redrawMap();
      },
      setPaintSubjectInOverlordHue: async (enabled: boolean) => {
        set({ paintSubjectInOverlordHue: enabled });
        await get().actions.updateProvinceColors();
        get().map.redrawMap();
      },
      setShowProvinceBorders: (enabled: boolean) => {
        set({ showProvinceBorders: enabled });
        syncMapSettings(get(), { draw: true });
      },
      setShowCountryBorders: (enabled: boolean) => {
        if (get().mapMode == "political") {
          set({ showMapModeBorders: enabled });
        }

        set({ showCountryBorders: enabled });
        syncMapSettings(get(), { draw: true });
      },
      setShowMapModeBorders: (enabled: boolean) => {
        set({ showMapModeBorders: enabled });
        syncMapSettings(get(), { draw: true });
      },

      setTerrainOverlay: async (enabled: boolean) => {
        set({ renderTerrain: enabled });
        syncMapSettings(get(), { draw: true });
      },
      setSelectedDateDay: async (days: number) => {
        if (get().locked) return;
        const clamped = Math.max(0, Math.min(days, selectTotalDays(get())));
        set({
          requestedDay: clamped,
          playback: get().playback === "ended" ? "paused" : get().playback,
        });
        await advanceMap(clamped);
      },
      showMapDay: async (day) => {
        if (get().locked) return;
        get().actions.pauseTimeline();
        const present = selectTotalDays(get());
        const requestedDay = Math.max(0, Math.min(day, present));
        const mode = get().modeBeforeDay ?? get().mapMode;
        if (requestedDay === present && !dateEnabledMapMode(mode)) {
          set({ requestedDay });
          await switchMapMode(mode);
          return;
        }
        // Religion and battles keep their own dates. Political, whose timeline
        // is always read, comes in with the day, so the old date never shows.
        if (dateEnabledMapMode(get().mapMode)) {
          set({ requestedDay, playback: "paused" });
        } else {
          set({
            mapMode: "political",
            modeBeforeDay: get().mapMode,
            requestedDay,
            playback: "paused",
          });
          emitEvent({ kind: "Map mode switch", mode: "political" });
          syncMapSettings(get());
        }
        await advanceMap(requestedDay);
      },
      returnToPresent: async () => {
        // What moved the day can close while a film has the map
        if (film) film.toPresent = true;
        const { mapLand } = get();
        if (mapLand?.movedDay) set({ mapLand: { ...mapLand, movedDay: false } });
        await get().actions.showMapDay(selectTotalDays(get()));
      },
      pauseTimeline: () => {
        if (playbackFrame !== null) cancelAnimationFrame(playbackFrame);
        if (rewindTimer !== null) clearTimeout(rewindTimer);
        playbackFrame = null;
        rewindTimer = null;
        if (get().playback === "playing" || get().playback === "rewinding") {
          set({ playback: "paused" });
        }
      },
      stepTimeline: (unit, direction) => {
        if (get().locked) return;
        get().actions.pauseTimeline();
        const start = selectTimeline(get()).start;
        const from = addDays(start, get().requestedDay);
        const date =
          unit === "day"
            ? addDays(from, direction)
            : unit === "month"
              ? addMonths(from, direction)
              : addYears(from, direction);
        void get().actions.setSelectedDateDay(daysBetween(start, date));
      },
      toggleTimelinePlayback: () => {
        if (get().locked) return;
        if (get().playback === "playing" || get().playback === "rewinding") {
          get().actions.pauseTimeline();
          return;
        }
        const startLoop = () => {
          set({ playback: "playing" });
          let last = performance.now();
          let carry = 0;
          const tick = (now: number) => {
            carry += ((now - last) / 1000) * 365;
            last = now;
            const days = Math.floor(carry);
            if (days > 0) {
              carry -= days;
              const totalDays = selectTotalDays(get());
              const next = Math.min(get().requestedDay + days, totalDays);
              void get().actions.setSelectedDateDay(next);
              if (next >= totalDays) {
                playbackFrame = null;
                set({ playback: "ended" });
                return;
              }
            }
            playbackFrame = requestAnimationFrame(tick);
          };
          playbackFrame = requestAnimationFrame(tick);
        };
        if (get().requestedDay >= selectTotalDays(get())) {
          set({ playback: "rewinding" });
          void get().actions.setSelectedDateDay(0);
          rewindTimer = setTimeout(startLoop, 450);
        } else {
          startLoop();
        }
      },
      stopTimelapse: () => {
        timelapseStopped = true;
      },
      recordTimelapse: async (options) => {
        if (get().timelapse.status !== "idle")
          throw new Error("A timelapse recording is already running");
        get().actions.pauseTimeline();
        timelapseStopped = false;
        film = { land: get().mapLand?.land ?? null, day: get().requestedDay, toPresent: false };
        const timeline = selectTimeline(get());
        const kind = timelineKindForMode(get().mapMode);
        const totalDays = daysBetween(timeline.start, timeline.end);
        const plan = timelapsePlan({ totalDays, options });
        set({ locked: true, timelapse: { status: "recording", frame: 0, frames: plan.frames } });
        // A scrub still in flight would step the cursor under the recording.
        await advancing;
        const frameMs = 1000 / TIMELAPSE_FPS;
        const timing = { date: 0, render: 0, encode: 0, hop: 0, pace: 0, finish: 0 };
        try {
          // Framing is read by the worker before the first date is set, so
          // the current view is the one the player pressed record on. The
          // plate's colors and fonts are read here, where the document is.
          await map.beginRecording({
            framing: options.framing,
            output: { width: plan.quality.width, height: plan.quality.height },
            colors: readDatePlateColors(),
            fonts: readDatePlateFonts(),
          });
          let due = performance.now();
          for (let frame = 0; frame < plan.frames; frame += 1) {
            if (timelapseStopped) return null;
            due += frameMs;
            const day =
              frame === plan.frames - 1 ? totalDays : Math.round(frame * plan.daysPerFrame);
            let lap = performance.now();
            const item = await worker.eu4TimelineAdvance(kind, day);
            timing.date += performance.now() - lap;
            get().actions.updateMap(item);
            // The export plays the film once on screen while it writes it.
            get().map.redrawMap();
            const date = addDays(timeline.start, day);
            lap = performance.now();
            const frameTiming = await map.recordFrame(date);
            timing.render += frameTiming.renderMs;
            timing.encode += frameTiming.encodeMs;
            timing.hop += performance.now() - lap - frameTiming.renderMs - frameTiming.encodeMs;
            set({
              requestedDay: day,
              timelapse: { status: "recording", frame: frame + 1, frames: plan.frames },
            });
            const now = performance.now();
            if (document.visibilityState !== "visible" || now >= due) due = now;
            else {
              const paceStart = performance.now();
              await new Promise((resolve) => setTimeout(resolve, due - now));
              timing.pace += performance.now() - paceStart;
            }
          }
          set({ timelapse: { status: "encoding", frame: plan.frames, frames: plan.frames } });
          const finishStart = performance.now();
          const file = await map.finishRecording();
          timing.finish = performance.now() - finishStart;
          log(`timelapse file: ${file.blob.size} bytes, planned ${plan.bytes}`);
          return file;
        } finally {
          const frames = Math.max(get().timelapse.frame, 1);
          log(
            `timelapse timing: date ${(timing.date / frames).toFixed(1)} ms · render ${(timing.render / frames).toFixed(1)} · encode ${(timing.encode / frames).toFixed(1)} · hop ${(timing.hop / frames).toFixed(1)} · pace ${timing.pace.toFixed(0)} · finish ${timing.finish.toFixed(0)}`,
          );
          await map.endRecording();
          const { day, toPresent } = check(film);
          film = null;
          set({ locked: false, timelapse: { status: "idle", frame: 0, frames: 0 } });
          if (toPresent) await get().actions.returnToPresent();
          else await get().actions.setSelectedDateDay(day);
        }
      },

      // A country picked from the war report, its own included, shows in the drawer
      setSelectedTag: (tag: string) =>
        set({ selectedTag: tag, countryDrawerVisible: true, countryWar: null }),
      setPrefersPercents: (checked: boolean) =>
        set({ prefereredValueFormat: checked ? "percent" : "absolute" }),
      setShowOneTimeLineItems: (checked: boolean) => set({ showOneTimeLineItems: checked }),
      adjustCountryDevelopmentCost: (tag, value) => {
        const { countries, provinces } = get().developmentCostAdjustments;
        set({
          developmentCostAdjustments: {
            countries: withEntry(countries, tag, value),
            provinces,
          },
        });
      },
      adjustProvinceDevelopmentCost: (provinceId, value) => {
        const { countries, provinces } = get().developmentCostAdjustments;
        set({
          developmentCostAdjustments: {
            countries,
            provinces: withEntry(provinces, provinceId, value),
          },
        });
      },
      setExpandInfrastructureCost: (tag, value) =>
        set({ expandInfrastructureCosts: withEntry(get().expandInfrastructureCosts, tag, value) }),
      updateTagFilter: async (matcher: Partial<CountryMatcher>) => {
        const newFilter = { ...get().countryFilter, ...matcher };
        set({ countryFilter: newFilter });
        await get().actions.updateProvinceColors();
        get().map.redrawMap();
      },
      updateProvinceColors: async (options?: { countryColors?: Uint8Array }) => {
        // A mode with a date shows the day asked for, which the map may not have reached
        const total = selectTotalDays(get());
        const { requestedDay, mapDayOffset } = get();
        if (
          dateEnabledMapMode(get().mapMode) &&
          (requestedDay !== total || mapDayOffset !== total)
        ) {
          await advanceMap(requestedDay);
          return;
        }
        const payload = selectMapPayload(get());
        const colors = await getEu4Worker().eu4MapColors(payload);
        const country = options?.countryColors ?? colors.country;
        paintMap(selectDate(get()).days, colors.primary, colors.secondary, country);
      },
      updateMap: (frame: MapTimelapseItem) => {
        set({ mapDayOffset: frame.days });
        paintMap(frame.days, frame.primary, frame.secondary, frame.country);
      },
      async updateSave({ meta, achievements, countries, fileVersion, input }) {
        const previous = get().save.input;
        // Reload only the timelines already read; the rest load on demand.
        const kinds = Object.keys(get().timelines) as TimelineKind[];
        const loaded = await Promise.all(
          kinds.map(async (kind) => [kind, await worker.eu4GetTimeline(kind)] as const),
        );
        const political = loaded.find(([kind]) => kind === "political")?.[1] ?? politicalTimeline;
        // A player who looks back keeps their date; a live view moves to the new end.
        const live = get().requestedDay >= selectTotalDays(get());
        set({
          save: {
            ...get().save,
            input,
            saveInfo:
              input.kind === "server"
                ? get().save.saveInfo
                : { kind: "sync", data: localSaveName(input) },
            fileVersion,
            meta,
            achievements,
            countries,
          },
          saveSerial: ++saveCount,
          timelines: { ...Object.fromEntries(loaded), political },
          // An earlier write, such as after a reload, ends before the kept date.
          requestedDay: live ? meta.total_days : Math.min(get().requestedDay, meta.total_days),
          mapDayOffset: live ? meta.total_days : Math.min(get().mapDayOffset, meta.total_days),
        });

        await get().actions.updateProvinceColors();
        get().map.redrawMap();
        // A newer save of the campaign in another file is on screen now, so its input is not a load.
        if (input !== previous && replaceInput(previous, { kind: "eu4", data: input })) {
          shownInput = input;
        }
      },
      zoomIn: () => {
        get().map.zoomIn();
        get().map.redrawViewport();
      },
      zoomOut: () => {
        get().map.zoomOut();
        get().map.redrawViewport();
      },
    },
  }));

  // Load the timeline for a restored map mode before it is shown.
  const mode = store.getState().mapMode;
  if (dateEnabledMapMode(mode)) await ensureTimeline(timelineKindForMode(mode));

  const state = store.getState();
  syncMapSettings(state);
  await state.actions.updateProvinceColors();
  return store;
};

/** Set an entry, where undefined is no entry */
function withEntry<K>(map: ReadonlyMap<K, number>, key: K, value: number | undefined) {
  const result = new Map(map);
  if (value === undefined) {
    result.delete(key);
  } else {
    result.set(key, value);
  }
  return result;
}

export const selectMapPayload = (state: Eu4State): MapPayload => ({
  kind: state.mapMode,
  tagFilter: state.countryFilter,
  date: selectDate(state).enabledDays,
  paintSubjectInOverlordHue: state.paintSubjectInOverlordHue,
});

export const useEu4Map = () => useEu4Store((x) => x.map);
export const useMapLand = () => useEu4Store((x) => x.mapLand?.land ?? null);
export const useEu4MapMode = () => useEu4Store((x) => x.mapMode);
export const useTerrainOverlay = () => useEu4Store((x) => x.renderTerrain);
export const useMapShowStripes = () => useEu4Store((x) => x.showSecondaryColor);
export const useShowProvinceBorders = () => useEu4Store((x) => x.showProvinceBorders);
export const useShowCountryBorders = () => useEu4Store(selectShowCountryBorders);
export const selectShowCountryBorders = (x: Eu4State) =>
  x.mapMode == "political" ? x.showMapModeBorders : x.showCountryBorders;
export const useShowMapModeBorders = () => useEu4Store((x) => x.showMapModeBorders);
export const usePaintSubjectInOverlordHue = () => useEu4Store((x) => x.paintSubjectInOverlordHue);
export const useEu4Meta = () => useEu4Store((x) => x.save.meta);
export const useEu4FileVersion = () => useEu4Store((x) => x.save.fileVersion);
/** Which save the save worker holds, as a key for what is asked of it. */
export const useEu4SaveKey = () => useEu4Store((x) => x.saveSerial);
export const useEu4SaveInput = () => useEu4Store((x) => x.save.input);
export const useAchievements = () => useEu4Store((x) => x.save.achievements);
export const useSelectedTag = () => useEu4Store((x) => x.selectedTag);
export const useTagFilter = () => useEu4Store((x) => x.countryFilter);
export const useValueFormatPreference = () => useEu4Store((x) => x.prefereredValueFormat);
export const useShowOnetimeLineItems = () => useEu4Store((x) => x.showOneTimeLineItems);
export const useCountryDrawerVisible = () => useEu4Store((x) => x.countryDrawerVisible);
export const useCountryWar = () => useEu4Store((x) => x.countryWar);
export const useDevelopmentCostAdjustments = () => useEu4Store((x) => x.developmentCostAdjustments);
export const useExpandInfrastructureCosts = () => useEu4Store((x) => x.expandInfrastructureCosts);
export const useChartDrawer = () => useEu4Store((x) => x.charts);
export const useCampaignSheet = () => useEu4Store((x) => x.campaignSheet);
export const useHealthView = () => useEu4Store((x) => x.health);
export const useCampaignWar = () => useEu4Store((x) => x.campaignWar);
/** The figure that the campaign chart shows. */
export const useCampaignFigure = () =>
  useEu4Store((x) => figureOf(x.campaignSheet.family, x.campaignSheet.figures));
export const useEu4Timeline = () => useEu4Store(selectTimeline);
/** The timeline's day of a date such as `1588-07-26` */
export const useMapDay = () => {
  const { start } = useEu4Timeline();
  return useCallback((date: string) => daysBetween(start, check(parseDate(date))), [start]);
};
export const useEu4TimelineRequestedDay = () => useEu4Store((x) => x.requestedDay);
export const useEu4TimelineMapDay = () => useEu4Store((x) => x.mapDayOffset);
export const useEu4TimelinePlayback = () => useEu4Store((x) => x.playback);
export const useEu4TimelineLocked = () => useEu4Store((x) => x.locked);
export const useEu4Timelapse = () => useEu4Store((x) => x.timelapse);

export function useEu4ModList() {
  const meta = useEu4Meta();

  return meta.mod_enabled.length > 0
    ? meta.mod_enabled
    : meta.mods_enabled_names.map((x) => x.name);
}

export const useIsServerSaveFile = () => {
  const info = useEu4Store((x) => x.save.saveInfo);
  return info.kind === "async";
};

export const useServerSaveFile = () => {
  const info = useEu4Store((x) => x.save.saveInfo);
  const id = info.kind === "async" ? info.saveId : "";
  const saveQuery = pdxApi.save.useGet(id, { enabled: !!id });
  return saveQuery.data;
};

export const useSaveFilename = () => {
  const info = useEu4Store((x) => x.save.saveInfo);
  const serverFile = useServerSaveFile();
  if (info.kind === "sync") {
    return info.data;
  } else {
    return serverFile?.filename ?? "savegame.eu4";
  }
};

export const useSaveFilenameWith = (suffix: string) => {
  const filename = useSaveFilename();
  const nameInd = filename.lastIndexOf(".");
  const outputName = nameInd == -1 ? `${filename}` : `${filename.substring(0, nameInd)}`;

  return `${outputName}${suffix}`;
};

export const useCountryNameLookup = () => {
  const countries = useEu4Countries();
  return useMemo(() => new Map(countries.map((x) => [x.normalizedName, x])), [countries]);
};

export const useEu4Countries = () => useEu4Store((x) => x.save.countries);
const useCountryFiltering = (cb: (arg: EnhancedCountryInfo) => boolean) => {
  const countries = useEu4Countries();
  return useMemo(() => countries.filter(cb), [countries, cb]);
};

const isHumanFilter = (x: EnhancedCountryInfo) => x.is_human;
export const useHumanCountries = () => useCountryFiltering(isHumanFilter);
const isAliveAiFilter = (x: EnhancedCountryInfo) => !x.is_human && x.existed;
export const useExistedAiCountries = () => useCountryFiltering(isAliveAiFilter);

export const dateEnabledMapMode = (mode: MapPayload["kind"]) => {
  return mode === "political" || mode === "religion" || mode === "battles";
};

const timelineKindForMode = (mode: MapPayload["kind"]): TimelineKind =>
  mode === "religion" || mode === "battles" ? mode : "political";

/**
 * The timeline of the current map mode. A mode's timeline is read before
 * the mode is entered, so the political one only stands in for modes
 * without a date, where no timeline is shown.
 */
export const selectTimeline = (state: Pick<Eu4State, "mapMode" | "timelines">): TimelineData =>
  state.timelines[timelineKindForMode(state.mapMode)] ?? state.timelines.political;

export const selectTotalDays = (state: Pick<Eu4State, "mapMode" | "timelines">) => {
  const timeline = selectTimeline(state);
  return daysBetween(timeline.start, timeline.end);
};

type DateSelection = Pick<Eu4State, "mapMode" | "timelines" | "mapDayOffset"> & {
  save: Pick<Eu4State["save"], "meta">;
};

/** The date the map shows, as the rest of the analysis reads it. */
export const selectDate = (state: DateSelection) => {
  const meta = state.save.meta;
  if (!dateEnabledMapMode(state.mapMode)) {
    return {
      kind: "disabled",
      days: meta.total_days,
      text: meta.date,
      enabledDays: undefined,
    } as const;
  }

  const days = state.mapDayOffset;
  const isCustom = days !== meta.total_days;
  return {
    kind: isCustom ? "custom" : "latest",
    days,
    text: isCustom ? formatIsoDate(addDays(selectTimeline(state).start, days)) : meta.date,
    enabledDays: isCustom ? days : undefined,
  } as const;
};

export const useSelectedDate = () => {
  const mapMode = useEu4MapMode();
  const meta = useEu4Meta();
  const timelines = useEu4Store((x) => x.timelines);
  const mapDayOffset = useEu4TimelineMapDay();
  return useMemo(
    () => selectDate({ mapMode, save: { meta }, timelines, mapDayOffset }),
    [mapMode, meta, timelines, mapDayOffset],
  );
};

type PersistedMapSettings = {
  renderTerrain: boolean;
  showProvinceBorders: boolean;
  showCountryBorders: boolean;
  showMapModeBorders: boolean;
};

function persistMapSettings(settings: PersistedMapSettings) {
  localStorage.setItem("map-settings", JSON.stringify(settings));
}

export function loadSettings(): PersistedMapSettings {
  const deprecatedSettings = {
    renderTerrain: !!JSON.parse(localStorage.getItem("map-show-terrain") ?? "false"),
  };

  const mapSettings = JSON.parse(localStorage.getItem("map-settings") ?? "{}");
  return {
    ...deprecatedSettings,
    ...mapSettings,
  };
}
