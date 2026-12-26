import * as Sentry from "@sentry/react-router";
import type { Event } from "@sentry/react-router";
import { afterEach, expect, it, vi } from "vitest";
import { UnsupportedEnvironmentError } from "./unsupportedEnvironment";

const recorded = vi.hoisted(() => vi.fn((event: Event) => event));

// Tests resolve the server build of Sentry, which lacks this integration.
vi.mock("@sentry/react-router", async (original) => ({
  ...(await original<typeof Sentry>()),
  webWorkerIntegration: () => ({ name: "WebWorker" }),
}));
vi.mock("./posthogClient", () => ({
  withPostHog: (fn: (posthog: unknown) => void) =>
    fn({ sentryIntegration: () => ({ name: "PostHog", processEvent: recorded }) }),
}));

afterEach(async () => {
  await Sentry.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("keeps expected errors from PostHog", async () => {
  vi.stubGlobal("window", {});
  vi.stubEnv("VITE_SENTRY_DSN", "https://key@sentry.example/42");
  const { sentryInit } = await import("./sentry");
  sentryInit();
  await vi.waitFor(() => expect(Sentry.getClient()?.getIntegrationByName("PostHog")).toBeDefined());

  Sentry.captureException(new UnsupportedEnvironmentError("no webgl2"));
  Sentry.captureException(new Error("shader failed to link"));
  await Sentry.flush();

  const messages = recorded.mock.calls.map(([event]) => event.exception?.values?.[0].value);
  expect(messages).toEqual(["shader failed to link"]);
});
