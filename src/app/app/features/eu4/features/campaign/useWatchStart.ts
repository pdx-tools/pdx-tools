import { useMemo } from "react";
import { useEu4Watch } from "@/features/eu4/campaignWatch";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";

/** The column of the save that was open when the watch began, or -1 when none is. */
export function useWatchStart(columns: readonly AnalysisSave[]) {
  const start = useEu4Watch((state) => state.watching?.start);
  return useMemo(() => columns.findIndex((x) => x.save.key === start), [start, columns]);
}
