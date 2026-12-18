import { Link } from "react-router";
import { MenuRule, SaveMenu, menuRowLink } from "@/components/atlas/SaveMenu";
import { useEngineActions } from "../../engine";
import { useMapHistory } from "../history/context";
import { useEu5PlaythroughName } from "../store";
import { AddCampaignSaves } from "./AddCampaignSaves";
import type { AddEu5Saves } from "./AddCampaignSaves";
import { ExportActions, useMelt } from "./ExportActions";
import { SaveAnalysisKey } from "./SaveAnalysisKey";
import { ShareRow, useShareState } from "./ShareSave";

/** What is open, and the actions on it: share, export, the campaign, home. */
export function Eu5SaveMenu({ addSaves }: { addSaves: AddEu5Saves }) {
  const playthroughName = useEu5PlaythroughName();
  const preview = useMapHistory()?.preview;
  const { resetSaveAnalysis } = useEngineActions();
  // The menu's content unmounts when it closes; the share, melt and add-saves
  // states outlive it.
  const share = useShareState();
  const melt = useMelt();

  return (
    <SaveMenu label={playthroughName}>
      <ShareRow state={share} unavailable={!!preview} />
      <MenuRule />
      <ExportActions melt={melt} />
      <MenuRule />
      <AddCampaignSaves saves={addSaves} />
      <SaveAnalysisKey />
      <MenuRule />
      <Link to="/" onClick={resetSaveAnalysis} className={menuRowLink}>
        Return to home
      </Link>
    </SaveMenu>
  );
}
