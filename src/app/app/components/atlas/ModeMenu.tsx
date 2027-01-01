import { Fragment, useRef, useState } from "react";
import { atlasLineButton } from "./buttons";
import {
  Chevron,
  Menu,
  MenuContent,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "./Menu";
import { usePlateKey } from "./plateKey";

/** Takes the focus from a control of the map's key that goes away with what the map painted. */
export const MODE_BUTTON = "map-mode";

/** The lens button: what the plate paints. A menu of radios, so it opens on the current mode; `M` opens it. */
export function ModeMenu<Mode extends string>({
  value,
  groups,
  onSelect,
  disabled = false,
  note,
}: {
  value: Mode;
  /** Every mode in order, a line between the groups */
  groups: readonly (readonly { value: Mode; label: string }[])[];
  /** Also hears a press of the current mode, which can lead back to it */
  onSelect: (mode: Mode) => void;
  disabled?: boolean;
  /** Under the modes, such as what the others show off the save's date */
  note?: string | false;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = groups.flat().find((mode) => mode.value === value)?.label;

  // `M` presses the button, so it stands down when the button does: when it is
  // disabled, and while the plate waits on the next save.
  usePlateKey(trigger, (event) => {
    if (disabled || event.key.toLowerCase() !== "m") return;
    event.preventDefault();
    setOpen(true);
  });

  return (
    <Menu open={open} onOpenChange={setOpen} modal={false}>
      <MenuTrigger asChild>
        <button
          ref={trigger}
          id={MODE_BUTTON}
          type="button"
          disabled={disabled}
          aria-label={`Map mode: ${label}`}
          className={atlasLineButton}
        >
          {label}
          <Chevron />
        </button>
      </MenuTrigger>
      <MenuContent aria-label="Map modes">
        <MenuRadioGroup value={value}>
          {groups.map((group, i) => (
            <Fragment key={group[0].value}>
              {i > 0 && <MenuSeparator />}
              {group.map((mode) => (
                <MenuRadioItem
                  key={mode.value}
                  value={mode.value}
                  onSelect={() => onSelect(mode.value)}
                >
                  {mode.label}
                </MenuRadioItem>
              ))}
            </Fragment>
          ))}
        </MenuRadioGroup>
        {note && (
          <>
            <MenuSeparator />
            <MenuLabel>{note}</MenuLabel>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
