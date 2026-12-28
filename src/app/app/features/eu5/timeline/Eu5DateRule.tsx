import { useCampaign } from "@/features/campaign/CampaignProvider";
import { CampaignStepper } from "@/features/campaign/CampaignStepper";
import { localSaveAnalysisStatus } from "@/features/campaign/analysis/saveStatus";
import type { CampaignSave } from "@/features/campaign/types";
import type { SaveAnalysisStatus } from "@/features/campaign/saveAnalysisPresentation";
import { useTimelineCampaign } from "@/features/campaign/SaveMarks";
import { useTimelineKeyboard } from "@/features/timeline/controller";
import type { TimelineController } from "@/features/timeline/controller";
import { DateRule } from "@/components/atlas/DateRule";
import { usePlateLayout } from "@/components/atlas/plateLayout";
import { atlasTextButton, touchInRow, touchOnLine } from "@/components/atlas/buttons";
import { useCallback, useRef } from "react";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { useHistory } from "../history/store";
import { useMapHistory } from "../history/context";
import { AddSavesButton } from "../plate/AddCampaignSaves";
import type { AddEu5Saves } from "../plate/AddCampaignSaves";
import { useEu5MapMode, useEu5SaveDate } from "../store";
import { isHistoricalMapMode } from "../ui-engine";
import { SavedDateExport, TimelapseExport } from "./TimelapseExport";
import { useTimelineController } from "./useTimelineController";

/**
 * The date and the rule in the plate's bottom margin. Political scrubs the
 * ownership history and saved-date playback steps the read saves; any other
 * reading has nowhere to move, so the rule stays and greys while the date
 * stays in ink.
 */
export function Eu5DateRule({ addSaves }: { addSaves: AddEu5Saves }) {
  const navigation = useCampaign();
  const ownership = useTimelineController();
  const history = useMapHistory();
  const mapMode = useEu5MapMode();
  const saveDate = useEu5SaveDate();
  const controller = history?.controller ?? (isHistoricalMapMode(mapMode) ? ownership : null);
  const sources = useHistory((state) => state.sources);
  const failedSources = useHistory((state) => state.failedSources);
  const analyzingEntryIds = useHistory((state) => state.analyzingEntryIds);
  const analysisStatus = useCallback(
    (save: CampaignSave): SaveAnalysisStatus | undefined =>
      localSaveAnalysisStatus(
        save,
        { sources, failedSources, analyzingEntryIds },
        history?.readyIds,
      ),
    [sources, history?.readyIds, analyzingEntryIds, failedSources],
  );
  const shown = controller ?? ownership;
  const campaign = useTimelineCampaign(
    shown?.timeline.start,
    history?.enabled ? analysisStatus : undefined,
  );
  useTimelineKeyboard(controller);
  const pendingDates = navigation?.pending ?? 0;
  // A phone's rule row has room for the stepper, not for adding saves.
  const phone = usePlateLayout() === "phone";
  const status = pendingDates > 0 || !!history?.error;
  const stepping = (navigation?.saves.length ?? 0) > 1;
  const addSlot = !stepping && !phone;

  // The stepper takes the place of a pressed "+ Add saves", and the focus
  // that fell to the page with the button goes on to it.
  const addPressed = useRef(false);
  const stepperList = useCallback((list: HTMLButtonElement | null) => {
    if (!list || !addPressed.current) return;
    addPressed.current = false;
    if (document.activeElement === document.body) list.focus();
  }, []);

  return (
    <>
      <DateRule
        saveDate={saveDate}
        controller={shown}
        inert={controller === null}
        campaign={campaign}
        stepper={
          stepping ? (
            <CampaignStepper
              long={!phone && !status}
              buttonClass={phone ? touchInRow : touchOnLine}
              listRef={stepperList}
            />
          ) : addSlot ? (
            <AddSavesButton saves={addSaves} onPress={() => (addPressed.current = true)} />
          ) : null
        }
        controls={controller !== null && <PlaybackExtras controller={controller} />}
        status={
          status && (
            <>
              {pendingDates > 0 && (
                <span role="status" className="ml-2 truncate text-xs text-ink-2">
                  Reading {pendingDates} dates…
                </span>
              )}
              {history?.error && (
                <span
                  role="status"
                  className="ml-2 flex min-w-0 items-center gap-1 text-xs text-ink-2"
                >
                  <span className="truncate" title={history.error}>
                    {history.error}
                  </span>
                  <button type="button" className={atlasTextButton} onClick={history.retry}>
                    Retry loading
                  </button>
                </span>
              )}
            </>
          )
        }
      />
      {controller && <TimelineAnnouncer controller={controller} />}
    </>
  );
}

/** Saved-date playback has a speed; both playbacks export a video. */
function PlaybackExtras({ controller }: { controller: TimelineController }) {
  const history = useMapHistory();
  const speed = useHistory((state) => state.playbackSpeed);
  if (!history?.controller) return <TimelapseExport controller={controller} />;
  return (
    <>
      <select
        aria-label="Saved-date playback speed"
        value={speed}
        className={cx(
          "ml-1 h-6 border border-edge bg-paper-2 px-1 font-game-num text-xs text-ink",
          focusRing,
        )}
        onChange={(event) => useHistory.getState().setPlaybackSpeed(Number(event.target.value))}
      >
        {[0.25, 0.5, 1, 2, 4, 8].map((value) => (
          <option key={value} value={value}>
            {value}×
          </option>
        ))}
      </select>
      {history.frames > 0 && <SavedDateExport controller={controller} history={history} />}
    </>
  );
}

/**
 * Tells assistive tech what playback did on its own. The playhead's arrival
 * at the save date is visible on the track; this is the same moment, spoken.
 */
function TimelineAnnouncer({ controller }: { controller: TimelineController }) {
  const message =
    controller.playback === "ended" ? "Reached the save date. Play again to replay." : "";
  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only">
      {message}
    </div>
  );
}
