import { useCallback, useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { useEu5MapHoverSource } from "../../useEu5MapHoverTarget";

/** The hovered market of the People view, which each chart and table can set */
export type MarketHoverSetter = Dispatch<SetStateAction<number | null>>;

/**
 * The hover of one table: it lights the market in the charts and on the map, and
 * clears that, and only that, when the market leaves `shown` or the table goes. A
 * row that goes away takes no mouse leave with it.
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
    onHover((current) => (current === own ? null : current));
    mapHover.clear();
  }, [gone, own, onHover, mapHover]);

  // When the table goes, its hover goes with it. The map source clears itself.
  useEffect(() => () => onHover((current) => (current === own ? null : current)), [own, onHover]);

  return hover;
}
