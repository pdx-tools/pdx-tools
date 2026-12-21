import { canOpen } from "@/features/campaign/campaignSaves";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import type { DateComponents } from "@/features/timeline/date";
import { useEu4SaveInput } from "../../store";

/** The local save on screen, or null for an uploaded one. */
export function useOpenLocalSave(): LocalSaveEntry | null {
  const input = useEu4SaveInput();
  const entryId = localSaveRegistry.useEntryId(input.kind === "server" ? null : input.file);
  return localSaveRegistry.useEntries().find((x) => x.id === entryId) ?? null;
}

/** A local save that can be sent. */
export type UploadableSave = Readonly<{
  /** Its registry entry. */
  id: string;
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
  const local = useOpenLocalSave();
  const nav = useCampaignNavigation();
  const entries = localSaveRegistry.useEntries();
  if (local === null) return [];
  const open = nav?.line[nav.openIndex];
  const past = nav?.lines?.past.length ? nav.lines.past : open ? [open] : [];
  const saves = past.flatMap((save): UploadableSave[] => {
    const { source, date } = save;
    const entry = entries.find((x) => x.id === source.entryId);
    if (source.kind !== "local" || entry === undefined) return [];
    if (save !== open && !(source.kept && canOpen(save))) return [];
    // Without a hash, the upload is only of the same date.
    const uploadId = entry.hash === null ? null : (source.upload?.saveId ?? null);
    return [{ id: entry.id, file: entry.file, date, uploadId }];
  });
  const { id, file } = local;
  return saves.length > 0 ? saves : [{ id, file, date: open?.date ?? null, uploadId: null }];
}
