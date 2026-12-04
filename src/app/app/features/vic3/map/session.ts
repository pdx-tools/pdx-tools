import { ProvinceMapSession, createProvinceMapSessions } from "@/features/province-map/session";
import type { ProvinceMapGame, ProvinceMapSnapshot } from "@/features/province-map/session";
import { getVic3Worker } from "../worker";
import type { Vic3SaveInput } from "../store";
import type { CountryDisplay, Vic3Metadata, ProvinceDetails } from "../worker/types";
import { resolveVic3Bundle } from "./bundles";

export type Vic3MapSession = ProvinceMapSession<
  Vic3SaveInput,
  Vic3Metadata,
  CountryDisplay,
  ProvinceDetails
>;
export type Vic3MapSnapshot = ProvinceMapSnapshot<CountryDisplay>;

const game: ProvinceMapGame<Vic3SaveInput, Vic3Metadata, CountryDisplay, ProvinceDetails> = {
  name: "Vic3",
  isSave: (input, save) => input?.kind === "vic3" && input.data === save,
  saveWorker: getVic3Worker,
  createMapWorker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  resolveBundle: (meta) => resolveVic3Bundle(meta.bundleVersion),
  capitalTag: (meta) => meta.lastPlayedTag,
};

/** The map session of the Vic3 save that the page shows */
export const getVic3MapSession = createProvinceMapSessions(
  (save: Vic3SaveInput, onEnd) => new ProvinceMapSession(save, game, onEnd),
);
