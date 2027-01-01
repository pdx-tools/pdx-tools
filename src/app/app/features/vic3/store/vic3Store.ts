import { createContext, useContext } from "react";
import { createStore, useStore } from "zustand";
import type { StoreApi } from "zustand";
import { currentColorScheme } from "@/components/atlas/colorScheme";
import type { ColorScheme } from "@/components/atlas/colorScheme";
import type { PlateCover } from "@/components/atlas/plateLayout";
import { setActions } from "@/components/panel/set";
import type { LocalSaveRef, PlaythroughId } from "@/features/campaign/types";
import type { CanvasPoint, CursorHint } from "@/features/map/map-module";
import { isAbortError } from "@/lib/abortController";
import { captureException } from "@/lib/captureException";
import { dequal } from "@/lib/dequal";
import { check } from "@/lib/isPresent";
import type { MapViewport } from "@pdx.tools/timelapse";
import type { LoadedSave } from "../game-adapter";
import { isDated } from "../measures";
import type { Figures } from "../figures";
import type { Vic3Hover, Vic3MapMode, Vic3MapSubject, Vic3ParsedSave } from "../types";
import { dayOf, pickIn, subjectAt, subjectOf } from "./view";
import type { Shown, View } from "./view";

/** Land without a figure, or without a player, in a color that no scale has */
export const NEUTRAL: Record<ColorScheme, string> = { light: "#c6c3bd", dark: "#2b323a" };

/** A playback goes on by a quarter of a year. The save has a new figure about every six weeks. */
const PLAY_STEP_DAYS = 91.25;
const PLAY_STEP_MS = 80;

/** A view that the worker painted, with what it answered */
export interface PaintedView {
  view: View;
  shown: Shown;
  /** The figures of the save's own date, which the order of the countries on a chart goes by */
  saveFigures: Figures;
}

interface Vic3State extends PaintedView {
  engine: Engine;
  loaded: LoadedSave;
  playthroughId: PlaythroughId | null;
  input: LocalSaveRef;
  saveInput: Vic3ParsedSave;
  isPlaying: boolean;
  /** Under the pointer, on the map */
  hover: Vic3Hover | null;
  /** Counted, so that the panel starts anew with each pick */
  picks: number;
  /** Where the press was that made the last pick; null for a pick elsewhere */
  press: CanvasPoint | null;
  insetOpen: boolean;
  /** The picks that the inset has shown, counted: a phone's sheet comes to half for each. */
  insetPicks: number;
  plateCover: PlateCover;
  namesVisible: boolean;
  bordersVisible: boolean;
  cursorHint: CursorHint;
  viewport: MapViewport["viewport"] | null;
  /** The camera is where the save before this one had it. */
  hasCamera: boolean;
}

export type Vic3Store = StoreApi<Vic3State>;

export const paintArgs = (view: View, loaded: LoadedSave, lit: Vic3MapSubject | null = null) => ({
  mode: view.mode,
  day: dayOf(view, loaded.save),
  neutral: parseInt(NEUTRAL[currentColorScheme()].slice(1), 16),
  picked: view.pick ? subjectOf(view.pick) : undefined,
  lit: lit ?? undefined,
});

/** Paint the view that a save opens with, while the map still shows the save before it. */
export async function paintFirst(loaded: LoadedSave, view: View): Promise<PaintedView> {
  const args = paintArgs(view, loaded);
  const atEnd = await loaded.queries.setView({ ...args, day: loaded.save.day }, true);
  const isAtEnd = args.day === loaded.save.day;
  const { figures, ...land } = isAtEnd ? atEnd : await loaded.queries.setView(args, true);
  return {
    view,
    shown: { ...land, day: args.day, figures: check(figures) },
    saveFigures: check(atEnd.figures),
  };
}

export function createVic3Store({
  loaded,
  playthroughId,
  painted,
  ...opened
}: {
  loaded: LoadedSave;
  playthroughId: PlaythroughId | null;
  painted: PaintedView;
} & Pick<
  Vic3State,
  "input" | "saveInput" | "insetOpen" | "namesVisible" | "bordersVisible" | "hasCamera"
>): Vic3Store {
  const store: Vic3Store = createStore<Vic3State>()(() => ({
    ...opened,
    ...painted,
    engine: new Engine(loaded, () => store),
    loaded,
    playthroughId,
    isPlaying: false,
    hover: null,
    picks: 0,
    press: null,
    insetPicks: 0,
    plateCover: { top: 0, sheet: 0 },
    cursorHint: "default",
    viewport: null,
  }));
  store.getState().engine.listen();
  return store;
}

/** The only ways to change what the page of a save shows */
export class Engine {
  private lit: Vic3MapSubject | null = null;
  private isPainting = false;
  private isStale = false;
  private film: ReturnType<typeof setInterval> | null = null;

  constructor(
    private loaded: LoadedSave,
    private store: () => Vic3Store,
  ) {}

  private get = () => this.store().getState();
  private set: Vic3Store["setState"] = (next) => this.store().setState(next);

