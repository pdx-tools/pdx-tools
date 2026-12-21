import { formatLongDate } from "@/features/timeline/date";
import { getErrorMessage } from "@/lib/getErrorMessage";
import type { CampaignSave, LocalSaveProblem, OpenFailure } from "./types";

/** Where a save comes from, as one short line. */
export function saveSourceText(save: CampaignSave): string {
  if (save.source.kind === "upload") {
    return save.source.userName ? `Upload by ${save.source.userName}` : "Upload";
  }
  const upload = save.source.upload ?? save.source.sameDate;
  return upload ? `Local file, also uploaded by ${upload.userName}` : "Local file";
}

export function saveProblemText(problem: LocalSaveProblem): string {
  switch (problem) {
    case "missing":
      return "This file is no longer available. Drop or pick it again to open it.";
    case "unreadable":
      return "This file could not be read as a save.";
  }
}

/** The warning on a save of another campaign. */
export const otherCampaignText =
  "This save is from another campaign. It can open, but the view starts fresh.";

export function openFailureText(failure: OpenFailure): string {
  switch (failure.kind) {
    case "local":
      return saveProblemText(failure.problem);
    case "load":
      return getErrorMessage(failure.error);
    case "unavailable":
      return "The save could not be opened. Try again later.";
  }
}

/** The accessible name of a save: its date, then where it comes from. */
export function saveLabel(save: CampaignSave): string {
  return `Save, ${formatLongDate(save.date)}, ${saveSourceText(save).toLowerCase()}`;
}
