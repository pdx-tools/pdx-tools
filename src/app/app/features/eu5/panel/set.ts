import { useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import { create } from "zustand";
import type { MapSubjectData } from "@/wasm/wasm_eu5";
import { useEu5SelectionRevision } from "../store";
import type { PanelMap } from "./map";
import type { Area } from "./marks";
import { LAST_SET, SET_BEFORE, useLeftState } from "./nav";

export type SubjectKind = "country" | "location" | "market";

/** What a row or a mark is about. A good has no land on the map. */
export type RowKind = SubjectKind | "good";

/** A subject by its row in the table of its kind */
export interface SubjectRow {
  kind: RowKind;
  row: number;
}

/** What several of a kind are called */
export const SUBJECTS: Record<SubjectKind, string> = {
  country: "countries",
  location: "locations",
  market: "markets",
};

export interface Narrowed {
  rows: ReadonlySet<number>;
  /** What they are, after their number: "of 106 countries, from 500 development · Control to 50%" */
  text: string;
  /** The box of a drag over a plot; absent for a key, and for rows of a grid */
  area?: Area;
  /** The rows that Shift with the arrows began at and came to, from where the next press goes on */
  keys?: { from: number; to: number };
}

/**
 * The rows that the chart, the table and the map of a panel share: the one
 * under the pointer or the focus, and those that a drag left. One panel is open
 * at a time, and the inset, which owns Esc, stands above it, so the set is the
 * module's and not a context.
 */
export interface PanelSet {
  /** The kind that the charts and tables of the open tab narrow; null where they only light */
  kind: SubjectKind | null;
  /** Of any kind, since a name in a text column lights its land too */
  lit: SubjectRow | null;
  narrowed: Narrowed | null;
}

const EMPTY: PanelSet = { kind: null, lit: null, narrowed: null };
export const usePanelSet = create<PanelSet>()(() => EMPTY);

/** The chart that narrowed the set. What narrows and grows around it leaves it in place. */
let anchor: Element | null = null;

/** The box that scrolls `element` */
export function scrollBox(element: Element | null): HTMLElement | null {
  for (let box = element?.parentElement ?? null; box; box = box.parentElement)
    if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box;
  return null;
}

/** On a phone the table stands over the chart, so its height would move the chart from under the finger. */
function narrowInPlace(narrowed: Narrowed | null) {
  const chart = anchor;
  if (!chart?.isConnected) return usePanelSet.setState({ narrowed });
  const before = chart.getBoundingClientRect().top;
  flushSync(() => usePanelSet.setState({ narrowed }));
  const moved = chart.getBoundingClientRect().top - before;
  const box = scrollBox(chart);
  if (box && Math.abs(moved) > 1) box.scrollTop += moved;
}

export const setActions = {
  light(next: SubjectRow | null) {
    const { lit } = usePanelSet.getState();
    // The pointer moves many times within one row.
    if (lit?.kind === next?.kind && lit?.row === next?.row) return;
    usePanelSet.setState({ lit: next });
  },
  /** Leaves these rows. A box over empty paper takes none, and changes nothing. */
  narrow(narrowed: Narrowed, chart: Element | null = null) {
    if (narrowed.rows.size === 0) return;
    anchor = chart;
    narrowInPlace(narrowed);
  },
  /** `part` is what the reader pressed, if it is not the chart. */
  clear(part: Element | null = null) {
    anchor = part ?? anchor;
    if (usePanelSet.getState().narrowed) narrowInPlace(null);
  },
};

/** Whether this row is under the pointer or the focus, in any part of the panel */
export const useLit = (kind: RowKind | undefined, row: number) =>
  usePanelSet(({ lit }) => lit !== null && lit.kind === kind && lit.row === row);

/** The lit row of this kind, or null */
export const useLitRow = (kind: RowKind | undefined): number | null =>
  usePanelSet(({ lit }) => (lit !== null && lit.kind === kind ? lit.row : null));

/** What a drag left of this kind, or null for all */
export const useNarrowed = (kind: RowKind | undefined): Narrowed | null =>
  usePanelSet((set) => (set.kind === kind ? set.narrowed : null));

/**
 * What a tab of `kind` keeps of the panel of another map mode: the countries that
 * a drag left. The box went with its axes.
 */
export function keptNarrowed(
  kind: PanelSet["kind"],
  before: PanelSet | undefined,
): Narrowed | null {
  if (kind !== "country" || before?.kind !== kind || !before.narrowed) return null;
  const { rows, text } = before.narrowed;
  return { rows, text };
}

/**
 * The set of the open tab: rows of `kind`, for `subject`, such as a country's
 * row or a map mode. `kind` is null where nothing in the tab can show or clear
 * what a drag left. Another subject, another selection and the unmount empty it;
 * Back and the way back from another tab find it as it was.
 */
export function useSet(kind: PanelSet["kind"], subject: string | number) {
  const revision = useEu5SelectionRevision();
  const left = useLeftState<PanelSet>(`set ${kind} ${subject}`, String(revision));
  const last = useLeftState<PanelSet>(LAST_SET, String(revision));
  const before = useLeftState<PanelSet>(SET_BEFORE, String(revision));
  useLayoutEffect(() => {
    const { narrowed, lit } = left.read() ?? {
      narrowed: keptNarrowed(kind, before.read()),
      lit: null,
    };
    // Only the first tab of a page takes the place of the panel before.
    before.write(EMPTY);
    const write = (set: PanelSet) => {
      left.write(set);
      last.write(set);
    };
    // The light goes with the focus, which only a reader with keys left here.
    usePanelSet.setState({ kind, narrowed, lit: left.hasFocus() ? lit : null });
    write(usePanelSet.getState());
    const stop = usePanelSet.subscribe(write);
    return () => {
      stop();
      anchor = null;
      usePanelSet.setState(EMPTY);
    };
  }, [kind, left, last, before]);
}

/**
 * Lights and paints on the map what the set has, from now until the function
 * that it gives back, which leaves neither.
 */
export function followSet(
  map: PanelMap,
  highlight: (target: MapSubjectData | null) => void,
): () => void {
  const paint = ({ kind, narrowed }: PanelSet) =>
    map.narrow(kind && narrowed && map.land(kind, narrowed.rows));
  const light = ({ lit }: PanelSet) =>
    highlight(lit && lit.kind !== "good" ? map.target(lit.kind, lit.row) : null);
  const update = (set: PanelSet, before: PanelSet) => {
    if (set.narrowed !== before.narrowed) paint(set);
    if (set.lit !== before.lit) light(set);
  };
  // The page can have found a set as it was left before the map is there to show it.
  update(usePanelSet.getState(), EMPTY);
  const stop = usePanelSet.subscribe(update);
  return () => {
    stop();
    update(EMPTY, usePanelSet.getState());
  };
}
