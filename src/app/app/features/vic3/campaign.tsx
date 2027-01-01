import { useCallback } from "react";
import type { ReactNode } from "react";
import { LocalCampaignProvider } from "@/features/campaign/LocalCampaignProvider";
import type { LocalSaveRef } from "@/features/campaign/types";
import { captureVic3Carry } from "./campaignCarry";
import { useSave, useVic3, useVic3Context } from "./store/vic3Store";

export function Vic3CampaignProvider({
  step,
  children,
}: {
  step: (save: LocalSaveRef) => Promise<void>;
  children: ReactNode;
}) {
  const store = useVic3Context();
  const { date, multiplayer } = useSave();
  const captureCarry = useCallback(
    () => ({ game: "vic3" as const, payload: captureVic3Carry(store) }),
    [store],
  );
  return (
    <LocalCampaignProvider
      game="vic3"
      playthroughId={useVic3((state) => state.playthroughId)}
      multiplayer={multiplayer}
      date={date}
      input={useVic3((state) => state.input)}
      file={useVic3((state) => state.saveInput.file)}
      captureCarry={captureCarry}
      step={step}
    >
      {children}
    </LocalCampaignProvider>
  );
}
