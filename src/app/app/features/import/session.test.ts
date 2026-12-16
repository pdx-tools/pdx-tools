import { afterEach, expect, it, vi } from "vitest";
import { parseLaunch, parseOffer, start } from "./session";
import type { ImportState } from "./session";

const mocks = vi.hoisted(() => ({ removeImport: vi.fn(async (_id: string) => {}) }));
vi.mock("./staging", () => ({
  newImportId: () => "import-id",
  holdImport: async () => {},
  removeImport: mocks.removeImport,
  importDir: async () => ({
    getDirectoryHandle: async () => ({
      getFileHandle: async () => ({ createWritable: async () => new WritableStream() }),
    }),
  }),
}));

const offer = (saves: unknown, version: unknown = 1) => parseOffer({ version, saves });

it("accepts a campaign of EU4 saves with sizes", () => {
  const saves = [
    { name: "ita1.eu4", size: 10 },
    { name: "ita1.eu4", size: 0, extra: true },
  ];
  expect(offer(saves)).toEqual([
    { name: "ita1.eu4", size: 10 },
    { name: "ita1.eu4", size: 0 },
  ]);
});

it.each([
  ["another version", [{ name: "a.eu4", size: 1 }], 2],
  ["no saves", [], 1],
  ["a name that is a path", [{ name: "../a.eu4", size: 1 }], 1],
  ["a file that is no save", [{ name: "a.zip", size: 1 }], 1],
  ["a size that is no byte count", [{ name: "a.eu4", size: 1.5 }], 1],
  [
    "saves of two games",
    [
      { name: "a.eu4", size: 1 },
      { name: "b.eu5", size: 1 },
    ],
    1,
  ],
  [
    "several saves of a game without campaigns",
    [
      { name: "a.ck3", size: 1 },
      { name: "b.ck3", size: 1 },
    ],
    1,
  ],
])("refuses an offer of %s", (_, saves, version) => {
  expect(offer(saves, version)).toBeTypeOf("string");
});

it("takes a port and token from the fragment", () => {
  expect(parseLaunch("#port=41799&token=AbCd_-0123456789xyz")).toEqual({
    port: 41799,
    token: "AbCd_-0123456789xyz",
  });
});

it.each([
  ["no fragment", ""],
  ["no token", "#port=41799"],
  ["a port out of range", "#port=70000&token=AbCd_-0123456789xyz"],
  ["a well-known port", "#port=80&token=AbCd_-0123456789xyz"],
  ["a port that is no number", "#port=0x10&token=AbCd_-0123456789xyz"],
  ["a token that is a path", "#port=41799&token=../../../evil/path"],
  ["a token too short to guess", "#port=41799&token=abc"],
])("refuses a fragment with %s", (_, hash) => {
  expect(parseLaunch(hash)).toBeNull();
});

const PROGRAM = "http://127.0.0.1:41799";
const OFFER = { type: "pdx-tools:offer", version: 1, saves: [{ name: "ita1.eu4", size: 3 }] };
const REQUEST = { type: "pdx-tools:request", index: 0 };

/** The import page after Accept, with the program's window it opened. */
function accepted() {
  // Not setImmediate, which streams in Node use.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const page = Object.assign(new EventTarget(), { open: vi.fn(), location: { replace: vi.fn() } });
  const sent: unknown[] = [];
  const sender = { closed: false, close: vi.fn(), postMessage: (m: unknown) => sent.push(m) };
  page.open.mockReturnValue(sender);
  vi.stubGlobal("window", page);
  vi.stubGlobal("navigator", { storage: { estimate: async () => ({}) } });
  vi.stubGlobal(
    "FileSystemFileHandle",
    class {
      createWritable() {}
    },
  );
  const states: ImportState[] = [];
  start({ port: 41799, token: "AbCd_-0123456789xyz" }, (state) => states.push(state));
  const post = (data: unknown, source: unknown = sender, origin = PROGRAM) =>
    page.dispatchEvent(Object.assign(new Event("message"), { data, source, origin }));
  return { page, sender, sent, states, post };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  mocks.removeImport.mockClear();
});

it("copies what the program's window offers and opens it", async () => {
  const { page, sent, states, post } = accepted();
  const forged = { ...OFFER, saves: [{ name: "forged.eu4", size: 3 }] };
  post(forged, {});
  post(forged, undefined, "http://127.0.0.1:41800");
  post(OFFER);
  await vi.waitFor(() => expect(sent).toEqual([REQUEST]));
  expect(states.at(-1)).toEqual({ kind: "copying", saves: OFFER.saves, copied: 0 });

  post({ type: "pdx-tools:save", index: 0, save: new Blob(["abc"]) });
  await vi.waitFor(() => expect(page.location.replace).toHaveBeenCalledWith("/#import=import-id"));
  expect(sent).toEqual([REQUEST, { type: "pdx-tools:done" }]);
});

it("fails once when the program does not answer", async () => {
  const { sender, sent, states } = accepted();
  await vi.advanceTimersByTimeAsync(120_000);
  const reason = "The program did not answer. Open the saves from it again";
  expect(states).toEqual([{ kind: "connecting" }, { kind: "failed", reason }]);
  expect(sent).toEqual([{ type: "pdx-tools:failed", reason }]);
  expect(sender.close).toHaveBeenCalledOnce();
});

it("stops the copy when the program's window closes", async () => {
  const { page, sender, sent, states, post } = accepted();
  post(OFFER);
  await vi.waitFor(() => expect(sent).toEqual([REQUEST]));
  sender.closed = true;
  await vi.advanceTimersByTimeAsync(500);
  expect(states.at(-1)).toEqual({ kind: "failed", reason: "The window sending the saves closed" });
  expect(mocks.removeImport).toHaveBeenCalledWith("import-id");
  await vi.advanceTimersByTimeAsync(120_000);
  expect(states.filter((state) => state.kind === "failed")).toHaveLength(1);
  expect(page.location.replace).not.toHaveBeenCalled();
});
