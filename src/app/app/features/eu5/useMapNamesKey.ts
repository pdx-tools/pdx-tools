import { useEffect } from "react";
import { isTypingTarget } from "@/features/timeline/controller";
import { useEu5Engine, useEu5MapNamesVisible } from "./store";

/** "N" shows or hides the names, from anywhere but a field. */
export function useMapNamesKey(busy: boolean) {
  const engine = useEu5Engine();
  const visible = useEu5MapNamesVisible();

  useEffect(() => {
    if (busy) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== "n" && event.key !== "N") return;
      if (isTypingTarget(event.target)) return;
      event.preventDefault();
      engine.trigger.setMapNamesVisible(!visible);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [engine, visible, busy]);
}
