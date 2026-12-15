import type { Event, EventHint } from "@sentry/react-router";
import { isExpectedError, setCaptureExceptionImplementation } from "@/lib/captureException";
import { setWebWorkerIntegration } from "@/lib/sentryWorker";
import { withPostHog } from "@/lib/posthogClient";

/**
 * Keep expected errors out of Sentry for errors that bypass
 * `captureException`, such as unhandled rejections.
 */
export function filterEvent(event: Event, hint: EventHint): Event | null {
  return isExpectedError(hint.originalException) ? null : event;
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

/**
 * Errors no code change fixes. Sentry matches these against "Type: message"
 * and the message, so each names the exact browser wording. Our own
 * "failed to fetch (404)" from `fetchOk` is not matched.
 */
export const ignoreErrors = [
  // The network dropped. The browser says no more than this, and the page
  // already shows the failure. Sentry appends the host it fetched from: only
  // our own, so a fetch to another origin that CSP or CORS blocks is reported.
  /^TypeError: (Failed to fetch|NetworkError when attempting to fetch resource\.|Load failed)( \(pdx\.tools\))?$/,
  /^TypeError: WebAssembly compilation aborted: Network error: Response body loading was aborted$/,
  /^TypeError: Error in input stream$/,

  // A save file was moved, overwritten, or lost its permission after the user
  // picked it.
  /^SecurityError: Failed to execute 'getFile' on 'FileSystemFileHandle': /,
  /^NotAllowedError: Failed to execute 'getFile' on 'FileSystemFileHandle': /,
  /^NotFoundError: A requested file or directory could not be found at the time an operation was processed\.$/,
  /^NotReadableError: The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired\.$/,

  // Scripts that iOS browsers, Safari, and Firefox extensions inject into
  // the page. Their frames point at the page itself, so `denyUrls` misses
  // them.
  /^ReferenceError: Can't find variable: (__firefox__|EmptyRanges)$/,
  /^TypeError: undefined is not an object \(evaluating 'window\.(__firefox__|ethereum)\./,
  /^TypeError: can't access dead object$/,
];

/** Errors thrown from browser extension scripts. */
export const denyUrls = [/^(chrome|moz|safari|safari-web)-extension:\/\//];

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
        // Do not infer the user's IP address
        dataCollection: { userInfo: false },
        ignoreErrors,
        denyUrls,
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
