export const CHART_UPDATE_DURATION = 800;
export const CHART_UPDATE_EASING = "cubicInOut";

/**
 * Finish frequent playback transitions before the next observation arrives.
 * Slower updates retain the full duration.
 */
export const adaptiveDuration = (
  lastUpdateAt: number | null,
  now: number,
  maxDuration = CHART_UPDATE_DURATION,
) =>
  lastUpdateAt == null
    ? maxDuration
    : Math.min(maxDuration, Math.max(0, (now - lastUpdateAt) * 0.8));

let reducedMotionQuery: MediaQueryList | undefined;
const reducedMotionListeners = new Set<() => void>();

function ensureReducedMotionQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  if (reducedMotionQuery) return reducedMotionQuery;
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", () => {
    for (const listener of reducedMotionListeners) listener();
  });
  reducedMotionQuery = query;
  return query;
}

/** Shared reduced-motion check backed by one MediaQueryList instead of per-chart matchMedia calls. */
export function prefersReducedMotion(): boolean {
  return ensureReducedMotionQuery()?.matches ?? false;
}

export function subscribeReducedMotion(listener: () => void): () => void {
  ensureReducedMotionQuery();
  reducedMotionListeners.add(listener);
  return () => {
    reducedMotionListeners.delete(listener);
  };
}
