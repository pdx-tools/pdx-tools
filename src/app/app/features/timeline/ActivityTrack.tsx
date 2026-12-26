import { memo, useId } from "react";
import type { DensityBar } from "./timelineScale";
import styles from "./TimelineScrubber.module.css";

/**
 * The activity strip: where borders moved, elapsed history in brass. The
 * bars are drawn twice, once clipped to the elapsed history and once to the
 * rest, so a date change moves the two clips and renders no bar. In a
 * plate's margin the strip is texture under the date, so it recedes, and the
 * history ahead takes ink-2 there to stay legible.
 */
export function ActivityTrack({
  density,
  strip,
  width,
  playheadX,
  compact,
}: {
  density: DensityBar[];
  strip: number;
  width: number;
  playheadX: number;
  compact: boolean;
}) {
  const clip = useId();
  return (
    <g className={compact ? "opacity-40" : undefined}>
      <clipPath id={`${clip}-elapsed`}>
        <rect className={styles.reveal} height={strip} style={{ x: 0, width: playheadX }} />
      </clipPath>
      <clipPath id={`${clip}-ahead`}>
        <rect
          className={styles.reveal}
          height={strip}
          style={{ x: playheadX, width: Math.max(0, width - playheadX) }}
        />
      </clipPath>
      <g clipPath={`url(#${clip}-elapsed)`}>
        <ActivityStrip density={density} strip={strip} className="fill-game-accent-500" />
      </g>
      <g clipPath={`url(#${clip}-ahead)`}>
        <ActivityStrip
          density={density}
          strip={strip}
          className={compact ? "fill-game-ink-500" : "fill-game-ink-700"}
        />
      </g>
    </g>
  );
}

/** The bars of the activity strip in one fill. They do not depend on the date. */
const ActivityStrip = memo(function ActivityStrip({
  density,
  strip,
  className,
}: {
  density: DensityBar[];
  strip: number;
  className: string;
}) {
  return (
    <g className={className}>
      {density.map((bar) => (
        <rect
          key={bar.x}
          x={bar.x}
          y={strip - Math.max(1, bar.level * strip)}
          width={Math.max(1, bar.w - 0.5)}
          height={Math.max(1, bar.level * strip)}
        />
      ))}
    </g>
  );
});
