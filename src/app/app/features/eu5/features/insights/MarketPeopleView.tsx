import { useMemo, useState } from "react";
import type { MarketInsightData } from "@/wasm/wasm_eu5";
import { SectionTitle } from "../../components";
import { useEu5HoverData } from "../../store";
import { useMarketHoverSources } from "./useMarketHover";
import { columnMedians, selectionMode } from "./marketPeople";
import { MarketPeopleTable } from "./MarketPeopleTable";
import { MarketPeopleCompare } from "./MarketPeopleCompare";
import { PopTypeStrips } from "./PopTypeStrips";
import { MarketPeopleScatter } from "./MarketPeopleScatter";

/** The People view of the Markets insight: every market's people against the scope's */
export function MarketPeopleView({ data }: { data: MarketInsightData }) {
  const all = data.people;
  const mode = useMemo(() => selectionMode(all, data.scope.isEmpty), [all, data.scope.isEmpty]);
  const medians = useMemo(() => columnMedians(all), [all]);
  // The market under the pointer in a chart, in the list, or on the map.
  const { hovered: pointed, from } = useMarketHoverSources();
  const mapHover = useEu5HoverData();
  const hovered = pointed ?? (mapHover?.kind === "market" ? mapHover.market.key : null);
  // The markets in the scatter's zoom box, which the list shows.
  const [zoomed, setZoomed] = useState<Set<number> | null>(null);
  const listed = useMemo(
    () => (zoomed ? mode.rows.filter((r) => zoomed.has(r.market.market.key)) : mode.rows),
    [mode.rows, zoomed],
  );

  return (
    <>
      <section>
        <SectionTitle>Pop type share by market</SectionTitle>
        <PopTypeStrips
          rows={all}
          mode={mode}
          medians={medians}
          hovered={hovered}
          onHover={from.strips}
        />
      </section>
      <section>
        <SectionTitle>Market value vs people</SectionTitle>
        <MarketPeopleScatter
          rows={all}
          mode={mode}
          medianPerMillion={medians.valuePerMillion}
          onZoomChange={setZoomed}
          hovered={hovered}
          onHover={from.scatter}
        />
      </section>
      {mode.kind === "few" ? (
        <MarketPeopleCompare
          rows={mode.rows}
          medians={medians}
          marketCount={all.length}
          onHover={from.table}
        />
      ) : (
        <MarketPeopleTable
          title={zoomed ? "Markets in zoom box" : "Markets"}
          rows={listed}
          medians={medians}
          marketCount={all.length}
          onHover={from.table}
        />
      )}
    </>
  );
}
