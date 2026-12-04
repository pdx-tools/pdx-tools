import type React from "react";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import type { ActiveProfileIdentity } from "@/wasm/wasm_eu5";
import { useEu5UserSelectionRevision } from "../../store";

export type PanelNavEntry =
  | { kind: "profile"; profile: ActiveProfileIdentity; label: string }
  | { kind: "focus"; profile: Extract<ActiveProfileIdentity, { kind: "location" }>; label: string }
  /** An insight opened from a profile, over whatever the selection would show. */
  | { kind: "insight"; insight: "markets"; label: string };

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

export function countryProfileEntry(countryIdx: number, label: string): PanelNavEntry {
  return {
    kind: "profile",
    profile: { kind: "country", country: { key: countryIdx, name: label } },
    label,
  };
}

export function marketProfileEntry(marketId: number, label: string): PanelNavEntry {
  return {
    kind: "profile",
    profile: { kind: "market", market: { key: marketId, name: label } },
    label,
  };
}

export function entityProfileEntry(
  kind: "country" | "market",
  id: number,
  label: string,
): PanelNavEntry {
  return kind === "market" ? marketProfileEntry(id, label) : countryProfileEntry(id, label);
}

/** The Markets insight, on its Production view, opened from a profile */
export function marketsProductionEntry(): PanelNavEntry {
  return { kind: "insight", insight: "markets", label: "Production" };
}

/** The views of the Markets insight */
export type MarketsView = "goods" | "population" | "production";

/** The good of the Production view, or all goods by value */
export type ProductionGood = { kind: "all" } | { kind: "good"; key: string };

/** Entries to push once the selection change that the caller is about to make arrives */
type PendingPush = { fromRevision: number; entries: PanelNavEntry[]; rootLabel?: string };

interface PanelNavApi {
  stack: PanelNavEntry[];
  rootLabel: string | undefined;
  top: PanelNavEntry | undefined;
  pushMany: (entries: PanelNavEntry[], rootLabel?: string) => void;
  popTo: (length: number) => void;
  reset: () => void;
  profileTabs: ProfileTabs;
  setProfileTab: (kind: ProfileTabKind, value: string) => void;
  marketsView: MarketsView;
  setMarketsView: (view: MarketsView) => void;
  productionGood: ProductionGood;
  setProductionGood: (good: ProductionGood) => void;
  /**
   * Push `entries` after the user selection change that the caller makes next.
   * A user selection change clears the stack, so a plain push before it is lost.
   * Call `cancelPendingPush` if the change fails.
   */
  pushAfterSelectionChange: (entries: PanelNavEntry[], rootLabel?: string) => void;
  cancelPendingPush: () => void;
}

const PanelNavContext = createContext<PanelNavApi | null>(null);
const EMPTY_STACK: PanelNavEntry[] = [];

export function usePanelNav(): PanelNavApi {
  const ctx = useContext(PanelNavContext);
  if (!ctx) throw new Error("usePanelNav must be used within PanelNavProvider");
  return ctx;
}

export function useProfileTab(kind: ProfileTabKind, defaultValue = "overview") {
  const nav = usePanelNav();
  const value = nav.profileTabs[kind] ?? defaultValue;
  const onValueChange = useCallback(
    (nextValue: string) => nav.setProfileTab(kind, nextValue),
    [kind, nav],
  );

  return { value, onValueChange };
}

export function PanelNavProvider({ children }: { children: React.ReactNode }) {
  const [stack, setStack] = useState<PanelNavEntry[]>([]);
  const [rootLabel, setRootLabel] = useState<string | undefined>(undefined);
  const [profileTabs, setProfileTabs] = useState<ProfileTabs>(DEFAULT_PROFILE_TABS);
  const [marketsView, setMarketsView] = useState<MarketsView>("goods");
  const [productionGood, setProductionGood] = useState<ProductionGood>({ kind: "all" });
  const [pendingPush, setPendingPush] = useState<PendingPush | null>(null);

  const userSelectionRevision = useEu5UserSelectionRevision();
  const [previousUserSelectionRevision, setPreviousUserSelectionRevision] =
    useState(userSelectionRevision);
  const userSelectionChanged = previousUserSelectionRevision !== userSelectionRevision;
  // Only the first change after the request is the one the caller made.
  const pushed =
    userSelectionChanged && pendingPush?.fromRevision === previousUserSelectionRevision
      ? pendingPush
      : null;
  const effectiveStack = userSelectionChanged ? (pushed?.entries ?? EMPTY_STACK) : stack;
  const effectiveRootLabel = userSelectionChanged ? pushed?.rootLabel : rootLabel;

  if (userSelectionChanged) {
    setPreviousUserSelectionRevision(userSelectionRevision);
    setStack(pushed?.entries ?? []);
    setRootLabel(pushed?.rootLabel);
    if (pendingPush) setPendingPush(null);
  }

  const pushMany = useCallback((entries: PanelNavEntry[], nextRootLabel?: string) => {
    if (nextRootLabel != null) {
      setRootLabel(nextRootLabel);
    }
    setStack((s) => [...s, ...entries]);
  }, []);

  const popTo = useCallback((length: number) => {
    setStack((s) => s.slice(0, length));
  }, []);

  const reset = useCallback(() => {
    setStack([]);
    setRootLabel(undefined);
  }, []);

  const pushAfterSelectionChange = useCallback(
    (entries: PanelNavEntry[], nextRootLabel?: string) => {
      // Commit now: the selection change can render before a batched update would.
      flushSync(() =>
        setPendingPush({ fromRevision: userSelectionRevision, entries, rootLabel: nextRootLabel }),
      );
    },
    [userSelectionRevision],
  );

  const cancelPendingPush = useCallback(() => setPendingPush(null), []);

  const setProfileTab = useCallback((kind: ProfileTabKind, value: string) => {
    setProfileTabs((tabs) => setProfileTabValue(tabs, kind, value));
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
      setProfileTab,
      marketsView,
      setMarketsView,
      productionGood,
      setProductionGood,
      pushAfterSelectionChange,
      cancelPendingPush,
    }),
    [
      effectiveStack,
      effectiveRootLabel,
      pushMany,
      popTo,
      reset,
      profileTabs,
      setProfileTab,
      marketsView,
      productionGood,
      pushAfterSelectionChange,
      cancelPendingPush,
    ],
  );

  return <PanelNavContext.Provider value={api}>{children}</PanelNavContext.Provider>;
}
