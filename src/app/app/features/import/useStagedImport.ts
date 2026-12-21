import { useEffect, useEffectEvent } from "react";
import { localSaveInput, localSaveRegistry } from "@/features/campaign/localSaves";
import { extensionType, useEngineActions } from "@/features/engine/engineStore";
import { useSaveOpener } from "@/features/engine/hooks/useFilePublisher";
import { captureException } from "@/lib/captureException";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { toast } from "@/lib/toast";
import { holdImport, isImportId, removeImport, stagedSaves, sweepImports } from "./staging";

/**
 * Open the saves the import page staged, named by `#import=<id>`, and remove
 * imports that no page holds any more.
 */
export function useStagedImport() {
  const openSave = useSaveOpener();
  const { fileInput } = useEngineActions();
  const openStaged = useEffectEvent(async (id: string) => {
    const saves = await stagedSaves(id);
    if (saves === null || saves.length === 0) {
      toast.error("These saves are no longer here", {
        description: "Send them from your program again.",
        duration: 5000,
      });
      return;
    }
    // The program sent the save to open first. The time of a file is when it was staged, so
    // each counts as written before the one sent ahead of it.
    const staged = await Promise.all(saves.map((save) => save.getFile()));
    const files = staged.map(
      (file, i) => new File([file], file.name, { lastModified: staged[0].lastModified - i }),
    );
    if (extensionType(files[0].name) !== "eu4") {
      openSave(
        files.map((file) => ({ kind: "file", file })),
        "first",
      );
      return;
    }

    // The viewer gets the browser's own copy, so the staged saves can go once all have one.
    const ids = localSaveRegistry.register("eu4", files).map((entry) => entry.id);
    const reads = ids.map((x) => localSaveRegistry.read(x));
    await reads[0];
    fileInput(localSaveInput("eu4", localSaveRegistry.get(ids[0])?.file ?? files[0]));
    await Promise.all(reads);
    if (ids.every((x) => localSaveRegistry.get(x)?.kept)) await removeImport(id);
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
