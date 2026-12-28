import { PanelWaiting } from "../../panel";
import { useEu5SelectionState } from "../../store";
import { useScope } from "../../tables";
import { GreatPowers } from "./GreatPowers";
import { Players } from "./Players";

/** The panel of the Political map mode: the great powers, or how the players did. */
export function PoliticalPanel() {
  const scope = useScope();
  const selection = useEu5SelectionState();
  const isPlayers = scope ? scope.kind === "players" : selection?.isPlayers;

  if (!scope)
    return <PanelWaiting name={isPlayers ? "Players" : "Great powers"} title="Countries" />;
  return isPlayers ? <Players scope={scope} /> : <GreatPowers scope={scope} />;
}
