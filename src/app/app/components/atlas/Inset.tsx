import { Fragment, useLayoutEffect, useRef, useState } from "react";
import type React from "react";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { atlasIconButton, atlasTextButton } from "./buttons";
import { INSET_MIN, setInsetWidth, useInsetMax, useInsetWidth } from "./insetWidth";
import { Chevron } from "./Menu";
import { usePlateKey } from "./plateKey";
import { usePlateLayout } from "./plateLayout";
import { usePointerDrag } from "./usePointerDrag";

type Detent = "peek" | "half" | "full";
const DETENTS: Detent[] = ["peek", "half", "full"];

/**
 * The sheet's resting heights: a share of the plate, less a fixed gap. At full
 * height the gap keeps the strip of map tools clear of the grabber, which
 * reaches 24px above the sheet.
 */
const DETENT_HEIGHT: Record<Detent, { share: number; less: number }> = {
  peek: { share: 0.3, less: 0 },
  half: { share: 0.56, less: 0 },
  full: { share: 1, less: 72 },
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
 * The inset: the panel at the right of the plate that reads the subject at
 * its own scale. It shares the neat line, and its left rule is the plate's,
 * which the reader drags to give either side room. It collapses to a tab in
 * the plate's corner that names what it holds.
 *
 * On a phone it is a bottom sheet with three detents. It opens at half
 * height, and a new pick brings a full sheet down to half, so the map keeps
 * room to frame the subject; full height is a deliberate drag or press of
 * the grabber.
 */
export function Inset({
  open,
  onOpenChange,
  picks,
  label,
  path,
  filter,
  onBack,
  onEscape,
  onSheetHeight,
  title,
  fills = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The picks shown so far, counted. Each gives a phone's map room for its subject. */
  picks: number;
  /** The tab's one line: where the inset is and what it reads. */
  label: React.ReactNode;
  /** The levels above the subject, from the root. */
  path: { label: React.ReactNode; onOpen: () => void }[];
  /** What the panel is narrowed to, in place of a path. It can wrap, and pushes the body down. */
  filter?: React.ReactNode;
  /** One level up the path. Absent at the root. */
  onBack?: () => void;
  /** Esc goes to what the inset holds first. Says whether that took it, as a narrowed chart does. */
  onEscape: () => boolean;
  /** A phone's sheet reports how much of the plate it covers. */
  onSheetHeight: (height: number) => void;
  /** The name of a page that has no path, in the place of one */
  title?: string;
  /** Takes the whole plate, which has no map. Such an inset is always open. */
  fills?: boolean;
  children: React.ReactNode;
}) {
  const phone = usePlateLayout() === "phone";
  const width = useInsetWidth();
  const [detent, setDetent] = useState<Detent>("half");
  const [shown, setShown] = useState({ open, picks });
  if (open !== shown.open || picks !== shown.picks) {
    setShown({ open, picks });
    if (open && (!shown.open || detent === "full")) setDetent("half");
  }
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const ref = useRef<HTMLElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const collapseButton = useRef<HTMLButtonElement>(null);
  // Collapse, Open and a crumb each remove the button that was pressed, so
  // focus moves on to the control that takes its place.
  const focusNext = useRef<"open" | "collapse" | null>(null);
  const body = useRef<HTMLDivElement>(null);

  // Esc goes to the contents, then up the path, and at the root it collapses the inset.
  usePlateKey(ref, (event) => {
    if (event.key !== "Escape") return;
    if (onEscape()) {
      // What is in the inset took it.
    } else if (onBack) onBack();
    else if (open && !fills) {
      // Focus on a control outside the inset stays there.
      const focus = document.activeElement;
      if (focus === document.body || ref.current?.contains(focus)) focusNext.current = "open";
      onOpenChange(false);
    } else return;
    event.preventDefault();
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!phone || !el) return;
    const report = () => onSheetHeight(el.offsetHeight);
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => {
      observer.disconnect();
      onSheetHeight(0);
    };
  }, [phone, onSheetHeight, open, detent]);

  // A crumb leaves only once its level has, some renders after its press.
  useLayoutEffect(() => {
    // What the panel shows next can take the focus itself.
    if (body.current?.contains(document.activeElement)) focusNext.current = null;
    if (!focusNext.current || document.activeElement !== document.body) return;
    (focusNext.current === "open" ? openButton : collapseButton).current?.focus();
    focusNext.current = null;
  });

  const plateHeight = () => (ref.current?.offsetParent as HTMLElement | null)?.clientHeight ?? 0;
  const startHeight = useRef(0);
  const draggedHeight = (dy: number) => {
    const plate = plateHeight();
    return Math.min(
      detentHeight("full", plate),
      Math.max(detentHeight("peek", plate), startHeight.current - dy),
    );
  };
  const cycle = () => setDetent(DETENTS[(DETENTS.indexOf(detent) + 1) % DETENTS.length]);
  const grabber = usePointerDrag({
    onStart: () => (startHeight.current = ref.current?.offsetHeight ?? 0),
    onMove: ({ dy }) => setDragHeight(draggedHeight(dy)),
    onEnd: ({ dy }) => {
      setDragHeight(null);
      // The sheet settles on the detent nearest to where it was let go.
      const height = draggedHeight(dy);
      const plate = plateHeight();
      const nearest = (a: Detent, b: Detent) =>
        Math.abs(detentHeight(a, plate) - height) <= Math.abs(detentHeight(b, plate) - height)
          ? a
          : b;
      setDetent(DETENTS.reduce(nearest));
    },
    onCancel: () => setDragHeight(null),
    onPress: cycle,
  });

  // A drag of the edge draws the width without a render, so tables and charts
  // only lay out again.
  const drawWidth = (px: number) => {
    if (ref.current) ref.current.style.width = `${px}px`;
  };

  // The neat line is drawn over the plate's last 2px, which hold no content.
  const panel = cx(
    "pointer-events-auto absolute right-0 z-30 border-identity bg-paper-2",
    phone ? "bottom-0 left-0 border-t-2 px-0.5 pb-0.5" : "top-0 pt-0.5 pr-0.5",
    fills ? "left-0 *:mx-auto *:w-full *:max-w-280" : !phone && "border-l-2",
  );

  if (!open) {
    return (
      <section ref={ref} aria-label="Inset" className={cx(panel, !phone && "border-b-2")}>
        <button
          ref={openButton}
          type="button"
          className={cx(
            "flex h-9 items-center gap-2 px-3 text-[13px] text-ink hover:bg-hover active:bg-press pointer-coarse:h-11",
            phone ? "w-full" : "max-w-80",
            focusRing,
          )}
          onClick={() => {
            focusNext.current = "collapse";
            onOpenChange(true);
          }}
        >
          {phone ? <Chevron className="rotate-180" /> : <PanelGlyph />}
          <span className="truncate">
            <span className="sr-only">Open the inset: </span>
            {label}
          </span>
        </button>
      </section>
    );
  }

  return (
    <section
      ref={ref}
      aria-label="Inset"
      className={cx(panel, "flex flex-col", !phone && "bottom-0 pb-0.5")}
      style={
        phone
          ? { height: fills ? detentCss("full") : (dragHeight ?? detentCss(detent)) }
          : { width: fills ? undefined : width }
      }
    >
      {!phone && !fills && <InsetEdge width={width} onDraw={drawWidth} />}
      <div
        data-inset-head
        className="relative flex min-h-10 shrink-0 items-center gap-x-1 pr-2 pl-3.5 pointer-coarse:min-h-11"
      >
        {/* A phone's grabber lies across the sheet's edge, so that the names
            under it keep most of their height for a finger. */}
        {phone && !fills && (
          <button
            type="button"
            aria-label={`Sheet height: ${detent}. Change it`}
            className="absolute -top-6 left-1/2 grid h-10 w-14 -translate-x-1/2 cursor-grab touch-none place-items-start justify-center pt-[30px] pointer-coarse:h-11"
            {...grabber}
            onClick={(event) => {
              // A key's click has no pointer, so no detail.
              if (event.detail === 0) cycle();
            }}
          >
            <span className="h-1 w-9 rounded-full bg-edge" />
          </button>
        )}
        {filter && <div className="flex min-w-0 pl-0.5 text-[13px] text-ink-2">{filter}</div>}
        {title && (
          <h1 className="truncate pl-0.5 text-[22px] leading-[26px] font-semibold tracking-[-0.01em] text-ink">
            {title}
          </h1>
        )}
        <div className="flex min-w-0 items-center gap-0.5 text-[13px] text-ink-2">
          {path.map(({ label, onOpen }, i) => (
            <Fragment key={i}>
              {i > 0 && (
                <span aria-hidden className="text-ink-2">
                  /
                </span>
              )}
              <button
                type="button"
                className={cx(
                  atlasTextButton,
                  "min-w-6 pointer-coarse:h-11",
                  // The levels far above the subject give way before the nearest.
                  i < path.length - 1 && "shrink-[999]",
                )}
                onClick={() => {
                  focusNext.current = "collapse";
                  onOpen();
                }}
              >
                <span className="truncate">{label}</span>
              </button>
            </Fragment>
          ))}
        </div>
        <span className="flex-1" />
        {!fills && (
          <button
            ref={collapseButton}
            type="button"
            data-collapse
            className={cx(
              atlasIconButton,
              "mt-1.5 self-start pointer-coarse:mt-0 pointer-coarse:size-11",
            )}
            aria-label="Collapse the inset"
            onClick={() => {
              focusNext.current = "open";
              onOpenChange(false);
            }}
          >
            {phone ? <Chevron /> : <PanelGlyph />}
          </button>
        )}
      </div>
      <div ref={body} className="@container/inset relative flex min-h-0 flex-1 flex-col">
        {children}
      </div>
    </section>
  );
}

