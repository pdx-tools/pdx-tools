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
 * The selection to show now, or how long to wait before `wanted` shows. An
 * equal one keeps the shown one. Another campaign or session, or none, shows
 * at once and whole. More snapshots of the same session wait for the rest of
 * the period since the shown one showed, `elapsed` ago; then the latest shows.
 */
export function nextSelection(
  shown: AnalysisSelection | null,
  wanted: AnalysisSelection | null,
  elapsed = 0,
): { show: AnalysisSelection | null } | { wait: number } {
  if (same(shown, wanted)) return { show: shown };
  if (
    !shown ||
    !wanted ||
    shown.campaignId !== wanted.campaignId ||
    shown.generation !== wanted.generation
  )
    return { show: wanted };
  return { wait: Math.max(0, SELECTION_PERIOD_MS - elapsed) };
}
