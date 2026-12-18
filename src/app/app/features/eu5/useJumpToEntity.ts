import { useCallback } from "react";
import { flushSync } from "react-dom";
import { clearAreaInsets, plateLayout } from "@/components/atlas/plateLayout";
import { useEu5Context, useEu5Engine } from "./store";

/**
 * The clear area when the camera is asked to frame something, read then, so
 * links that may move the camera do not rerender with the layout. A pick is
 * shown first, so the subject is framed beside the inset, or above a phone's
 * sheet at the height a pick brings it to.
 */
export function useClearArea() {
  const store = useEu5Context();
  return useCallback(
    ({ pick = false }: { pick?: boolean } = {}) => {
      if (pick) flushSync(() => store.getState().showPick());
      const { insetOpen, plateCover } = store.getState();
      return clearAreaInsets(plateLayout(), insetOpen, plateCover);
    },
    [store],
  );
}

/** Show a location in the clear area, as a row that pushes it does. */
export function useJumpToEntity() {
  const engine = useEu5Engine();
  const clearArea = useClearArea();
  return useCallback(
    (locationIdx: number) => void engine.trigger.jumpToLocation(locationIdx, clearArea()),
    [engine, clearArea],
  );
}

/** Frame the subject in the clear area: the focused location, else the main land of the selection. */
export function useFrameSubject() {
  const engine = useEu5Engine();
  const clearArea = useClearArea();
  return useCallback(
    (options?: { pick?: boolean }) => {
      engine.trigger.frameSubject(clearArea(options)).catch((error: unknown) => {
        console.warn("Failed to frame the subject", error);
      });
    },
    [engine, clearArea],
  );
}
