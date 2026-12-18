export const DOM_TRANSITION_DURATION = 450;
export const DOM_TRANSITION_EASING = "cubic-bezier(.22,.61,.36,1)";
export const HIGHLIGHT_DURATION = 450;
export const HIGHLIGHT_EASING = "ease-out";

/**
 * Finish frequent playback transitions before the next observation arrives.
 * Slower updates retain the full duration.
 */
export const adaptiveDuration = (
  lastUpdateAt: number | null,
  now: number,
  maxDuration = DOM_TRANSITION_DURATION,
) =>
  lastUpdateAt == null
    ? maxDuration
    : Math.min(maxDuration, Math.max(0, (now - lastUpdateAt) * 0.8));

let reducedMotionQuery: MediaQueryList | undefined;

function ensureReducedMotionQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  if (reducedMotionQuery) return reducedMotionQuery;
  reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  return reducedMotionQuery;
}

/** Shared reduced-motion check backed by one MediaQueryList instead of per-cell matchMedia calls. */
export function prefersReducedMotion(): boolean {
  return ensureReducedMotionQuery()?.matches ?? false;
}

export function isRectInViewport(rect: DOMRect, viewportHeight: number, margin = 0): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom >= -margin &&
    rect.top <= viewportHeight + margin
  );
}

type PendingTransition = {
  read: (viewportHeight: number) => (() => () => void) | null;
  cancelled: boolean;
  cleanup?: () => void;
};

let pendingTransitions: PendingTransition[] = [];
let flushScheduled = false;

function flushTransitions() {
  flushScheduled = false;
  const batch = pendingTransitions;
  pendingTransitions = [];
  if (batch.length === 0) return;

  const viewportHeight =
    typeof window !== "undefined" && window.innerHeight > 0 ? window.innerHeight : Infinity;

  // Phase 1: Batch all DOM reads (rects, computed styles) before any writes.
  const writes: Array<{ task: PendingTransition; write: () => () => void }> = [];
  for (const task of batch) {
    if (task.cancelled) continue;
    const write = task.read(viewportHeight);
    if (write && !task.cancelled) writes.push({ task, write });
  }

  // Phase 2: Perform all DOM mutations and start WAAPI animations together.
  for (const { task, write } of writes) {
    if (task.cancelled) continue;
    task.cleanup = write();
  }
}

/**
 * Batch DOM transition reads and writes across all components updated in the same
 * React commit so per-cell effects never interleave layout/style reads with writes.
 */
export function scheduleDomTransition(
  read: (viewportHeight: number) => (() => () => void) | null,
): () => void {
  const task: PendingTransition = { read, cancelled: false };
  pendingTransitions.push(task);
  if (!flushScheduled) {
    flushScheduled = true;
    queueMicrotask(flushTransitions);
  }
  return () => {
    task.cancelled = true;
    task.cleanup?.();
    task.cleanup = undefined;
  };
}

const activeHighlights = new WeakMap<HTMLElement, () => void>();

export function cancelElementHighlight(host: HTMLElement): void {
  activeHighlights.get(host)?.();
}

/**
 * Flash a temporary composited opacity overlay on `host` without keeping idle
 * highlight DOM nodes at rest or animating non-composited paint properties.
 */
export function flashElementHighlight(
  host: HTMLElement,
  direction: "up" | "down",
  duration: number,
): () => void {
  activeHighlights.get(host)?.();
  if (duration <= 0 || typeof host.animate !== "function") return () => {};
  const overlay = document.createElement("span");
  overlay.setAttribute("aria-hidden", "true");
  overlay.className = "pointer-events-none absolute inset-0 rounded-[inherit]";
  overlay.style.backgroundColor =
    direction === "up"
      ? "color-mix(in srgb, var(--game-good) 18%, transparent)"
      : "color-mix(in srgb, var(--game-err) 18%, transparent)";
  host.appendChild(overlay);
  const animation = overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration,
    easing: HIGHLIGHT_EASING,
  });
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (activeHighlights.get(host) === cleanup) activeHighlights.delete(host);
    animation.cancel();
    overlay.remove();
  };
  activeHighlights.set(host, cleanup);
  void animation.finished.then(cleanup, cleanup);
  return cleanup;
}
