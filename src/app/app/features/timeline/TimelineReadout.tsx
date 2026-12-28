import { cx } from "class-variance-authority";
import { formatIsoDate, MONTH_ABBR } from "@/lib/gameDate";
import type { DateComponents } from "@/lib/gameDate";

/**
 * Hidden copies of each month with a two-figure day, in one grid cell. The
 * cell takes the width of the widest, so the readout keeps one width in any
 * face and what is next to it does not move during playback.
 */
const MONTH_DAY_SIZERS = MONTH_ABBR.filter(Boolean).map((month) => (
  <span key={month} aria-hidden="true" className="invisible col-start-1 row-start-1">
    {month} 00
  </span>
));

/**
 * A date that changes in place. The year leads, so the length of the month
 * never moves it. Text that stays put reads better with `formatPlateDate`.
 */
export function TimelineReadout({
  date,
  className,
  yearClass,
  dayClass,
}: {
  date: DateComponents;
  className?: string;
  yearClass: string;
  /** The month and the day */
  dayClass: string;
}) {
  return (
    <time
      dateTime={formatIsoDate(date)}
      className={cx("flex items-baseline whitespace-nowrap tabular-nums", className)}
    >
      <span className={yearClass}>{date.year}</span>
      <span className={cx("inline-grid", dayClass)}>
        {MONTH_DAY_SIZERS}
        <span className="col-start-1 row-start-1">
          {MONTH_ABBR[date.month]} {date.day}
        </span>
      </span>
    </time>
  );
}
