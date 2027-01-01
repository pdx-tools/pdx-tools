import { useMemo } from "react";
import { flushSync } from "react-dom";
import { insetWidth } from "@/components/atlas/insetWidth";
import { clearAreaInsets, plateLayout } from "@/components/atlas/plateLayout";
import { captureException } from "@/lib/captureException";
import { isAbortError } from "@/lib/abortController";
import { useVic3Context } from "./store/vic3Store";
import type { Vic3MapSubject } from "./types";

/** Where the map opens on the world: Europe and the north of Africa, in the world's own units */
const OPENING = { x: 4356, y: 1161, zoom: 0.375 };

/** Moves of the camera into the part of the plate that nothing covers, as that is when they are asked for */
export function useCamera() {
  const store = useVic3Context();
  return useMemo(() => {
    const clearArea = () => {
      const { insetOpen, plateCover } = store.getState();
      return clearAreaInsets(plateLayout(), insetOpen ? insetWidth() : 0, plateCover);
    };
    const report = (error: unknown) => {
      if (!isAbortError(error)) captureException(error);
    };
    const frame = (subject: Vic3MapSubject) => {
      const { map } = store.getState().loaded;
      map?.frameSubject(subject, clearArea()).catch(report);
    };
    return {
      clearArea,
      frame,
      /** Pick a subject that is not under the pointer, and bring it into view beside the panel. */
      open: (subject: Vic3MapSubject) => {
        const from = document.activeElement;
        const isByKey = from?.matches(":focus-visible") ?? false;
        flushSync(() => store.getState().engine.pick(subject));
        // The link that a key pressed is gone with its page.
        if (isByKey && !from?.isConnected)
          document.querySelector<HTMLElement>("article h1")?.focus({ preventScroll: true });
        frame(subject);
      },
      frameWorld: async () => {
        const { map } = store.getState().loaded;
        if (!map) return;
        const { x, y, zoom } = OPENING;
        const insets = clearArea();
        await map.returnToView({
          ...(await map.mapView()),
          x: x + (insets.right - insets.left) / 2 / zoom,
          y: y + (insets.bottom - insets.top) / 2 / zoom,
          zoom,
        });
      },
    };
  }, [store]);
}
