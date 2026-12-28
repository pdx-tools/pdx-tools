import { PlateTools } from "@/components/atlas/PlateTools";
import {
  useEu5Engine,
  useEu5MapNamesVisible,
  useEu5OwnerBorders,
  useEu5SelectionState,
} from "../store";
import { useClearArea, useFrameSubject } from "../useJumpToEntity";

export function Eu5MapTools() {
  const { trigger } = useEu5Engine();
  const clearArea = useClearArea();
  const selection = useEu5SelectionState();
  const frameSubject = useFrameSubject();
  const hasSubject = selection != null && !selection.isEmpty;

  return (
    <PlateTools
      map={{
        zoom: trigger.zoomMap,
        clearArea,
        frameSelection: hasSubject ? () => frameSubject() : null,
        frameWorld: trigger.fitWholeMap,
      }}
      layers={[
        {
          label: "Names",
          shortcut: "N",
          checked: useEu5MapNamesVisible(),
          onCheckedChange: trigger.setMapNamesVisible,
        },
        {
          label: "Owner borders",
          checked: useEu5OwnerBorders(),
          onCheckedChange: trigger.setOwnerBorders,
        },
      ]}
    />
  );
}
