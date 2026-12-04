import { cx } from "class-variance-authority";

function clampRatio(ratio: number) {
  return Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
}

/**
 * LeaderBar — a row's figure against the leader's in a ranked table: neutral
 * ink, no track, because the rows compare with each other and not with a
 * whole. A figure above zero always shows, at 2px or more.
 */
export function LeaderBar({ ratio, className }: { ratio: number; className?: string }) {
  const clamped = clampRatio(ratio);
  return (
    <span aria-hidden="true" className={cx("relative block h-1", className)}>
      {clamped > 0 && (
        <span
          className="absolute inset-y-0 left-0 rounded-[1px] bg-game-ink-300"
          style={{ width: `max(2px, ${clamped * 100}%)` }}
        />
      )}
    </span>
  );
}

/**
 * ShareMeter — a share of a whole from 0 to 100% on a painted track, the track
 * being the whole. A share above zero always shows, at 2px or more.
 */
export function ShareMeter({ ratio, className }: { ratio: number; className?: string }) {
  const clamped = clampRatio(ratio);
  return (
    <span
      aria-hidden="true"
      className={cx("relative block h-1 rounded-[1px] bg-game-track", className)}
    >
      {clamped > 0 && (
        <span
          className="absolute inset-y-0 left-0 rounded-[1px] bg-game-ink-300"
          style={{ width: `max(2px, ${clamped * 100}%)` }}
        />
      )}
    </span>
  );
}
