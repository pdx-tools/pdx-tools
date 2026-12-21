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
  const saves: { save: CampaignSave; written: number }[] = [];

  // Who uploaded a local save, or null where its upload shows in its place.
  const uploadedBy = new Map<LocalSaveEntry, string | null>();
  const latestFirst = locals
    .filter((x) => x.membership === "same")
    .sort((a, b) => b.entry.file.lastModified - a.entry.file.lastModified);
  for (const upload of uploads) {
    const date = parseDate(upload.date);
    if (upload.game !== game || date === null) continue;
    const isOpen = open.source.kind === "upload" && open.source.saveId === upload.id;
    const ofDate = latestFirst.filter(
      (x) => !uploadedBy.has(x.entry) && dayNumber(x.date) === dayNumber(date),
    );
    const local =
      ofDate.find((x) => x.entry.hash === upload.hash) ?? ofDate.find((x) => x.entry.hash === null);
    if (local) {
      const showsLocal = local.entry === openEntry || (!isOpen && canOpen(local.entry));
      uploadedBy.set(local.entry, showsLocal ? upload.user_name : null);
      if (showsLocal) continue;
    }
    saves.push({
      save: {
        key: `upload:${upload.id}`,
        date,
        name: upload.filename,
        isOpen,
        source: {
          kind: "upload",
          saveId: upload.id,
          uploaderId: upload.user_id,
          userName: upload.user_name,
        },
        membership: "same",
        problem: null,
      },
      written: Date.parse(upload.upload_time),
    });
  }

  for (const { entry, date, membership } of locals) {
    if (uploadedBy.get(entry) === null) continue;
    if (membership !== "same" && !batches.has(entry.batch)) continue;
    saves.push({
      save: {
        key: `local:${entry.id}`,
        date,
        name: entry.file.name,
        isOpen: entry === openEntry,
        source: {
          kind: "local",
          entryId: entry.id,
          uploadedBy: uploadedBy.get(entry) ?? null,
          kept: entry.kept,
        },
        membership,
        problem: entry.problem,
      },
      written: entry.file.lastModified,
    });
  }

  // Include the open save even when the server omits it from the returned uploads.
  if (!saves.some((x) => x.save.isOpen)) {
    saves.push({
      save: {
        key: "open",
        date: open.date,
        name: open.name,
        isOpen: true,
        source:
          open.source.kind === "upload"
            ? {
                kind: "upload",
                saveId: open.source.saveId,
                uploaderId: open.source.uploaderId,
                userName: "",
              }
            : { kind: "local", entryId: null, uploadedBy: null, kept: null },
        membership: "same",
        problem: null,
      },
      written: Infinity,
    });
  }

  return saves
    .sort((a, b) => dayNumber(a.save.date) - dayNumber(b.save.date) || a.written - b.written)
    .map((x) => x.save);
}
