import { useCallback, useLayoutEffect, useRef } from "react";
import type { CanvasCourierHost } from "./host";

/** Attach a retained canvas for this component and detach it on unmount. */
export function useCanvasCourierSurface(host: CanvasCourierHost | null) {
  const surfaceRef = useRef<HTMLDivElement>(null);

  // Attach the canvas before paint to avoid a blank frame.
  useLayoutEffect(() => {
    const container = surfaceRef.current;
    if (!container || !host) {
      return;
    }

    host.attach(container);
    return () => host.detach(container);
  }, [host]);

  const focus = useCallback(() => {
    // Nobody has pressed a key yet, but the browser takes a focus from script for that.
    host?.canvas?.focus({ preventScroll: true, focusVisible: false });
  }, [host]);

  return { surfaceRef, focus };
}
