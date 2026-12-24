import type { ReactNode } from "react";
import { MONTH_ABBR, formatLongDate } from "@/features/timeline/date";
import type { DateComponents } from "@/features/timeline/date";
import { MONTH_DAY_SIZERS } from "@/features/timeline/TimelineReadout";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { sourceText } from "./model";

/** The date of a chart, large. */
export function ChartDate({ date, title }: { date: DateComponents; title?: string }) {
  return (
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
  );
}

/**
 * The heading of a chart: the selected save's date, large, with its file and
 * source on hover, over one sentence where the figure has one.
 */
export function HistoryHeader({
  save: { date, save },
  waiting,
  sentence,
}: {
  save: AnalysisSave;
  /** The save has no figures yet, which a screen reader is told. */
  waiting: boolean;
  /** A line under the date, kept when empty, so the chart never moves; none without. */
  sentence?: ReactNode;
}) {
  return (
    <div className="flex flex-col pt-1">
      <ChartDate date={date} title={`${save.name} · ${sourceText(save)}`} />
      <p aria-live="polite" aria-atomic className="sr-only">
        Selected {formatLongDate(date)}, {save.name}
        {waiting && ", not read yet"}
      </p>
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
