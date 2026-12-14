/** The snapshots that a campaign's figures read, in the session that holds them. */
export type AnalysisSelection = Readonly<{
  campaignId: string;
  /** The session generation; a clear or another campaign starts the next. */
  generation: number;
  ids: readonly string[];
}>;

/** While an import adds snapshots, the figures read them at most this often. */
export const SELECTION_PERIOD_MS = 1000;

const same = (a: AnalysisSelection | null, b: AnalysisSelection | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.campaignId === b.campaignId &&
    a.generation === b.generation &&
    a.ids.length === b.ids.length &&
    a.ids.every((id, i) => id === b.ids[i]));

/**
 * The selection to show now, given the one shown since `shownAt`, or how long
 * to wait before `wanted` is shown. Another campaign or session, or none,
 * shows at once and whole; more snapshots of the same session show at most
 * once a period, and the latest when the period ends.
 */
export function nextSelection(
  shown: AnalysisSelection | null,
  shownAt: number,
  wanted: AnalysisSelection | null,
  now: number,
): { show: AnalysisSelection | null } | { wait: number } {
  if (same(shown, wanted)) return { show: shown };
  if (
    !shown ||
    !wanted ||
    shown.campaignId !== wanted.campaignId ||
    shown.generation !== wanted.generation
  )
    return { show: wanted };
  const wait = shownAt + SELECTION_PERIOD_MS - now;
  return wait > 0 ? { wait } : { show: wanted };
}
