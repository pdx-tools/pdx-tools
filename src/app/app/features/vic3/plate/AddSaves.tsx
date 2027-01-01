import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { AddSavesActions, AddSavesButton, AddSavesInputs } from "@/features/campaign/AddSaves";
import { useCampaign } from "@/features/campaign/CampaignProvider";
import { reportLeftOut } from "@/features/campaign/reportLeftOut";
import { useAddCampaignSaves } from "@/features/campaign/useAddCampaignSaves";
import type { CampaignSaveFiles } from "@/features/campaign/useAddCampaignSaves";
import { MenuGroup } from "@/components/atlas/SaveMenu";
import { check } from "@/lib/isPresent";
import { toast } from "@/lib/toast";
import { useVic3 } from "../store/vic3Store";

const VIC3_SAVES: CampaignSaveFiles = {
  game: "vic3",
  pattern: /\.v3$/i,
  accept: ".v3",
  picker: { description: "Victoria 3 saves", accept: { "application/pdx": [".v3"] } },
};

const AddSavesContext = createContext<ReturnType<typeof useAddCampaignSaves> | null>(null);
export const useAddSaves = () => check(useContext(AddSavesContext), "Missing AddSavesProvider");

/** One picker for each place that offers it. Its inputs stay while a menu closes. */
export function AddSavesProvider({ children }: { children: ReactNode }) {
  const playthroughId = useVic3((state) => state.playthroughId);
  const saves = useAddCampaignSaves(VIC3_SAVES, {
    onError: (error) => toast.error("Could not add saves", { description: error }),
    onAdded: (entries) => void reportLeftOut(entries, playthroughId),
  });
  return (
    <AddSavesContext value={saves}>
      <AddSavesInputs saves={saves} />
      {children}
    </AddSavesContext>
  );
}

/** Whether the campaign is this save alone, so that the page asks for more */
export const useIsAlone = () => (useCampaign()?.saves.length ?? 0) < 2;

export function AddSavesLink() {
  return <AddSavesButton saves={useAddSaves()} onPress={() => {}} />;
}

export function AddSavesMenu() {
  return (
    <MenuGroup label="Campaign">
      <AddSavesActions saves={useAddSaves()} />
    </MenuGroup>
  );
}
