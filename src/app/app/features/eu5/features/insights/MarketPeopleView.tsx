import { useMemo } from "react";
import type { MarketInsightData } from "@/wasm/wasm_eu5";
import { columnMedians, selectionMode } from "./marketPeople";
import { MarketPeopleTable } from "./MarketPeopleTable";
import { MarketPeopleCompare } from "./MarketPeopleCompare";

/** The People view of the Markets insight: every market's people against the scope's */
export function MarketPeopleView({ data }: { data: MarketInsightData }) {
  const all = data.people;
  const mode = useMemo(() => selectionMode(all, data.scope.isEmpty), [all, data.scope.isEmpty]);
  const medians = useMemo(() => columnMedians(all), [all]);

  if (mode.kind === "few") {
    return <MarketPeopleCompare rows={mode.rows} medians={medians} marketCount={all.length} />;
  }

  return (
    <MarketPeopleTable
      title="Markets"
      rows={mode.rows}
      medians={medians}
      marketCount={all.length}
    />
  );
}
