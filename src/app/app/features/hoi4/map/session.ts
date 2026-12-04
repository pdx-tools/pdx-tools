import { ProvinceMapSession, createProvinceMapSessions } from "@/features/province-map/session";
import type { ProvinceMapGame, ProvinceMapSnapshot } from "@/features/province-map/session";
import { getHoi4Worker } from "../worker";
import type { CountryDisplay, Hoi4Metadata, ProvinceDetails } from "../worker/types";
import { resolveHoi4Bundle } from "./bundles";

export type Hoi4MapSession = ProvinceMapSession<
  File,
  Hoi4Metadata,
  CountryDisplay,
  ProvinceDetails
>;
export type Hoi4MapSnapshot = ProvinceMapSnapshot<CountryDisplay>;

const game: ProvinceMapGame<File, Hoi4Metadata, CountryDisplay, ProvinceDetails> = {
  name: "HOI4",
  isSave: (input, file) => input?.kind === "hoi4" && input.file === file,
  saveWorker: getHoi4Worker,
  createMapWorker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  resolveBundle: (meta) => resolveHoi4Bundle(meta.bundleVersion),
  capitalTag: (meta) => meta.player || null,
};

/** The map session of the HOI4 save that the page shows */
export const getHoi4MapSession = createProvinceMapSessions(
  (file: File, onEnd) => new ProvinceMapSession(file, game, onEnd),
);
