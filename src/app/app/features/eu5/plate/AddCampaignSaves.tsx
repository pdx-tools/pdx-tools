import { IMPORT_LIMIT } from "@/features/campaign/analysis/analyzeCampaign";
import { useIsCampaignAnalysisEnabled } from "@/features/eu5/history/useIsCampaignAnalysisEnabled";
import { reportLeftOut } from "@/features/campaign/reportLeftOut";
import { saveProblemText } from "@/features/campaign/saveText";
import { useAddCampaignSaves } from "@/features/campaign/useAddCampaignSaves";
import type { CampaignSaveFiles } from "@/features/campaign/useAddCampaignSaves";
import { atlasTextButton } from "@/components/atlas/buttons";
import { MenuAction, MenuGroup } from "@/components/atlas/SaveMenu";
import { holdsRef, localSaveRegistry } from "@/features/campaign/localSaves";
import { useEu5Input, useEu5PlaythroughId } from "../store";
import { isAnalysisPaused } from "@/features/campaign/analysis/analysisState";
import { useHistory } from "../history/store";
import { ImportProgress } from "../history/ImportProgress";
import { analyzeCampaign } from "../history/analyzeCampaign";
import { pendingCampaignAnalysis } from "../history/CampaignAnalysis";

const EU5_SAVES: CampaignSaveFiles = {
  game: "eu5",
  pattern: /\.eu5$/i,
  accept: ".eu5",
  picker: { description: "EU5 saves", accept: { "application/pdx": [".eu5"] } },
};

const reportIssue = (issue: string) => useHistory.setState({ issues: [issue] });

/**
 * The plate's one add-saves state. The save menu and the stepper slot share
 * it, so each sees an add the other started, and its hidden inputs stay
 * mounted while the menu closes and the slot changes.
 */
export function useAddEu5Saves() {
  const playthroughId = useEu5PlaythroughId();
  return useAddCampaignSaves(EU5_SAVES, {
    onError: reportIssue,
    onAdded: (entries) => void reportLeftOut(entries, playthroughId),
  });
}

export type AddEu5Saves = ReturnType<typeof useAddEu5Saves>;

/** The inputs that stand in for the pickers where a browser has none. */
export function AddSavesInputs({ saves }: { saves: AddEu5Saves }) {
  return (
    <>
      <input
        {...saves.fileInput}
        tabIndex={-1}
        aria-label="Add campaign saves"
        className="sr-only"
      />
      <input
        {...saves.folderInput}
        tabIndex={-1}
        aria-label="Add campaign save folder"
        className="sr-only"
      />
    </>
  );
}

/** The stepper slot of a lone save: a campaign starts by adding saves to it. */
export function AddSavesButton({ saves, onPress }: { saves: AddEu5Saves; onPress: () => void }) {
  return (
    <button
      type="button"
      className={atlasTextButton}
      disabled={saves.busy}
      onClick={() => {
        onPress();
        void saves.chooseFiles();
      }}
    >
      + Add saves
    </button>
  );
}

/**
 * The save menu's campaign section: add saves or a folder of them, and, for
 * the developers who can analyze a campaign, start, resume or retry it.
 */
export function AddCampaignSaves({ saves }: { saves: AddEu5Saves }) {
  const { busy, chooseFiles, chooseFolder } = saves;
  const analysisAccess = useIsCampaignAnalysisEnabled();
  const playthroughId = useEu5PlaythroughId();
  const currentInput = useEu5Input();
  const localSaves = localSaveRegistry.useEntries();
  const progress = useHistory((state) => state.progress);
  const cancel = useHistory((state) => state.cancel);
  const paused = useHistory((state) => isAnalysisPaused(state, playthroughId));
  const issues = useHistory((state) => state.issues);
  const enabled = useHistory(
    (state) => !!playthroughId && state.analysisEnabledCampaigns.includes(playthroughId),
  );
  const entries = localSaves.filter(
    (entry) =>
      entry.game === "eu5" &&
      (entry.identity === null ||
        entry.identity.playthroughId === playthroughId ||
        (currentInput.kind !== "server" && holdsRef(entry, currentInput))),
  );
  const undatedFailures = localSaves.filter(
    (entry) => entry.game === "eu5" && entry.identity === null && entry.problem !== null,
  );
  return (
    <MenuGroup label="Campaign">
      <MenuAction disabled={busy} onClick={chooseFiles}>
        Add saves…
      </MenuAction>
      <MenuAction disabled={busy} onClick={chooseFolder}>
        Add a folder…
      </MenuAction>
      {analysisAccess && (!enabled || paused || issues.length > 0) && (
        <MenuAction
          disabled={busy || !!progress || !entries.length || !playthroughId}
          onClick={() => {
            if (!playthroughId) return;
            useHistory.getState().enableAnalysis(playthroughId);
            if (!enabled) return;
            // A retry ignores earlier attempts, but analyzed saves stay.
            const pending = pendingCampaignAnalysis(entries, playthroughId).slice(0, IMPORT_LIMIT);
            if (pending.length)
              void analyzeCampaign(pending, playthroughId).catch((error) =>
                useHistory.setState({ issues: [String(error)] }),
              );
          }}
        >
          {progress
            ? "Analyzing saves…"
            : !enabled
              ? "Analyze campaign"
              : paused
                ? "Resume import"
                : "Retry import"}
        </MenuAction>
      )}
      {progress && (
        <div className="px-3 py-2">
          <ImportProgress progress={progress} onCancel={() => cancel?.()} />
        </div>
      )}
      {undatedFailures.length > 0 && (
        <details className="px-3 py-1 text-xs text-ink-2">
          <summary className="cursor-pointer">
            {undatedFailures.length} failed {undatedFailures.length === 1 ? "save" : "saves"}{" "}
            without readable dates
          </summary>
          <ul className="mt-2 space-y-2 break-words">
            {undatedFailures.map((entry) => (
              <li key={entry.id}>
                {entry.name}: {saveProblemText(entry.problem!)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {issues.length > 0 && (
        <details className="px-3 py-1 text-xs text-ink-2">
          <summary className="cursor-pointer">{issues.length} import notices</summary>
          <ul className="mt-2 max-h-32 space-y-2 overflow-y-auto break-words">
            {issues.map((issue, i) => (
              <li key={i}>{issue}</li>
            ))}
          </ul>
        </details>
      )}
    </MenuGroup>
  );
}
