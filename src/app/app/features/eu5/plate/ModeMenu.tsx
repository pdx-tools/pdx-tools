import { useEffect, useEffectEvent, useRef, useState } from "react";
import { cx } from "class-variance-authority";
import { atlasButton } from "@/components/atlas/buttons";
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
import { isPlateKey } from "@/components/atlas/plateKey";
import { useMapHistory } from "../history/context";
import { useEu5Engine, useEu5MapMode, useEu5Timelapse, useEu5TimelineLive } from "../store";
import { MAP_MODE_ORDER, MAP_MODES } from "./modeConfig";

/**
 * The lens button: what the plate paints. A menu of radios, so it opens on
 * the current mode; `M` opens it. A recording drives the date from the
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
  const { label } = MAP_MODES[mode];

  // `M` presses the button, so it stands down when the button does: in a
  // recording, and while the plate waits on the next save.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "m" && event.key !== "M") return;
    if (locked || !isPlateKey(event, trigger.current)) return;
    event.preventDefault();
    setOpen(true);
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Menu open={open} onOpenChange={setOpen} modal={false}>
      <MenuTrigger asChild>
        <button
          ref={trigger}
          type="button"
          disabled={locked}
          aria-label={`Map mode: ${label}`}
          className={cx(atlasButton, "min-w-[132px] justify-between")}
        >
          {label}
          <Chevron />
        </button>
      </MenuTrigger>
      <MenuContent aria-label="Map modes">
        <MenuRadioGroup value={mode}>
          {MAP_MODE_ORDER.map((value) => (
            <MenuRadioItem
              key={value}
              value={value}
              onSelect={() => value !== mode && engine.trigger.selectMapMode(value)}
            >
              {MAP_MODES[value].label}
            </MenuRadioItem>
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
