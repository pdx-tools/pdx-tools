import { useEffect, useRef, useState } from "react";
import { nextSelection } from "./selection";
import type { AnalysisSelection } from "./selection";

/**
 * Throttle rapid snapshot additions during an import so charts redraw at most
 * once per period, while switching immediately for another campaign, a clear,
 * or none at all.
 */
export function useCampaignSelection(wanted: AnalysisSelection | null): AnalysisSelection | null {
  const [shown, setShown] = useState(wanted);
  // Another campaign, session or none shows in this render; more snapshots wait.
  const next = nextSelection(shown, wanted);
  if ("show" in next && next.show !== shown) setShown(next.show);
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, [shown]);
  useEffect(() => {
    const due = nextSelection(shown, wanted, Date.now() - shownAt.current);
    if (!("wait" in due)) return;
    const timer = setTimeout(() => setShown(wanted), due.wait);
    return () => clearTimeout(timer);
  }, [shown, wanted]);
  return shown;
}
