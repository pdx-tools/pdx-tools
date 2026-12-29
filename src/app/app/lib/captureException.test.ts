import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DownloadError } from "./download";
import { SaveExistsError } from "./saveExistsError";
import { UnsupportedEnvironmentError } from "./unsupportedEnvironment";

const mocks = vi.hoisted(() => ({
  saveLoaded: false,
  emitEvent: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/features/engine/engineStore", () => ({ isSaveLoaded: () => mocks.saveLoaded }));
vi.mock("@/lib/events", () => ({ emitEvent: mocks.emitEvent }));
vi.mock("@/lib/toast", () => ({ toast: { info: mocks.toast } }));

async function setup() {
  vi.resetModules();
  const lib = await import("./captureException");
  const { registerStaleAssetPrompt } = await import("./staleAssetPrompt");
  registerStaleAssetPrompt();
  const capture = vi.fn(() => "event-id");
  lib.setCaptureExceptionImplementation(capture);
  return { ...lib, capture };
}

const assetError = () => new Error("failed to fetch (404): Not found");
const settle = () => new Promise((resolve) => setTimeout(resolve));
const serverBuild = (build: string) => vi.fn(async () => new Response(build));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("VITE_BUILD_ID", "build-a");
  mocks.saveLoaded = false;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("reports bugs and missing API resources to Sentry", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { captureException, capture } = await setup();
  const error = new Error("shader failed to link");
  expect(captureException(error)).toBe("event-id");
  expect(capture).toHaveBeenCalledWith(error, undefined);

  const missing = new Error("failed to fetch (404): save not found");
  expect(captureException(missing)).toBe("event-id");
  expect(fetch).not.toHaveBeenCalled();
});

it("reports a failed asset load once the server serves this build", async () => {
  const fetch = serverBuild("build-a");
  vi.stubGlobal("fetch", fetch);
  const { captureException, capture } = await setup();
  const error = assetError();
  expect(captureException(error, { tags: { msg: "load" } })).toBeUndefined();
  await settle();
  expect(fetch).toHaveBeenCalledWith(
    "/api/version",
    expect.objectContaining({ cache: "no-store" }),
  );
  expect(capture).toHaveBeenCalledWith(error, { tags: { msg: "load" } });

  // A deploy can come later, so the next failure asks again.
  captureException(new Error("Worker failed"));
  await settle();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(capture).toHaveBeenCalledTimes(2);
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("reports a failed asset load when the server's build is unknown", async () => {
  const portal = new Response("<html>Sign in</html>", { headers: { "Content-Type": "text/html" } });
  const hang = (_: string, init: RequestInit) =>
    new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", reject));
  const fetch = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
  fetch.mockResolvedValueOnce(portal).mockResolvedValueOnce(new Response(""));
  vi.stubGlobal("fetch", fetch.mockImplementationOnce(hang));
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
    const controller = new AbortController();
    setTimeout(() => controller.abort());
    return controller.signal;
  });
  const { captureException, capture } = await setup();
  for (let i = 0; i < 4; i++) {
    captureException(assetError());
    await settle();
  }
  expect(capture).toHaveBeenCalledTimes(4);
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("prompts instead of reporting failed asset loads of a replaced build", async () => {
  const fetch = serverBuild("build-b");
  vi.stubGlobal("fetch", fetch);
  const { captureException, capture } = await setup();
  captureException(assetError());
  captureException(new Error("failed to fetch Wasm: 404  fetching '/assets/wasm_eu4_bg.wasm'"));
  await settle();
  captureException(new Error("shader failed to link"));
  await settle();

  expect(fetch).toHaveBeenCalledOnce();
  expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(
    "PDX Tools was updated",
    expect.objectContaining({ description: undefined }),
  );
  expect(mocks.emitEvent).toHaveBeenCalledExactlyOnceWith({ kind: "Stale asset error" });
  expect(capture).not.toHaveBeenCalled();
});

it.each([
  "Failed to fetch dynamically imported module: https://pdx.tools/assets/Eu5Ui-a.js",
  "error loading dynamically imported module: https://pdx.tools/assets/Eu5Ui-a.js",
  "Importing a module script failed.",
  "Unable to preload CSS for /assets/Eu5Ui-a.css",
])("prompts when a replaced build cannot import code: %s", async (message) => {
  vi.stubGlobal("fetch", serverBuild("build-b"));
  const { captureException, capture } = await setup();
  captureException(new TypeError(message));
  await settle();
  expect(mocks.toast).toHaveBeenCalledOnce();
  expect(capture).not.toHaveBeenCalled();
});

it("asks to drop an open save again after a reload", async () => {
  vi.stubGlobal("fetch", serverBuild("build-b"));
  mocks.saveLoaded = true;
  const { captureException } = await setup();
  captureException(assetError());
  await settle();

  expect(mocks.toast.mock.calls[0][1]).toMatchObject({
    description: "Reload and drop your save again.",
  });
});

it("does not report a missing browser capability", async () => {
  const { captureException, capture } = await setup();
  const error = new UnsupportedEnvironmentError("WebGPU is not supported in your browser");
  expect(captureException(error)).toBeUndefined();
  expect(capture).not.toHaveBeenCalled();
});

it("recognizes an unsupported environment relayed from a worker", async () => {
  const { captureException, capture } = await setup();
  // comlink rebuilds worker errors as plain errors that keep the name.
  const error = Object.assign(new Error("unable to acquire webgl2 context"), {
    name: "UnsupportedEnvironmentError",
  });
  captureException(error);
  expect(capture).not.toHaveBeenCalled();
});

it("does not report a file that is not a save", async () => {
  const { captureException, capture } = await setup();
  // wasm names the error, which comlink keeps when it relays it.
  const error = Object.assign(new Error("This file is not an EU4 save"), {
    name: "SaveNotRecognized",
  });
  captureException(error);
  expect(capture).not.toHaveBeenCalled();
});

it("does not report an upload of a save that is already uploaded", async () => {
  const { captureException, capture } = await setup();
  captureException(new SaveExistsError("l3mDIfueYIB-gjB0gOliK"));
  expect(capture).not.toHaveBeenCalled();
});

it("does not report a connection that dropped during a download", async () => {
  const { captureException, capture } = await setup();
  captureException(new DownloadError("Failed to fetch"));
  expect(capture).not.toHaveBeenCalled();
});

it("recognizes a browser with WebGPU but no GPU adapter", async () => {
  const { captureException, capture } = await setup();
  captureException(
    new Error(
      "Failed to initialize GPU and pipelines: Failed to request GPU adapter: no adapter found",
    ),
  );
  captureException("Failed to request GPU adapter: no adapter found");
  expect(capture).not.toHaveBeenCalled();
});

it("reports an error that only mentions a missing GPU adapter", async () => {
  const { captureException, capture } = await setup();
  captureException(new Error("pipeline panicked after: Failed to request GPU adapter: lost"));
  expect(capture).toHaveBeenCalledOnce();
});
