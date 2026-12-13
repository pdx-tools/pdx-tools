import { fileVersion, toPlaythroughId } from "@/features/campaign/types";
import type { FileVersion } from "@/features/campaign/types";
import { timeSync } from "@/lib/timeit";
import type { AchievementsScore } from "../types/models";
import { wasm } from "./common";
import type * as mod from "@/wasm/wasm_eu4";
import { fetchOk } from "@/lib/fetch";
import type { Eu4SaveInput } from "../store";
import { captureException } from "@/lib/captureException";
import { resetTimelineCursor } from "./timeline";
import type { GameVersion } from "@/lib/game_gen";

export const initializeWasm = wasm.initializeModule;
export async function fetchData(save: Eu4SaveInput) {
  // A watch of the previous save would reparse its writes over this one.
  stopFileObserver();
  switch (save.kind) {
    case "handle": {
      const file = await save.file.getFile();
      const lastModified = file.lastModified;
      const data = await file.arrayBuffer();
      wasm.stash(new Uint8Array(data), {
        kind: "handle",
        file: save.file,
        lastModified,
      });
      return fileVersion(file);
    }
    case "file": {
      const data = await save.file.arrayBuffer();
      wasm.stash(new Uint8Array(data), { kind: "file", file: save.file });
      return fileVersion(save.file);
    }
    case "server": {
      const url = `/api/saves/${save.saveId}/file`;
      const data = await fetchOk(url).then((x) => x.arrayBuffer());
      wasm.stash(new Uint8Array(data), { kind: "remote", url });
      return null;
    }
  }
}

export function eu4GameParse(
  gameVersion: GameVersion,
  gameData: Uint8Array,
  provinceIdToColorIndex: Uint16Array,
) {
  const data = wasm.takeStash();
  wasm.save = wasm.module.parse_save(data, gameVersion, gameData, provinceIdToColorIndex);
  const meta = getMeta(wasm.save);
  const achievements = wasm.save.get_achievements();
  const defaultSelectedTag = eu4DefaultSelectedTag(meta);
  return { meta, achievements, defaultSelectedTag };
}

export function parseMeta() {
  const meta = wasm.module.parse_meta(wasm.viewStash());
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

export function supportsFileObserver() {
  return wasm.supportsFileObserver();
}

export type FileObservationFrequency = Parameters<typeof wasm.save.reparse>[0];
let observer: Awaited<ReturnType<(typeof wasm)["startFileObserver"]>> | undefined;

export type WatchedSave = {
  meta: EnhancedMeta;
  achievements: AchievementsScore;
  fileVersion: FileVersion;
  /** The file of the save, when it is not the one opened. */
  moved: FileSystemFileHandle | null;
};

/**
 * Reparse each later write of the open save. With a folder, follow the saves
 * of the open campaign in it, such as autosaves, which have another name.
 */
export async function startFileObserver(
  frequency: FileObservationFrequency,
  /** Show the reparsed save. The watch reads the file of a save that was shown. */
  cb: (save: WatchedSave) => Promise<boolean>,
  folder?: FileSystemDirectoryHandle,
) {
  stopFileObserver();
  const { playthroughId } = wasm.save.save_info();
  const watched = folder && {
    handle: folder,
    extension: ".eu4",
    accept: (data: Uint8Array) =>
      wasm.module.read_save_identity(data).playthroughId === playthroughId,
  };
  observer = await wasm.startFileObserver(async (data, file, moved) => {
    try {
      const reparse = timeSync(
        (result) =>
          result.kind === "tooSoon"
            ? `save date too soon to update: ${result.date}`
            : "reparsed save",
        () => wasm.save.reparse(frequency, data),
      );
      if (reparse.kind === "tooSoon") {
        return false;
      }

      // The old cursor points into the save that was just replaced.
      resetTimelineCursor();
      const achievements = wasm.save.get_achievements();
      return await cb({
        meta: getMeta(wasm.save),
        achievements,
        fileVersion: fileVersion(file),
        moved,
      });
    } catch (ex) {
      captureException(ex, { tags: { msg: "file-watcher" } });
      return false;
    }
  }, watched);
}

export function stopFileObserver() {
  observer?.stopObserver();
  observer = undefined;
}
