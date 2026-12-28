import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cx } from "class-variance-authority";
import { Tooltip } from "@/components/Tooltip";
import { focusRing } from "@/components/game/focusRing";
import { daysBetween, formatLongDate } from "@/lib/gameDate";
import { ActivityTrack } from "./ActivityTrack";
import { buildDensity, buildYearTicks } from "./timelineScale";
import { handleTimelineKey } from "./controller";
import type { DateComponents, TimelineController, TimelineNote } from "./controller";
import type { YearTick } from "./timelineScale";
import styles from "./TimelineScrubber.module.css";

/** Vertical budget of each layer, in px. */
const STRIP = 16;
/** The activity strip of a compact track, which fits a plate's bottom margin. */
const COMPACT_STRIP = 8;
const TRACK = 18;
/** Optional lane for campaign save marks. */
const SAVE_LANE = 16;
const LABELS = 14;

const DENSITY_BUCKET_PX = 2;

function useElementWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

export type SaveLaneGeometry = {
  /** The x of a day after the timeline start. */
  px: (day: number) => number;
  width: number;
  /** The y of the track line, which the marks hang from. */
  trackY: number;
  /** The top of the lane. */
  top: number;
  height: number;
};

/** Extend the track to later campaign saves while limiting playback to the open save. */
export type TimelineCampaign = {
  /** The date of the latest save of the campaign. */
  end: DateComponents;
  lane: (geometry: SaveLaneGeometry) => React.ReactNode;
};

/**
 * The track of the campaign timeline: an activity strip of border changes,
 * year ticks, the named events, and a playhead the user can drag or steer
 * with the keyboard. The playhead follows the requested date; a fainter mark
 * shows where the map has caught up to when the two differ.
 */
