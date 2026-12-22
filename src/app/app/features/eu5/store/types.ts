export type Eu5SaveInput =
  | { kind: "file"; file: File }
  | {
      kind: "server";
      saveId: string;
      name: string;
      /** The user who uploaded the save, for the campaign it is part of. */
      uploaderId: string | null;
    };

/**
 * Get the target save before releasing the current one. The worker reads
 * the `Blob` as it parses, so the complete save is not in memory.
 */
export type Eu5SaveData = { save: Eu5SaveInput; data: Blob };

export function eu5SaveFileUrl(saveId: string): string {
  return `/api/eu5/saves/${saveId}/file`;
}

/** A parsed save that the player opened from disk, so it can be uploaded. */
export type Eu5LocalSave = Extract<Eu5SaveInput, { kind: "file" }>;

/** Whether two inputs are the same save: the same upload or file. */
export function sameEu5Save(a: Eu5SaveInput, b: Eu5SaveInput): boolean {
  switch (a.kind) {
    case "server":
      return b.kind === "server" && a.saveId === b.saveId;
    case "file":
      return b.kind === "file" && a.file === b.file;
  }
}
