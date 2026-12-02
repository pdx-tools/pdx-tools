import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.toastError } }));
vi.mock("@/lib/captureException", () => ({ captureException: mocks.capture }));
import { useTriggeredAction } from "./useTriggeredAction";

function triggered(action: () => Promise<string>) {
  const receive = vi.fn<(run: () => Promise<string | undefined>) => void>();
  function Trigger() {
    receive(useTriggeredAction({ action, errorTitle: "Melt error" }).run);
    return null;
  }
  renderToStaticMarkup(<Trigger />);
  return receive.mock.lastCall![0];
}

beforeEach(() => {
  mocks.toastError.mockReset();
  mocks.capture.mockReset();
});

it("resolves to the action's result", async () => {
  await expect(triggered(async () => "melted")()).resolves.toBe("melted");
  expect(mocks.toastError).not.toHaveBeenCalled();
});

it("reports a failed action in a toast instead of rejecting", async () => {
  const failure = new Error("unknown token");
  const run = triggered(async () => {
    throw failure;
  });

  await expect(run()).resolves.toBeUndefined();
  expect(mocks.capture).toHaveBeenCalledWith(failure);
  expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith("Melt error", {
    description: "unknown token",
    duration: 3000,
  });
});
