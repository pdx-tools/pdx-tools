import type { ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";
import type React from "react";
import { cx } from "class-variance-authority";
import { usePlateLayout } from "./plateLayout";

/**
 * The top margin's one line: what is open and a search in it, then the lens
 * with its key, and at the right the map tools and what takes the map away.
 * The name gives up its room first. Nothing here depends on the inset, so no
 * control moves with it, and a search opens over the map.
 *
 * On a phone the map tools and the key leave the line for a strip in the
 * plate's corner, whose height the clear area leaves to it.
 */
export function TopLine({
  save,
  search,
  lens,
  legend,
  tools,
  actions,
  onStripHeight,
}: {
  /** The save menu button. */
  save: React.ReactNode;
  search: React.ReactNode;
  /** The lens (map mode) button. */
  lens: React.ReactNode;
  /** The lens's key. A lens without one renders nothing. */
  legend: React.ReactNode;
  tools: React.ReactNode;
  actions: React.ReactNode;
  /** How far down the plate a phone's strip reaches, and 0 without a strip. */
  onStripHeight: (height: number) => void;
}) {
  const phone = usePlateLayout() === "phone";
  const strip = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = strip.current;
    if (!phone || !el) return;
    const observer = new ResizeObserver(() => onStripHeight(el.offsetHeight));
    onStripHeight(el.offsetHeight);
    observer.observe(el);
    return () => {
      observer.disconnect();
      onStripHeight(0);
    };
  }, [phone, onStripHeight]);

  // What opens in place, as search does, opens over the plate.
  const line = "@container/top absolute inset-x-0 top-0 z-20 has-data-[state=open]:z-50";

  if (phone) {
    return (
      <>
        <div className={line}>
          <div className="relative flex h-(--plate-mt) items-center px-(--plate-m)">
            <div className="mr-1 flex min-w-0 flex-1">{save}</div>
            {lens}
            {search}
            {actions}
          </div>
        </div>
        <div
          ref={strip}
          className={cx(
            "absolute top-(--plate-mt) right-(--plate-m) flex border-b border-l border-identity bg-paper-2 pt-0.5 pr-0.5",
            // With a key beside the tools, the strip spans the plate.
            "has-[[data-legend]:not(:empty)]:left-(--plate-m)",
            // An inset over a whole plate leaves this height to the strip.
            "has-[[data-legend]:not(:empty)]:min-h-12",
            // The words of a key have no room beside the tools, so they go under them.
            "has-data-key-legend:flex-col-reverse has-data-key-legend:items-end",
          )}
        >
          <div
            data-legend
            className="min-w-0 flex-1 self-center px-3 py-1 empty:hidden has-data-key-legend:flex-none has-data-key-legend:self-stretch has-data-key-legend:border-t has-data-key-legend:border-rule"
          >
            {legend}
          </div>
          {tools}
        </div>
      </>
    );
  }

  return (
    <div className={line}>
      {/* The outer rule takes the margin's last 5px, which only a finger's targets need. */}
      <div className="flex h-[calc(var(--plate-mt)-5px)] items-center gap-2 px-(--plate-m) pointer-coarse:h-(--plate-mt)">
        <div className="flex min-w-16 shrink-[99] @min-[960px]/top:min-w-28">{save}</div>
        {search}
        <Divider />
        {lens}
        {/* Controls of a finger's size fill a short line, so there the key
            hangs from it, in the plate's corner. */}
        <div
          className={cx(
            // The words of a key wrap to a second line, and a ramp keeps its width.
            "shrink-0 empty:hidden has-data-key-legend:shrink",
            "pointer-coarse:@max-[960px]/top:absolute pointer-coarse:@max-[960px]/top:top-(--plate-mt) pointer-coarse:@max-[960px]/top:left-(--plate-m) pointer-coarse:@max-[960px]/top:w-56",
            "pointer-coarse:@max-[960px]/top:border-r pointer-coarse:@max-[960px]/top:border-b pointer-coarse:@max-[960px]/top:border-identity pointer-coarse:@max-[960px]/top:bg-paper-2 pointer-coarse:@max-[960px]/top:p-2",
          )}
        >
          {legend}
        </div>
        <span className="flex-1" />
        {tools}
        {actions && <Divider />}
        {actions}
      </div>
    </div>
  );
}

function Divider() {
  return <span aria-hidden className="h-4 w-px shrink-0 bg-rule" />;
}

/** The words of a control in the top line, which leave a short line its icon. */
export const topLineWords = cx("@max-[960px]/top:sr-only");

/** A ramp beside the lens button: the paint's scale, from its domain's ends. */
export function RampLegend({
  title,
  background,
  labels,
  children,
}: {
  /** What the colors say, where it is not what the lens button does; over the ramp in a narrow place */
  title?: string;
  background: string;
  labels: [string, string, string];
  /** What else the map needs to say, such as the date of its borders */
  children?: ReactNode;
}) {
  return (
    // On a phone, a ramp with words has no room beside the tools, as a key has none.
    <div
      data-key-legend={children ? "" : undefined}
      className="flex flex-wrap items-center gap-x-3"
    >
      {title && <span className="truncate text-[13px] leading-4">{title}</span>}
      <div
        className={cx(
          "flex w-50 max-w-full grow flex-col gap-0.5",
          // The title takes its room in a short line.
          title && "@max-[1000px]/top:w-36",
        )}
      >
        <div className="h-2 w-full border border-ink-2" style={{ background }} />
        <div className="grid grid-cols-[1fr_auto_1fr] font-game-num text-xs leading-4 text-ink-2 tabular-nums">
          {labels.map((label, i) => (
            <span key={i} className="last:text-right">
              {label}
            </span>
          ))}
        </div>
      </div>
      {children && (
        // In a short line they go under each other beside the ramp.
        <div className="flex flex-wrap items-center gap-x-3 text-xs leading-4 whitespace-nowrap @max-[1100px]/top:flex-col @max-[1100px]/top:items-start">
          {children}
        </div>
      )}
    </div>
  );
}
