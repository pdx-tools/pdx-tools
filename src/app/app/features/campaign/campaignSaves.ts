import { dayNumber, parseDate } from "@/features/timeline/date";
import type { FeedSave } from "@/server-lib/fn/feed";
import type { LocalSaveEntry } from "./localSaves";
import { campaignMembership } from "./types";
import type { CampaignSave, LocalSaveProblem, OpenSave } from "./types";

export type CampaignUpload = Pick<
  FeedSave,
  "game" | "id" | "date" | "upload_time" | "filename" | "user_id" | "user_name"
> & {
  /** The hash of the save's uncompressed content. */
  hash: string;
};

/** Keep unavailable files visible, but exclude them from step navigation. */
export function canOpen(save: { problem: LocalSaveProblem | null }): boolean {
  return save.problem === null;
}

type CampaignSaveInputs = {
  open: OpenSave;
  /** The campaign's uploads, newest first, as the server sends them. */
  uploads: readonly CampaignUpload[];
  entries: readonly LocalSaveEntry[];

  openEntry: LocalSaveEntry | undefined;
};

/**
 * The saves of the open campaign, by date, and those of one date by when they were written.
 * A local save and its upload are one: the open one, else the local one while it can open.
 * Without both hashes, a local save and an upload of one date count as the same save.
 * Files selected with a campaign save show while their campaign is unknown.
 */
export function mergeCampaign({
  open,
  uploads,
  entries,
  openEntry,
}: CampaignSaveInputs): CampaignSave[] {
  const { game } = open;
  const locals = entries.flatMap((entry) => {
    if (entry === openEntry) return [{ entry, date: open.date, membership: "same" as const }];
    if (entry.game !== game || entry.identity === null) return [];
    const membership = campaignMembership(entry.identity, open);
    return [{ entry, date: entry.identity.date, membership }];
  });
  const batches = new Set(locals.flatMap((x) => (x.membership === "same" ? [x.entry.batch] : [])));
  const saves: CampaignSave[] = [];

  // The upload that a local save shows, or null where the upload shows in its place.
  const uploadOf = new Map<LocalSaveEntry, { saveId: string; userName: string } | null>();
  const byHash = new Map<string, LocalSaveEntry>();
  const unhashed = new Map<number, LocalSaveEntry[]>();
  for (const { entry, date } of locals
    .filter((x) => x.membership === "same")
    .sort((a, b) => a.entry.file.lastModified - b.entry.file.lastModified)) {
    const day = dayNumber(date);
    if (entry.hash !== null) byHash.set(entry.hash, entry);
    else unhashed.set(day, [...(unhashed.get(day) ?? []), entry]);
  }
  for (const upload of uploads) {
    const date = parseDate(upload.date);
    if (upload.game !== game || date === null) continue;
    const isOpen = open.source.kind === "upload" && open.source.saveId === upload.id;
    const content = byHash.get(upload.hash);
    const local = content ?? unhashed.get(dayNumber(date))?.pop();
    if (local) {
      const showsLocal = local === openEntry || (!isOpen && canOpen(local));
      uploadOf.set(local, showsLocal ? { saveId: upload.id, userName: upload.user_name } : null);
      if (showsLocal) continue;
    }
    saves.push({
      key: `upload:${upload.id}`,
      date,
      name: upload.filename,
      written: content?.file.lastModified ?? Date.parse(upload.upload_time),
      isOpen,
      source: {
        kind: "upload",
        saveId: upload.id,
        uploaderId: upload.user_id,
        userName: upload.user_name,
        entryId: content?.id ?? null,
      },
      membership: "same",
      problem: null,
    });
  }

  for (const { entry, date, membership } of locals) {
    const upload = uploadOf.get(entry);
    if (upload === null) continue;
    if (membership !== "same" && !batches.has(entry.batch)) continue;
    saves.push({
      key: `local:${entry.id}`,
      date,
      name: entry.file.name,
      written: entry.file.lastModified,
      isOpen: entry === openEntry,
      source: {
        kind: "local",
        entryId: entry.id,
        upload: (entry.hash !== null && upload) || null,
        sameDate: (entry.hash === null && upload) || null,
        kept: entry.kept,
      },
      membership,
      problem: entry.problem,
    });
  }

  // Include the open save even when the server omits it from the returned uploads.
  if (!saves.some((x) => x.isOpen)) {
    saves.push({
      key: "open",
      date: open.date,
      name: open.name,
      written: Infinity,
      isOpen: true,
      source:
        open.source.kind === "upload"
          ? {
              kind: "upload",
              saveId: open.source.saveId,
              uploaderId: open.source.uploaderId,
              userName: "",
              entryId: null,
            }
          : { kind: "local", entryId: null, upload: null, sameDate: null, kept: null },
      membership: "same",
      problem: null,
    });
  }

  return saves.sort((a, b) => dayNumber(a.date) - dayNumber(b.date) || a.written - b.written);
}
