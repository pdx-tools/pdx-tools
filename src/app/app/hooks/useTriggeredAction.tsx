import { useMemo, useState } from "react";
import { captureException } from "@/lib/captureException";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { toast } from "@/lib/toast";
import { useIsMounted } from "./useIsMounted";
import { useLatest } from "./useLatest";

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
  const latest = useLatest(action);

  return useMemo(
    () => ({
      isLoading,
      run: async (...args: R): Promise<T | undefined> => {
        try {
          setIsLoading(true);
          return await latest.current(...args);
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
    [isLoading, mounted, errorTitle, latest],
  );
}