/** Collapses the panel and opens it: a plate with its inset filled. */
function PanelGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      aria-hidden
    >
      <rect x="2" y="3" width="12" height="10" />
      <path d="M10 3h4v10h-4z" fill="currentColor" stroke="none" />
    </svg>
  );
}

const STEP = 16;
const LONG_STEP = 80;
/** Two presses within this many milliseconds are a double press. */
const DOUBLE_PRESS = 400;

/**
 * The docked inset's left rule, which sets its width: a drag, or the arrow
 * keys (Shift for longer steps, Home and End for the limits). A double press
 * or Enter goes back to the default width. It stops at the limits, so no drag
 * or held key loses the panel.
 */
function InsetEdge({ width, onDraw }: { width: number; onDraw: (px: number) => void }) {
  const [dragging, setDragging] = useState(false);
  const lastPress = useRef(-Infinity);
  const max = useInsetMax();
  const fit = (px: number) => Math.min(max, Math.max(INSET_MIN, px));
  const drag = usePointerDrag({
    onMove: ({ dx }) => {
      setDragging(true);
      onDraw(fit(width - dx));
    },
    onEnd: ({ dx }) => {
      setDragging(false);
      setInsetWidth(fit(width - dx));
    },
    onCancel: () => {
      setDragging(false);
      onDraw(width);
    },
    onPress: (time) => {
      if (time - lastPress.current < DOUBLE_PRESS) setInsetWidth(null);
      lastPress.current = time;
    },
  });

  return (
    <div
      role="separator"
      aria-label="Inset width"
      aria-orientation="vertical"
      aria-valuemin={INSET_MIN}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      data-dragging={dragging || undefined}
      className={cx(
        "group absolute inset-y-0 -left-[7px] z-10 grid w-3 cursor-col-resize touch-none place-items-center outline-none select-none",
        "pointer-coarse:-left-[17px] pointer-coarse:w-8",
      )}
      {...drag}
      // A mouse leaves the focus where it was, so the arrows still step the date.
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        const step = event.shiftKey ? LONG_STEP : STEP;
        const next = {
          ArrowLeft: fit(width + step),
          ArrowRight: fit(width - step),
          Home: INSET_MIN,
          End: max,
          Enter: null,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        setInsetWidth(next);
      }}
    >
      <span
        className={cx(
          "grid h-9 w-2 place-items-center border border-ink bg-paper-2",
          "group-hover:bg-ink group-focus-visible:bg-ink group-data-dragging:bg-ink",
          "group-focus-visible:outline-2 group-focus-visible:outline-offset-1 group-focus-visible:outline-ink",
        )}
      >
        <span className="h-4 w-px bg-ink group-hover:bg-paper-2 group-focus-visible:bg-paper-2 group-data-dragging:bg-paper-2" />
      </span>
    </div>
  );
}
