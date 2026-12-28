import { ModeMenu } from "@/components/atlas/ModeMenu";
import { useMapHistory } from "../history/context";
import {
  useEu5Context,
  useEu5Engine,
  useEu5MapMode,
  useEu5Timelapse,
  useEu5TimelineLive,
} from "../store";
import type { MapMode } from "@/wasm/wasm_eu5";
import { usePricedGood } from "../features/trade/priceMap";
import { MAP_MODE_GROUPS, MAP_MODES } from "./modeConfig";

const GROUPS = MAP_MODE_GROUPS.map((group) =>
  group.map((value) => ({ value, label: MAP_MODES[value].label })),
);

/**
 * The current mode leads back from a good whose price the plate paints. A
 * recording drives the date from the campaign start to the save, so the modes
 * stand down until it is done.
 */
export function Eu5ModeMenu() {
  const engine = useEu5Engine();
  const mode = useEu5MapMode();
  const live = useEu5TimelineLive();
  const history = useMapHistory();
  const good = usePricedGood();
  const store = useEu5Context();
  const select = (value: MapMode) => {
    if (value !== mode) void engine.trigger.selectMapMode(value);
    else if (good) good.leave();
    else return;
    // A phone's full sheet hides the map that this paints. A collapsed inset stays so.
    const { insetOpen, showPick } = store.getState();
    if (insetOpen) showPick();
  };

  return (
    <ModeMenu
      value={mode}
      groups={GROUPS}
      onSelect={select}
      disabled={useEu5Timelapse().status !== "idle"}
      // Only borders have a history: off the save date, another mode returns
      // the map to it. Imported saves read their own.
      note={!live && !history?.frames && "Other modes show the save date"}
    />
  );
}
