import type { ActionFunctionArgs, EntryContext, LoaderFunctionArgs } from "react-router";
import { isRouteErrorResponse, ServerRouter } from "react-router";
import { renderToReadableStream } from "react-dom/server";
import { log, requestLogFields } from "./server-lib/logging";
import { mediaOrigin } from "./lib/media";
import { STREAM_TIMEOUT_MS } from "./server-lib/middleware";

export const streamTimeout = STREAM_TIMEOUT_MS;

export default async function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  reactRouterContext: EntryContext,
) {
  const controller = new AbortController();

  const imageSources = ["'self'", "data:", mediaOrigin].filter(Boolean);
  const globalCsp = [
    "default-src 'self'",
    "connect-src 'self' blob:",
    `img-src ${imageSources.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self' 'unsafe-eval' 'unsafe-inline' blob:",
  ];

  const body = await renderToReadableStream(
    <ServerRouter context={reactRouterContext} url={request.url} />,
    {
      signal: controller.signal,
      onError(error: unknown) {
        if (!controller.signal.aborted) {
          log.exception(error, { msg: "streaming error" });
        }
        responseStatusCode = 500;
      },
    },
  );

  responseHeaders.set("Content-Type", "text/html");
  responseHeaders.set("Content-Security-Policy", globalCsp.join("; "));

  // For shared array buffer for the canvas courier
  responseHeaders.set("Cross-Origin-Embedder-Policy", "require-corp");
  responseHeaders.set("Cross-Origin-Opener-Policy", "same-origin");
  return new Response(body, {
    headers: responseHeaders,
    status: responseStatusCode,
  });
}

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
