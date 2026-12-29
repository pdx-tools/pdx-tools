import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import type { ActiveProfileIdentity, FilterSubjectData, MapSubjectData } from "@/wasm/wasm_eu5";
import type { WasmCameraView } from "@/wasm/wasm_pdx_map";
import { check } from "@/lib/isPresent";
import {
  useEu5Engine,
  useEu5MapMode,
  useEu5SelectionState,
  useEu5UserSelectionRevision,
} from "../store";
import type { AppEngine } from "../ui-engine";
import { useJumpToEntity } from "../useJumpToEntity";
import { usePanelMap } from "./map";
import type { PanelMap, Target } from "./map";
import type { SubjectKind, SubjectRow } from "./set";

/** One page of the inset's path, with the state in which Back finds it. */
interface Step {
  /** Null for the root, which the selection and the map mode choose */
  opened: Opened | null;
  key: number;
  /** The scroll place, the open tab, the sort of a table, whether it is open: by the part's name */
  kept: Map<string, unknown>;
  /** Where the map looked before the page was opened */
  view?: Promise<WasmCameraView>;
}

const SCROLL = "scroll";
const FOCUS = "focus";
/** What the last open tab of a page has narrowed */
export const LAST_SET = "last set";
/** The same of the panel that a page takes the place of, as another map mode does */
export const SET_BEFORE = "set before";

let nextKey = 0;
const step = (opened: Opened | null, kept?: Record<string, unknown>): Step => ({
  opened,
  key: nextKey++,
  kept: new Map(Object.entries(kept ?? {})),
});

/** A page that a row or a mark opened, and the name that it goes by on the path */
type Opened = {
  target: Target;
  name: string;
  /** What the map outlines while the page shows; null for a good in the world */
  land: MapSubjectData | null;
  /** The page that holds this one, where the way here can have passed it by: the market of a good */
  within?: Opened;
};

/**
 * The link or the chart from which a key opened a page: its place among those
 * of its page, the row that it is in, and its name
 */
type Opener = { at: number; row?: string; name: string };
const HEAD: Opener = { at: -1, name: "" };

interface PanelNav {
  /** From the first page opened to the one that shows */
  path: Opened[];
  /** Changes with the page that shows, for its React key */
  pageKey: number;
  /** `kept` is the state in which the page opens: that of `useKept`, and the focus. */
  push: (opened: Opened, kept: Record<string, unknown>) => void;
  /** The next selection is one to compare: a single country in it is not `picked`. */
  compare: () => void;
  /** The country, location or market whose profile the selection opens */
  picked: ActiveProfileIdentity | undefined;
  /** Leaves `length` opened pages, and `next` on them; 0 is the root. */
  popTo: (length: number, next?: Opened) => void;
}

const NavContext = createContext<PanelNav | null>(null);
const StepContext = createContext<Step | null>(null);
/** The tab last chosen in each kind of page */
const TabsContext = createContext<Map<string, string> | null>(null);

export const usePanelNav = () => check(useContext(NavContext), "Missing PanelProvider");

/** What stands at the root of the path: the picked subject, or the map mode's panel of the players or of other land */
function useRoot(picked: ActiveProfileIdentity | undefined): string {
  const mode = useEu5MapMode();
  const selection = useEu5SelectionState();
  switch (picked?.kind) {
    case "country":
      return `country ${picked.country.key}`;
    case "location":
      return `location ${picked.location.key}`;
    case "market":
      return `market ${picked.market.key}`;
    case undefined:
      return selection?.isPlayers ? `players ${mode}` : mode;
  }
}

/**
 * The path of the inset. A new selection or another save starts it again,
 * because the rows are the save's and stand under the selection; the tabs last
 * chosen stay. The root begins anew only when it is another panel, so that a
 * table keeps its order as countries join the selection and leave it. After a
 * change of the map mode alone, it gets the set of the panel before it.
 */
