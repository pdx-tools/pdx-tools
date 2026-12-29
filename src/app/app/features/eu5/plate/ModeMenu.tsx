import { Fragment, useRef, useState } from "react";
import { atlasLineButton } from "@/components/atlas/buttons";
import {
  Chevron,
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@/components/atlas/Menu";
import { usePlateKey } from "@/components/atlas/plateKey";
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

/**
 * The lens button: what the plate paints. A menu of radios, so it opens on
 * the current mode; `M` opens it. The current mode leads back from a good whose
 * price the plate paints. A recording drives the date from the
 * campaign start to the save, so the modes stand down until it is done.
 */
export function ModeMenu() {
  const engine = useEu5Engine();
  const mode = useEu5MapMode();
  const live = useEu5TimelineLive();
  const history = useMapHistory();
  const locked = useEu5Timelapse().status !== "idle";
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const good = usePricedGood();
  const { label } = MAP_MODES[mode];
  const store = useEu5Context();
  const select = (value: MapMode) => {
    if (value !== mode) void engine.trigger.selectMapMode(value);
    else if (good) good.leave();
    else return;
    // A phone's full sheet hides the map that this paints. A collapsed inset stays so.
    const { insetOpen, showPick } = store.getState();
    if (insetOpen) showPick();
  };

  // `M` presses the button, so it stands down when the button does: in a
  // recording, and while the plate waits on the next save.
  usePlateKey(trigger, (event) => {
    if (locked || event.key.toLowerCase() !== "m") return;
    event.preventDefault();
    setOpen(true);
  });

  return (
    <Menu open={open} onOpenChange={setOpen} modal={false}>
      <MenuTrigger asChild>
        <button
          ref={trigger}
          type="button"
          disabled={locked}
          aria-label={`Map mode: ${label}`}
          className={atlasLineButton}
        >
          {label}
          <Chevron />
        </button>
      </MenuTrigger>
      <MenuContent aria-label="Map modes">
        <MenuRadioGroup value={mode}>
          {MAP_MODE_GROUPS.map((group, i) => (
            <Fragment key={group[0]}>
              {i > 0 && <MenuSeparator />}
              {group.map((value) => (
                <MenuRadioItem key={value} value={value} onSelect={() => select(value)}>
                  {MAP_MODES[value].label}
                </MenuRadioItem>
              ))}
            </Fragment>
          ))}
        </MenuRadioGroup>
        {/* Only borders have a history: off the save date, another mode
            returns the map to it. Imported saves read their own. */}
        {!live && !history?.frames && (
          <>
            <MenuSeparator />
            <MenuLabel>Other modes show the save date</MenuLabel>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
