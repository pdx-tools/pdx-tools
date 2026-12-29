import { localSaveRegistry } from "@/features/campaign/localSaves";
import { useMemo } from "react";
import { CampaignProvider } from "@/features/campaign/CampaignProvider";
import type { CampaignAdapter } from "@/features/campaign/useCampaignNav";
import type { CampaignStepTarget, OpenSave } from "@/features/campaign/types";
import { captureEu5Carry } from "./campaignCarry";
import { cancelPreview } from "./history/previewSession";
import {
  useEu5Context,
  useEu5Input,
  useEu5SaveInput,
  useEu5Multiplayer,
  useEu5PlaythroughId,
  useEu5SaveDate,
  useSaveFilename,
} from "./store";
import type { Eu5SaveInput } from "./store/types";

function stepInput(target: CampaignStepTarget): Eu5SaveInput {
  if (target.kind === "upload") {
    return {
      kind: "server",
      saveId: target.saveId,
      name: target.name,
      uploaderId: target.uploaderId,
    };
  }

  return target.ref;
}

/** Saves on the same route can reuse the current map. */
function onSameRoute(input: Eu5SaveInput, target: CampaignStepTarget): boolean {
  return (input.kind === "server") === (target.kind === "upload");
}

function useEu5OpenSave(input: Eu5SaveInput): OpenSave | null {
  const playthroughId = useEu5PlaythroughId();
  const multiplayer = useEu5Multiplayer();
  const date = useEu5SaveDate();
  const name = useSaveFilename();
  const parsed = useEu5SaveInput();

  return useMemo((): OpenSave | null => {
    if (playthroughId === null) return null;
    return {
      game: "eu5",
      playthroughId,
      multiplayer,
      date,
      name,
      source:
        input.kind === "server"
          ? { kind: "upload", saveId: input.saveId, uploaderId: input.uploaderId }
          : localSaveRegistry.sourceFor("eu5", input, parsed.kind === "file" ? parsed.file : null),
    };
  }, [playthroughId, multiplayer, date, name, input, parsed]);
}

export function Eu5CampaignProvider({
  step,
  children,
}: {
  step: (save: Eu5SaveInput) => Promise<void>;
  children: React.ReactNode;
}) {
  const store = useEu5Context();
  const input = useEu5Input();
  const open = useEu5OpenSave(input);
  const adapter = useMemo(
    (): CampaignAdapter => ({
      completion: "before-navigation",
      captureCarry: async () => {
        // An explicit open ends the preview. The preview did not change the
        // loaded save, so its selection is the one to carry.
        cancelPreview();
        return { game: "eu5", payload: await captureEu5Carry(store) };
      },
      // Reuse the map when the target stays on the current route.
      prepare: async (target) => {
        if (onSameRoute(input, target)) await step(stepInput(target));
      },
    }),
    [store, input, step],
  );

  return (
    <CampaignProvider open={open} adapter={adapter}>
      {children}
    </CampaignProvider>
  );
}
