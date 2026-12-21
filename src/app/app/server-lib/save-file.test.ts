import { afterEach, describe, expect, it, vi } from "vitest";
import { RouterContextProvider } from "react-router";
import { cloudflareContext } from "./cloudflare-context";
import type { CloudflareContext } from "./cloudflare-context";
import { saveFileResponse } from "./save-file";

function contextFor(value: Partial<CloudflareContext>) {
  const context = new RouterContextProvider();
  context.set(cloudflareContext, value as CloudflareContext);
  return context;
}

afterEach(() => vi.restoreAllMocks());

describe("saveFileResponse", () => {
  it.each([
    ["eu4", "https://pdx.tools/api/saves/save%2Fid/file"],
    ["eu5", "https://pdx.tools/api/eu5/saves/save%2Fid/file"],
  ] as const)("reads public %s saves from production in previews", async (game, expected) => {
    const response = new Response("save data");
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    const request = new Request("https://preview.example/any/path", {
      method: "HEAD",
      headers: {
        Cookie: "sid=preview-session",
        "If-None-Match": '"save-etag"',
        "If-Modified-Since": "Sat, 17 Oct 2026 12:00:00 GMT",
      },
    });
    const result = await saveFileResponse({
      request,
      url: new URL(request.url),
      context: contextFor({ env: {} as CloudflareWorkerEnv }),
      saveId: "save/id",
      game,
    });

    expect(result).toBe(response);
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe(expected);
    expect(init?.method).toBe("HEAD");
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      "if-none-match": '"save-etag"',
      "if-modified-since": "Sat, 17 Oct 2026 12:00:00 GMT",
    });
  });

  it("uses the production cache when the save bucket is bound", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const fetch = vi.spyOn(globalThis, "fetch");
    const response = new Response("cached save");
    const request = new Request("https://pdx.tools/api/saves/save-id/file");
    const result = await saveFileResponse({
      request,
      url: new URL(request.url),
      context: contextFor({
        env: { SAVE_BUCKET: {} } as unknown as CloudflareWorkerEnv,
        caches: {
          default: { match: vi.fn().mockResolvedValue(response) },
        } as unknown as CacheStorage,
      }),
      saveId: "save-id",
      game: "eu4",
    });

    expect(result).toBe(response);
    expect(fetch).not.toHaveBeenCalled();
  });
});
