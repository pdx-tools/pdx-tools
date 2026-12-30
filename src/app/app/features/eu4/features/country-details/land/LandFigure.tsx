import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSideBarContainerRef } from "@/features/eu4/components/SideBarContainer";
import { useProvinceOnMap } from "@/features/eu4/hooks/useProvinceOnMap";
import {
  dateEnabledMapMode,
  useEu4Actions,
  useEu4Context,
  useEu4MapMode,
  useEu4TimelineRequestedDay,
} from "@/features/eu4/store";
import type { Eu4Store, MapLand } from "@/features/eu4/store/eu4Store";
import type { LaneWar } from "../../campaign/wars";
import { LandChart } from "./LandChart";
import { LandRows } from "./LandRows";
import { paintLand, rowDay, rowProvinces, sameRow } from "./land";
import type { LandModel, LandRow } from "./land";

/**
 * How a country's land changed: a chart of how much it held, over the wars
 * that moved it. The map, the chart and the rows share one day, the map's, and
 * the map colors the land by when it was gained or lost.
 */
export function LandFigure({
  tag,
  model,
  colorIndex,
}: {
  tag: string;
  model: LandModel;
  /** The map's color index of each province ID. */
  colorIndex: Uint16Array;
}) {
  const { start, end } = model;
  // The map's day is the figure's. The requested one, as the map trails a drag.
  const requested = useEu4TimelineRequestedDay();
  const day = dateEnabledMapMode(useEu4MapMode()) ? Math.min(end, start + requested) : end;
  const store = useEu4Context();
  const { showMapDay, returnToPresent, setCountryWar, setMapLand } = useEu4Actions();

  const land = useMemo(
    (): MapLand => ({
      paint: (days, colors) => paintLand(model, colorIndex, start + days, colors),
      changesOf: (province, days) =>
        model.changes.filter(
          (x) => x.day <= start + days && x.provinces.some((x) => x.id === province),
        ),
    }),
    [model, colorIndex, start],
  );
  // Each country and each save takes the map once: a new write of a watched save must not take
  // it back from a map mode picked since.
  const taken = useRef<{ store: Eu4Store; tag: string } | null>(null);
  useEffect(() => {
    const { mapLand } = store.getState();
    if (mapLand || taken.current?.store !== store || taken.current.tag !== tag)
      void setMapLand(land);
    taken.current = { store, tag };
  }, [store, tag, setMapLand, land]);
  useEffect(
    () => () => {
      taken.current = null;
      void setMapLand(null);
    },
    [setMapLand],
  );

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

  // The open row is of one country in one save, and stays through a new write of it.
  const [opened, setOpened] = useState<{ store: Eu4Store; tag: string; row: LandRow } | null>(null);
  const open =
    (opened?.store === store &&
      opened.tag === tag &&
      model.rows.find((x) => sameRow(x, opened.row))) ||
    null;
  const rows = useRef<HTMLDivElement>(null);
  const scope = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<number | null>(null);
  const onMap = useProvinceOnMap();
  // The open row stays lit while the pointer is on the map.
  useEffect(() => onMap.pick(open && rowProvinces(open).map((x) => x.id)), [onMap, open]);
  useEffect(() => {
    if (open)
      rows.current
        ?.querySelector("li:has([aria-expanded=true])")
        ?.scrollIntoView({ block: "nearest" });
  }, [open]);
  // On a phone the rows scroll with the sheet, so another country starts at the sheet's top.
  useLayoutEffect(() => {
    scope.current?.closest("[data-sheet-body]")?.scrollTo({ top: 0 });
  }, [tag]);

  const showDay = (day: number) => {
    moved.current = store;
    // Another map mode, once picked, had the map until now.
    void setMapLand(land);
    void showMapDay(day - start);
  };
  /** Back to the open save's day, with every row closed. */
  const present = () => {
    setOpened(null);
    moved.current = null;
    void returnToPresent();
  };
  const press = (row: LandRow) => {
    if (row === open) return present();
    setOpened({ store, tag, row });
    showDay(rowDay(row));
    onMap.go(rowProvinces(row).map((x) => x.id));
  };
  const scrub = (day: number) => {
    setOpened(null);
    showDay(day);
    // Keep the last change up to the day in view, under the head and one row.
    const list = rows.current;
    const row = list?.querySelectorAll("li")[model.rows.findLastIndex((x) => rowDay(x) <= day)];
    if (list) list.scrollTop = (row?.offsetTop ?? 0) - 56;
  };
  const escape = () => {
    if (!open && day === end) return false;
    // The focus may be in what the row showed.
    if (open) scope.current?.querySelector<HTMLElement>("[aria-expanded=true]")?.focus();
    present();
    return true;
  };

  // The rows of a conqueror are many, so their events stay the same while the day moves.
  const latest = useRef({ press, escape });
  useLayoutEffect(() => {
    latest.current = { press, escape };
  });
  const onPress = useCallback((row: LandRow) => latest.current.press(row), []);
  const onWar = useCallback(
    ({ name, tag }: LaneWar) => setCountryWar({ name, tag }),
    [setCountryWar],
  );
  const onPoint = useCallback(
    (row: LandRow | null) => {
      onMap.hover(row && rowProvinces(row).map((x) => x.id));
      setPointed(row && rowDay(row));
    },
    [onMap],
  );
  const onFocus = useCallback(
    (row: LandRow | null) => {
      onMap.focus(row && rowProvinces(row).map((x) => x.id));
      // Only the keyboard's focus points: the pointer has its own.
      setPointed(row && document.activeElement?.matches(":focus-visible") ? rowDay(row) : null);
    },
    [onMap],
  );
  // The drawer closes on Escape from the document, so this listens on the window first,
  // while focus is in the sheet. An open menu or report has the focus outside of it.
  const sheet = useSideBarContainerRef();
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || !sheet.current?.contains(document.activeElement)) return;
      if (latest.current.escape()) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [sheet]);

  return (
    <div ref={scope} className="flex min-h-0 flex-col gap-3 md:flex-1">
      <LandChart
        model={model}
        day={day}
        pointed={pointed}
        war={open?.war ?? null}
        onDay={scrub}
        onPoint={onMap.hover}
      />
      <LandRows
        // Another country's start at the top.
        key={tag}
        model={model}
        day={day}
        open={open}
        onMap={onMap}
        scroller={rows}
        onPress={onPress}
        onPoint={onPoint}
        onFocus={onFocus}
        onWar={onWar}
      />
    </div>
  );
}
