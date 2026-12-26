import { useCampaign } from "@/features/campaign/CampaignProvider";
import { SaveAnalysisGlyph } from "@/features/campaign/SaveAnalysisGlyph";
import { saveAnalysisPresentation } from "@/features/campaign/saveAnalysisPresentation";
import type { SaveAnalysisStatus } from "@/features/campaign/saveAnalysisPresentation";
import { useMapHistory } from "../history/context";
import { useSaveAnalysisStatus } from "../history/useSaveAnalysisStatus";

const STATUSES = Object.keys(saveAnalysisPresentation) as SaveAnalysisStatus[];

/**
 * The key to the save marks on the rule, until the campaign's local saves are
 * analyzed. It sits in the save menu, by the campaign's actions.
 */
export function SaveAnalysisKey() {
  const saves = useCampaign()?.saves ?? [];
  const history = useMapHistory();
  const statusOf = useSaveAnalysisStatus();
  if (!history?.enabled) return null;
  const present = new Set(saves.map(statusOf));
  const shown = STATUSES.filter((status) => present.has(status));
  if (shown.every((status) => status === "ready")) return null;
  return (
    <p
      className="flex flex-wrap gap-x-3 gap-y-1 px-3 py-1.5 text-xs text-ink-2"
      aria-label="Save analysis status"
    >
      {shown.map((status) => (
        <span key={status} className="whitespace-nowrap">
          <svg
            aria-hidden
            viewBox="0 0 10 13"
            className="mr-1 inline-block h-3 w-2.5 overflow-visible"
          >
            <SaveAnalysisGlyph status={status} />
          </svg>
          {saveAnalysisPresentation[status].label}
        </span>
      ))}
    </p>
  );
}
