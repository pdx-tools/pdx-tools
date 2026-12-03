import type { captureException as SentryCaptureException } from "@sentry/react-router";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { isStaleVersion } from "@/lib/staleVersion";
import { isUnsupportedEnvironment } from "@/lib/unsupportedEnvironment";

type CaptureException = typeof SentryCaptureException;
type CaptureExceptionImpl = (
  exception: Parameters<CaptureException>[0],
  captureContext?: Parameters<CaptureException>[1],
) => ReturnType<CaptureException>;

let captureImplementation: CaptureExceptionImpl | undefined;

/**
 * Report an error to Sentry, unless no code change could fix it: the page
 * runs a replaced version (see `staleVersion.ts`), or the browser lacks a
 * required capability (see `unsupportedEnvironment.ts`).
 */
export const captureException = (
  exception: Parameters<CaptureException>[0],
  captureContext?: Parameters<CaptureException>[1],
): ReturnType<CaptureException> | undefined => {
  if (exception !== null && typeof exception === "object" && "stack" in exception) {
    console.error(exception, exception.stack);
  } else {
    console.error(getErrorMessage(exception));
  }

  if (isStaleVersion() || isUnsupportedEnvironment(exception)) {
    return undefined;
  }

  return captureImplementation?.(exception, captureContext);
};

export const setCaptureExceptionImplementation = (
  implementation: CaptureExceptionImpl | undefined,
) => {
  captureImplementation = implementation;
};
