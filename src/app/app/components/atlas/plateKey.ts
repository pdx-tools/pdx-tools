import type { RefObject } from "react";
import { isTypingTarget } from "@/features/timeline/controller";
import { useWindowListener } from "@/hooks/useWindowListener";

/**
 * Whether a key press is free for a plate control's shortcut: it is not typed
 * into a field or a menu, it has no modifier, and the control is live. A plate
 * that waits on the next save is inert, and so are its shortcuts.
 */
function isPlateKey(event: KeyboardEvent, control: Element | null): boolean {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return false;
  return !isTypingTarget(event.target) && !control?.closest("[inert]");
}

/** Hears the key presses anywhere on the page that are free for the shortcut of `control`. */
export function usePlateKey(
  control: RefObject<Element | null>,
  onKey: (event: KeyboardEvent) => void,
) {
  useWindowListener("keydown", (event) => {
    if (isPlateKey(event, control.current)) onKey(event);
  });
}
