import type { DateComponents } from "@/lib/gameDate";
import type { FeedGame } from "@/server-lib/fn/feed";

/** The games whose saves form a campaign. Only those of a `FeedGame` can also be uploads. */
export type CampaignGame = FeedGame | "vic3" | "hoi4";

/** Retain a file reference so navigation can check whether it is still available. */
export type LocalSaveRef =
  | Readonly<{ kind: "file"; file: File }>
  | Readonly<{ kind: "handle"; file: FileSystemFileHandle; name: string }>;

export function localSaveName(ref: LocalSaveRef): string {
  return ref.kind === "handle" ? ref.name : ref.file.name;
}

/** The size and modification time of a file, to detect a change since a read. */
export type FileVersion = Readonly<{ size: number; lastModified: number }>;

/** Copy only the version fields, such as from a `File`. */
export function fileVersion(file: FileVersion): FileVersion {
  return { size: file.size, lastModified: file.lastModified };
}

export function sameFileVersion(a: FileVersion, b: FileVersion): boolean {
  return a.size === b.size && a.lastModified === b.lastModified;
}

export type CampaignStepTarget =
  | { kind: "upload"; saveId: string; name: string; uploaderId: string | null }
  | { kind: "local"; ref: LocalSaveRef };

/** Exact campaign identity. Use `toPlaythroughId` to reject empty values. */
export type PlaythroughId = string & { readonly __brand: "PlaythroughId" };

export function toPlaythroughId(raw: string): PlaythroughId | null {
  return raw === "" ? null : (raw as PlaythroughId);
}

/** Campaign identity and date, with an unknown campaign left null. */
export type SaveIdentity = Readonly<{
  playthroughId: PlaythroughId | null;
  date: DateComponents;
}>;

/** Keep unknown membership distinct from a confirmed campaign mismatch. */
export type Membership = "same" | "different" | "unknown";

export function campaignMembership(
  save: Pick<SaveIdentity, "playthroughId">,
  open: Pick<SaveIdentity, "playthroughId">,
): Membership {
  if (save.playthroughId !== null && open.playthroughId !== null) {
    return save.playthroughId === open.playthroughId ? "same" : "different";
  }
  return "unknown";
}

export type OpenSave = SaveIdentity & {
  game: CampaignGame;
  /** Use the same multiplayer rule as the server campaign key. */
  multiplayer: boolean;
  /** The file name of the save. */
  name: string;
  source:
    | { kind: "upload"; saveId: string; uploaderId: string | null }
    | {
        kind: "local";
        entryId: string | null;
        ref: LocalSaveRef;
        /** The version of the file snapshot used by the full parse. */
        fileVersion: FileVersion | null;
      };
};

type CampaignSaveSource = Readonly<
  | {
      kind: "local";
      /** Null for an open file that is not in the registry. */
      entryId: string | null;
      /** An uploader associated with this timeline date. */
      uploadedBy: string | null;
    }
  | { kind: "upload"; saveId: string; uploaderId: string | null; userName: string }
>;

export type LocalSaveProblem = Readonly<
  | { kind: "missing" }
  | { kind: "unreadable" }
  /** The file now represents another date. */
  | { kind: "moved"; from: DateComponents }
>;

export type OpenFailure =
  /** A local file that no longer holds the save of its mark. */
  | { kind: "local"; problem: LocalSaveProblem }
  /** The game could not load the save. */
  | { kind: "load"; error: unknown }
  /** The save could not be opened, such as when navigation fails. */
  | { kind: "unavailable" };

export type OpenResult =
  /** The page input and route changed. The game can still be loading. */
  | { kind: "navigated" }
  /** The save is open already, or another save is opening. */
  | { kind: "busy" }
  /** The operation ended because the session or page changed. */
  | { kind: "cancelled" }
  | { kind: "failed"; failure: OpenFailure };

/** A timeline point and its navigation source. */
export type CampaignSave = Readonly<{
  key: string;
  date: DateComponents;
  name: string;
  isOpen: boolean;
  source: CampaignSaveSource;
  /** Files from other campaigns remain visible with a warning. */
  membership: Membership;
  problem: LocalSaveProblem | null;
}>;
