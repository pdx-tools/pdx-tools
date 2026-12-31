import { useMemo } from "react";
import { DateRule } from "@/components/atlas/DateRule";
import type { AddSaves } from "@/features/campaign/AddSaves";
import { useCampaign } from "@/features/campaign/CampaignProvider";
import { CampaignSlot, PendingDates } from "@/features/campaign/CampaignSlot";
import { useTimelineCampaign } from "@/features/campaign/SaveMarks";
import type { DateComponents, TimelineController } from "@/features/timeline/controller";
import { daysBetween } from "@/lib/gameDate";
import { useHoi4 } from "../store/hoi4Store";

const nothing = () => {};

/** A rule that rests at the date of its save, from which only the marks of other saves lead away */
function restingAt(date: DateComponents, start: DateComponents): TimelineController {
  const day = daysBetween(start, date);
  return {
    timeline: { available: true, start, end: date, changeDays: [], changeCounts: [], notes: [] },
    date,
    live: true,
    playback: "paused",
    playing: false,
    locked: true,
    totalDays: day,
    dayOffset: day,
    mapDayOffset: day,
    scrubbing: false,
    beginScrub: nothing,
    commitDayOffset: nothing,
    setDayOffset: nothing,
    setDate: nothing,
    step: nothing,
    jumpToStart: nothing,
    jumpToEnd: nothing,
    togglePlayback: nothing,
  };
}

/**
 * The date in the bottom margin. A save dates none of its land, so it has no
 * rule by itself: the rule comes with a second save, and has a mark for each.
 */
export function Hoi4DateRule({ addSaves }: { addSaves: AddSaves }) {
  const date = useHoi4((state) => state.summary.date);
  const navigation = useCampaign();
  const saves = navigation?.saves ?? [];
  const isCampaign = saves.length > 1;
  const from = isCampaign ? saves[0].date.year : null;
  const controller = useMemo(
    () => (from === null ? null : restingAt(date, { year: from, month: 1, day: 1 })),
    [date, from],
  );
  const campaign = useTimelineCampaign(controller?.timeline.start);
  const hasStatus = (navigation?.pending ?? 0) > 0;

  return (
    <DateRule
      saveDate={date}
      controller={controller}
      isSaves
      campaign={campaign}
      stepper={<CampaignSlot saves={addSaves} hasStatus={hasStatus} />}
      status={hasStatus && <PendingDates />}
    />
  );
}
