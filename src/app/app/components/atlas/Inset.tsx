import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type React from "react";
import { cx } from "class-variance-authority";
import ArrowsPointingInIcon from "@heroicons/react/16/solid/ArrowsPointingInIcon";
import ArrowsPointingOutIcon from "@heroicons/react/16/solid/ArrowsPointingOutIcon";
import XMarkIcon from "@heroicons/react/16/solid/XMarkIcon";
import { atlasIconButton, atlasTextButton } from "./buttons";
import { Chevron } from "./Menu";
import { framed } from "./Plate";
import { isPlateKey } from "./plateKey";
import { usePlateLayout } from "./plateLayout";

type Detent = "peek" | "half" | "full";
const DETENTS: Detent[] = ["peek", "half", "full"];

/**
 * The sheet's resting heights: a share of the plate, less a fixed gap. At full
 * height the gap keeps both rows of the map tools in reach.
 */
const DETENT_HEIGHT: Record<Detent, { share: number; less: number }> = {
  peek: { share: 0.3, less: 0 },
  half: { share: 0.56, less: 0 },
  full: { share: 1, less: 80 },
};

/** A detent's height on a plate of `plate` px. */
function detentHeight(detent: Detent, plate: number) {
  const { share, less } = DETENT_HEIGHT[detent];
  return plate * share - less;
}

/** A detent's height as CSS, so the sheet rests where a drag snaps. */
function detentCss(detent: Detent) {
  const { share, less } = DETENT_HEIGHT[detent];
  return `calc(${share * 100}% - ${less}px)`;
}

/**
 * The inset: one framed box docked to the right neat line that reads the
 * subject at its own scale. It collapses to a one-line strip and opens from
 * it. Expand lets wide content take the plate for a moment; the same button
 * gives the map back. On a phone it is a bottom sheet with three detents.
 * It opens at half height. A new pick brings a full sheet down to half and
 * gives an expanded inset's map back, so the map keeps room to frame the
 * subject; full height is a deliberate drag or press of the grabber.
 */
