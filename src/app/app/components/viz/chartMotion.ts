import type { EChartsOption } from "./EChart";

export const CHART_UPDATE_DURATION = 450;
export const CHART_UPDATE_EASING = "cubicInOut";

/** Pace animations to at most 60 Hz so high-refresh displays do not multiply main-thread work. */
export const FRAME_INTERVAL_MS = 1000 / 60 - 0.5;

export const easeChartUpdate = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

export const interpolate = (from: number, to: number, progress: number) =>
  from + (to - from) * progress;

export const clampedProgress = (started: number, duration: number, now: number) =>
  duration > 0 ? easeChartUpdate(Math.max(0, Math.min(1, (now - started) / duration))) : 1;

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

/** 60 Hz animation frame loop for WebGL scatterplot transitions. */
export function createFrameLoop(render: (now: number) => boolean) {
  let raf = 0;
  let lastFrame = -Infinity;

  const tick = () => {
    raf = 0;
    const now = performance.now();
    if (now - lastFrame < FRAME_INTERVAL_MS) {
      raf = requestAnimationFrame(tick);
      return;
    }
    lastFrame = now;
    if (render(now)) raf = requestAnimationFrame(tick);
  };

  return {
    start(immediate = true) {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      if (immediate) {
        const now = performance.now();
        lastFrame = now;
        if (render(now)) raf = requestAnimationFrame(tick);
      } else {
        raf = requestAnimationFrame(tick);
      }
    },
    stop() {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
  };
}
