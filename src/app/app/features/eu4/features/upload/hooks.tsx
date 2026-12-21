import { canOpen } from "@/features/campaign/campaignSaves";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { DateComponents } from "@/features/timeline/date";
import { useEu4SaveInput } from "../../store";

/**
 * The file of the save on screen, which is the browser's own copy once there
 * is one, or null for an uploaded save.
 */
export function useOpenLocalSave(): File | null {
  const input = useEu4SaveInput();
  const entries = localSaveRegistry.useEntries();
  if (input.kind === "server") return null;
  const { entryId } = localSaveRegistry.sourceFor(input.file);
  return entries.find((x) => x.id === entryId)?.file ?? input.file;
}

/** A local save that can be sent. */
export type UploadableSave = Readonly<{
  file: File;
  date: DateComponents | null;
  /** The upload that has its content, if there is one. */
  uploadId: string | null;
}>;

/**
 * The kept saves that the open save was played on from, by date, then the
 * open save. Only that one while the lines of the campaign are unknown, and
 * none for an uploaded save.
 */
export function useUploadableSaves(): readonly UploadableSave[] {
  const file = useOpenLocalSave();
  const nav = useCampaignNavigation();
  const entries = localSaveRegistry.useEntries();
  if (file === null) return [];
  const open = nav?.line[nav.openIndex];
  const past = nav?.lines?.past.length ? nav.lines.past : open ? [open] : [];
  const saves = past.flatMap((save): UploadableSave[] => {
    const { source, date } = save;
    const entry = entries.find((x) => x.id === source.entryId);
    if (source.kind !== "local" || entry === undefined) return [];
    if (save !== open && !(source.kept && canOpen(save))) return [];
    // Without a hash, the upload is only of the same date.
    const uploadId = entry.hash === null ? null : (source.upload?.saveId ?? null);
    return [{ file: entry.file, date, uploadId }];
  });
  return saves.length > 0 ? saves : [{ file, date: open?.date ?? null, uploadId: null }];
}
