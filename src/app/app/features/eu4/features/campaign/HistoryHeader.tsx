import type { ReactNode } from "react";
import { MONTH_ABBR } from "@/features/timeline/date";
import { MONTH_DAY_SIZERS } from "@/features/timeline/TimelineReadout";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { sourceText } from "./model";

/**
 * The heading of a chart: the selected save's date, large, with its file and
 * source on hover, over one sentence where the figure has one.
 */
export function HistoryHeader({
  save: { date, save },
  sentence,
}: {
  save: AnalysisSave;
  /** A line under the date, kept when empty, so the chart never moves; none without. */
  sentence?: ReactNode;
}) {
  return (
    <div className="flex flex-col pt-1">
      <span
        className="flex items-baseline gap-2.5 self-start whitespace-nowrap"
        title={`${save.name} · ${sourceText(save)}`}
      >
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
