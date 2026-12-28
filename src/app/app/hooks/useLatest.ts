import { useRef } from "react";
import { useIsomorphicLayoutEffect } from "./useIsomorphicLayoutEffect";

/**
 * The value of the last render, for a callback that outlives it. Closures of one function share
 * what they hold, so a ref made beside such a callback would keep the first value with it.
 */
export function useLatest<T>(value: T) {
  const latest = useRef(value);
  useIsomorphicLayoutEffect(() => {
    latest.current = value;
  });
  return latest;
}