export function PanelProvider({ children }: { children: ReactNode }) {
  const engine = useEu5Engine();
  const revision = useEu5UserSelectionRevision();
  // The selections that a panel made in a row, up to the one that the worker still owes. Each save
  // counts its revisions from 0.
  const [compared, setCompared] = useState<{
    engine: AppEngine;
    from: number;
    to: number;
  } | null>(null);
  const profile = useEu5SelectionState()?.activeProfile;
  const isCompared =
    compared?.engine === engine && compared.from <= revision && revision <= compared.to;
  const picked = isCompared ? undefined : profile;
  const root = useRoot(picked);
  const [tabs] = useState(() => new Map<string, string>());
  const [state, setState] = useState(() => ({ engine, revision, root, steps: [step(null)] }));
  let { steps } = state;
  if (state.engine !== engine || state.revision !== revision || state.root !== root) {
    const hasRoot = state.engine === engine && state.root === root;
    const isSameLand = state.engine === engine && state.revision === revision;
    const { kept } = steps[0];
    // A root under an opened page can go before it shows, and then hands on what it got.
    const before = isSameLand && (kept.get(LAST_SET) ?? kept.get(SET_BEFORE));
    steps = [
      hasRoot ? steps[0] : step(null, before ? { [SET_BEFORE]: before } : undefined),
      ...(isSameLand ? steps.slice(1) : []),
    ];
    setState({ engine, revision, root, steps });
  }

  const push = useCallback(
    (opened: Opened, kept: Record<string, unknown>) => {
      const view = engine.trigger.mapView();
      setState((s) => ({ ...s, steps: [...s.steps, { ...step(opened, kept), view }] }));
    },
    [engine],
  );
  const popTo = useCallback(
    (length: number, next?: Opened) => {
      const left = steps.at(length + 1)?.view;
      if (next === undefined) void left?.then(engine.trigger.returnToView);
      setState((s) => ({
        ...s,
        steps: [...s.steps.slice(0, length + 1), ...(next ? [{ ...step(next), view: left }] : [])],
      }));
    },
    [engine, steps],
  );
  const top = steps[steps.length - 1];
  const land = top.opened?.land ?? null;
  useEffect(() => void engine.commands.outline(land), [engine, land]);
  const nav = useMemo<PanelNav>(
    () => ({
      path: steps.flatMap(({ opened }) => opened ?? []),
      pageKey: top.key,
      push,
      popTo,
      picked,
      compare: () =>
        setCompared((last) =>
          last?.engine === engine && revision <= last.to
            ? { ...last, to: last.to + 1 }
            : { engine, from: revision + 1, to: revision + 1 },
        ),
    }),
    [steps, top, push, popTo, picked, engine, revision],
  );

  return (
    <TabsContext value={tabs}>
      <NavContext value={nav}>
        <StepContext value={top}>{children}</StepContext>
      </NavContext>
    </TabsContext>
  );
}

/**
 * State that Back finds as it was left, under a name that is unique in its
 * page. The page has its own React key, so the state starts again in another.
 */
export function useKept<T>(name: string, initial: T) {
  const kept = useContext(StepContext)?.kept;
  const [value, setValue] = useState<T>(() => (kept?.has(name) ? (kept.get(name) as T) : initial));
  // The first value too, since what it was taken from can change while another page shows.
  useEffect(() => void kept?.set(name, value), [kept, name, value]);
  return [value, setValue] as const;
}

/**
 * The open tab of a page: as the page was left, else the one last chosen in a
 * page of its kind, else the first.
 */
export function useTab(tabs: readonly string[]) {
  const last = useContext(TabsContext);
  const opened = useContext(StepContext)?.opened;
  const { picked } = usePanelNav();
  const mode = useEu5MapMode();
  // The same page can stand at the root and be opened from a row.
  const kind = opened?.target.kind ?? picked?.kind ?? mode;
  const [chosen, setChosen] = useKept("tab", last?.get(kind) ?? tabs[0]);
  const choose = (tab: string) => {
    last?.set(kind, tab);
    setChosen(tab);
  };
  return [tabs.includes(chosen) ? chosen : tabs[0], choose] as const;
}

/**
 * What a part of a page leaves for Back under a name. `key` says what it is
 * of: with another key there is nothing to read.
 */
export function useLeftState<T>(name: string, key: string) {
  const kept = useContext(StepContext)?.kept;
  return useMemo(
    () => ({
      read: () => {
        const left = kept?.get(name) as { key: string; state: T } | undefined;
        return left?.key === key ? left.state : undefined;
      },
      write: (state: T) => void kept?.set(name, { key, state }),
      hasFocus: () => kept?.has(FOCUS) ?? false,
    }),
    [kept, name, key],
  );
}

const partsOf = (page: Element | null) => [
  ...(page?.querySelectorAll<HTMLElement>("[data-row-name], [data-keys]") ?? []),
];
const describe = (part: Element): Omit<Opener, "at"> => ({
  row: part.closest<HTMLElement>("[data-row]")?.dataset.row,
  name: part.getAttribute("aria-label") ?? part.textContent ?? "",
});

/**
 * The ref of a page's head, which takes the focus of the key that opened the
 * page. A page that comes back gives it to the link or the chart it left from.
 */
