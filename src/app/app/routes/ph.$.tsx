import type { Route } from "./+types/ph.$";

const API_HOST = "eu.i.posthog.com";
const ASSET_HOST = "eu-assets.i.posthog.com";

// https://posthog.com/docs/advanced/proxy/remix
const posthogProxy = async (request: Request) => {
  const url = new URL(request.url);
  // The SDK fetches its remote config from /array/ on the asset host
  const isAsset = url.pathname.startsWith("/ph/static/") || url.pathname.startsWith("/ph/array/");
  const hostname = isAsset ? ASSET_HOST : API_HOST;

  const newUrl = new URL(url);
  newUrl.protocol = "https";
  newUrl.hostname = hostname;
  newUrl.port = "443";
  newUrl.pathname = newUrl.pathname.replace(/^\/ph/, "");

  const headers = new Headers(request.headers);
  headers.set("host", hostname);
  // PostHog keeps its state in localStorage, so it does not need the session cookie
  headers.delete("cookie");

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers,
    body: hasBody ? request.body : null,
    duplex: "half",
  };

  return fetch(newUrl, init);
};

export const loader = async ({ request }: Route.LoaderArgs) => posthogProxy(request);

export const action = async ({ request }: Route.ActionArgs) => posthogProxy(request);
