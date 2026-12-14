import type { SaveExistsResponse } from "@/server-lib/models";

/** An upload of a save that is already uploaded, as the save `saveId` */
export class SaveExistsError extends Error {
  override name = "SaveExistsError" satisfies SaveExistsResponse["name"];

  constructor(readonly saveId: string) {
    super("This save is already uploaded");
  }
}
