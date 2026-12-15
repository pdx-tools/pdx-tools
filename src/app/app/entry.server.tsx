import type { EntryContext } from "react-router";
import { ServerRouter } from "react-router";
import { renderToReadableStream } from "react-dom/server";
import { log } from "./server-lib/logging";
import { mediaOrigin } from "./lib/media";

export { handleError } from "./server-lib/middleware";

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

  // For shared array buffer for the canvas courier. The import page instead
  // keeps its opener, the program on this computer that sends it saves.
  responseHeaders.set("Cross-Origin-Embedder-Policy", "require-corp");
  responseHeaders.set(
    "Cross-Origin-Opener-Policy",
    new URL(request.url).pathname === "/import" ? "unsafe-none" : "same-origin",
  );
  return new Response(body, {
    headers: responseHeaders,
    status: responseStatusCode,
  });
}
