import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

const mocks = vi.hoisted(() => ({
  click: null as (() => unknown) | null,
  error: vi.fn(),
}));
vi.mock("@/components/Button", () => ({
  Button: ({ onClick }: ComponentProps<"button">) => {
    mocks.click = () => onClick?.({} as never);
    return null;
  },
}));
vi.mock("@/features/campaign/reader", () => ({
  readSave: async (_game: string, file: File) => {
    const text = await file.text();
    if (text === "corrupt") throw new Error("eof");
    const playthroughId = text === "unknown" ? null : text;
    return { identity: { playthroughId, date: { year: 1500, month: 1, day: 1 } }, kept: null };
  },
}));
vi.mock("../../store", () => ({ useEu4Meta: () => ({ playthroughId: "c" }) }));
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.error } }));
vi.mock("@/lib/captureException", () => ({ captureException: () => {} }));
import { AddSaves } from "./AddSaves";

let written = 0;
/** Pick files with these contents: the campaign of each, or a corrupt one. */
async function add(...contents: string[]) {
  const picked = contents.map((text, i) => {
    const name = `${i}.eu4`;
    const file = new File([text], name, { lastModified: ++written });
    return { name, getFile: async () => file };
  });
  vi.stubGlobal("window", { showOpenFilePicker: async () => picked });
  renderToStaticMarkup(<AddSaves />);
  mocks.click!();
}

beforeEach(() => mocks.error.mockClear());

it("says which picked saves the campaign leaves out", async () => {
  await add("c", "x", "corrupt", "corrupt", "unknown");
  await vi.waitFor(() => expect(mocks.error).toHaveBeenCalled(), { interval: 1 });
  expect(mocks.error).toHaveBeenCalledExactlyOnceWith("Not added to this campaign", {
    description: "1 save is from another campaign. 2 saves can't be read.",
  });
});
