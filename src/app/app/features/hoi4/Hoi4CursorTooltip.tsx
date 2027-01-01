import type { RefObject } from "react";
import { CursorTooltip } from "@/components/CursorTooltip";
import type { CursorPosition } from "@/components/CursorTooltip";
import type { Hover, SaveSummary } from "@/wasm/wasm_hoi4";
import { playersOf } from "./pages/pages";
import { useHoi4 } from "./store/hoi4Store";

/** What the land is, after its state and its holder */
function facts({ holder, owner, side, taken }: Hover, summary: SaveSummary) {
  return [
    ...playersOf(summary, holder),
    ...(side ? [side] : []),
    ...(owner === null ? [] : [`state of ${summary.countries[owner].name}`]),
    ...taken.map(({ side, isLost }) => `taken by ${side}${isLost ? ", then lost" : ""}`),
  ].join(" \u00b7 ");
}

export function Hoi4CursorTooltip({ cursorRef }: { cursorRef: RefObject<CursorPosition> }) {
  const hover = useHoi4((state) => state.hover);
  const summary = useHoi4((state) => state.summary);
  const more = hover && facts(hover, summary);
  return (
    <CursorTooltip cursorRef={cursorRef} visible={hover !== null}>
      {hover && (
        <div className="rounded-control border border-game-line-strong bg-game-overlay px-2.5 py-1.5 font-game-ui text-xs text-game-ink-100 shadow-lg backdrop-blur-sm">
          <div className="font-medium">{hover.place}</div>
          <div>{summary.countries[hover.holder].name}</div>
          {more && <div className="text-game-ink-500">{more}</div>}
        </div>
      )}
    </CursorTooltip>
  );
}
