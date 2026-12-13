import type { captureException as SentryCaptureException } from "@sentry/react-router";
import { isAbortError } from "@/lib/abortController";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { isStaleVersion } from "@/lib/staleVersion";
import { isUnsupportedEnvironment } from "@/lib/unsupportedEnvironment";
import type { SaveExistsResponse } from "@/server-lib/models";
import type { SaveFileError } from "@/wasm/wasm_eu4";

type CaptureException = typeof SentryCaptureException;
type CaptureExceptionImpl = (
  exception: Parameters<CaptureException>[0],
  captureContext?: Parameters<CaptureException>[1],
) => ReturnType<CaptureException>;

let captureImplementation: CaptureExceptionImpl | undefined;

/**
 * The names of errors that the user's file causes. Wasm names a save that the
 * file keeps from being read, and its message tells the user why. The server
 * names an upload of a save that is already uploaded.
 */
const USER_FILE_ERRORS: Record<SaveFileError | SaveExistsResponse["name"], true> = {
  SaveNotRecognized: true,
  SaveIncomplete: true,
  SaveTooLarge: true,
  SaveExistsError: true,
};

/** Matched by name, as comlink keeps only that of errors thrown in a worker. */
function isUserFileError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    typeof error.name === "string" &&
    Object.hasOwn(USER_FILE_ERRORS, error.name)
  );
}

/**
 * An outcome that no code change fixes: the browser lacks a required
 * capability (see `unsupportedEnvironment.ts`), the operation was cancelled,
 * or the user's file is at fault.
 */
export function isExpectedError(error: unknown): boolean {
  return isUnsupportedEnvironment(error) || isAbortError(error) || isUserFileError(error);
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
