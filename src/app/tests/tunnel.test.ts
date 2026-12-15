import { afterEach, expect, it, vi } from "vitest";
import { RouterContextProvider } from "react-router";
import { cloudflareContext } from "@/server-lib/cloudflare-context";
import type { CloudflareContext } from "@/server-lib/cloudflare-context";
import { action } from "@/routes/api.tunnel";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("forwards an envelope to Sentry without the user's cookies", async () => {
  const fetch = vi.fn(async () => new Response(null));
  vi.stubGlobal("fetch", fetch);
  const context = new RouterContextProvider();
  context.set(cloudflareContext, {
    env: { SENTRY_HOST: "sentry.example", SENTRY_PROJECT_ID: "42" },
  } as unknown as CloudflareContext);
  const body = `${JSON.stringify({ dsn: "https://key@sentry.example/42" })}\n{}`;
  const request = new Request("https://pdx.tools/api/tunnel", {
    method: "POST",
    body,
    headers: {
      "Content-Type": "text/plain;charset=UTF-8",
      "User-Agent": "test-agent",
      "CF-Connecting-IP": "203.0.113.7",
      Cookie: "sid=secret",
    },
  });

  await action({ request, context } as unknown as Parameters<typeof action>[0]);

  expect(fetch).toHaveBeenCalledOnce();
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("https://sentry.example/api/42/envelope/");
  expect(init.body).toBe(body);
  expect(Object.fromEntries(new Headers(init.headers))).toEqual({
    "content-type": "text/plain;charset=UTF-8",
    "user-agent": "test-agent",
    "x-forwarded-for": "203.0.113.7",
  });
});
