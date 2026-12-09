import type { ReactNode } from "react";
import { MONTH_ABBR } from "@/features/timeline/date";
import type { DateComponents } from "@/features/timeline/date";
import { MONTH_DAY_SIZERS } from "@/features/timeline/TimelineReadout";

/** The heading of a chart: the selected date, large, over one sentence where the figure has one. */
export function HistoryHeader({
  date,
  title,
  sentence,
}: {
  date: DateComponents;
  /** The save's file and source, on hover. */
  title: string;
  /** A line under the date, kept when empty, so the chart never moves; none without. */
  sentence?: ReactNode;
}) {
  return (
    <div className="flex flex-col pt-1">
      <span className="flex items-baseline gap-2.5 self-start whitespace-nowrap" title={title}>
        <span className="text-[44px] leading-[44px] font-semibold tracking-tight tabular-nums">
          {date.year}
        </span>
        <span className="inline-grid text-xl text-gray-600 dark:text-gray-300">
          {MONTH_DAY_SIZERS}
          <span className="col-start-1 row-start-1">
            {MONTH_ABBR[date.month]} {date.day}
          </span>
        </span>
      </span>
      {sentence !== undefined && (
        <p
          aria-live="polite"
          className="min-h-5 text-sm leading-5 text-gray-700 dark:text-gray-200"
        >
          {sentence}
        </p>
      )}
    </div>
  );
}
