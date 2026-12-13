import { NotFoundError, ValidationError } from "./errors";
import { log, requestLogFields } from "./logging";
import { ZodError } from "zod";
import { flushEvents } from "./posthog";
import { isRouteErrorResponse } from "react-router";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { AuthorizationError } from "@/lib/auth";
import { getCloudflare } from "./cloudflare-context";

function thrownType(err: unknown): string {
  if (err === null) return "null";
  if (typeof err !== "object") return typeof err;
  return err.constructor?.name ?? "object";
}

// Convert the error to the response that the client gets. Only expected
// errors send their message. Unexpected errors send a generic message
// because their message can contain internal data.
function toResponse(err: unknown): Response {
  if (err instanceof Response) {
    return err;
  } else if (err instanceof ValidationError) {
    return Response.json({ name: err.name, msg: err.message }, { status: 400 });
  } else if (err instanceof AuthorizationError) {
    return Response.json({ name: err.name, msg: err.message }, { status: 403 });
  } else if (err instanceof NotFoundError) {
    return Response.json({ name: err.name, msg: `${err.message} not found` }, { status: 404 });
  } else if (err instanceof ZodError) {
    return Response.json(
      { name: "ValidationError", msg: JSON.stringify(err.flatten().fieldErrors) },
      { status: 400 },
    );
  } else {
    return Response.json(
      { name: "InternalServerError", msg: "internal server error" },
      { status: 500 },
    );
  }
}

function logFailure(request: Request, err: unknown, status: number) {
  if (status < 400) return;

  const fields = { ...requestLogFields(request), status };
  if (status < 500) {
    log.info({
      ...fields,
      msg: "request rejected",
      error: err instanceof Error ? err.message : undefined,
    });
  } else if (err instanceof Response) {
    log.error({ ...fields, msg: "route threw an error response" });
  } else {
    log.exception(err, { ...fields, msg: "unexpected exception", thrownType: thrownType(err) });
  }
}

/**
 * Report a server error. React Router calls this as `handleError` from
 * entry.server, and `withCore` calls it for the promises a loader streams.
 */
export function handleError(error: unknown, { request }: LoaderFunctionArgs | ActionFunctionArgs) {
  if (request.signal.aborted) return;

  if (isRouteErrorResponse(error)) {
    // Don't log 404 errors
    if (error.status === 404) return;

    // Clients cause 4xx responses, like a GET on a route without a loader
    if (error.status < 500) {
      const reason =
        "error" in error && error.error instanceof Error ? error.error.message : undefined;
      log.warn({
        ...requestLogFields(request),
        msg: "request rejected",
        status: error.status,
        error: reason,
      });
      return;
    }

    if ("error" in error && error.error) error = error.error;
  }

  log.exception(error, { ...requestLogFields(request), msg: "server error" });
}

/**
 * Errors of streamed loader data that `withCore` reported. A document render
 * rethrows them, so its `onError` skips them.
 */
export const reportedStreamErrors = new WeakSet<object>();

export function withCore<A1 extends LoaderFunctionArgs, T extends Array<unknown>, R>(
  fn: (a1: A1, ...args: T) => Promise<R>,
) {
  return function (a1: A1, ...args: T) {
    return fn(a1, ...args)
      .then((data) => {
        // React Router never calls handleError when a promise that a loader
        // streams to the page rejects, so report it here. The page still gets
        // the original promise.
        if (typeof data === "object" && data !== null) {
          for (const value of Object.values(data)) {
            if (!(value instanceof Promise)) continue;
            value.catch((err: unknown) => {
              if (typeof err === "object" && err !== null) reportedStreamErrors.add(err);
              handleError(err, a1);
            });
          }
        }
        return data;
      })
      .catch((err: unknown) => {
        const response = toResponse(err);
        logFailure(a1.request, err, response.status);
        throw response;
      })
      .finally(() => {
        getCloudflare(a1.context).ctx.waitUntil(flushEvents());
      });
  };
}
