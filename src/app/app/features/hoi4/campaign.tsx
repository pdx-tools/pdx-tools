import { useMemo } from "react";
import type { ReactNode } from "react";
import { CampaignProvider } from "@/features/campaign/CampaignProvider";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import { reportLeftOut } from "@/features/campaign/reportLeftOut";
import { localSaveName } from "@/features/campaign/types";
import type { LocalSaveRef, OpenSave } from "@/features/campaign/types";
import { useAddCampaignSaves } from "@/features/campaign/useAddCampaignSaves";
import type { CampaignSaveFiles } from "@/features/campaign/useAddCampaignSaves";
import type { CampaignAdapter } from "@/features/campaign/useCampaignNav";
import { toast } from "@/lib/toast";
import { isMultiplayer } from "./pages/pages";
import { carriedView, useHoi4, useHoi4Store } from "./store/hoi4Store";

const HOI4_SAVES: CampaignSaveFiles = {
  game: "hoi4",
  pattern: /\.hoi4$/i,
  accept: ".hoi4",
  picker: { description: "HOI4 saves", accept: { "application/pdx": [".hoi4"] } },
};

/** One state for the save menu and the link at the date, so that each sees an add of the other */
export function useAddHoi4Saves() {
  const playthroughId = useHoi4((state) => state.playthroughId);
  return useAddCampaignSaves(HOI4_SAVES, {
    onError: (error) => toast.error("Unable to add saves", { description: error }),
    onAdded: (entries) => void reportLeftOut(entries, playthroughId),
  });
}

export function Hoi4CampaignProvider({
  step,
  children,
}: {
  step: (save: LocalSaveRef) => Promise<void>;
  children: ReactNode;
}) {
  const store = useHoi4Store();
  const input = useHoi4((state) => state.input);
  const saveInput = useHoi4((state) => state.saveInput);
  const playthroughId = useHoi4((state) => state.playthroughId);
  const summary = useHoi4((state) => state.summary);
  const open = useMemo((): OpenSave | null => {
    if (playthroughId === null) return null;
    return {
      game: "hoi4",
      playthroughId,
      multiplayer: isMultiplayer(summary),
      date: summary.date,
      name: localSaveName(input),
      source: localSaveRegistry.sourceFor("hoi4", input, saveInput.file),
    };
  }, [playthroughId, summary, input, saveInput]);
  const adapter = useMemo(
    (): CampaignAdapter => ({
      completion: "before-navigation",
      captureCarry: () => ({ game: "hoi4", payload: carriedView(store) }),
      prepare: async (target) => {
        if (target.kind === "local") await step(target.ref);
      },
    }),
    [store, step],
  );
  return (
    <CampaignProvider open={open} adapter={adapter}>
      {children}
    </CampaignProvider>
  );
}
