import { createContext, useContext } from "react";
import { createStore, useStore } from "zustand";
import type { PlateCover } from "@/components/atlas/plateLayout";
import type { LocalSaveRef, PlaythroughId } from "@/features/campaign/types";
import type { CursorHint } from "@/features/map/map-module";
import { captureException } from "@/lib/captureException";
import { isAbortError } from "@/lib/abortController";
import { dequal } from "@/lib/dequal";
import { check } from "@/lib/isPresent";
import type { Hover, LegendEntry, MapMode, MapView, SaveSummary } from "@/wasm/wasm_hoi4";
import type { MapViewport } from "@pdx.tools/timelapse";
import type { Hoi4Engine } from "../game-adapter";
import { countryPage, isInWar, warPage } from "../pages/pages";
import type { Page } from "@/components/panel/nav";

export interface Layers {
  names: boolean;
  borders: boolean;
}
export const ALL_LAYERS: Layers = { names: true, borders: true };

/** The rows of the war and of the country whose pages are open */
type Opened = Pick<MapView, "war" | "country">;

/** What the next save of the campaign keeps of the view. Rows are of one save, so it has keys. */
export interface Hoi4Carry {
  mode: MapMode;
  war: string | null;
  /** Its name too: another save can give the tag of a released country, such as `D01`, to another. */
  country: { tag: string; name: string } | null;
  layers: Layers;
  insetOpen: boolean;
  viewport: MapViewport["viewport"] | null;
}

interface SavedState {
  engine: Hoi4Engine;
  input: LocalSaveRef;
  saveInput: Extract<LocalSaveRef, { kind: "file" }>;
  playthroughId: PlaythroughId | null;
  /** What the map shows. The open pages own the war and the country in it. */
  view: MapView;
  legend: readonly LegendEntry[];
  layers: Layers;
  insetOpen: boolean;
}

export interface Hoi4State extends SavedState {
  summary: SaveSummary;
  /** The country of the user that wrote the save */
  name: string;
  /** The pages that the save opened with */
  opening: readonly Page[];
  /** Counted, since each brings a phone's full sheet down to half */
  picks: number;
  plateCover: PlateCover;
  hover: Hover | null;
  cursorHint: CursorHint;
  viewport: MapViewport | null;
}

export type Hoi4Store = ReturnType<typeof createHoi4Store>;

export function createHoi4Store(saved: SavedState) {
  const { engine } = saved;
  const { summary } = engine.info;
  const { war, country } = saved.view;
  const store = createStore<Hoi4State>()(() => ({
    ...saved,
    summary,
    name: summary.host === null ? "Observer" : summary.countries[summary.host].name,
    opening: [
      ...(war === undefined ? [] : [warPage(summary, war)]),
      ...(country === undefined ? [] : [countryPage(summary, country)]),
    ],
    picks: 0,
    plateCover: { top: 0, sheet: 0 },
    hover: null,
    cursorHint: "default",
    viewport: null,
  }));
  engine.onHover((hover) => store.setState({ hover }));
  engine.map?.onCursorHintUpdate((cursorHint) => store.setState({ cursorHint }));
  engine.map?.onViewportChange((viewport) => store.setState({ viewport }));
  return store;
}

/** Change what the map shows, and then its legend. */
export function changeView(store: Hoi4Store, change: Partial<MapView>) {
  const view = { ...store.getState().view, ...change };
  if (dequal(view, store.getState().view)) return;
  store.setState({ view });
  store
    .getState()
    .engine.queries.setView(view)
    .then((legend) => {
      if (store.getState().view === view) store.setState({ legend });
    })
    .catch((error: unknown) => {
      if (!isAbortError(error)) captureException(error);
    });
}

export function changeLayers(store: Hoi4Store, change: Partial<Layers>) {
  const { engine, layers } = store.getState();
  const next = { ...layers, ...change };
  store.setState({ layers: next });
  if (engine.map) showLayers(engine.map, next);
}

export function showLayers(map: NonNullable<Hoi4Engine["map"]>, layers: Layers) {
  map.showMapNames(layers.names);
  map.setInnerBorders(layers.borders);
}

export function carriedView(store: Hoi4Store): Hoi4Carry {
  const { view, summary, layers, insetOpen, viewport } = store.getState();
  const country = view.country === undefined ? null : summary.countries[view.country];
  return {
    mode: view.mode,
    war: view.war === undefined ? null : summary.wars[view.war].key,
    country: country && { tag: country.tag, name: country.name },
    layers,
    insetOpen,
    viewport: viewport?.viewport ?? null,
  };
}

/** The pages that a save opens with: those of the save before it, or else that of the one player's country. */
export function openingOf(summary: SaveSummary, kept: Hoi4Carry | null): Opened {
  if (kept === null) return { war: undefined, country: summary.ownCountry ?? undefined };
  const isReused = /^D\d\d$/.test(kept.country?.tag ?? "");
  const war = summary.wars.find(({ key }) => key === kept.war);
  const country = summary.countries.find(
    ({ tag, name }) => tag === kept.country?.tag && (!isReused || name === kept.country.name),
  )?.row;
  // The country can have left the war since.
  const isUnderWar = war && (country === undefined || isInWar(summary, war, country));
  return { war: isUnderWar ? war.row : undefined, country };
}

export const Hoi4Context = createContext<Hoi4Store | null>(null);

export const useHoi4Store = () => check(useContext(Hoi4Context), "Missing Hoi4Context");
export const useHoi4 = <T>(selector: (state: Hoi4State) => T): T =>
  useStore(useHoi4Store(), selector);
