import { ExportActions, useMelt } from "@/components/atlas/ExportActions";
import { MenuRule, SaveMenu } from "@/components/atlas/SaveMenu";
import type { AddSaves } from "@/features/campaign/AddSaves";
import { useEngineActions } from "../../engine";
import { useMapHistory } from "../history/context";
import { useEu5Engine, useEu5PlaythroughName, useSaveFilename } from "../store";
import { AddCampaignSaves } from "./AddCampaignSaves";
import { SaveAnalysisKey } from "./SaveAnalysisKey";
import { SHORTCUT_GROUPS } from "./shortcuts";
import { useEu5Screenshot } from "./useEu5Screenshot";

/** What is open, and what is done to it now and then: the campaign, files, the theme, home. */
export function Eu5SaveMenu({ addSaves }: { addSaves: AddSaves }) {
  const { resetSaveAnalysis } = useEngineActions();
  const { queries } = useEu5Engine();
  const melt = useMelt({ melt: queries.melt, filename: useSaveFilename() });
  const isPreview = !!useMapHistory()?.preview;

  return (
    <SaveMenu
      label={useEu5PlaythroughName()}
      shortcuts={SHORTCUT_GROUPS}
      onLeave={resetSaveAnalysis}
    >
      <AddCampaignSaves saves={addSaves} />
      <SaveAnalysisKey />
      <MenuRule />
      <ExportActions
        screenshot={useEu5Screenshot()}
        melt={{
          ...melt,
          unavailable: isPreview && "Available when the selected save has loaded",
        }}
      />
    </SaveMenu>
  );
}
