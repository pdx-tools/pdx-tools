import { releaseProxy } from "comlink";
import { expect, it, vi } from "vitest";
import type { NewMap } from "@/features/engine/gameSession";
import { startGameWorkers } from "./gameWorkers";
import type { LoadSteps } from "./gameWorkers";

vi.mock("@/lib/sentryWorker", () => ({ trackWorker: () => {} }));
vi.mock("./map-adapter", () => ({
  startMapWorker: () => ({ map: { createMapEngine: async () => ({}) } }),
  mapControls: () => ({}),
  guardRelease: (save: unknown) => save,
}));
vi.mock("comlink", async (original) => ({
  ...(await original<object>()),
  transfer: (value: unknown) => value,
}));

const filesOf = (version: string) => ({ version, urls: { game: "game", map: "map" } });

/** Opens saves one after another, the first on a new map */
async function openAll(...saves: { hasMap: boolean; version?: string }[]) {
  const release = vi.fn();
  const loadSave = vi.fn(async (_: File, { chooseFiles }: LoadSteps) => {
    const { hasMap, version = "1.1" } = saves[loadSave.mock.calls.length - 1];
    if (!(await chooseFiles(filesOf(version), `${version}.2`))) return null;
    return { hasMap: async () => hasMap, [releaseProxy]: release };
  });
  const workers = startGameWorkers({} as Worker, { initialize: async () => {}, loadSave });
  const request = {
    file: Promise.resolve(new File([], "save")),
    namesVisible: true,
    onProgress: () => {},
  };
  const opened = [await workers.open({ ...request, map: {} as NewMap })];
  for (let i = 1; i < saves.length; i++) opened.push(await workers.open({ ...request, map: null }));
  return { isOpen: opened.map((save) => save !== null), loadSave, release };
}

it("asks for a new map after a save that has none, without reading the next one", async () => {
  const { isOpen, loadSave } = await openAll({ hasMap: false }, { hasMap: true });
  expect(isOpen).toEqual([true, false]);
  expect(loadSave).toHaveBeenCalledOnce();
});

it("keeps the map for a save that fits it, and lets go of one that does not", async () => {
  const { isOpen, release } = await openAll({ hasMap: true }, { hasMap: true }, { hasMap: false });
  expect(isOpen).toEqual([true, true, false]);
  expect(release).toHaveBeenCalledOnce();
});

it("asks for a new map for a save of another version", async () => {
  const { isOpen } = await openAll({ hasMap: true }, { hasMap: true, version: "1.2" });
  expect(isOpen).toEqual([true, false]);
});