  /** Hear the map. */
  listen() {
    const { loaded, set } = this;
    loaded.map?.onCursorHintUpdate((cursorHint) => set({ cursorHint }));
    loaded.map?.onViewportChange(({ viewport }) => set({ viewport }));
    void loaded.map?.startHoverTracking();
    loaded.onPointer((event) => {
      if (event.kind === "press") {
        this.pick(subjectAt(event.on, this.get().view.pick), event.at);
        this.hover(event.on);
      } else this.hover(event.on);
    });
  }

  private hover(on: Vic3Hover | null) {
    this.set({ hover: on });
    setActions.light(on && subjectAt(on, this.get().view.pick));
  }

  destroy() {
    this.pause();
    this.hover(null);
    this.loaded.release();
  }

  change(next: Partial<View>) {
    const { view } = this.get();
    const changed = { ...view, ...next };
    if (dequal(changed, view)) return;
    this.set({ view: changed });
    // A tab changes only the panel.
    if (!dequal(paintArgs(changed, this.loaded), paintArgs(view, this.loaded))) this.paint();
  }

  /** Light the land of a row, or none. */
  light(lit: Vic3MapSubject | null) {
    this.lit = lit;
    this.paint();
  }

  /** Paint the present view. While one is on its way, only the last one asked for follows it. */
  paint = () => {
    this.isStale = true;
    if (!this.isPainting) void this.paintAll();
  };

  private async paintAll() {
    this.isPainting = true;
    try {
      while (this.isStale) {
        this.isStale = false;
        const { view, shown } = this.get();
        const args = paintArgs(view, this.loaded, this.lit);
        const isNewDay = args.day !== shown.day;
        const { figures, ...land } = await this.loaded.queries.setView(args, isNewDay);
        const next = { ...land, day: args.day, figures: figures ?? shown.figures };
        // A light under the pointer changes the map, and nothing on the page.
        if (!isNewDay && dequal(land, { hasNeutral: shown.hasNeutral, hasBand: shown.hasBand }))
          continue;
        this.set({ shown: next });
      }
    } catch (error) {
      if (!isAbortError(error)) captureException(error);
    } finally {
      this.isPainting = false;
    }
  }

  pick(subject: Vic3MapSubject, press: CanvasPoint | null = null) {
    const { view, picks, insetPicks } = this.get();
    const next = pickIn(view, subject, this.loaded.save);
    this.set({ insetOpen: true, insetPicks: insetPicks + 1, press });
    if (next.pick?.country !== view.pick?.country) this.set({ picks: picks + 1 });
    this.change(next);
  }

  toWorld() {
    if (!this.get().view.pick) return;
    this.set(({ picks }) => ({ picks: picks + 1 }));
    this.change({ pick: null, tab: null, measure: null });
  }

  /** Go back to a view that was there before. */
  restore(view: View) {
    this.pause();
    if (view.pick?.country !== this.get().view.pick?.country)
      this.set(({ picks }) => ({ picks: picks + 1 }));
    this.change(view);
  }

  setMode(mode: Vic3MapMode) {
    this.pause();
    this.change({ mode });
  }

  setDay = (day: number) => {
    this.pause();
    this.change({ day });
  };

  private pause() {
    if (this.film !== null) clearInterval(this.film);
    this.film = null;
    if (this.get().isPlaying) this.set({ isPlaying: false });
  }

  togglePlay = () => {
    if (this.film !== null) return this.pause();
    const { startDay, day: end } = this.loaded.save;
    const { view } = this.get();
    if (!isDated(view.mode, this.loaded.save)) return;
    let steps = view.day >= end ? 0 : Math.floor((view.day - startDay) / PLAY_STEP_DAYS);
    this.set({ isPlaying: true });
    if (steps === 0) this.change({ day: startDay });
    this.film = setInterval(() => {
      steps += 1;
      const day = Math.min(end, startDay + Math.round(steps * PLAY_STEP_DAYS));
      this.change({ day });
      if (day >= end) this.pause();
    }, PLAY_STEP_MS);
  };

  setInsetOpen = (insetOpen: boolean) => this.set({ insetOpen, press: null });

  /** Show the map on a phone, whose full sheet hides what a new mode paints. */
  showMap() {
    this.set(({ insetOpen, insetPicks }) => (insetOpen ? { insetPicks: insetPicks + 1 } : {}));
  }

  setPlateCover(part: keyof PlateCover, px: number) {
    this.set(({ plateCover }) => ({ plateCover: { ...plateCover, [part]: px } }));
  }

  setNamesVisible = (namesVisible: boolean) => {
    this.set({ namesVisible });
    this.loaded.map?.showMapNames(namesVisible);
  };

  setBordersVisible = (bordersVisible: boolean) => {
    this.set({ bordersVisible });
    this.loaded.map?.setInnerBorders(bordersVisible);
  };
}

export const Vic3Context = createContext<Vic3Store | null>(null);

export const useVic3Context = () => check(useContext(Vic3Context), "Missing Vic3 Context");

export function useVic3<T>(selector: (state: Vic3State) => T): T {
  return useStore(useVic3Context(), selector);
}

export const useSave = () => useVic3(({ loaded }) => loaded.save);
export const useEngine = () => useVic3(({ engine }) => engine);
/** The bar stands at the save's date, or the mode has no bar. */
export const useIsLive = () => useVic3(({ shown, loaded }) => shown.day >= loaded.save.day);
