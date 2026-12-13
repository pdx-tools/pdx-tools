import type { captureException as SentryCaptureException } from "@sentry/react-router";
import { isAbortError } from "@/lib/abortController";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { isStaleVersion } from "@/lib/staleVersion";
import { isUnsupportedEnvironment } from "@/lib/unsupportedEnvironment";
import type { SaveFileError } from "@/wasm/wasm_eu4";

type CaptureException = typeof SentryCaptureException;
type CaptureExceptionImpl = (
  exception: Parameters<CaptureException>[0],
  captureContext?: Parameters<CaptureException>[1],
) => ReturnType<CaptureException>;

let captureImplementation: CaptureExceptionImpl | undefined;

/**
 * The names wasm gives a save that the user's file keeps from being read.
 * The error message tells the user why.
 */
const SAVE_FILE_ERRORS: Record<SaveFileError, true> = {
  SaveNotRecognized: true,
  SaveIncomplete: true,
  SaveTooLarge: true,
};

/** Matched by name, as comlink keeps only that of errors thrown in a worker. */
function isSaveFileError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    typeof error.name === "string" &&
    Object.hasOwn(SAVE_FILE_ERRORS, error.name)
  );
}

/**
 * An outcome that no code change fixes: the browser lacks a required
 * capability (see `unsupportedEnvironment.ts`), the operation was cancelled,
 * or the user's file is not a save that can be read.
 */
export function isExpectedError(error: unknown): boolean {
  return isUnsupportedEnvironment(error) || isAbortError(error) || isSaveFileError(error);
}

/**
 * Report an error to Sentry, unless no code change could fix it: the page
 * runs a replaced version (see `staleVersion.ts`), or the error is expected.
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

  if (isStaleVersion() || isExpectedError(exception)) {
    return undefined;
  }

  return captureImplementation?.(exception, captureContext);
};

export const setCaptureExceptionImplementation = (
  implementation: CaptureExceptionImpl | undefined,
) => {
  captureImplementation = implementation;
};
