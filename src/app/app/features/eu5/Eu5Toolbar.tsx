import { useCallback } from "react";
import { SearchBox } from "@/components/atlas/SearchBox";
import { useEu5SelectionState, useEu5Engine, useEu5Players } from "./store";
import { useFrameSubject } from "./useJumpToEntity";
import type { SearchResult } from "./workers/game/game-module";

const RESULT_GROUPS = [
  ["Countries", "country"],
  ["Locations", "location"],
] as const;

const toHit = (result: SearchResult) => ({
  key: `${result.kind}-${result.id}`,
  name: result.name,
  mark: result.kind === "country" && (
    <span className="shrink-0 font-game-num text-xs text-ink-2">{result.tag}</span>
  ),
  result,
});

/** The search of the plate, with the Players preset beside it */
export function Eu5Toolbar() {
  const engine = useEu5Engine();
  const selectionState = useEu5SelectionState();
  // Observer saves have no players, so the preset has nothing to select.
  const hasPlayers = useEu5Players().length > 0;
  const frameSubject = useFrameSubject();

  const search = useCallback(
    async (query: string) => {
      const hits = (await engine.queries.searchEntities(query)).map(toHit);
      return RESULT_GROUPS.map(([heading, kind]) => ({
        heading,
        hits: hits.filter(({ result }) => result.kind === kind),
      })).filter((group) => group.hits.length > 0);
    },
    [engine],
  );

  const select = async ({ result }: ReturnType<typeof toHit>) => {
    if (result.kind === "country") {
      await engine.commands.changeFilter("replace", { kind: "country", id: result.id });
    } else {
      await engine.commands.setFocusedLocation(result.id);
    }
    // Show the pick, then frame it beside the inset.
    frameSubject({ pick: true });
  };

  const onPlayers = selectionState?.isPlayers ?? false;
  const togglePlayers = async () => {
    if (onPlayers) {
      await engine.commands.clearSelection();
      return;
    }
    await engine.commands.selectPlayers();
    frameSubject({ pick: true });
  };

  return (
    <SearchBox
      label="Search countries or locations"
      search={search}
      onSelect={select}
      preset={
        hasPlayers
          ? { label: "Players", pressed: onPlayers, onPress: () => void togglePlayers() }
          : null
      }
    />
  );
}
