import { createRequestHandler, RouterContextProvider } from "react-router";
import * as Sentry from "@sentry/cloudflare";
import { cloudflareContext } from "./app/server-lib/cloudflare-context";
import { log, requestLogFields } from "./app/server-lib/logging";

// React Router treats modes it does not know as production.
const { MODE } = import.meta.env;
const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  MODE === "local-secondary" ? "development" : MODE,
);

export const app = {
  async fetch(request: Request, env: CloudflareWorkerEnv, ctx: ExecutionContext) {
    const { hostname, pathname } = new URL(request.url);

    // Only previews use workers.dev. Meta's crawler ignores their robots.txt,
    // and rendering pages for it exceeds the free plan's CPU limit.
    if (hostname.endsWith(".workers.dev") && request.cf?.verifiedBotCategory) {
      return new Response("Previews do not allow bots", { status: 403 });
    }

    // Crawlers still ask for asset paths of the old Next.js site. A 410 tells
    // them that these files are gone permanently.
    if (pathname.startsWith("/_next/")) {
      return new Response(null, { status: 410 });
    }

    // Static assets answer before the worker runs, so this build lacks the
    // file. Skip rendering the app's 404 page for a script or fetch.
    // `captureException` recognizes this body as a tab of an earlier build.
    if (pathname.startsWith("/assets/")) {
      return new Response("Not found", { status: 404 });
    }

    try {
      const context = new RouterContextProvider();
      context.set(cloudflareContext, {
        env,
        ctx,
        cf: request.cf,
        caches,
      });
      return await requestHandler(request, context);
    } catch (error) {
      log.exception(error, { ...requestLogFields(request), msg: "unhandled worker error" });
      return new Response("An unexpected error occurred", { status: 500 });
    }
  },
} satisfies ExportedHandler<CloudflareWorkerEnv>;

export default Sentry.withSentry((env: CloudflareWorkerEnv) => {
  const { id: versionId } = env.CF_VERSION_METADATA;

  return {
    dsn: import.meta.env.VITE_SENTRY_DSN,
    enabled: !!import.meta.env.VITE_SENTRY_DSN,
    tracesSampleRate: 0.0,
    release: versionId,
    dataCollection: {
      // Skip request bodies, so handlers don't wait for Sentry to buffer them
      httpBodies: [],
      // Steam signs a user in through the callback's openid.* parameters, and
      // the page after it gets them in its referer. These add to the names
      // that Sentry filters by default.
      urlQueryParams: { deny: ["openid"] },
      httpHeaders: { request: { deny: ["referer"] } },
    },
  };
}, app);
