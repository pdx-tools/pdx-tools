import type { DateComponents } from "@/features/timeline/date";
import type { FeedGame } from "@/server-lib/fn/feed";

export type CampaignGame = FeedGame;

export type CampaignStepTarget =
  | { kind: "upload"; saveId: string; name: string; uploaderId: string | null }
  | { kind: "local"; file: File };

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
        file: File;
      };
};

type CampaignSaveSource = Readonly<
  | {
      kind: "local";
      /** Null for an open file that is not in the registry. */
      entryId: string | null;
      /**
       * The upload of its content, or one of its date while the hash of the
       * local save is not known.
       */
      upload: Readonly<{ saveId: string; userName: string }> | null;
      /** As `LocalSaveEntry.kept`. */
      kept: boolean | null;
    }
  | {
      kind: "upload";
      saveId: string;
      uploaderId: string | null;
      userName: string;
      /** The local save that shows as this upload. */
      entryId: string | null;
    }
>;

export type LocalSaveProblem =
  /** The file is gone, or the game wrote over it. */
  | "missing"
  /** The file is not a save that the parser reads. */
  | "unreadable";

export type OpenFailure =
  /** A local file that can't be read. */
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
  /** When the game wrote a local save, or when an upload was made, in ms since the epoch. */
  written: number;
  isOpen: boolean;
  source: CampaignSaveSource;
  /** Files from other campaigns remain visible with a warning. */
  membership: Membership;
  problem: LocalSaveProblem | null;
}>;
