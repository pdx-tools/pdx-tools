import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useEu5SelectionState, useEu5Engine, useEu5Players } from "./store";
import { useFrameSubject } from "./useJumpToEntity";
import MagnifyingGlassIcon from "@heroicons/react/24/outline/MagnifyingGlassIcon";
import { Command as CommandPrimitive } from "cmdk";
import { cx } from "class-variance-authority";
import type { SearchResult } from "./ui-engine";
import styles from "./Eu5Toolbar.module.css";
import { Eu5ShortcutPanel } from "./Eu5ShortcutPanel";
import { focusRing } from "@/components/game/focusRing";
import { Kbd } from "@/components/game/Kbd";
import { isPlateKey } from "@/components/atlas/plateKey";
import { usePlateLayout } from "@/components/atlas/plateLayout";

/**
 * The search box at the top of the plate, with the Players preset and the
 * shortcuts beside it. `/` opens the search. Below 1280px the box is a
 * button until it opens; on a phone it opens over the top line.
 */
export function Eu5Toolbar() {
  const layout = usePlateLayout();
  const compact = layout !== "wide";
  const phone = layout === "phone";
  const [searchActive, setSearchActive] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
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
      if (e.key === "/" && !searchActive && isPlateKey(e, searchButton.current)) {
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

  const frameSubject = useFrameSubject();

  const handleSelect = useCallback(
    async (result: SearchResult) => {
      if (result.kind === "country") {
        await engine.commands.changeSelection("replace", "countries", [result.id]);
      } else {
        await engine.commands.setFocusedLocation(result.id);
      }
      // Show the pick, then frame it beside the inset.
      frameSubject({ pick: true });
      setSearchActive(false);
      setQuery("");
      setResults([]);
    },
    [engine, frameSubject],
  );

  const handleDismiss = useCallback(() => {
    setSearchActive(false);
    setQuery("");
    setResults([]);
  }, []);

  const handleSelectPlayers = useCallback(async () => {
    handleDismiss();
    await engine.commands.selectPlayers();
    frameSubject({ pick: true });
  }, [engine, frameSubject, handleDismiss]);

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
      data-state={searchActive ? "open" : "closed"}
      onKeyDown={(e) => {
        // Esc clears the text, then closes and hands focus back.
        if (e.key !== "Escape" || !searchActive) return;
        e.preventDefault();
        if (query) {
          setQuery("");
          setResults([]);
        } else {
          handleDismiss();
          searchButton.current?.focus();
        }
      }}
      className={cx(
        "pointer-events-auto",
        !compact
          ? "relative w-[320px] max-w-full"
          : !searchActive
            ? "relative"
            : phone
              ? "absolute inset-0 z-10"
              : "relative w-full max-w-[320px]",
      )}
    >
      {/* A press anywhere else closes the search, which touch has no Esc for. */}
      {searchActive && (
        <div className="pointer-events-auto fixed inset-0 z-[-1]" onClick={handleDismiss} />
      )}

      <div
        className={cx(
          "relative flex items-center gap-1 border-[1.5px] border-ink bg-paper-2 px-1 font-game-ui",
          // A phone's search covers the whole top line.
          phone && searchActive ? "h-full" : "h-[34px]",
        )}
      >
        {/* Search trigger — icon + kbd hint share one hit target */}
        <button
          ref={searchButton}
          type="button"
          onClick={openSearch}
          className={cx(
            "flex h-7 min-w-0 items-center gap-2 px-1.5 text-ink-2 hover:bg-hover hover:text-ink",
            !searchActive && !compact && "flex-1",
            focusRing,
          )}
          aria-label="Search countries or locations"
        >
          <MagnifyingGlassIcon className="h-4 w-4 shrink-0" />
          {!searchActive && !compact && (
            <>
              <span className="truncate text-sm">Search countries or locations</span>
              <Kbd className="ml-auto">/</Kbd>
            </>
          )}
        </button>

        {/* Search input */}
        {searchActive && (
          <CommandPrimitive shouldFilter={false} className="flex-1">
            <CommandPrimitive.Input
              ref={inputRef}
              value={query}
              onValueChange={setQuery}
              placeholder="Search countries or locations..."
              className="h-7 w-full border-0 bg-transparent px-0 text-sm text-ink outline-none placeholder:text-ink-2"
            />

            {showDropdown && (
              <div className="absolute top-full right-0 left-0 mt-1">
                <div className="border-[1.5px] border-ink bg-paper-2">
                  <CommandPrimitive.List className="max-h-80 overflow-y-auto p-1.5">
                    <CommandPrimitive.Empty className="py-4 text-center text-[13px] text-ink-2">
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
                            className="flex cursor-default items-center gap-2 px-2.5 py-1.5 text-sm text-ink outline-none select-none aria-selected:bg-hover"
                          >
                            <span className="shrink-0 font-game-num text-xs text-ink-2">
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
                            className="flex cursor-default items-center px-2.5 py-1.5 text-sm text-ink outline-none select-none aria-selected:bg-hover"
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

        {/* The Players preset, hidden on saves with nothing for it to select. It
            gives way to an open search, but a phone only has room for it there. */}
        {searchActive === phone && hasPlayers && (
          <>
            <span className="h-4 w-px shrink-0 bg-rule" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={selectionState?.preset === "players"}
              onClick={() => void handleSelectPlayers()}
              className={cx(
                "h-7 shrink-0 px-2 text-[13px] font-medium whitespace-nowrap text-ink",
                "hover:bg-hover aria-pressed:bg-ink aria-pressed:text-paper-2",
                focusRing,
              )}
            >
              Players
            </button>
          </>
        )}

        {/* Shortcuts toggle — always at right edge */}
        {!searchActive && !phone && <Eu5ShortcutPanel />}
      </div>
    </div>
  );
}
