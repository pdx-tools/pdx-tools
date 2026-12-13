import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SaveExistsError } from "./saveExistsError";
import { UnsupportedEnvironmentError } from "./unsupportedEnvironment";

async function setup() {
  vi.resetModules();
  const lib = await import("./captureException");
  const capture = vi.fn(() => "event-id");
  lib.setCaptureExceptionImplementation(capture);
  return { ...lib, capture };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("reports bugs to Sentry", async () => {
  const { captureException, capture } = await setup();
  const error = new Error("shader failed to link");
  expect(captureException(error)).toBe("event-id");
  expect(capture).toHaveBeenCalledWith(error, undefined);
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
