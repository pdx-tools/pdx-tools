import { useState, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import MagnifyingGlassIcon from "@heroicons/react/24/outline/MagnifyingGlassIcon";
import { Command as CommandPrimitive } from "cmdk";
import { cx } from "class-variance-authority";
import { atlasLineButton } from "./buttons";
import { focusRing } from "@/components/game/focusRing";
import { Kbd } from "@/components/game/Kbd";
import { usePlateKey } from "./plateKey";
import { usePlateLayout } from "./plateLayout";

export type SearchHit = {
  /** Its identity among all hits, since names repeat */
  key: string;
  name: string;
  /** Before the name: a tag, a flag */
  mark?: ReactNode;
  /** Quiet, at the right: what tells it from others of its name, or why it was found */
  note?: string;
};

/** The hits of one kind, under its heading */
export type SearchGroup<Hit extends SearchHit> = { heading: string; hits: Hit[] };

/**
 * The search in the top line, with a preset beside it. `/` opens the search.
 * Below 1280px it is a button that opens over the controls beside it; on a
 * phone it opens over the whole line, which has room for the preset only there.
 */
export function SearchBox<Hit extends SearchHit>({
  label,
  search,
  onSelect,
  preset,
}: {
  /** What it finds: "Search countries or locations" */
  label: string;
  /** The groups that have hits, the best hit first. A new function searches again. */
  search: (query: string) => Promise<SearchGroup<Hit>[]>;
  /** The search closes when it is done. */
  onSelect: (hit: Hit) => Promise<void>;
  /** A selection that a press makes or leaves. Null where a save has nothing for it. */
  preset: { label: string; pressed: boolean; onPress: () => void } | null;
}) {
  const layout = usePlateLayout();
  const compact = layout !== "wide";
  const phone = layout === "phone";
  const [searchActive, setSearchActive] = useState(false);
  const [query, setQuery] = useState("");
  /** The last answer, and the query that it is for */
  const [results, setResults] = useState<{ query: string; groups: SearchGroup<Hit>[] } | null>(
    null,
  );
  const [highlighted, setHighlighted] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const searchQuery = query.trim();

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
      const groups = await search(searchQuery);
      if (!current) return;
      setResults({ query: searchQuery, groups });
      setHighlighted(groups[0]?.hits[0].key ?? "");
    }, 100);

    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search, searchQuery]);

  const handleDismiss = () => {
    setSearchActive(false);
    setQuery("");
    setResults(null);
  };

  const handleSelect = async (hit: Hit) => {
    await onSelect(hit);
    handleDismiss();
    searchButton.current?.focus();
  };

  // The older hits stay until the new ones are there, so that the list does not blink
  // between letters, but Enter picks none of them.
  const groups = searchActive && searchQuery ? results?.groups : undefined;
  const isOlder = results?.query !== searchQuery;

  const presetButton = preset && (
    <button
      type="button"
      aria-pressed={preset.pressed}
      onClick={() => {
        handleDismiss();
        // On a phone the preset closes with the search.
        if (phone) searchButton.current?.focus();
        preset.onPress();
      }}
      className={cx(atlasLineButton, "aria-pressed:bg-ink aria-pressed:text-paper-2")}
    >
      {preset.label}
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
            aria-label={label}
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
                placeholder={`${label}...`}
                // iOS zooms the page to a field whose text is under 16px, and stays there.
                className="h-7 w-full border-0 bg-transparent px-0 text-sm text-ink outline-none placeholder:text-ink-2 pointer-coarse:text-base"
              />

              {groups && (
                <div className={cx("absolute top-full left-0 mt-1", phone ? "right-0" : "w-80")}>
                  <div className="border-[1.5px] border-ink bg-paper-2">
                    <CommandPrimitive.List className="max-h-80 overflow-y-auto p-1.5">
                      <CommandPrimitive.Empty className="py-4 text-center text-[13px] text-ink-2">
                        No results found
                      </CommandPrimitive.Empty>

                      {groups.map(({ heading, hits }) => (
                        <CommandPrimitive.Group
                          key={heading}
                          heading={heading}
                          className="overflow-hidden [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-ink-2"
                        >
                          {hits.map((hit) => (
                            <CommandPrimitive.Item
                              key={hit.key}
                              value={hit.key}
                              disabled={isOlder}
                              onSelect={() => void handleSelect(hit)}
                              className="flex cursor-default items-center gap-2 px-2.5 py-1.5 text-sm text-ink outline-none select-none aria-selected:bg-hover pointer-coarse:min-h-11"
                            >
                              {hit.mark}
                              <span className="truncate">{hit.name}</span>
                              {hit.note && (
                                <span className="ml-auto truncate pl-2 text-[13px] text-ink-2">
                                  {hit.note}
                                </span>
                              )}
                            </CommandPrimitive.Item>
                          ))}
                        </CommandPrimitive.Group>
                      ))}
                    </CommandPrimitive.List>
                  </div>
                </div>
              )}
            </CommandPrimitive>
          )}

          {phone && searchActive && presetButton}
        </div>
      </div>
      {!phone && presetButton}
    </div>
  );
}
