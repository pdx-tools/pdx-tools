import { useLayoutEffect, useRef } from "react";
import type React from "react";
import { cx } from "class-variance-authority";
import { framed } from "./Plate";
import { usePlateLayout } from "./plateLayout";

/**
 * The plate's top line: the title block at the left (save menu, lens button
 * and the legend under them), search in the middle and the map tools at the
 * right of the clear area. The row ends where the inset's column begins, so
 * nothing here sits over the inset. Below 1280px search is a button and the
 * tools sit under the title block. On a phone everything shares one row,
 * whose height the clear area leaves to it. The inset lies over the row, but
 * a search that is open lies over the inset.
 */
export function PlateTopLine({
  title,
  search,
  tools,
  onHeight,
}: {
  title: React.ReactNode;
  search: React.ReactNode;
  tools: React.ReactNode;
  /** A phone's row reports how far down the plate it reaches. */
  onHeight?: (bottom: number) => void;
}) {
  const layout = usePlateLayout();
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (layout !== "phone" || !el || !onHeight) return;
    const report = () => onHeight(el.offsetTop + el.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => {
      observer.disconnect();
      onHeight(0);
    };
  }, [layout, onHeight]);

  return (
    <div
      ref={ref}
      className={cx(
        "absolute top-(--plate-gap) left-(--plate-gap) z-20 flex items-start",
        // What opens in place over the plate, as search does, opens over the
        // inset too.
        "has-data-[state=open]:z-40",
        // The collapsed inset is a strip in the inset's column, so the
        // tools keep their place when it opens.
        layout === "phone"
          ? "right-(--plate-gap) gap-2"
          : "right-[calc(var(--plate-inset)+2*var(--plate-gap))] gap-3",
      )}
    >
      {layout === "narrow" ? (
        <div className="flex shrink-0 flex-col items-start gap-2">
          {title}
          {tools}
        </div>
      ) : (
        title
      )}
      <div className={layout === "phone" ? "shrink-0" : "flex min-w-0 flex-1 justify-center"}>
        {search}
      </div>
      {layout !== "narrow" && <div className="shrink-0">{tools}</div>}
    </div>
  );
}

/** The title block: what is open, what is asked of it, and the key. */
export function TitleBlock({
  save,
  lens,
  legend,
}: {
  /** The save menu button. */
  save: React.ReactNode;
  /** The lens (map mode) button. */
  lens: React.ReactNode;
  legend?: React.ReactNode;
}) {
  const phone = usePlateLayout() === "phone";
  return (
    <div
      className={cx(
        framed,
        "pointer-events-auto relative border-identity",
        phone ? "min-w-0 flex-1 px-2.5 py-2" : "min-w-[268px] shrink-0 py-3 pr-4 pl-3.5",
      )}
    >
      {phone ? (
        <div className="relative flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1">{save}</div>
          {lens}
        </div>
      ) : (
        <>
          <div className="relative">{save}</div>
          <div className="relative mt-1.5">{lens}</div>
        </>
      )}
      {/* A lens with no key renders nothing, and its slot takes no room. */}
      <div className={cx("relative empty:hidden", phone ? "mt-2" : "mt-3")}>{legend}</div>
    </div>
  );
}

/** A ramp under the lens button: the paint's scale, from its domain's ends. */
export function RampLegend({
  background,
  labels,
}: {
  background: string;
  labels: [string, string, string];
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="h-2.5 w-full border border-ink-2" style={{ background }} />
      <div className="flex justify-between font-game-num text-xs text-ink-2 tabular-nums">
        {labels.map((label, i) => (
          <span key={i}>{label}</span>
        ))}
      </div>
    </div>
  );
}
