import { useEffect, useEffectEvent } from "react";
import { useSaveOpener } from "@/features/engine/hooks/useFilePublisher";
import { captureException } from "@/lib/captureException";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { toast } from "@/lib/toast";
import { holdImport, isImportId, stagedSaves, sweepImports } from "./staging";

/**
 * Open the saves the import page staged, named by `#import=<id>`, and remove
 * imports that no page holds any more.
 */
export function useStagedImport() {
  const openSave = useSaveOpener();
  const openStaged = useEffectEvent(async (id: string) => {
    const saves = await stagedSaves(id);
    if (saves === null || saves.length === 0) {
      toast.error("These saves are no longer here", {
        description: "Send them from your program again.",
        duration: 5000,
      });
      return;
    }
    // Files rather than handles, so the viewer does not offer to watch a copy
    // that never changes. The program sent the save to open first.
    const files = await Promise.all(saves.map((save) => save.getFile()));
    openSave(
      files.map((file) => ({ kind: "file", file })),
      "first",
    );
  });

  useEffect(() => {
    const id = /^#import=(.+)$/.exec(window.location.hash)?.[1];
    if (id !== undefined && isImportId(id)) {
      // A reload opens nothing: the registry of local saves does not outlive the page.
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, "", pathname + search);
      // Hold it before reading, so no sweep removes it meanwhile.
      // The import page releases the lock as it unloads.
      holdImport(id, AbortSignal.timeout(10_000))
        .then(() => openStaged(id))
        .catch((error: unknown) => {
          captureException(error);
          toast.error("Unable to open the saves", {
            description: getErrorMessage(error),
            duration: 5000,
          });
        });
    }
    sweepImports().catch(captureException);
  }, []);
}
