import { afterEach, expect, it, vi } from "vitest";
import type { LoaderFunctionArgs } from "react-router";
import { getCloudflare } from "@/server-lib/cloudflare-context";
import { log } from "@/server-lib/logging";
import { withCore } from "@/server-lib/middleware";

const loader = vi.hoisted(() => vi.fn());
let responded: PromiseWithResolvers<void>;

vi.mock("virtual:react-router/server-build", () => ({
  entry: { module: {} },
  routes: { api: { id: "api", path: "api", module: { loader } } },
  assets: { routes: {} },
  future: {},
  ssr: true,
  unstable_apiOnly: false,
  basename: "/",
  routeDiscovery: { mode: "initial" },
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  [
    "a route throws",
    500,
    "connection terminated",
    async () => {
      throw new Error("connection terminated");
    },
  ],
  [
    "a background task fails after the response",
    200,
    "cleanup failed",
    async ({ context }: LoaderFunctionArgs) => {
      const task = responded.promise.then(() =>
        log.exception(new Error("cleanup failed"), { msg: "cleanup", saveId: "abc" }),
      );
      getCloudflare(context).ctx.waitUntil(task);
      return Response.json({});
    },
  ],
])("sends one Sentry event when %s", async (_name, status, message, run) => {
  responded = Promise.withResolvers();
  vi.stubEnv("VITE_SENTRY_DSN", "https://key@sentry.example/42");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const send = vi.fn(async (_url: string, _init: RequestInit) => new Response());
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("caches", {});
  loader.mockImplementation(withCore<LoaderFunctionArgs, [], Response>(run));
  const { default: worker } = await import("../server");

  const pending: Promise<unknown>[] = [];
  const response = await worker.fetch(
    new Request("https://pdx.tools/api?openid.sig=signature", {
      headers: { Referer: "https://pdx.tools/login?openid.sig=signature" },
    }),
    { CF_VERSION_METADATA: { id: "version" } } as never,
    { waitUntil: (task: Promise<unknown>) => pending.push(task) } as never,
  );
  await response.text();
  responded.resolve();
  // A task can add another, such as Sentry's delivery of a late event.
  for (const task of pending) await task;

  expect(response.status).toBe(status);
  const events = send.mock.calls
    .map(([, init]) => String(init.body))
    .filter((body) => body.includes('"type":"event"'));
  expect(events).toHaveLength(1);
  expect(events[0]).toContain(message);
  expect(events[0]).not.toContain("signature");
});