export function useArrival<T extends HTMLElement>() {
  const head = useRef<T>(null);
  const kept = useContext(StepContext)?.kept;
  useLayoutEffect(() => {
    const from = kept?.get(FOCUS) as Opener | undefined;
    const page = head.current?.closest("article");
    const isFree = () => [document.body, head.current].some((e) => e === document.activeElement);
    if (!from || !page || !isFree()) return;
    const focusOpener = () => {
      const parts = partsOf(page);
      const isOpener = (part: Element | undefined) => {
        if (!part) return false;
        const { row, name } = describe(part);
        return row === from.row && name === from.name;
      };
      const opener = isOpener(parts[from.at]) ? parts[from.at] : parts.find(isOpener);
      opener?.focus({ preventScroll: true });
      return !!opener;
    };
    if (focusOpener()) return;
    head.current?.focus({ preventScroll: true });
    if (from === HEAD) return;
    // A long table draws the row once the page is back at its scroll place.
    const observer = new MutationObserver(() => {
      if (!isFree() || focusOpener()) observer.disconnect();
    });
    observer.observe(page, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [kept]);
  return head;
}

function pageOf(map: PanelMap, target: Target): Opened {
  const [kind, row] =
    target.kind === "good" ? (["market", target.market] as const) : [target.kind, target.row];
  return {
    target,
    name: map.name(target),
    land: row === undefined ? null : map.target(kind, row),
  };
}

/** Opens a subject over the page that shows, and brings its land into view. */
export function useOpen() {
  const { push } = usePanelNav();
  const kept = useContext(StepContext)?.kept;
  const map = usePanelMap();
  const jumpTo = useJumpToEntity();
  return useMemo(() => {
    const to = (target: Target, within?: Target, state?: Record<string, unknown>) => {
      if (!map) return;
      const from = document.activeElement;
      const byKey = from?.matches(":focus-visible") ?? false;
      if (from && byKey) {
        const at = partsOf(from.closest("article")).indexOf(from as HTMLElement);
        kept?.set(FOCUS, { at, ...describe(from) } satisfies Opener);
      } else kept?.delete(FOCUS);
      push(
        { ...pageOf(map, target), within: within && pageOf(map, within) },
        { ...state, ...(byKey && { [FOCUS]: HEAD }) },
      );
    };
    /** `state` is what the page's `useKept` finds, for a row that is about one part of it. */
    const land = (kind: SubjectKind) => (row: number, state?: Record<string, unknown>) => {
      to({ kind, row }, undefined, state);
      if (map) jumpTo(map.anchor(kind, row));
    };
    return {
      country: land("country"),
      location: land("location"),
      market: land("market"),
      good: (row: number, market?: number) => {
        to(
          { kind: "good", row, market },
          market === undefined ? undefined : { kind: "market", row: market },
        );
        if (map && market !== undefined) jumpTo(map.anchor("market", market));
      },
    };
  }, [push, map, jumpTo, kept]);
}

export type Open = ReturnType<typeof useOpen>;

export interface Modifiers {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

/** Whether a press, or an Enter, is one that adds to the selection, as it does on the map */
export const isAdding = ({ shiftKey, ctrlKey, metaKey }: Modifiers) =>
  shiftKey || ctrlKey || metaKey;

/**
 * Adds a country to the user's selection, and says whether the subject was one. Also a first
 * country then stands in the panel of the map mode, for others to join it.
 */
export function useAdd() {
  const { commands } = useEu5Engine();
  const { compare } = usePanelNav();
  const map = usePanelMap();
  // The players are all there already, so the first country leaves them.
  const change = useEu5SelectionState()?.isPlayers ? "replace" : "add";
  return (subject: SubjectRow | undefined): boolean => {
    if (subject?.kind !== "country") return false;
    const part = map?.countryPart(subject.row);
    if (part) {
      compare();
      void commands.changeFilter(change, part);
    }
    return true;
  };
}

/** Takes the country of a row out of the filter. A last country stays in the panel that shows. */
export function useRemove() {
  const { commands } = useEu5Engine();
  const { compare } = usePanelNav();
  const map = usePanelMap();
  return (row: number) => {
    const part = map?.countryPart(row);
    if (!part) return;
    compare();
    void commands.changeFilter("remove", part);
  };
}

/** Takes a part out of the filter, and leaves the land that another part has. */
export function useDropPart() {
  const { commands } = useEu5Engine();
  const { compare } = usePanelNav();
  return (subject: FilterSubjectData) => {
    compare();
    void commands.dropFilterPart(subject);
  };
}

/**
 * The ref of the scroll box, whose place is kept for each page, and whose one
 * child holds them all. A page that comes back grows as its tables draw, so its
 * place is set until it is reached, or until the reader scrolls.
 */
export function useScrollPlace<T extends HTMLElement>() {
  const box = useRef<T>(null);
  const kept = useContext(StepContext)?.kept;
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || !kept) return;
    const place = Number(kept.get(SCROLL) ?? 0);
    element.scrollTop = place;
    const keep = () => void kept.set(SCROLL, element.scrollTop);
    const settle = () => {
      observer.disconnect();
      element.addEventListener("scroll", keep, { passive: true });
    };
    const observer = new ResizeObserver(() => {
      element.scrollTop = place;
      if (Math.abs(element.scrollTop - place) < 1) settle();
    });
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    element.addEventListener("wheel", settle, { once: true, passive: true });
    element.addEventListener("pointerdown", settle, { once: true });
    element.addEventListener("keydown", settle, { once: true });
    return () => {
      observer.disconnect();
      for (const type of ["wheel", "pointerdown", "keydown"])
        element.removeEventListener(type, settle);
      element.removeEventListener("scroll", keep);
    };
  }, [kept]);
  return box;
}
