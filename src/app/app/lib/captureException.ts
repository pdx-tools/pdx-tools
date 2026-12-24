import type { captureException as SentryCaptureException } from "@sentry/react-router";
import { isAbortError } from "@/lib/abortController";
import { isDownloadError } from "@/lib/download";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { checkStaleVersion, isStaleVersion } from "@/lib/staleVersion";
import { isUnsupportedEnvironment } from "@/lib/unsupportedEnvironment";
import type { SaveExistsResponse } from "@/server-lib/models";
import type { SaveFileError } from "@/wasm/wasm_eu4";

type CaptureException = typeof SentryCaptureException;
type CaptureExceptionImpl = (
  exception: Parameters<CaptureException>[0],
  captureContext?: Parameters<CaptureException>[1],
) => ReturnType<CaptureException>;

let captureImplementation: CaptureExceptionImpl | undefined;
let staleAssetHandler: (() => void) | undefined;

// A deploy removes the assets of the build before it. A tab that still runs
// that build sees the plain 404 that `server.ts` answers for a missing asset,
// a wasm 404, a worker that cannot start, or a failed `import()`. Chrome, Firefox
// and Safari word that last one differently, and Vite adds one for its styles.
const ASSET_LOAD_FAILURES = [
  /^failed to fetch \(404\): Not found$/,
  /^failed to fetch Wasm: 404/,
  /^Worker failed$/,
  /^Failed to fetch dynamically imported module/,
  /^error loading dynamically imported module/,
  /^Importing a module script failed/,
  /^Unable to preload CSS for /,
];

/** Code or data of the app did not load: the network dropped, or a deploy removed it. */
export function isAssetLoadFailure(error: unknown): boolean {
  const message = getErrorMessage(error);
  return ASSET_LOAD_FAILURES.some((failure) => failure.test(message));
}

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
 * the connection dropped during a download, or the user's file is at fault.
 */
export function isExpectedError(error: unknown): boolean {
  return (
    isUnsupportedEnvironment(error) ||
    isAbortError(error) ||
    isDownloadError(error) ||
    isUserFileError(error)
  );
}

/**
 * Report an error to Sentry, unless no code change could fix it: the page
 * runs a replaced version (see `staleVersion.ts`), or the error is expected.
 * A failed asset load is reported unless the server confirms that it serves
 * another build; then the page offers a reload.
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

  if (isAssetLoadFailure(exception)) {
    void checkStaleVersion().then((stale) => {
      if (stale) staleAssetHandler?.();
      else captureImplementation?.(exception, captureContext);
    });
    return undefined;
  }

  return captureImplementation?.(exception, captureContext);
};

/** The page offers a reload with `staleAssetPrompt.ts`. Workers have no prompt. */
export const setStaleAssetHandler = (handler: () => void) => {
  staleAssetHandler = handler;
};

export const setCaptureExceptionImplementation = (
  implementation: CaptureExceptionImpl | undefined,
) => {
  captureImplementation = implementation;
};
