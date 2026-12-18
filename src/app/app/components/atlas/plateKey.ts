import { isTypingTarget } from "@/features/timeline/controller";

/**
 * Whether a key press is free for a plate control's shortcut: it is not typed
 * into a field or a menu, it has no modifier, and the control is live. A plate
 * that waits on the next save is inert, and so are its shortcuts.
 */
export function isPlateKey(event: KeyboardEvent, control: Element | null): boolean {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return false;
  return !isTypingTarget(event.target) && !control?.closest("[inert]");
}
