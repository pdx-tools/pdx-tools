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
import type { WasmCameraView } from "@/wasm/wasm_pdx_map";
import { check } from "@/lib/isPresent";
import { usePanelHost } from "./host";
import type { PanelSelection } from "./host";
import type { SubjectRow } from "./set";

/** One page of the inset's path, with the state in which Back finds it. */
interface Step {
  /** Null for the root, which the selection and the map mode choose */
  opened: Page | null;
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
const step = (opened: Page | null, kept?: Record<string, unknown>): Step => ({
  opened,
  key: nextKey++,
  kept: new Map(Object.entries(kept ?? {})),
});

const stepsOf = (opening: readonly Page[] = []) => [null, ...opening].map((page) => step(page));

/** A page that a row or a mark opened, and the name that it goes by on the path */
export interface Page {
  subject: SubjectRow;
  name: string;
  /** Its land on the map, which the game shows; null for none */
  land: SubjectRow | null;
  /** The page that holds this one, where the way here can have passed it by: the market of a good */
  within?: Page;
}

/**
 * The link or the chart from which a key opened a page: its place among those
 * of its page, the row that it is in, and its name
 */
type Opener = { at: number; row?: string; name: string };
const HEAD: Opener = { at: -1, name: "" };

/** The opened pages as they are, for Undo to come back to */
export interface Trail {
  steps: Step[];
  root: string;
  isCompared: boolean;
}

interface PanelNav {
  /** From the first page opened to the one that shows */
  path: Page[];
  /** Changes with the page that shows, for its React key */
  pageKey: number;
  /**
   * `kept` is the state in which the page opens: that of `useKept`, and the focus. The page stands
   * on the first `holders` opened pages and takes the place of the others; without a number it
   * stands on all of them.
   */
  push: (opened: Page, kept: Record<string, unknown>, holders?: number) => void;
  /** The next selection is one to compare: a single country in it is not `picked`. */
  compare: () => void;
  /** The subject whose page the selection opens, if that is not one to compare */
  picked: PanelSelection["picked"];
  /** Leaves `length` opened pages, and `next` on them; 0 is the root. */
  popTo: (length: number, next?: Page) => void;
  trail: Trail;
  /** Opens the pages of a trail again, once the selection and the map mode are those that it had. */
  follow: (trail: Trail) => void;
}

const NavContext = createContext<PanelNav | null>(null);
const StepContext = createContext<Step | null>(null);
/** The tab last chosen in each kind of page */
const TabsContext = createContext<Map<string, string> | null>(null);

export const usePanelNav = () => check(useContext(NavContext), "Missing PanelProvider");

/**
 * The path of the inset. A new selection or another save starts it again,
 * because the rows are the save's and stand under the selection; the tabs last
 * chosen stay. The root begins anew only when it is another panel, so that a
 * table keeps its order as countries join the selection and leave it. After a
 * change of the map mode alone, it gets the set of the panel before it.
 */
export function PathProvider({ children }: { children: ReactNode }) {
  const { save, opening, selection, root: base, camera } = usePanelHost();
  const revision = selection?.revision ?? 0;
  // The selections that a panel made in a row, up to the one that the worker still owes. Each save
  // counts its revisions from 0.
  const [compared, setCompared] = useState<{
    save: object;
    from: number;
    to: number;
  } | null>(null);
  const isCompared =
    compared?.save === save && compared.from <= revision && revision <= compared.to;
  const picked = isCompared ? null : (selection?.picked ?? null);
  const { kind, key } = picked ?? base;
  const root = `${kind} ${key}`;
  const [tabs] = useState(() => new Map<string, string>());
  const [state, setState] = useState(() => ({ save, revision, root, steps: stepsOf(opening) }));
  let { steps } = state;
  if (state.save !== save) {
    steps = stepsOf(opening);
    setState({ save, revision, root, steps });
  } else if (state.revision !== revision || state.root !== root) {
    const hasRoot = state.root === root;
    const isSameLand = state.revision === revision;
    const { kept } = steps[0];
    // A root under an opened page can go before it shows, and then hands on what it got.
    const before = isSameLand && (kept.get(LAST_SET) ?? kept.get(SET_BEFORE));
    steps = [
      hasRoot ? steps[0] : step(null, before ? { [SET_BEFORE]: before } : undefined),
      ...(isSameLand ? steps.slice(1) : []),
    ];
    setState({ save, revision, root, steps });
  }

  const push = useCallback(
    (opened: Page, kept: Record<string, unknown>, holders?: number) => {
      const view = camera?.mapView();
      setState((s) => {
        const under = holders === undefined ? s.steps : s.steps.slice(0, holders + 1);
        // Back from a page that took the place of another goes to where that one was opened.
        const from = s.steps[under.length]?.view ?? view;
        return { ...s, steps: [...under, { ...step(opened, kept), view: from }] };
      });
    },
    [camera],
  );
  const popTo = useCallback(
    (length: number, next?: Page) => {
      if (!next && length === steps.length - 1) return;
      const left = steps.at(length + 1)?.view;
      if (next === undefined) void left?.then(camera?.returnToView);
      setState((s) => ({
        ...s,
        steps: [...s.steps.slice(0, length + 1), ...(next ? [{ ...step(next), view: left }] : [])],
      }));
    },
    [camera, steps],
  );
  const trail = useMemo(() => ({ steps, root, isCompared }), [steps, root, isCompared]);
  const follow = useCallback(
    ({ steps, root, isCompared }: Trail) => {
      setCompared(isCompared ? { save, from: revision, to: revision } : null);
      setState({ save, revision, root, steps });
    },
    [save, revision],
  );
  const top = steps[steps.length - 1];
  const nav = useMemo<PanelNav>(
    () => ({
      path: steps.flatMap(({ opened }) => opened ?? []),
      pageKey: top.key,
      push,
      popTo,
      picked,
      compare: () =>
        setCompared((last) =>
          last?.save === save && revision <= last.to
            ? { ...last, to: last.to + 1 }
            : { save, from: revision + 1, to: revision + 1 },
        ),
      trail,
      follow,
    }),
    [steps, top, push, popTo, picked, save, revision, trail, follow],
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
  const { root } = usePanelHost();
  // The same page can stand at the root and be opened from a row.
  const kind = opened?.subject.kind ?? picked?.kind ?? root.kind;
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
 * The ref of a page, whose heading takes the focus of the key that opened the
 * page. A page that comes back gives it to the link or the chart it left from.
 */
export function useArrival<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const kept = useContext(StepContext)?.kept;
  useLayoutEffect(() => {
    const from = kept?.get(FOCUS) as Opener | undefined;
    const page = ref.current;
    const head = page?.querySelector("h1");
    const isFree = () => [document.body, head].some((e) => e === document.activeElement);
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
    head?.focus({ preventScroll: true });
    if (from === HEAD) return;
    // A long table draws the row once the page is back at its scroll place.
    const observer = new MutationObserver(() => {
      if (!isFree() || focusOpener()) observer.disconnect();
    });
    observer.observe(page, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [kept]);
  return ref;
}

/**
 * Opens a page over the one that shows. A game that then moves the map does so after it, as Back
 * returns to where the map is now. `state` is what the
 * page's `useKept` finds, for a row that is about one part of it. For `holders`, see `push`.
 */
export function useOpenPage() {
  const { push } = usePanelNav();
  const kept = useContext(StepContext)?.kept;
  return useCallback(
    (page: Page, state?: Record<string, unknown>, holders?: number) => {
      const from = document.activeElement;
      const byKey = from?.matches(":focus-visible") ?? false;
      if (from && byKey) {
        const at = partsOf(from.closest("article")).indexOf(from as HTMLElement);
        kept?.set(FOCUS, { at, ...describe(from) } satisfies Opener);
      } else kept?.delete(FOCUS);
      push(page, { ...state, ...(byKey && { [FOCUS]: HEAD }) }, holders);
    },
    [push, kept],
  );
}

export interface Modifiers {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

/** Whether a press, or an Enter, is one that adds to the selection, as it does on the map */
export const isAdding = ({ shiftKey, ctrlKey, metaKey }: Modifiers) =>
  shiftKey || ctrlKey || metaKey;

/**
 * Adds a country to the user's selection. False for what cannot join one, as in a game that
 * selects one thing at a time; the caller then opens its page. Also a first country stands in the
 * panel of the map mode, for others to join it.
 */
export function useAdd() {
  const countries = usePanelHost().selection?.countries;
  const { compare } = usePanelNav();
  return (subject: SubjectRow | undefined): boolean => {
    if (subject?.kind !== "country" || !countries) return false;
    if (countries.add(subject.row)) compare();
    return true;
  };
}

/** Takes the country of a row out of the filter. A last country stays in the panel that shows. */
export function useRemove() {
  const countries = usePanelHost().selection?.countries;
  const { compare } = usePanelNav();
  return (row: number) => {
    if (countries?.remove(row)) compare();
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
    // The top is there at once, and the page can scroll to a row of its own.
    if (place === 0) settle();
    else if (element.firstElementChild) observer.observe(element.firstElementChild);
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
