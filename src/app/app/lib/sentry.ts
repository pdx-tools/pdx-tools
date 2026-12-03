import type { Event, EventHint } from "@sentry/react-router";
import { setCaptureExceptionImplementation } from "@/lib/captureException";
import { setWebWorkerIntegration } from "@/lib/sentryWorker";
import { withPostHog } from "@/lib/posthogClient";
import { isUnsupportedEnvironment } from "@/lib/unsupportedEnvironment";

/**
 * Keep unsupported environments out of Sentry for errors that bypass
 * `captureException`, such as unhandled rejections.
 */
export function filterEvent(event: Event, hint: EventHint): Event | null {
  return isUnsupportedEnvironment(hint.originalException) ? null : event;
}

/**
 * Drop events with `filterEvent`. It must run as an integration, not as
 * `beforeSend`: integrations process events first, in the order they are
 * added, and the PostHog integration records each event it sees. Add this
 * one first so PostHog does not record what Sentry drops.
 */
function eventFilterIntegration() {
  return { name: "PdxToolsEventFilter", processEvent: filterEvent };
}

const isBrowser = typeof window !== "undefined";
const SENTRY_DSN: string | undefined = import.meta.env.VITE_SENTRY_DSN;

export function sentryInit() {
  // Without a DSN Sentry is off, so do not download it.
  if (!isBrowser || !SENTRY_DSN) {
    return;
  }

  // Bit of a hack to dynamically import Sentry only on the client otherwise
  // cloudflare warns about importing react-router sentry on the server (which
  // appears to crash the render).
  import("@sentry/react-router")
    .then((Sentry) => {
      const webWorker = Sentry.webWorkerIntegration({ worker: [] });
      Sentry.init({
        dsn: SENTRY_DSN,
        tracesSampleRate: 0.0,
        debug: !import.meta.env.PROD,
        tunnel: "/api/tunnel",
        ignoreErrors: ["ResizeObserver loop completed with undelivered notifications."],
        integrations: [eventFilterIntegration(), webWorker],
      });

      // PostHog loads after the page, so add its integration when it is ready.
      withPostHog((posthog) => {
        Sentry.addIntegration(
          posthog.sentryIntegration({
            organization: import.meta.env.VITE_SENTRY_ORG,

            // Take everything after the last slash in the DSN
            projectId: +(SENTRY_DSN?.split("/").pop() ?? "0"),
          }),
        );
      });

      setWebWorkerIntegration(webWorker);
      setCaptureExceptionImplementation((exception, captureContext) =>
        Sentry.captureException(exception, captureContext),
      );
    })
    .catch((error) => {
      setCaptureExceptionImplementation(undefined);
      console.error("Failed to initialize Sentry", error);
    });
}
