import { useEffect, useEffectEvent, useMemo } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { insetWidth } from "@/components/atlas/insetWidth";
import { clearAreaInsets, plateLayout } from "@/components/atlas/plateLayout";
import type { PanelHost } from "@/components/panel/host";
import { useOpenPage, usePanelNav } from "@/components/panel/nav";
import type { Page } from "@/components/panel/nav";
import { PanelProvider } from "@/components/panel/PanelProvider";
import type { SubjectRow } from "@/components/panel/set";
import { dequal } from "@/lib/dequal";
import { countryPage, holdersOf, scriptPage, warPage } from "./pages/pages";
import type { City } from "./pages/pages";
import { changeView, useHoi4, useHoi4Store } from "./store/hoi4Store";
import type { Hoi4Store } from "./store/hoi4Store";

/** The part of the window that neither the margins nor the inset cover now */
export function clearArea(store: Hoi4Store) {
  const { insetOpen, plateCover } = store.getState();
  return clearAreaInsets(plateLayout(), insetOpen ? insetWidth() : 0, plateCover);
}

export function frame(store: Hoi4Store, { kind, row }: SubjectRow) {
  const { map } = store.getState().engine;
  const area = clearArea(store);
  if (kind === "war") void map?.frameWar(row, area);
  else if (kind === "city") void map?.jumpToCity(row, area);
  else void map?.frameCountry(row, area);
}

/** Opens the inset for a pick, and gives a phone's map room for it. */
const showPick = (store: Hoi4Store) =>
  store.setState(({ picks }) => ({ insetOpen: true, picks: picks + 1 }));

/** HOI4 as the panels see it, and the way between their pages and the map */
export function Hoi4PanelProvider({ children }: { children: ReactNode }) {
  const store = useHoi4Store();
  const engine = useHoi4((state) => state.engine);
  const host = useMemo((): PanelHost => {
    const { map } = engine;
    return {
      save: engine,
      root: { kind: "world" },
      opening: store.getState().opening,
      paint: {
        highlight: (subject) => map?.highlight(subject?.kind === "country" ? subject.row : null),
      },
      camera: map
        ? { mapView: map.mapView, returnToView: (view) => void map.returnToView(view) }
        : undefined,
    };
  }, [store, engine]);
  return (
    <PanelProvider host={host}>
      <PagesOnMap />
      {children}
    </PanelProvider>
  );
}

/** Paints the map for the open pages, and opens the country of the land that is pressed. */
function PagesOnMap() {
  const store = useHoi4Store();
  const engine = useHoi4((state) => state.engine);
  const { path } = usePanelNav();
  const open = useOpen();

  const top = path.at(-1);
  const war = path.find(({ subject }) => subject.kind === "war")?.subject.row;
  const country = top && top.subject.kind !== "war" ? top.subject.row : undefined;
  const city = top?.land?.kind === "city" ? top.land.row : undefined;
  useEffect(() => changeView(store, { war, country, city }), [store, war, country, city]);

  const press = useEffectEvent((pressed: number, at: { x: number; y: number }) => {
    const { insetOpen, engine } = store.getState();
    const isOnCountry = top?.subject.kind === "country" && city === undefined;
    if (insetOpen && isOnCountry && pressed === country) return;
    flushSync(() => showPick(store));
    open.country(pressed, true);
    // The inset can have opened over the place that was pressed.
    if (!insetOpen) void engine.map?.revealPress(at, clearArea(store));
  });
  useEffect(() => engine.onPress((country, at) => press(country, at)), [engine]);
  return null;
}

/** Opens a page and brings its land into view. */
export function useOpen() {
  const store = useHoi4Store();
  const pushPage = useOpenPage();
  const { path } = usePanelNav();
  return useMemo(() => {
    const { summary } = store.getState();
    const openPage = (page: Page, { state, isOnMap = false }: OpenOptions = {}) => {
      const top = path.at(-1);
      // A name can be that of the open page, which then only shows its land.
      if (!dequal([top?.subject, top?.land], [page.subject, page.land]))
        pushPage(page, state, holdersOf(summary, page, path));
      if (isOnMap || !page.land) return;
      // The land is framed beside the inset, or above a phone's sheet at half height.
      flushSync(() => showPick(store));
      frame(store, page.land);
    };
    return {
      war: (row: number) => {
        // The other mode does not show the sides.
        changeView(store, { mode: "factions" });
        openPage(warPage(summary, row));
      },
      country: (row: number, isOnMap = false) => openPage(countryPage(summary, row), { isOnMap }),
      script: (row: number) => openPage(scriptPage(row)),
      city: (city: City, holder: number) =>
        openPage(countryPage(summary, holder, city), { state: { city } }),
    };
  }, [store, pushPage, path]);
}

interface OpenOptions {
  /** What its parts find with `useKept` */
  state?: Record<string, unknown>;
  /** The reader pressed the land, which is in view. */
  isOnMap?: boolean;
}
