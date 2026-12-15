import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  useEu5SelectionState,
  useEu5Engine,
  useEu5Players,
  useSetEu5InsightPanelOpen,
} from "./store";
import { useFrameSelection } from "./useFrameSelection";
import { useJumpToEntity } from "./useJumpToEntity";
import MagnifyingGlassIcon from "@heroicons/react/24/outline/MagnifyingGlassIcon";
import { Command as CommandPrimitive } from "cmdk";
import { cx } from "class-variance-authority";
import type { SearchResult } from "./ui-engine";
import styles from "./Eu5Toolbar.module.css";
import { Eu5ShortcutPanel } from "./Eu5ShortcutPanel";
import { focusRing } from "@/components/game/focusRing";
import { Kbd } from "@/components/game/Kbd";
import { resolveSearchSelection } from "./searchSelection";

export function Eu5Toolbar() {
  const [searchActive, setSearchActive] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const engine = useEu5Engine();
  const selectionState = useEu5SelectionState();
  const searchQuery = query.trim();
  // Observer saves have no players, so the preset has nothing to select.
  const hasPlayers = useEu5Players().length > 0;

  const openSearch = useCallback(() => {
    setSearchActive(true);
  }, []);

  // Global "/" shortcut to open search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "/" &&
        !searchActive &&
        !(document.activeElement instanceof HTMLInputElement) &&
        !(document.activeElement instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [searchActive, openSearch]);

  // Auto-focus input when search activates
  useEffect(() => {
    if (searchActive) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [searchActive]);

  // Debounced search
  useEffect(() => {
    if (!searchQuery) return;

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const hits = await engine.queries.searchEntities(searchQuery);
        setResults(hits);
      } finally {
        setIsSearching(false);
      }
    }, 100);

    return () => clearTimeout(timer);
  }, [engine, searchQuery]);

  const jumpToEntity = useJumpToEntity();

  const handleSelect = useCallback(
    async (result: SearchResult) => {
      const selection = resolveSearchSelection(result);
      if (selection.kind === "country") {
        await engine.commands.changeSelection("replace", "countries", [selection.countryIdx]);
      } else {
        await engine.commands.setFocusedLocation(selection.locationIdx);
      }
      jumpToEntity(selection.jumpTo);
      setSearchActive(false);
      setQuery("");
      setResults([]);
    },
    [engine, jumpToEntity],
  );

  const handleDismiss = useCallback(() => {
    setSearchActive(false);
    setQuery("");
    setResults([]);
  }, []);

  const frameSelection = useFrameSelection();
  const setInsightOpen = useSetEu5InsightPanelOpen();
  const handleSelectPlayers = useCallback(async () => {
    const wasEmpty = engine.getState().selectionState?.isEmpty ?? true;
    await engine.commands.selectPlayers();
    // A new selection opens the panel, but only after a render, so open it
    // now for the frame to clear it.
    if (wasEmpty && !(engine.getState().selectionState?.isEmpty ?? true)) {
      setInsightOpen(true);
    }
    await frameSelection();
  }, [engine, frameSelection, setInsightOpen]);

  const countryResults = useMemo(
    () => (searchQuery ? results.filter((r) => r.kind === "country") : []),
    [results, searchQuery],
  );
  const locationResults = useMemo(
    () => (searchQuery ? results.filter((r) => r.kind === "location") : []),
    [results, searchQuery],
  );
  const hasResults = countryResults.length > 0 || locationResults.length > 0;
  const showDropdown = searchActive && (hasResults || (searchQuery.length > 0 && !isSearching));

  return (
    <div
      className={cx(
        "absolute top-4 left-1/2 z-20 -translate-x-1/2",
        searchActive ? "pointer-events-auto" : "pointer-events-none",
      )}
    >
      {/* Click-away backdrop for search dropdown */}
      {showDropdown && (
        <div className="pointer-events-auto fixed inset-0 z-[-1]" onClick={handleDismiss} />
      )}

      <div
        className={cx(
          "relative flex items-center gap-1 rounded-panel border border-game-line-strong bg-game-overlay px-1.5 py-1.5 font-game-ui shadow-xl backdrop-blur-md",
          "transition-all duration-200",
          searchActive && "w-[24rem]",
        )}
      >
        {/* Search trigger — icon + kbd hint share one hit target */}
        <button
          type="button"
          onClick={openSearch}
          className={cx(
            "pointer-events-auto flex h-7 shrink-0 items-center gap-1.5 rounded-control px-1.5 text-game-ink-500 transition-colors hover:bg-game-panel-hover hover:text-game-ink-100",
            focusRing,
          )}
          aria-label="Search countries or locations"
        >
          <MagnifyingGlassIcon className="h-4 w-4" />
          {!searchActive && <Kbd>/</Kbd>}
        </button>

        {/* Preset buttons + surrounding separators — hidden while search is open
            and on saves with nothing for the preset to select */}
        {!searchActive && hasPlayers && (
          <>
            <span className="h-4 w-px shrink-0 bg-game-line-strong" aria-hidden="true" />
            <button
              type="button"
              onClick={() => void handleSelectPlayers()}
              className={cx(
                "pointer-events-auto h-7 shrink-0 rounded-control px-3 font-game-ui text-[12.5px] font-medium whitespace-nowrap transition-colors",
                focusRing,
                selectionState?.preset === "players"
                  ? "bg-game-accent-soft text-game-accent-100 shadow-[inset_0_-1px_0_var(--game-accent-300)]"
                  : "text-game-ink-300 hover:bg-game-panel-hover hover:text-game-ink-100",
              )}
            >
              Players
            </button>
            <span className="h-4 w-px shrink-0 bg-game-line-strong" aria-hidden="true" />
          </>
        )}

        {/* Search input */}
        {searchActive && (
          <CommandPrimitive shouldFilter={false} className="flex-1">
            <CommandPrimitive.Input
              ref={inputRef}
              value={query}
              onValueChange={setQuery}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  handleDismiss();
                }
              }}
              placeholder="Search countries or locations..."
              className="h-7 w-full border-0 bg-transparent px-0 text-[12.5px] text-game-ink-100 outline-none placeholder:text-game-ink-500"
            />

            {showDropdown && (
              <div className="absolute top-full right-0 left-0 mt-2">
                <div className="rounded-panel border border-game-line-strong bg-game-panel/95 shadow-2xl backdrop-blur-md">
                  <CommandPrimitive.List className="max-h-80 overflow-y-auto p-1.5">
                    <CommandPrimitive.Empty className="py-4 text-center text-xs text-game-ink-500">
                      No results found
                    </CommandPrimitive.Empty>

                    {countryResults.length > 0 && (
                      <CommandPrimitive.Group
                        heading="Countries"
                        className={cx("overflow-hidden", styles.searchGroup)}
                      >
                        {countryResults.map((result) => (
                          <CommandPrimitive.Item
                            key={`country-${result.id}`}
                            onSelect={() => void handleSelect(result)}
                            className="flex cursor-default items-center gap-2 rounded-plate px-2.5 py-2 text-[12.5px] text-game-ink-300 outline-none select-none aria-selected:bg-game-panel-hover aria-selected:text-game-ink-100"
                          >
                            <span className="shrink-0 font-game-num text-[12px] text-game-ink-500">
                              {result.tag}
                            </span>
                            <span className="truncate">{result.name}</span>
                          </CommandPrimitive.Item>
                        ))}
                      </CommandPrimitive.Group>
                    )}

                    {locationResults.length > 0 && (
                      <CommandPrimitive.Group
                        heading="Locations"
                        className={cx("overflow-hidden", styles.searchGroup)}
                      >
                        {locationResults.map((result) => (
                          <CommandPrimitive.Item
                            key={`location-${result.id}`}
                            onSelect={() => void handleSelect(result)}
                            className="flex cursor-default items-center rounded-plate px-2.5 py-2 text-[12.5px] text-game-ink-300 outline-none select-none aria-selected:bg-game-panel-hover aria-selected:text-game-ink-100"
                          >
                            <span className="truncate">{result.name}</span>
                          </CommandPrimitive.Item>
                        ))}
                      </CommandPrimitive.Group>
                    )}
                  </CommandPrimitive.List>
                </div>
              </div>
            )}
          </CommandPrimitive>
        )}

        {/* Shortcuts toggle — always at right edge */}
        {!searchActive && <Eu5ShortcutPanel />}
      </div>
    </div>
  );
}
