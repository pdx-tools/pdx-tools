import { useEffectEvent, useLayoutEffect, useRef } from "react";
import type { DependencyList } from "react";
import {
  DOM_TRANSITION_DURATION,
  DOM_TRANSITION_EASING,
  adaptiveDuration,
  isRectInViewport,
  prefersReducedMotion,
  scheduleDomTransition,
} from "./motion";

interface FlipListOptions<TItem extends HTMLElement, TMeta> {
  selector: string;
  getKey: (element: TItem) => string;
  /**
   * Elements to apply the translateY animation to for each item.
   * Table rows should pass their `<td>` cells because Blink does not composite
   * `transform` animations on `display: table-row` (`<tr>`) elements.
   */
  getTargets?: (element: TItem) => HTMLElement[];
  /** Disable layout reads and animations while the container is off-screen. */
  enabled?: boolean;
  readMeta?: (element: TItem) => TMeta;
  /** Runs in the write phase after all layout measurements have completed. */
  onUpdate?: (
    element: TItem,
    meta: TMeta,
    previousMeta: TMeta | undefined,
    reduced: boolean,
    inView: boolean,
  ) => void;
}

/**
 * Shared FLIP list reordering animation hook.
 * Always batches all layout reads before cancelling or starting Web Animations
 * to prevent interleaved layout thrashing, skips items completely outside the
 * viewport, and measures visual positions relative to the container so
 * interrupting an in-flight transition does not teleport rows.
 */
export function useFlipList<
  TContainer extends HTMLElement,
  TItem extends HTMLElement = HTMLElement,
  TMeta = undefined,
>(options: FlipListOptions<TItem, TMeta>, deps: DependencyList) {
  const containerRef = useRef<TContainer>(null);
  const previousRef = useRef(new Map<string, { top: number; inView: boolean; meta: TMeta }>());
  const animationsRef = useRef(new Map<TItem, Animation[]>());
  const lastUpdateRef = useRef<number | null>(null);

  const cancelItem = (element: TItem) => {
    const active = animationsRef.current.get(element);
    if (!active) return;
    for (const animation of active) animation.cancel();
    animationsRef.current.delete(element);
  };

  const runFlip = useEffectEvent(() => {
    const container = containerRef.current;
    if (!container) return;
    const { selector, getKey, getTargets, enabled = true, readMeta, onUpdate } = options;

    if (!enabled) {
      for (const active of animationsRef.current.values()) {
        for (const animation of active) animation.cancel();
      }
      animationsRef.current.clear();
      previousRef.current.clear();
      lastUpdateRef.current = null;
      return;
    }

    const reduced = prefersReducedMotion();
    const now = performance.now();
    const duration = adaptiveDuration(lastUpdateRef.current, now, DOM_TRANSITION_DURATION);

    return scheduleDomTransition((viewportHeight) => {
      if (!container.isConnected) return null;

      // Phase 1: Batch all DOM reads across FLIP, digit rolls, and highlights before any writes.
      const containerTop = container.getBoundingClientRect().top;
      const measured = Array.from(container.querySelectorAll<TItem>(selector), (element) => {
        const targets = getTargets ? getTargets(element) : [element];
        const probe = targets[0] ?? element;
        const rect = probe.getBoundingClientRect();
        const visualTop = rect.top - containerTop;
        const layoutTop = element.offsetTop;
        const inView = isRectInViewport(rect, viewportHeight, 60);
        return {
          element,
          targets,
          key: getKey(element),
          visualTop,
          layoutTop,
          inView,
          meta: readMeta ? readMeta(element) : (undefined as TMeta),
        };
      });

      // Phase 2: Perform all animation cancellations and writes.
      return () => {
        const next = new Map<string, { top: number; inView: boolean; meta: TMeta }>();
        for (const { element, targets, key, visualTop, layoutTop, inView, meta } of measured) {
          const prev = previousRef.current.get(key);
          const activeAnims = animationsRef.current.get(element);
          const isRunning = activeAnims?.some((a) => a.playState === "running") ?? false;
          const fromTop = isRunning ? visualTop : prev?.top;
          next.set(key, { top: layoutTop, inView, meta });
          const shouldAnimate = inView || (prev?.inView ?? false);
          if (
            !reduced &&
            shouldAnimate &&
            duration > 0 &&
            fromTop != null &&
            Math.abs(fromTop - layoutTop) > 0.5
          ) {
            cancelItem(element);
            const delta = fromTop - layoutTop;
            const started: Animation[] = [];
            for (const target of targets) {
              if (typeof target.animate !== "function") continue;
              started.push(
                target.animate(
                  [{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }],
                  {
                    duration,
                    easing: DOM_TRANSITION_EASING,
                  },
                ),
              );
            }
            if (started.length > 0) {
              animationsRef.current.set(element, started);
              void Promise.all(started.map((a) => a.finished.catch(() => {}))).then(() => {
                if (animationsRef.current.get(element) === started) {
                  animationsRef.current.delete(element);
                }
              });
            }
          } else if (!shouldAnimate && activeAnims) {
            cancelItem(element);
          }
          onUpdate?.(element, meta, prev?.meta, reduced, inView);
        }

        for (const [element] of animationsRef.current) {
          if (!element.isConnected) cancelItem(element);
        }

        previousRef.current = next;
        lastUpdateRef.current = now;
        return () => {};
      };
    });
  });

  useLayoutEffect(() => {
    return runFlip();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, options.enabled ?? true]);

  useLayoutEffect(() => {
    const animations = animationsRef.current;
    return () => {
      for (const active of animations.values()) {
        for (const animation of active) animation.cancel();
      }
      animations.clear();
    };
  }, []);

  return containerRef;
}
