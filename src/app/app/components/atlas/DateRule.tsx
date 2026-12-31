import type React from "react";
import { addDays, formatIsoDate, formatPlateDate } from "@/lib/gameDate";
import type { DateComponents, TimelineController } from "@/features/timeline/controller";
import { TimelineReadout } from "@/features/timeline/TimelineReadout";
import { TimelineScrubber } from "@/features/timeline/TimelineScrubber";
import type { TimelineCampaign } from "@/features/timeline/TimelineScrubber";
import { PlayButton, TimelineTransport } from "@/features/timeline/TimelineTransport";
import { usePlateLayout } from "./plateLayout";

/**
 * The bottom margin: the date heads the rule. The date block is fixed width,
 * so no state shifts the rule; under the date, one control line holds the
 * transport, the stepper slot, the playback's controls and then any status,
 * which truncates before the line leaves its column. A save without a history
 * has no rule. A reading with nowhere else to rest (a per-save paint in one save)
 * greys the rule and the transport and keeps the date in ink: the scale
 * draws in the disabled ink, its labels, playhead, track, activity and notes.
 *
 * The date is the map's: it names the date the map shows, so the heading and
 * the map never disagree. While the pointer drags the playhead, the date is
 * the playhead's instead, since the reader is choosing it, and the map
 * follows; on release the map lands on it. The playhead always follows the
 * reader.
 *
 * A phone has one row: the year, play, the stepper and the rule. It leaves out
 * the day and the month, the steps of the transport, the campaign's saves on
 * the rule, the playback's controls and the status. Without a rule, or with one that only has the campaign's saves, it shows the
 * whole date in its place.
 */
export function DateRule({
  saveDate,
  controller,
  inert = false,
  isSaves = false,
  campaign,
  stepper,
  controls,
  status,
}: {
  /** The save's date, which the plate shows without a timeline or with an inert one. */
  saveDate: DateComponents;
  /** The timeline, or null when the save holds no history. */
  controller: TimelineController | null;
  /** The reading cannot move from the save date: the rule is read-only. */
  inert?: boolean;
  /** The rule has the dates of the campaign's saves and nothing between them, so nothing plays. */
  isSaves?: boolean;
  campaign?: TimelineCampaign;
  /** "+ Add saves" in one save, the stepper in a campaign. A phone shows it in the rule's row. */
  stepper?: React.ReactNode;
  /** Export and playback speed, after the stepper. */
  controls?: React.ReactNode;
  /** Reading status and errors: the rest of the line, truncated to fit. */
  status?: React.ReactNode;
}) {
  const layout = usePlateLayout();
  const shown = controller && (inert || isSaves) ? { ...controller, locked: true } : controller;
  const heading =
    !controller || inert
      ? saveDate
      : controller.scrubbing
        ? controller.date
        : addDays(controller.timeline.start, controller.mapDayOffset);

  if (layout === "phone" && (!shown || isSaves))
    return (
      <div role="group" aria-label="Date" className="flex h-full items-center justify-between px-1">
        <time
          dateTime={formatIsoDate(heading)}
          className="font-game-num text-[16px] font-semibold text-ink tabular-nums"
        >
          {formatPlateDate(heading)}
        </time>
        {stepper}
      </div>
    );

  if (layout === "phone") {
    return (
      <div role="group" aria-label="Date" className="flex h-full items-center gap-1.5">
        <time
          dateTime={formatIsoDate(heading)}
          className="font-game-num text-[15px] font-semibold text-ink tabular-nums"
        >
          {heading.year}
        </time>
        {shown && <PlayButton controller={shown} plain alone />}
        {stepper}
        <div className="min-w-0 flex-1 self-end" data-ink={inert ? "inert" : undefined}>
          {shown && <TimelineScrubber controller={shown} compact />}
        </div>
      </div>
    );
  }

  return (
    <div role="group" aria-label="Date" className="flex h-full items-start">
      <div className="flex w-[372px] shrink-0 flex-col pt-1">
        <TimelineReadout
          date={heading}
          className="gap-1.5 font-game-num"
          yearClass="text-[20px] leading-[1.05] font-semibold text-ink"
          dayClass="text-sm leading-none text-ink-2"
        />
        <div className="-ml-1.5 flex h-7 min-w-0 items-center gap-1 *:shrink-0">
          {shown && !isSaves && (
            <div role="group" aria-label="Playback" aria-disabled={inert || undefined}>
              <TimelineTransport controller={shown} plain />
            </div>
          )}
          {stepper && (
            <>
              {shown && !isSaves && <span aria-hidden className="mx-1 h-4 w-px bg-rule" />}
              {stepper}
            </>
          )}
          {controls}
          {status && <div className="flex min-w-0 shrink! items-center">{status}</div>}
        </div>
      </div>
      <div className="relative ml-2 h-full min-w-0 flex-1">
        {shown && (
          <div
            className="absolute inset-x-0 bottom-0 pr-[30px]"
            data-ink={inert ? "inert" : undefined}
          >
            <TimelineScrubber controller={shown} campaign={campaign} compact />
          </div>
        )}
      </div>
    </div>
  );
}
