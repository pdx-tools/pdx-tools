import { canOpen } from "@/features/campaign/campaignSaves";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import type { CampaignNav } from "@/features/campaign/useCampaignNav";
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

/** The saves that the Upload sheet offers for the save on screen, that one last. */
export function useUploadableSaves(): readonly UploadableSave[] {
  const local = useOpenLocalSave();
  const nav = useCampaignNavigation();
  const entries = localSaveRegistry.useEntries();
  return local === null ? [] : uploadableSaves(local, nav, entries);
}

/**
 * The kept saves that the open save was played on from, by date, then the
 * open save. Only that one while the lines of the campaign are unknown.
 */
export function uploadableSaves(
  { id, file }: LocalSaveEntry,
  nav: Pick<CampaignNav, "line" | "lines" | "openIndex"> | null,
  entries: readonly LocalSaveEntry[],
): readonly UploadableSave[] {
  const open = nav?.line[nav.openIndex];
  const past = nav?.lines?.past.length ? nav.lines.past : open ? [open] : [];
  const saves = past.flatMap((save): UploadableSave[] => {
    const { source, date } = save;
    const entry = entries.find((x) => x.id === source.entryId);
    if (source.kind !== "local" || entry === undefined) return [];
    if (save !== open && !(source.kept && canOpen(save))) return [];
    return [{ id: entry.id, file: entry.file, date, uploadId: source.upload?.saveId ?? null }];
  });
  return saves.length > 0 ? saves : [{ id, file, date: open?.date ?? null, uploadId: null }];
}

/**
 * The open save and as many of those before it as the player chose, and those
 * of them to send, oldest first: what the server does not have.
 */
export function chooseUploads(
  saves: readonly UploadableSave[],
  earlier: number,
  /** The saves that the last run sent, which the list of uploads can lack. */
  sent: readonly string[],
) {
  const chosen = saves.slice(Math.max(0, saves.length - 1 - earlier));
  return { chosen, unsent: chosen.filter((x) => x.uploadId === null && !sent.includes(x.id)) };
}
