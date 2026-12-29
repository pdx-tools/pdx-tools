import { afterEach, expect, it, vi } from "vitest";
import { download, isDownloadError } from "./download";

afterEach(() => vi.unstubAllGlobals());

function serve(pull: (controller: ReadableStreamDefaultController<Uint8Array>) => void) {
  const body = new ReadableStream<Uint8Array>({ pull });
  const response = new Response(body, { headers: { "content-length": "5" } });
  vi.stubGlobal("fetch", async () => response);
}

it("reports the received bytes and keeps the contents", async () => {
  const chunks = [Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5)];
  serve((controller) => {
    const chunk = chunks.shift();
    if (chunk) controller.enqueue(chunk);
    else controller.close();
  });
  const onProgress = vi.fn();

  const blob = await download("/save", onProgress);

  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3, 4, 5));
  expect(onProgress.mock.calls).toEqual([[{ received: 3, total: 5 }], [{ received: 5, total: 5 }]]);
});

it("marks a connection that drops partway as a failed download", async () => {
  let sent = false;
  serve((controller) => {
    if (sent) controller.error(new TypeError("network error"));
    else controller.enqueue(Uint8Array.of(1));
    sent = true;
  });

  const error: unknown = await download("/save", () => {}).catch((e: unknown) => e);

  expect(isDownloadError(error)).toBe(true);
  expect(error).toHaveProperty("message", "network error");
});

it("does not blame the connection for an error from the server", async () => {
  vi.stubGlobal("fetch", async () => new Response("save not found", { status: 404 }));

  const error: unknown = await download("/save").catch((e: unknown) => e);

  expect(isDownloadError(error)).toBe(false);
  expect(error).toHaveProperty("message", "failed to fetch (404): save not found");
});
