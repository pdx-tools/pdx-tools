import { useMemo, useRef, useState } from "react";
import { captureException } from "@/lib/captureException";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { toast } from "@/lib/toast";
import { useIsomorphicLayoutEffect } from "./useIsomorphicLayoutEffect";
import { useIsMounted } from "./useIsMounted";

/**
 * Runs an action from a button or menu item and tracks whether it is running.
 * `run` never rejects: a failure is reported and shown in a toast titled
 * `errorTitle`, and `run` resolves to undefined.
 */
export function useTriggeredAction<T, R extends unknown[]>({
  action,
  errorTitle,
}: {
  action: (...args: R) => Promise<T>;
  errorTitle: string;
}) {
  const [isLoading, setIsLoading] = useState(false);
  const mounted = useIsMounted();
  const actionRef = useRef(action);
  useIsomorphicLayoutEffect(() => {
    actionRef.current = action;
  });

  return useMemo(
    () => ({
      isLoading,
      run: async (...args: R): Promise<T | undefined> => {
        try {
          setIsLoading(true);
          return await actionRef.current(...args);
        } catch (error) {
          captureException(error);
          toast.error(errorTitle, { description: getErrorMessage(error), duration: 3000 });
          return undefined;
        } finally {
          if (mounted()) {
            setIsLoading(false);
          }
        }
      },
    }),
    [isLoading, mounted, errorTitle],
  );
}
