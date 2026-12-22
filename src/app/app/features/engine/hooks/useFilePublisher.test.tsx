import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { FileKind } from "@/hooks/useFileDrop";

const mocks = vi.hoisted(() => ({
  receive: vi.fn(),
  input: vi.fn(),
  register: vi.fn(),
  toastError: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("../engineStore", async (original) => ({
  ...(await original()),
  useEngineActions: () => ({ fileInput: mocks.input }),
}));
vi.mock("@/features/campaign/localSaves", () => ({
  localSaveRegistry: { register: mocks.register },
  localSaveInput: (game: string, file: File) => ({ kind: game, data: file }),
}));
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.toastError } }));
vi.mock("@/lib/captureException", () => ({ captureException: mocks.capture }));
import { useFilePublisher, useSaveOpener } from "./useFilePublisher";
function Publisher() {
  mocks.receive(useFilePublisher());
  return null;
}
function publish(...args: Parameters<ReturnType<typeof useFilePublisher>>) {
  const callback = mocks.receive.mock.lastCall![0] as ReturnType<typeof useFilePublisher>;
  return callback(...args);
}
beforeEach(() => {
  mocks.input.mockReset();
  mocks.toastError.mockReset();
  mocks.capture.mockReset();
  mocks.register.mockReset().mockReturnValue([]);
  renderToStaticMarkup(<Publisher />);
});
const input = (name: string, lastModified: number) => ({
  kind: "file" as const,
  file: new File(["save"], name, { lastModified }),
});
it.each(["eu4", "eu5"])(
  "registers all %s files and opens the newest when nothing is loaded",
  async (game) => {
    // The newest last, so a choice of the first would open the older.
    const newer = input(`new.${game}`, 2),
      older = input(`old.${game}`, 1);
    await publish([older, newer]);
    // The registry reads them in this order.
    expect(mocks.register).toHaveBeenCalledWith(game, [newer.file, older.file]);
    expect(mocks.input).toHaveBeenCalledExactlyOnceWith({ kind: game, data: newer.file });
  },
);
it("opens the last by name at once when a copy gave the files one time", async () => {
  // They are never read.
  mocks.register.mockReturnValue([{ read: new Promise(() => {}) }]);
  const files = ["kush 9.eu4", "kush 10.eu4", "kush 1.eu4"].map((name) => input(name, 1));
  await publish(files);
  expect(mocks.input).toHaveBeenCalledExactlyOnceWith({ kind: "eu4", data: files[1].file });
});
it("opens the first of an ordered selection even when a later one is newer", async () => {
  const first = input("first.eu4", 1),
    newer = input("new.eu4", 2);
  await publish([first, newer], "first");
  expect(mocks.input).toHaveBeenCalledExactlyOnceWith({ kind: "eu4", data: first.file });
});
it("reads handles once and continues when another handle is unreadable", async () => {
  const file = new File(["save"], "save.EU5", { lastModified: 2 });
  const good = {
    kind: "handle",
    file: { name: file.name, getFile: vi.fn(async () => file) },
  } as unknown as FileKind;
  const bad = {
    kind: "handle",
    file: {
      name: "bad.eu5",
      getFile: vi.fn(async () => {
        throw Error("Unreadable");
      }),
    },
  } as unknown as FileKind;
  await publish([good, bad]);
  expect(mocks.register).toHaveBeenCalledWith("eu5", [file]);
  expect(mocks.input).toHaveBeenCalledWith({ kind: "eu5", data: file });
});
it.each(["eu4", "eu5"])(
  "opens a newly dropped %s save even when another save is open",
  async (game) => {
    const first = input(`first.${game}`, 1);
    const next = input(`next.${game}`, 2);
    await publish(first);
    await publish(next);
    expect(mocks.input).toHaveBeenCalledTimes(2);
    expect(mocks.input).toHaveBeenLastCalledWith({ kind: game, data: next.file });
  },
);
it("reports an entirely unreadable selection without changing the active save", async () => {
  await expect(
    publish({
      kind: "handle",
      file: {
        getFile: async () => {
          throw Error("Unreadable");
        },
      },
    } as unknown as FileKind),
  ).rejects.toThrow("Unreadable");
  expect(mocks.input).not.toHaveBeenCalled();
});

it("shows a toast instead of rejecting when a dropped save cannot be opened", async () => {
  function Opener() {
    mocks.receive(useSaveOpener());
    return null;
  }
  renderToStaticMarkup(<Opener />);
  const open = mocks.receive.mock.lastCall![0] as ReturnType<typeof useSaveOpener>;
  const unreadable = new Error("Unreadable");
  open({
    kind: "handle",
    file: {
      getFile: async () => {
        throw unreadable;
      },
    },
  } as unknown as FileKind);

  await vi.waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce());
  expect(mocks.toastError).toHaveBeenCalledWith("Unable to open save", expect.anything());
  expect(mocks.capture).toHaveBeenCalledWith(unreadable);
  expect(mocks.input).not.toHaveBeenCalled();
});
