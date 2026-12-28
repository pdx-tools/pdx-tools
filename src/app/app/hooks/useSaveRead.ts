import { useEffect, useState } from "react";
import type { DependencyList } from "react";
import { isAbortError } from "@/lib/abortController";

/**
 * Reads from an open save when it or `deps` change. Pass primitives or stable
 * references in `deps`: they are compared with `Object.is`, so a value built
 * during render never matches and the hook stays loading.
 */
export function useSaveRead<Save, T>(
  save: Save,
  fetch: (save: Save) => Promise<T>,
  deps: DependencyList,
): { data: T | undefined; error: Error | undefined; loading: boolean } {
  // Each result is tagged with the inputs it was fetched for. The hook is
  // loading until a result for the current inputs settles, so the effect never
  // has to reset state before it fetches.
  const inputs = [save, ...deps];
  const [settled, setSettled] = useState<Settled<T> | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    void fetch(save).then(
      (result) => {
        if (cancelled) return;
        setSettled({ inputs, data: result ?? undefined, error: undefined });
      },
      (err: unknown) => {
        // A released save rejects with an abort. Keep loading until the next save shows.
        if (cancelled || isAbortError(err)) return;
        setSettled({
          inputs,
          data: undefined,
          error: err instanceof Error ? err : new Error(String(err)),
        });
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save, ...deps]);

  // Keep the previous data on screen while the next request loads.
  const current = settled !== undefined && sameInputs(settled.inputs, inputs);
  return {
    data: settled?.data,
    error: current ? settled.error : undefined,
    loading: !current,
  };
}

type Settled<T> = { inputs: DependencyList; data: T | undefined; error: Error | undefined };

// Compares like React compares effect dependencies.
function sameInputs(a: DependencyList, b: DependencyList) {
  return a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
}
