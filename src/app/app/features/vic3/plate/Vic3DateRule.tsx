import { useMemo } from "react";
import { DateRule } from "@/components/atlas/DateRule";
import { useCampaign } from "@/features/campaign/CampaignProvider";
import { CampaignSlot, PendingDates } from "@/features/campaign/CampaignSlot";
import { useTimelineCampaign } from "@/features/campaign/SaveMarks";
import { useScrub, useTimelineKeyboard } from "@/features/timeline/controller";
import type { TimelineController } from "@/features/timeline/controller";
import { dateFromDayNumber, dayNumber, DAYS_PER_YEAR, startOfYear } from "@/lib/gameDate";
import { isDated } from "../measures";
import { useEngine, useSave, useVic3 } from "../store/vic3Store";
import { useAddSaves, useIsAlone } from "./AddSaves";

const nothing: number[] = [];

/** From a day within a year to the first of January, and then year by year */
function stepYear(day: number, direction: 1 | -1) {
  const year = day / DAYS_PER_YEAR;
  return startOfYear(direction < 0 ? Math.ceil(year) - 1 : Math.floor(year) + 1);
}

/** Null in a mode that knows only the save's date */
function useDateController(): TimelineController | null {
  const save = useSave();
  const { startDay: start, day: end } = save;
  const engine = useEngine();
  const { mode, day } = useVic3(({ view }) => view);
  const mapDay = useVic3(({ shown }) => shown.day);
  const playing = useVic3((state) => state.isPlaying);
  const hasRule = isDated(mode, save);
  const move = useMemo(() => {
    const setDay = (day: number) => engine.setDay(Math.min(end, Math.max(start, day)));
    return { setDay, setDayOffset: (offset: number) => setDay(start + offset) };
  }, [engine, start, end]);
  const scrub = useScrub(move.setDayOffset);
  const timeline = useMemo(
    () => ({
      available: true,
      start: dateFromDayNumber(start),
      end: dateFromDayNumber(end),
      changeDays: nothing,
      changeCounts: nothing,
      notes: [],
    }),
    [start, end],
  );
  if (!hasRule) return null;
  return {
    ...scrub,
    timeline,
    stepsYears: true,
    playbackHint: "3 yr per second",
    date: dateFromDayNumber(day),
    live: day >= end,
    playback: playing ? "playing" : "paused",
    playing,
    locked: false,
    totalDays: end - start,
    dayOffset: day - start,
    mapDayOffset: mapDay - start,
    setDayOffset: move.setDayOffset,
    setDate: (date) => move.setDay(dayNumber(date)),
    step: (_, direction) => move.setDay(stepYear(day, direction)),
    jumpToStart: () => move.setDay(start),
    jumpToEnd: () => move.setDay(end),
    togglePlayback: engine.togglePlay,
  };
}

export function Vic3DateRule() {
  const { date, hasMap } = useSave();
  const saves = useAddSaves();
  const isAlone = useIsAlone();
  const controller = useDateController();
  const campaign = useTimelineCampaign(controller?.timeline.start);
  const hasStatus = (useCampaign()?.pending ?? 0) > 0;
  useTimelineKeyboard(controller);
  return (
    <DateRule
      saveDate={date}
      controller={controller}
      campaign={campaign}
      // Beside a rule, "+ Add saves" stands in the legend, after the year of the borders.
      stepper={
        isAlone && hasMap && controller ? null : (
          <CampaignSlot saves={saves} hasStatus={hasStatus} />
        )
      }
      status={hasStatus && <PendingDates />}
    />
  );
}
