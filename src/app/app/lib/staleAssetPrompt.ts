import { isSaveLoaded } from "@/features/engine/engineStore";
import { setStaleAssetHandler } from "@/lib/captureException";
import { emitEvent } from "@/lib/events";
import { toast } from "@/lib/toast";

/** Offer a reload once the server confirms that a deploy removed this build's assets. */
export function registerStaleAssetPrompt() {
  let prompted = false;
  setStaleAssetHandler(() => {
    if (prompted) {
      return;
    }
    prompted = true;
    emitEvent({ kind: "Stale asset error" });
    toast.info("PDX Tools was updated", {
      // The engine store holds only local files, which a reload discards.
      description: isSaveLoaded() ? "Reload and drop your save again." : undefined,
      duration: Infinity,
      closeButton: true,
      action: { label: "Reload", onClick: () => window.location.reload() },
    });
  });
}
