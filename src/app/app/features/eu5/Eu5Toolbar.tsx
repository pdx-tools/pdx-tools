import { useState, useEffect, useRef } from "react";
import { useEu5SelectionState, useEu5Engine, useEu5Players } from "./store";
import { useFrameSubject } from "./useJumpToEntity";
import MagnifyingGlassIcon from "@heroicons/react/24/outline/MagnifyingGlassIcon";
import { Command as CommandPrimitive } from "cmdk";
import { cx } from "class-variance-authority";
import type { SearchResult } from "./workers/game/game-module";
import { atlasLineButton } from "@/components/atlas/buttons";
import { focusRing } from "@/components/game/focusRing";
import { Kbd } from "@/components/game/Kbd";
import { usePlateKey } from "@/components/atlas/plateKey";
import { usePlateLayout } from "@/components/atlas/plateLayout";

const resultKey = ({ kind, id }: SearchResult) => `${kind}-${id}`;

const RESULT_GROUPS = [
  ["Countries", "country"],
  ["Locations", "location"],
] as const;

/**
 * The search in the top line, with the Players preset beside it. `/` opens
 * the search. Below 1280px it is a button that opens over the controls beside
 * it; on a phone it opens over the whole line, which has room for the preset
 * only there.
 */
export function Eu5Toolbar() {
  const layout = usePlateLayout();
  const compact = layout !== "wide";
  const phone = layout === "phone";
  const [searchActive, setSearchActive] = useState(false);
  const [query, setQuery] = useState("");
  /** The last answer, and the query that it is for */
  const [results, setResults] = useState<{ query: string; hits: SearchResult[] } | null>(null);
  const [highlighted, setHighlighted] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const engine = useEu5Engine();
  const selectionState = useEu5SelectionState();
  const searchQuery = query.trim();
  // Observer saves have no players, so the preset has nothing to select.
  const hasPlayers = useEu5Players().length > 0;

  usePlateKey(searchButton, (event) => {
    if (event.key !== "/" || searchActive) return;
    event.preventDefault();
    setSearchActive(true);
  });

  // Auto-focus input when search activates
  useEffect(() => {
    if (searchActive) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [searchActive]);

  useEffect(() => {
    if (!searchQuery) return;

    let current = true;
    const timer = setTimeout(async () => {
      const hits = await engine.queries.searchEntities(searchQuery);
      if (!current) return;
      setResults({ query: searchQuery, hits });
      setHighlighted(hits.length > 0 ? resultKey(hits[0]) : "");
    }, 100);

    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [engine, searchQuery]);

  const frameSubject = useFrameSubject();

  const handleDismiss = () => {
    setSearchActive(false);
    setQuery("");
    setResults(null);
  };

  const handleSelect = async (result: SearchResult) => {
    if (result.kind === "country") {
      await engine.commands.changeFilter("replace", { kind: "country", id: result.id });
    } else {
      await engine.commands.setFocusedLocation(result.id);
    }
    // Show the pick, then frame it beside the inset.
    frameSubject({ pick: true });
    handleDismiss();
    searchButton.current?.focus();
  };

  const onPlayers = selectionState?.isPlayers ?? false;
  const togglePlayers = async () => {
    handleDismiss();
    // On a phone the preset closes with the search.
    if (phone) searchButton.current?.focus();
    if (onPlayers) {
      await engine.commands.clearSelection();
      return;
    }
    await engine.commands.selectPlayers();
    frameSubject({ pick: true });
  };

  // The older hits stay until the new ones are there, so that the list does not blink
  // between letters, but Enter picks none of them.
  const hits = searchActive && searchQuery ? results?.hits : undefined;
  const isOlder = results?.query !== searchQuery;

  // The Players preset, absent from saves with nothing for it to select.
  const players = hasPlayers && (
    <button
      type="button"
      aria-pressed={onPlayers}
      onClick={() => void togglePlayers()}
      className={cx(atlasLineButton, "aria-pressed:bg-ink aria-pressed:text-paper-2")}
    >
      Players
    </button>
  );

  return (
    <div
      data-state={searchActive ? "open" : "closed"}
      onKeyDown={(e) => {
        // Esc clears the text, then closes and hands focus back.
        if (e.key !== "Escape" || !searchActive) return;
        e.preventDefault();
        if (query) {
          setQuery("");
          setResults(null);
        } else {
          handleDismiss();
          searchButton.current?.focus();
        }
      }}
      className="flex shrink-0 items-center gap-1"
    >
      {/* A press anywhere else closes the search, which touch has no Esc for. */}
      {searchActive && (
        <div className="pointer-events-auto fixed inset-0 z-[-1]" onClick={handleDismiss} />
      )}

      <div
        className={cx(
          "shrink-0",
          !phone && "relative h-8 pointer-coarse:h-11",
          !compact ? "w-62" : "w-8 pointer-coarse:w-11",
        )}
      >
        <div
          className={cx(
            "flex items-center gap-1 text-ink",
            (!compact || searchActive) && "border border-edge bg-paper-2 focus-within:border-ink",
            !compact || !searchActive
              ? "relative h-full"
              : phone
                ? "absolute inset-x-(--plate-m) inset-y-0.5 z-10"
                : "absolute top-0 left-0 z-10 h-full w-72",
          )}
        >
          {/* Search trigger — icon + kbd hint share one hit target */}
          <button
            ref={searchButton}
            type="button"
            onClick={() => setSearchActive(true)}
            className={cx(
              "flex h-full min-w-0 items-center gap-2",
              compact && !searchActive
                ? "w-8 justify-center text-ink hover:bg-hover active:bg-press pointer-coarse:h-11 pointer-coarse:w-11"
                : "px-2 text-ink-2 hover:text-ink",
              !searchActive && !compact && "flex-1",
              focusRing,
            )}
            aria-label="Search countries or locations"
          >
            <MagnifyingGlassIcon className="h-4 w-4 shrink-0" />
            {!searchActive && !compact && (
              <>
                <span className="truncate text-sm">Search</span>
                <Kbd className="ml-auto">/</Kbd>
              </>
            )}
          </button>

          {/* Search input */}
          {searchActive && (
            <CommandPrimitive
              shouldFilter={false}
              value={highlighted}
              onValueChange={setHighlighted}
              className="flex-1"
            >
              <CommandPrimitive.Input
                ref={inputRef}
                value={query}
                onValueChange={setQuery}
                placeholder="Search countries or locations..."
                // iOS zooms the page to a field whose text is under 16px, and stays there.
                className="h-7 w-full border-0 bg-transparent px-0 text-sm text-ink outline-none placeholder:text-ink-2 pointer-coarse:text-base"
              />

              {hits && (
                <div className={cx("absolute top-full left-0 mt-1", phone ? "right-0" : "w-80")}>
                  <div className="border-[1.5px] border-ink bg-paper-2">
                    <CommandPrimitive.List className="max-h-80 overflow-y-auto p-1.5">
                      <CommandPrimitive.Empty className="py-4 text-center text-[13px] text-ink-2">
                        No results found
                      </CommandPrimitive.Empty>

                      {RESULT_GROUPS.map(([heading, kind]) => {
                        const group = hits.filter((result) => result.kind === kind);
                        return (
                          group.length > 0 && (
                            <CommandPrimitive.Group
                              key={kind}
                              heading={heading}
                              className="overflow-hidden [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-ink-2"
                            >
                              {group.map((result) => (
                                <CommandPrimitive.Item
                                  key={resultKey(result)}
                                  // Without it the text is the identity, and names repeat.
                                  value={resultKey(result)}
                                  disabled={isOlder}
                                  onSelect={() => void handleSelect(result)}
                                  className="flex cursor-default items-center gap-2 px-2.5 py-1.5 text-sm text-ink outline-none select-none aria-selected:bg-hover pointer-coarse:min-h-11"
                                >
                                  {result.kind === "country" && (
                                    <span className="shrink-0 font-game-num text-xs text-ink-2">
                                      {result.tag}
                                    </span>
                                  )}
                                  <span className="truncate">{result.name}</span>
                                </CommandPrimitive.Item>
                              ))}
                            </CommandPrimitive.Group>
                          )
                        );
                      })}
                    </CommandPrimitive.List>
                  </div>
                </div>
              )}
            </CommandPrimitive>
          )}

          {phone && searchActive && players}
        </div>
      </div>
      {!phone && players}
    </div>
  );
}
