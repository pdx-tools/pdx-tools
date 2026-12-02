import { useCallback, useEffect, useMemo, useState } from "react";
import { useEu5MapHoverSource } from "../../useEu5MapHoverTarget";

/** Sets or clears one source's hovered market */
export type MarketHoverSetter = (market: number | null) => void;

/** The parts of the People view that can hover a market */
type HoverSource = "strips" | "scatter" | "table";

/**
 * The hovered market of the People view. Each source sets its own, and a
 * clear from one source leaves another source's hover as it is.
 */
export function useMarketHoverSources() {
  const [pointed, setPointed] = useState<{ source: HoverSource; market: number } | null>(null);
  const from = useMemo(() => {
    const setter =
      (source: HoverSource): MarketHoverSetter =>
      (market) =>
        setPointed((current) => {
          if (market === null) return current?.source === source ? null : current;
          // The same market from the same source keeps the state, so a move does not render.
          return current?.source === source && current.market === market
            ? current
            : { source, market };
        });
    return { strips: setter("strips"), scatter: setter("scatter"), table: setter("table") };
  }, []);
  return { hovered: pointed?.market ?? null, from };
}

/**
 * The hover of one table: it lights the market in the charts and on the map, and
 * clears it when the market leaves `shown` or the table goes. A row that goes
 * away takes no mouse leave with it.
 */
export function useMarketHover(onHover: MarketHoverSetter, shown: readonly number[]) {
  const [own, setOwn] = useState<number | null>(null);
  const mapHover = useEu5MapHoverSource();

  const hover = useCallback(
    (market: number | null) => {
      setOwn(market);
      onHover(market);
      mapHover.highlightTarget(market === null ? null : { kind: "market", marketId: market });
    },
    [onHover, mapHover],
  );

  const gone = own !== null && !shown.includes(own);
  useEffect(() => {
    if (!gone) return;
    onHover(null);
    mapHover.clear();
  }, [gone, onHover, mapHover]);

  // When the table goes, its hover goes with it. The map source clears itself.
  useEffect(() => () => onHover(null), [onHover]);

  return hover;
}
