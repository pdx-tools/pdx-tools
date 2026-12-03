import type { EChartsOption } from "./EChart";

export const CHART_UPDATE_DURATION = 450;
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

/** Shared reduced-motion check backed by one MediaQueryList instead of per-chart matchMedia calls. */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  reducedMotionQuery ??= window.matchMedia("(prefers-reduced-motion: reduce)");
  return reducedMotionQuery.matches;
}

export function withUpdateMotion(option: EChartsOption, duration: number): EChartsOption {
  return {
    ...option,
    animation: option.animation !== false && !prefersReducedMotion(),
    animationDuration: option.animationDuration ?? duration,
    animationDurationUpdate: option.animationDurationUpdate ?? duration,
    animationEasingUpdate: option.animationEasingUpdate ?? CHART_UPDATE_EASING,
  };
}
