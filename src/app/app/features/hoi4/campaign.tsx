import { useCallback } from "react";
import type { ReactNode } from "react";
import { LocalCampaignProvider } from "@/features/campaign/LocalCampaignProvider";
import { reportLeftOut } from "@/features/campaign/reportLeftOut";
import type { LocalSaveRef } from "@/features/campaign/types";
import { useAddCampaignSaves } from "@/features/campaign/useAddCampaignSaves";
import type { CampaignSaveFiles } from "@/features/campaign/useAddCampaignSaves";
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
  const summary = useHoi4((state) => state.summary);
  const captureCarry = useCallback(
    () => ({ game: "hoi4" as const, payload: carriedView(store) }),
    [store],
  );
  return (
    <LocalCampaignProvider
      game="hoi4"
      playthroughId={useHoi4((state) => state.playthroughId)}
      multiplayer={isMultiplayer(summary)}
      date={summary.date}
      input={useHoi4((state) => state.input)}
      file={useHoi4((state) => state.saveInput.file)}
      captureCarry={captureCarry}
      step={step}
    >
      {children}
    </LocalCampaignProvider>
  );
}
