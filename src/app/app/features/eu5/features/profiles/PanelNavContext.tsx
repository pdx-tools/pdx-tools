import type React from "react";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { ActiveProfileIdentity, GoodRef } from "@/wasm/wasm_eu5";
import { useEu5MapMode, useEu5UserSelectionRevision } from "../../store";

export type PanelNavEntry =
  /** A profile; `tab` is the tab it shows, when it was opened on one or one was chosen in it */
  | { kind: "profile"; profile: ActiveProfileIdentity; label: string; tab?: string }
  | { kind: "focus"; profile: Extract<ActiveProfileIdentity, { kind: "location" }>; label: string }
  /**
   * Who made a good, opened from a row of goods; it marks the entity it came
   * from. Opened from a selection's goods, `scope` is the scope chosen in it.
   */
  | { kind: "good"; good: GoodRef; origin?: GoodOrigin; label: string; scope?: GoodScope };

/** What a good's page shows when opened from a selection */
export type GoodScope = "selection" | "world";

/** The country or market whose goods opened a good's profile */
export type GoodOrigin = { kind: "country" | "market"; id: number; name: string };

type ProfileTabKind = ActiveProfileIdentity["kind"];
type ProfileTabs = Record<ProfileTabKind, string>;

export const DEFAULT_PROFILE_TABS: ProfileTabs = {
  country: "overview",
  market: "overview",
  location: "overview",
};

export function setProfileTabValue(
  tabs: ProfileTabs,
  kind: ProfileTabKind,
  value: string,
): ProfileTabs {
  return { ...tabs, [kind]: value };
}

export function locationProfileEntry(locationIdx: number, label: string): PanelNavEntry {
  return {
    kind: "focus",
    profile: { kind: "location", location: { key: locationIdx, name: label } },
    label,
  };
}

export function countryProfileEntry(
  countryIdx: number,
  label: string,
  tab?: string,
): PanelNavEntry {
  return {
    kind: "profile",
    profile: { kind: "country", country: { key: countryIdx, name: label } },
    label,
    tab,
  };
}

export function marketProfileEntry(marketId: number, label: string, tab?: string): PanelNavEntry {
  return {
    kind: "profile",
    profile: { kind: "market", market: { key: marketId, name: label } },
    label,
    tab,
  };
}

export function entityProfileEntry(
  kind: "country" | "market",
  id: number,
  label: string,
  tab?: string,
): PanelNavEntry {
  return kind === "market"
    ? marketProfileEntry(id, label, tab)
    : countryProfileEntry(id, label, tab);
}

export function goodProfileEntry(good: GoodRef, origin?: GoodOrigin): PanelNavEntry {
  return { kind: "good", good, origin, label: good.name };
}

/** The views of the Markets insight */
export type MarketsView = "goods" | "population" | "production";

/**
 * The Markets view and the profile tabs that show the same thing for one
 * market or country as the view does for several: narrowing a selection to
 * one, or widening it, keeps what the user was looking at.
 */
const PROFILE_TAB_OF_VIEW: Record<MarketsView, Partial<Record<ProfileTabKind, string>>> = {
  goods: { market: "overview" },
  production: { market: "production", country: "production" },
  population: { market: "population", country: "population" },
};

/** The prices that production is valued at */
export type ProductionBasis = "base" | "market";

interface PanelNavApi {
  stack: PanelNavEntry[];
  rootLabel: string | undefined;
  top: PanelNavEntry | undefined;
  pushMany: (entries: PanelNavEntry[], rootLabel?: string) => void;
  popTo: (length: number) => void;
  reset: () => void;
  profileTabs: ProfileTabs;
  /** The tabs of the selection's own profile in the Markets map mode, which follow its views */
  marketsProfileTabs: ProfileTabs;
  /** Chooses a profile's tab; in the Markets map mode's own profile, its view follows */
  setProfileTab: (kind: ProfileTabKind, value: string, marketsRoot?: boolean) => void;
  /** Sets the scope of the good's page at the top of the stack */
  setGoodScope: (scope: GoodScope) => void;
  marketsView: MarketsView;
  setMarketsView: (view: MarketsView) => void;
  productionBasis: ProductionBasis;
  setProductionBasis: (basis: ProductionBasis) => void;
  /** The tables shown in full, by their noun, at each depth of the stack */
  expandedTables: ReadonlyMap<number, ReadonlySet<string>>;
  setTableExpanded: (depth: number, key: string, expanded: boolean) => void;
}

const PanelNavContext = createContext<PanelNavApi | null>(null);
const EMPTY_STACK: PanelNavEntry[] = [];

export function usePanelNav(): PanelNavApi {
  const ctx = useContext(PanelNavContext);
  if (!ctx) throw new Error("usePanelNav must be used within PanelNavProvider");
  return ctx;
}

/**
 * The tab of the profile on top: the tab its entry was opened on or last
 * shown, else the last tab chosen in a profile of its kind. The selection's
 * own profile in the Markets map mode keeps its tabs apart, in step with the
 * Markets views, so neither leaks into other map modes or drill-ins.
 */
export function useProfileTab(kind: ProfileTabKind, defaultValue = "overview") {
  const nav = usePanelNav();
  const marketsRoot = useEu5MapMode() === "markets" && nav.stack.length === 0;
  const top = nav.top;
  const entryTab = top?.kind === "profile" && top.profile.kind === kind ? top.tab : undefined;
  const tabs = marketsRoot ? nav.marketsProfileTabs : nav.profileTabs;
  const value = entryTab ?? tabs[kind] ?? defaultValue;
  const onValueChange = useCallback(
    (nextValue: string) => nav.setProfileTab(kind, nextValue, marketsRoot),
    [kind, nav, marketsRoot],
  );

  return { value, onValueChange };
}

