import type { QueryClient } from "@tanstack/react-query";
import { create } from "zustand";
import { captureException } from "@/lib/captureException";
import { keepForever } from "@/features/campaign/keptSaves";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import { SaveExistsError } from "@/lib/saveExistsError";
import { invalidateSaves, uploadEu4Save } from "@/services/appApi";

export type UploadItem = Readonly<{
  /** The registry entry of the save. */
  id: string;
  file: File;
  aar?: string;
}>;

/** The saves that one press of Upload sends. */
export type UploadRun = Readonly<{
  /** The registry entry of the save that was open at the press. It can be uploaded already. */
  openId: string;
  /** The saves in the order they are sent. */
  items: readonly UploadItem[];
  /** How many of the items, from the first, the server has. */
  uploaded: number;
  /** How much of the item after those is sent, from 0 to 100. */
  percent: number;
  /** A stopping run ends after the save that it sends now. */
  status: "sending" | "stopping" | "ended";
  /** The last of the uploaded items, which can be from an earlier upload. */
  latest: Readonly<{ saveId: string; existed: boolean }> | null;
  /** Why the item after the uploaded ones failed, which ended the run. */
  error: unknown;
}>;

/** The upload run of this tab, or the last one. It outlives the sheet and the open save. */
export const useUploads = create<{ run: UploadRun | null }>()(() => ({ run: null }));

export function isUploading(run: UploadRun | null): boolean {
  return run !== null && run.status !== "ended";
}

function update(patch: Partial<UploadRun>) {
  useUploads.setState(({ run }) => ({ run: run && { ...run, ...patch } }));
}

/** The browser asks before it closes the page. */
const confirmLeave = (event: BeforeUnloadEvent) => event.preventDefault();

/**
 * Send the saves one at a time, unless a run is going. The first failure ends
 * the run. A save that the server already has counts as uploaded.
 */
export async function startUploads(
  openId: string,
  items: readonly UploadItem[],
  queryClient: QueryClient,
) {
  if (isUploading(useUploads.getState().run)) return;
  let uploaded = 0;
  useUploads.setState({
    run: { openId, items, uploaded, percent: 0, status: "sending", latest: null, error: null },
  });
  window.addEventListener("beforeunload", confirmLeave);

  // What the player sends stays in this browser, also when the watch kept it.
  const campaign = localSaveRegistry.get(openId)?.identity?.playthroughId;
  const copies = items.flatMap(({ id }) => localSaveRegistry.get(id)?.kept || []);
  // Another tab can have forgotten the campaign.
  if (campaign) await keepForever(campaign, copies).catch(() => {});

  for (const { file, aar } of items) {
    let latest: UploadRun["latest"];
    try {
      const onProgress = (percent: number) => update({ percent });
      const { save_id } = await uploadEu4Save({ file, aar, onProgress });
      latest = { saveId: save_id, existed: false };
    } catch (error) {
      if (!(error instanceof SaveExistsError)) {
        captureException(error);
        update({ error });
        break;
      }
      latest = { saveId: error.saveId, existed: true };
    }
    uploaded += 1;
    update({ uploaded, percent: 0, latest });
    if (useUploads.getState().run?.status === "stopping") break;
  }

  window.removeEventListener("beforeunload", confirmLeave);
  update({ status: "ended" });
  if (uploaded > 0) invalidateSaves(queryClient)();
}

/** Forget how the last run ended. */
export const clearUploads = () => useUploads.setState({ run: null });

export function stopUploads() {
  if (isUploading(useUploads.getState().run)) update({ status: "stopping" });
}
