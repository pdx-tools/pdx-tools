import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { ErrorDisplay } from "@/features/errors";
import { registerPreloadErrorHandler } from "./preloadError";

const mocks = vi.hoisted(() => ({ saveLoaded: false, toast: vi.fn() }));
vi.mock(import("@/features/engine/engineStore"), async (original) => ({
  ...(await original()),
  isSaveLoaded: () => mocks.saveLoaded,
}));
vi.mock("@/lib/events", () => ({ emitEvent: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast: { info: mocks.toast } }));

afterEach(() => vi.unstubAllGlobals());

const errorPage = () =>
  renderToStaticMarkup(
    <MemoryRouter>
      <ErrorDisplay title="Crashed" error={new Error("chunk")} onReset={() => {}} />
    </MemoryRouter>,
  );

it("fails the import of a removed chunk and offers a reload in place of a retry", () => {
  const window = Object.assign(new EventTarget(), { location: { reload: vi.fn() } });
  vi.stubGlobal("window", window);
  registerPreloadErrorHandler();
  expect(errorPage()).toContain("Try again");

  // Vite rethrows the import's error only when no listener cancels the event.
  const removedChunk = () => new Event("vite:preloadError", { cancelable: true });
  expect(window.dispatchEvent(removedChunk())).toBe(true);
  expect(window.location.reload).toHaveBeenCalledOnce();
  expect(errorPage()).toContain("PDX Tools was updated");
  expect(errorPage()).not.toContain("Try again");

  // An open save is not discarded without asking.
  mocks.saveLoaded = true;
  expect(window.dispatchEvent(removedChunk())).toBe(true);
  expect(window.location.reload).toHaveBeenCalledOnce();
  expect(mocks.toast).toHaveBeenCalledOnce();
});