export function TimelineScrubber({
  controller,
  campaign,
  compact = false,
}: {
  controller: TimelineController;
  campaign?: TimelineCampaign;
  /** A shorter activity strip, for a track in a plate's bottom margin. */
  compact?: boolean;
}) {
  const strip = compact ? COMPACT_STRIP : STRIP;
  /** The y of the track line. */
  const trackY = strip + TRACK / 2;
  const {
    timeline,
    totalDays,
    dayOffset,
    mapDayOffset,
    date,
    playback,
    locked,
    scrubbing: dragging,
    setDayOffset,
    setDate,
  } = controller;

  const ref = useRef<HTMLDivElement>(null);
  const width = useElementWidth(ref);

  const campaignDays = campaign ? daysBetween(timeline.start, campaign.end) : 0;
  const domainDays = Math.max(totalDays, campaignDays);
  const domainEnd = domainDays > totalDays && campaign ? campaign.end : timeline.end;
  const height = strip + TRACK + (campaign ? SAVE_LANE : 0) + LABELS;

  const px = useCallback(
    (day: number) => (domainDays === 0 ? 0 : (Math.max(0, day) / domainDays) * width),
    [domainDays, width],
  );
  /** Limit playback to the history available in the open save. */
  const historyX = domainDays === 0 ? width : px(totalDays);

  const ticks = useMemo(
    () => buildYearTicks(timeline.start, domainEnd, width),
    [timeline.start, domainEnd, width],
  );
  const density = useMemo(
    () =>
      buildDensity(
        timeline.changeDays,
        timeline.changeCounts,
        totalDays,
        historyX,
        DENSITY_BUCKET_PX,
      ),
    [timeline.changeDays, timeline.changeCounts, totalDays, historyX],
  );
  const notes = useMemo(
    () =>
      timeline.notes.map((note) => ({
        ...note,
        day: daysBetween(timeline.start, note.date),
      })),
    [timeline.notes, timeline.start],
  );

  const dayAtClientX = useCallback(
    (clientX: number) => {
      const el = ref.current;
      if (!el || width === 0) return 0;
      const rect = el.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));

      return Math.min(totalDays, Math.round(ratio * domainDays));
    },
    [totalDays, domainDays, width],
  );

  // A drag is the press that took the playhead, until it ends: at a
  // pointerup it commits where it was let go. A cancel, a lost capture or an
  // unmount ends it where the map is, so the scrub never outlives the track.
  const drag = useRef(false);
  const endDrag = (day: number) => {
    if (!drag.current) return;
    drag.current = false;
    controller.commitDayOffset(day);
  };
  const onUnmount = useEffectEvent(() => endDrag(mapDayOffset));
  useEffect(() => () => onUnmount(), []);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || locked) return;
    // Ignore events from portal content outside the track.
    if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
    if (event.target.closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    drag.current = true;
    controller.beginScrub();
    setDayOffset(dayAtClientX(event.clientX));
  };
  // The pointer's capture is the drag: only the press that took the playhead moves it.
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    setDayOffset(dayAtClientX(event.clientX));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Keep keyboard input from portal content outside the track.
    const target = event.target;
    if (locked || !(target instanceof Node) || !event.currentTarget.contains(target)) return;

    if (event.key === " " && target !== event.currentTarget) return;
    if (handleTimelineKey(controller, event)) event.preventDefault();
  };

  const playheadX = px(dayOffset);
  const mapX = px(mapDayOffset);
  const showMapMark = Math.abs(mapX - playheadX) >= 1;

  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label="Campaign date"
      aria-valuemin={0}
      aria-valuemax={totalDays}
      aria-valuenow={dayOffset}
      aria-valuetext={formatLongDate(date)}
      aria-disabled={locked || undefined}
      data-dragging={dragging || undefined}
      data-playback={playback}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => endDrag(dayAtClientX(event.clientX))}
      onPointerCancel={() => endDrag(mapDayOffset)}
      onLostPointerCapture={() => endDrag(mapDayOffset)}
      onKeyDown={onKeyDown}
      className={cx(
        styles.scrubber,
        "relative w-full touch-none rounded-plate select-none",
        // A recording drives the track, so it reads as a readout, not a control.
        locked ? "cursor-default" : dragging ? "cursor-grabbing" : "cursor-pointer",
        focusRing,
      )}
      style={{ height }}
    >
      {width > 0 && (
        <svg
          aria-hidden
          width={width}
          height={height}
          className="absolute inset-0 overflow-visible"
        >
          <ActivityTrack
            density={density}
            strip={strip}
            width={width}
            playheadX={playheadX}
            compact={compact}
          />

          <ScaleLayer
            ticks={ticks}
            width={width}
            height={height}
            historyX={historyX}
            px={px}
            strip={strip}
          />

          {/* Where the map has caught up to, when it trails the playhead. */}
          {showMapMark && (
            <line
              x1={mapX}
              x2={mapX}
              y1={0}
              y2={strip + TRACK}
              className="stroke-game-accent-300/50"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
          )}
        </svg>
      )}

      {width > 0 && (
        <NoteMarkers notes={notes} px={px} setDate={setDate} locked={locked} trackY={trackY} />
      )}

      {width > 0 &&
        campaign?.lane({
          px,
          width,
          trackY: trackY,
          top: strip + TRACK,
          height: SAVE_LANE,
        })}

      {/* Elapsed track and playhead: both move on `transform` with one glide. */}
      {width > 0 && (
        <div
          aria-hidden
          className={cx(
            styles.elapsed,
            "pointer-events-none absolute left-0 origin-left bg-game-accent-500",
          )}
          style={{
            top: trackY - 0.75,
            width,
            height: 1.5,
            transform: `scaleX(${domainDays === 0 ? 0 : dayOffset / domainDays})`,
          }}
        />
      )}
      {width > 0 && (
        <div
          aria-hidden
          className={cx(styles.playhead, "pointer-events-none absolute top-0 left-0 z-20")}
          style={{ transform: `translateX(${playheadX}px)`, height: strip + TRACK }}
        >
          <div className="absolute top-0 bottom-0 -left-px w-0.5 bg-game-accent-300" />
          <div
            className={cx(
              "absolute -left-[5px] h-[11px] w-[11px] border-2 border-game-panel bg-game-accent-300",
              "rounded-[var(--game-radius-knob,9999px)] shadow-[var(--game-knob-shadow,0_1px_3px_rgba(0,0,0,0.6))]",
            )}
            style={{ top: trackY - 5.5 }}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The parts of the track that do not move with the date: year ticks and
 * labels, the track line, and the save date terminal. Memoized so a date
 * change, which comes every frame during playback, diffs only the strip.
 */
const ScaleLayer = memo(function ScaleLayer({
  ticks,
  width,
  height,
  historyX,
  px,
  strip,
}: {
  ticks: YearTick[];
  width: number;
  height: number;
  /** The x of the save date. A campaign's later saves are past it. */
  historyX: number;
  px: (day: number) => number;
  strip: number;
}) {
  const trackY = strip + TRACK / 2;
  return (
    <>
      {ticks.map((tick) => {
        const x = px(tick.day);
        return (
          <g key={tick.year}>
            <line
              x1={x}
              x2={x}
              y1={strip + TRACK - (tick.labeled ? 6 : 3)}
              y2={strip + TRACK}
              className={tick.labeled ? "stroke-game-ink-500" : "stroke-game-ink-700"}
              strokeWidth={1}
            />
            {tick.labeled && (
              <text
                x={x}
                y={height - 2}
                textAnchor="middle"
                className="fill-game-ink-500 font-game-num text-game-small"
              >
                {tick.year}
              </text>
            )}
          </g>
        );
      })}

      {/* Track. */}
      <line
        x1={0}
        x2={historyX}
        y1={trackY}
        y2={trackY}
        className="stroke-game-ink-700"
        strokeWidth={1}
      />

      {/* Past the save date: campaign that only a later save can show. */}
      {width - historyX >= 1 && (
        <line
          x1={historyX}
          x2={width}
          y1={trackY}
          y2={trackY}
          className="stroke-game-ink-700"
          strokeWidth={1}
          strokeDasharray="3 3"
        />
      )}

      {/* The save date: the end of what the save can show. It lights up
          once when playback arrives. */}
      <line
        x1={Math.min(historyX, width - 0.5)}
        x2={Math.min(historyX, width - 0.5)}
        y1={strip - 2}
        y2={strip + TRACK}
        className={cx(styles.terminal, "stroke-game-ink-500")}
        strokeWidth={1.5}
      />
    </>
  );
});

/** The named events of the campaign, each a button that jumps to its date. */
const NoteMarkers = memo(function NoteMarkers({
  notes,
  px,
  setDate,
  locked,
  trackY,
}: {
  notes: (TimelineNote & { day: number })[];
  px: (day: number) => number;
  setDate: (date: DateComponents) => void;
  locked: boolean;
  trackY: number;
}) {
  return notes.map((note) => (
    <Tooltip key={note.key + note.day}>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          onClick={() => setDate(note.date)}
          disabled={locked}
          aria-label={`${note.label}, ${formatLongDate(note.date)}`}
          className={cx(
            "absolute z-10 grid h-4 w-4 -translate-x-1/2 place-items-center rounded-plate",
            "text-game-ink-300 transition-colors duration-100 enabled:hover:text-game-accent-100",
            "disabled:cursor-default",
            focusRing,
          )}
          style={{ left: px(note.day), top: trackY - 8 }}
        >
          <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" aria-hidden>
            <path d="M5 0.5 L9.5 5 L5 9.5 L0.5 5 Z" fill="currentColor" />
          </svg>
        </button>
      </Tooltip.Trigger>
      <Tooltip.Content side="top" className="font-game-ui text-xs">
        <span className="font-medium">{note.label}</span>
        <span className="ml-2 font-game-num opacity-70">{formatLongDate(note.date)}</span>
      </Tooltip.Content>
    </Tooltip>
  ));
});