export function Inset({
  open,
  onOpenChange,
  picks = 0,
  label,
  crumbs,
  onBack,
  toRoot,
  onSheetHeight,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The picks shown so far, counted. Each gives the map room for its subject. */
  picks?: number;
  /** The strip's one line: where the inset is and what it reads. */
  label: React.ReactNode;
  /** The head's left side: the path above the subject. */
  crumbs: React.ReactNode;
  /** One level back, which Esc takes. Absent where Esc collapses the inset. */
  onBack?: () => void;
  /** Back to the root, which `label` names. Absent at the root. */
  toRoot?: { label: string; go: () => void };
  /** A phone's sheet reports how much of the plate it covers. */
  onSheetHeight?: (height: number) => void;
  children: React.ReactNode;
}) {
  const layout = usePlateLayout();
  const phone = layout === "phone";
  const [expanded, setExpanded] = useState(false);
  const [detent, setDetent] = useState<Detent>("half");
  const [shown, setShown] = useState({ open, picks });
  if (open !== shown.open || picks !== shown.picks) {
    setShown({ open, picks });
    if (open) {
      setExpanded(false);
      if (!shown.open || detent === "full") setDetent("half");
    }
  }
  // A press of the grabber: where it started, and the height it follows.
  const press = useRef<{ y: number; height: number; moved: boolean } | null>(null);
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const ref = useRef<HTMLElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const collapseButton = useRef<HTMLButtonElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  // Collapse, Open and ✕ each remove the button that was pressed, so focus
  // moves on to the control that takes its place.
  const focusNext = useRef<"open" | "collapse" | null>(null);
  const wide = expanded && open && !phone;
  const atRoot = toRoot === undefined;

  // Esc first gives an expanded inset's map back, then steps back one level,
  // and with no level to step back to it collapses the inset.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || !isPlateKey(event, ref.current)) return;
    if (wide) {
      setExpanded(false);
      expandButton.current?.focus();
    } else if (onBack) onBack();
    else if (open) {
      focusNext.current = "open";
      setExpanded(false);
      onOpenChange(false);
    } else return;
    event.preventDefault();
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!phone || !el || !onSheetHeight) return;
    const report = () => onSheetHeight(el.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => {
      observer.disconnect();
      onSheetHeight(0);
    };
  }, [phone, onSheetHeight, open, detent]);

  const plateHeight = () => (ref.current?.offsetParent as HTMLElement | null)?.clientHeight ?? 0;
  const dragTo = (start: { y: number; height: number }, clientY: number) => {
    const plate = plateHeight();
    const height = start.height + start.y - clientY;
    return Math.min(detentHeight("full", plate), Math.max(detentHeight("peek", plate), height));
  };
  const cycle = () => setDetent(DETENTS[(DETENTS.indexOf(detent) + 1) % DETENTS.length]);
  // A pointer's press is whole at pointerup: no move is a press, which steps
  // the height, and a drag settles it. A touch drag fires no click, and
  // Chromium drops the click of the next tap too, so a press never waits for
  // one; click is left to keys. The sheet has moved by then, so a tap's click
  // would press what is now under the finger, and touchend cancels it.
  const grabber = {
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 || !ref.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      press.current = { y: event.clientY, height: ref.current.offsetHeight, moved: false };
    },
    onPointerMove: (event: React.PointerEvent<HTMLButtonElement>) => {
      const start = press.current;
      if (!start) return;
      start.moved ||= Math.abs(start.y - event.clientY) > 6;
      if (start.moved) setDragHeight(dragTo(start, event.clientY));
    },
    onPointerUp: (event: React.PointerEvent<HTMLButtonElement>) => {
      const start = press.current;
      press.current = null;
      setDragHeight(null);
      if (!start) return;
      if (!start.moved) {
        cycle();
        return;
      }
      // The sheet settles on the detent nearest to where it was let go.
      const height = dragTo(start, event.clientY);
      const plate = plateHeight();
      const nearest = (a: Detent, b: Detent) =>
        Math.abs(detentHeight(a, plate) - height) <= Math.abs(detentHeight(b, plate) - height)
          ? a
          : b;
      setDetent(DETENTS.reduce(nearest));
    },
    onPointerCancel: () => {
      press.current = null;
      setDragHeight(null);
    },
    onTouchEnd: (event: React.TouchEvent) => {
      if (event.cancelable) event.preventDefault();
    },
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      // A key's click has no pointer, so no detail.
      if (event.detail === 0) cycle();
    },
  };

  useLayoutEffect(() => {
    const next = focusNext.current;
    focusNext.current = null;
    if (next) (next === "open" ? openButton : collapseButton).current?.focus();
  }, [open, atRoot]);

  const docked = phone
    ? "right-0 bottom-0 left-0 border-x-0 border-b-0"
    : "top-(--plate-gap) right-(--plate-gap) w-(--plate-inset)";

  if (!open) {
    return (
      <section
        ref={ref}
        aria-label="Inset"
        className={cx(
          framed,
          "pointer-events-auto absolute z-30 flex items-center gap-2 px-3.5 py-2",
          docked,
        )}
      >
        <span className="relative min-w-0 flex-1 truncate text-[13px] text-ink-2">{label}</span>
        <button
          ref={openButton}
          type="button"
          className={cx(atlasTextButton, "relative")}
          onClick={() => {
            focusNext.current = "collapse";
            onOpenChange(true);
          }}
          aria-label="Open the inset"
        >
          <Chevron className="rotate-180" /> Open
        </button>
      </section>
    );
  }

  return (
    <section
      ref={ref}
      aria-label="Inset"
      className={cx(
        framed,
        "pointer-events-auto absolute z-30 flex flex-col",
        wide ? "inset-(--plate-gap)" : cx(docked, !phone && "bottom-(--plate-gap)"),
      )}
      style={phone ? { height: dragHeight ?? detentCss(detent) } : undefined}
    >
      <div
        className={cx(
          "relative flex shrink-0 items-center gap-1 px-3.5",
          phone ? "h-9 pt-1" : "min-h-9 pt-2.5",
        )}
      >
        {/* A phone's grabber shares the head's line, between the path and
            the buttons, so the sheet spends one line on its head. */}
        {phone && (
          <button
            type="button"
            aria-label={`Sheet height: ${detent}. Change it`}
            className="absolute inset-y-0 left-1/2 grid w-20 -translate-x-1/2 cursor-grab touch-none place-items-start justify-center pt-1.5"
            {...grabber}
          >
            <span className="h-1 w-9 rounded-full bg-edge" />
          </button>
        )}
        <div
          className={cx(
            "flex min-w-0 flex-1 items-center gap-0.5 text-[13px] text-ink-2",
            phone && "max-w-[calc(50%-48px)]",
          )}
        >
          {crumbs}
        </div>
        {phone && <span className="flex-1" />}
        {!phone && (
          <button
            ref={expandButton}
            type="button"
            className={atlasIconButton}
            aria-label={wide ? "Give the map back" : "Expand over the map"}
            aria-pressed={wide}
            onClick={() => setExpanded(!wide)}
          >
            {wide ? (
              <ArrowsPointingInIcon className="size-4" />
            ) : (
              <ArrowsPointingOutIcon className="size-4" />
            )}
          </button>
        )}
        <button
          ref={collapseButton}
          type="button"
          className={atlasIconButton}
          aria-label="Collapse the inset"
          onClick={() => {
            focusNext.current = "open";
            setExpanded(false);
            onOpenChange(false);
          }}
        >
          <Chevron />
        </button>
        {toRoot && (
          <button
            type="button"
            className={atlasIconButton}
            aria-label={`Back to ${toRoot.label}`}
            onClick={() => {
              focusNext.current = "collapse";
              toRoot.go();
            }}
          >
            <XMarkIcon className="size-4" />
          </button>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}
