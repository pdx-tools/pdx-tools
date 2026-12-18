import { useCampaign } from "@/features/campaign/CampaignProvider";
import { SaveAnalysisGlyph } from "@/features/campaign/SaveAnalysisGlyph";
import { saveAnalysisPresentation } from "@/features/campaign/saveAnalysisPresentation";
import type { SaveAnalysisStatus } from "@/features/campaign/saveAnalysisPresentation";
import { useMapHistory } from "../history/context";
import { useEu5Input } from "../store";

/**
 * The key to the save marks on the rule, while a campaign with local saves
 * is analyzed. It sits in the save menu, by the campaign's actions.
 */
export function SaveAnalysisKey() {
  const navigation = useCampaign();
  const input = useEu5Input();
  const history = useMapHistory();
  const hasLocalSaves =
    input.kind !== "server" ||
    navigation?.saves.some((save) => save.source.kind === "local" && save.source.entryId);
  if (!history?.enabled || !hasLocalSaves) return null;
  return (
    <p
      className="flex flex-wrap gap-x-3 gap-y-1 px-3 py-1.5 text-xs text-ink-2"
      aria-label="Save analysis status"
    >
      {Object.entries(saveAnalysisPresentation).map(([status, { label }]) => (
        <span key={status} className="whitespace-nowrap">
          <svg
            aria-hidden
            viewBox="0 0 10 13"
            className="mr-1 inline-block h-3 w-2.5 overflow-visible"
          >
            <SaveAnalysisGlyph status={status as SaveAnalysisStatus} />
          </svg>
          {label}
        </span>
      ))}
    </p>
  );
}