/**
 * Whether a table of the panel shown is in full: kept per depth of the stack,
 * so Back returns to a table as the user left it.
 */
export function useTableExpanded(key: string) {
  const nav = usePanelNav();
  const depth = nav.stack.length;
  const { setTableExpanded } = nav;
  const setExpanded = useCallback(
    (expanded: boolean) => setTableExpanded(depth, key, expanded),
    [depth, key, setTableExpanded],
  );
  return [nav.expandedTables.get(depth)?.has(key) ?? false, setExpanded] as const;
}

/** The tables kept in full, of the panels at a depth of the stack and above */
function keepTables(tables: ReadonlyMap<number, ReadonlySet<string>>, depth: number) {
  const kept = [...tables].filter(([at]) => at <= depth);
  return kept.length === tables.size ? tables : new Map(kept);
}

export function PanelNavProvider({ children }: { children: React.ReactNode }) {
  const [stack, setStack] = useState<PanelNavEntry[]>([]);
  const [rootLabel, setRootLabel] = useState<string | undefined>(undefined);
  const [profileTabs, setProfileTabs] = useState<ProfileTabs>(DEFAULT_PROFILE_TABS);
  const [marketsProfileTabs, setMarketsProfileTabs] = useState<ProfileTabs>(DEFAULT_PROFILE_TABS);
  const [marketsView, setMarketsViewState] = useState<MarketsView>("goods");
  const [productionBasis, setProductionBasis] = useState<ProductionBasis>("base");
  const [expandedTables, setExpandedTables] = useState<ReadonlyMap<number, ReadonlySet<string>>>(
    new Map(),
  );

  const userSelectionRevision = useEu5UserSelectionRevision();
  const [previousUserSelectionRevision, setPreviousUserSelectionRevision] =
    useState(userSelectionRevision);
  const userSelectionChanged = previousUserSelectionRevision !== userSelectionRevision;
  const effectiveStack = userSelectionChanged ? EMPTY_STACK : stack;
  const effectiveRootLabel = userSelectionChanged ? undefined : rootLabel;

  if (userSelectionChanged) {
    setPreviousUserSelectionRevision(userSelectionRevision);
    setStack([]);
    setRootLabel(undefined);
    setExpandedTables(new Map());
  }

  // A page pushed opens with its tables collapsed: Back cleared what was kept
  // above the depth it returned to.
  const pushMany = useCallback((entries: PanelNavEntry[], nextRootLabel?: string) => {
    if (nextRootLabel != null) {
      setRootLabel(nextRootLabel);
    }
    setStack((s) => [...s, ...entries]);
  }, []);

  const popTo = useCallback((length: number) => {
    setExpandedTables((tables) => keepTables(tables, length));
    setStack((s) => s.slice(0, length));
  }, []);

  const reset = useCallback(() => {
    setStack([]);
    setRootLabel(undefined);
    setExpandedTables(new Map());
  }, []);

  const setTableExpanded = useCallback((depth: number, key: string, expanded: boolean) => {
    setExpandedTables((tables) => {
      const keys = tables.get(depth) ?? new Set<string>();
      if (keys.has(key) === expanded) return tables;
      const nextKeys = new Set(keys);
      if (expanded) nextKeys.add(key);
      else nextKeys.delete(key);
      return new Map(tables).set(depth, nextKeys);
    });
  }, []);

  // A tab chosen in a profile is the last of its kind, and the profile's own,
  // so Back returns to it.
  const setProfileTab = useCallback((kind: ProfileTabKind, value: string, marketsRoot = false) => {
    if (marketsRoot) {
      // The tab sets the Markets view, which sets the other profiles' tabs.
      const view = (Object.keys(PROFILE_TAB_OF_VIEW) as MarketsView[]).find(
        (view) => PROFILE_TAB_OF_VIEW[view][kind] === value,
      );
      if (view) setMarketsViewState(view);
      setMarketsProfileTabs((tabs) =>
        setProfileTabValue(view ? { ...tabs, ...PROFILE_TAB_OF_VIEW[view] } : tabs, kind, value),
      );
    } else {
      setProfileTabs((tabs) => setProfileTabValue(tabs, kind, value));
    }
    setStack((s) => {
      const top = s[s.length - 1];
      if (top?.kind !== "profile" || top.profile.kind !== kind) return s;
      return [...s.slice(0, -1), { ...top, tab: value }];
    });
  }, []);

  const setMarketsView = useCallback((view: MarketsView) => {
    setMarketsViewState(view);
    setMarketsProfileTabs((tabs) => ({ ...tabs, ...PROFILE_TAB_OF_VIEW[view] }));
  }, []);

  const setGoodScope = useCallback((scope: GoodScope) => {
    setStack((s) => {
      const top = s[s.length - 1];
      if (top?.kind !== "good") return s;
      return [...s.slice(0, -1), { ...top, scope }];
    });
  }, []);

  const api = useMemo<PanelNavApi>(
    () => ({
      stack: effectiveStack,
      rootLabel: effectiveRootLabel,
      top: effectiveStack[effectiveStack.length - 1],
      pushMany,
      popTo,
      reset,
      profileTabs,
      marketsProfileTabs,
      setProfileTab,
      setGoodScope,
      marketsView,
      setMarketsView,
      productionBasis,
      setProductionBasis,
      expandedTables,
      setTableExpanded,
    }),
    [
      effectiveStack,
      effectiveRootLabel,
      pushMany,
      popTo,
      reset,
      profileTabs,
      marketsProfileTabs,
      setProfileTab,
      setGoodScope,
      marketsView,
      setMarketsView,
      productionBasis,
      expandedTables,
      setTableExpanded,
    ],
  );

  return <PanelNavContext.Provider value={api}>{children}</PanelNavContext.Provider>;
}
