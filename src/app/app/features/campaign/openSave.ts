import { formatLongDate } from "@/features/timeline/date";
import { toast } from "@/lib/toast";
import { openFailureText } from "./saveText";
import type { CampaignNav } from "./useCampaignNav";
import type { CampaignSave, OpenFailure, OpenResult } from "./types";

/** Show load failures consistently across campaign controls. */
export async function openCampaignSave(
  nav: Pick<CampaignNav, "open">,
  save: CampaignSave,
): Promise<OpenResult> {
  const result = await nav.open(save);
  if (result.kind === "failed" && result.failure.kind === "load") {
    toast.error("Could not open the save", { description: openFailureText(result.failure) });
  }
  return result;
}

/** Say why a save did not open, where nothing else shows it. */
export function toastOpenFailure(save: CampaignSave, failure: OpenFailure) {
  // The page shows a load failure by itself.
  if (failure.kind === "load") return;
  toast.error(`Could not open the save of ${formatLongDate(save.date)}`, {
    description: openFailureText(failure),
  });
}
