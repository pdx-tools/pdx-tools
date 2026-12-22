import { toPlaythroughId } from "@/features/campaign/types";
import { timeSync } from "@/lib/timeit";
import type { AchievementsScore } from "../types/models";
import { wasm } from "./common";
import type * as mod from "@/wasm/wasm_eu4";
import { fetchOk } from "@/lib/fetch";
import { check } from "@/lib/isPresent";
import type { Eu4SaveInput } from "../store";
import type { GameVersion } from "@/lib/game_gen";

export const initializeWasm = wasm.initializeModule;

type Opening = { data: Blob; from: Parameters<typeof wasm.follow>[0] };

/**
 * The save that opens, which is the last one asked for, whichever is read
 * first. The one before it stays the open save until this one is parsed.
 */
let opening: Promise<Opening> | undefined;

/** `copy` is of a file that the game wrote over since. */
export async function fetchData(save: Eu4SaveInput, copy?: File) {
  opening = openSave(save, copy);
  await opening;
}

async function openSave(save: Eu4SaveInput, copy?: File): Promise<Opening> {
  if (save.kind === "server") {
    const url = `/api/saves/${save.saveId}/file`;
    return { data: await fetchOk(url).then((x) => x.blob()), from: { kind: "remote", url } };
  }
  const file = copy ?? save.file;
  // A plain save can have 500 MB, so the parser reads it a part at a time.
  const isPlain = /^EU4(txt|bin)/.test(await file.slice(0, 6).text());
  const data = isPlain ? file : new Blob([await file.arrayBuffer()]);
  return { data, from: { kind: "file", file: save.file, copy } };
}

export async function eu4GameParse(
  gameVersion: GameVersion,
  gameData: Uint8Array,
  provinceIdToColorIndex: Uint16Array,
) {
  const { data, from } = await check(opening);
  wasm.save = wasm.module.parse_save(data, gameVersion, gameData, provinceIdToColorIndex);
  wasm.follow(from);
  opening = undefined;
  const meta = getMeta(wasm.save);
  const achievements = wasm.save.get_achievements();
  const defaultSelectedTag = eu4DefaultSelectedTag(meta);
  return { meta, achievements, defaultSelectedTag };
}

export async function parseMeta() {
  const { data } = await check(opening);
  const meta = wasm.module.parse_meta(data);
  const version = `${meta.savegame_version.first}.${meta.savegame_version.second}`;
  return { meta, version };
}

export type EnhancedMeta = ReturnType<typeof getMeta>;
export function getMeta(savefile: mod.SaveFile) {
  const meta = savefile.get_meta_raw();
  const starting_tag = savefile.get_starting_country() ?? null;
  const starting_tag_name = starting_tag ? savefile.localize_country(starting_tag) : null;

  const start_date = savefile.get_start_date();
  const total_days = savefile.get_total_days();
  const player_tag_name = savefile.localize_country(meta.player);
  const players = savefile.get_players();
  const aliveCountries = savefile.get_alive_countries();
  const warnings = savefile.savefile_warnings();

  const saveInfo = savefile.save_info();

  return {
    start_date,
    total_days,
    starting_tag,
    starting_tag_name,
    player_tag_name,
    players,
    aliveCountries,
    warnings,
    ...saveInfo,
    ...meta,
    playthroughId: toPlaythroughId(saveInfo.playthroughId),
    multiplayer: saveInfo.mode === "Multiplayer",
  };
}

function eu4DefaultSelectedTag(meta: EnhancedMeta): string {
  if (meta === undefined) {
    throw new Error("meta can't be undefined");
  }

  if (meta.player && meta.player !== "---") {
    return meta.player;
  }

  const players = Object.keys(meta.players);
  if (players[0]) {
    return players[0];
  }

  if (meta.aliveCountries[0]) {
    return meta.aliveCountries[0];
  }

  throw new Error("unable to determine default selected country");
}

/** How saves follow from each other, from their histories in the order that the game wrote them. */
export const eu4SaveTree = (histories: mod.HistorySignature[]) => wasm.module.save_tree(histories);

/** Read the bytes of the open save, which came from `file`, from its copy from now on. */
export function eu4UseCopy(file: File, copy: File) {
  if (wasm.holds(file)) wasm.follow({ kind: "file", file, copy });
}

/**
 * Replace the open save, read from `held`, with a newer save of its campaign.
 * Null when another save opened before or during the parse, or the page, asked
 * after the parse, wants to stay on the open one.
 */
export async function eu4Follow(
  held: File,
  file: File,
  proceed: () => Promise<boolean>,
): Promise<{ meta: EnhancedMeta; achievements: AchievementsScore } | null> {
  if (!wasm.holds(held)) return null;
  const next = timeSync("parsed next save", () => wasm.save.parse_next(file));
  if (!(await proceed()) || !wasm.holds(held)) {
    next.free();
    return null;
  }
  wasm.save = next;
  wasm.follow({ kind: "file", file });
  return { meta: getMeta(next), achievements: next.get_achievements() };
}
