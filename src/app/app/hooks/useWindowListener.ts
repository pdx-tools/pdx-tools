import { useEffect, useEffectEvent } from "react";

/**
 * Hears an event anywhere on the page with the listener of the last render. The effect is here
 * and not beside the listener: closures of one function share what they hold, so an effect that
 * stays registered would keep the first listener, and the save that it reads.
 */
export function useWindowListener<Type extends keyof WindowEventMap>(
  type: Type,
  listener: (event: WindowEventMap[Type]) => void,
  { capture = false, enabled = true } = {},
) {
  const onEvent = useEffectEvent(listener);
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener(type, onEvent, capture);
    return () => window.removeEventListener(type, onEvent, capture);
  }, [type, capture, enabled]);
}
