import { UNSUPPORTED_ENVIRONMENT } from "@pdx.tools/map/errors";
import { getErrorMessage } from "@/lib/getErrorMessage";

/**
 * The browser or device cannot run a feature. Show it to the user, but do not
 * report it to Sentry: no code change fixes a missing GPU, and crawlers that
 * run scripts without one raise it on every save they visit.
 */
export class UnsupportedEnvironmentError extends Error {
  override name = UNSUPPORTED_ENVIRONMENT;
}

// The EU5 map renderer, when the browser exposes WebGPU but no adapter. Matched
// at the start, so errors that only mention it are still reported.
const NO_GPU_ADAPTER =
  /^(Failed to initialize GPU and pipelines: )?Failed to request GPU adapter: /;

/** Matched by name, as comlink keeps only that of errors thrown in a worker. */
export function isUnsupportedEnvironment(error: unknown): boolean {
  if (error === null || error === undefined) {
    return false;
  }

  if (typeof error === "object" && "name" in error && error.name === UNSUPPORTED_ENVIRONMENT) {
    return true;
  }

  return NO_GPU_ADAPTER.test(getErrorMessage(error));
}
