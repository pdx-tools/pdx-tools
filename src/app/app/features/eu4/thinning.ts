import type { SaveParents } from "@/features/campaign/lines";

/** The last saves of a line that the watch leaves, to go back to. */
const LAST_SAVES = 12;

/** A save of the campaign, by its registry entry. */
export type ThinnedSave = Readonly<{
  id: string;
  /** The game year of the save. */
  year: number;
  /** The name of a copy that the watch kept by itself. Null for another save, which stays. */
  copy: string | null;
}>;

/**
 * The saves of a campaign that the watch deletes again, once it has newer
 * ones. What stays of each line, which is a save that no other follows and all
 * that lead to it: its last saves, the first of each game year, and both sides
 * of each fork. Those without a parent in `parents` stay, and the open one.
 */
export function savesToThin(
  saves: readonly ThinnedSave[],
  parents: SaveParents,
  open: string | null,
): { id: string; copy: string }[] {
  const byId = new Map(saves.map((save) => [save.id, save]));
  const children = Map.groupBy(saves, (save) => parents.get(save.id) ?? null);
  const stays = new Set([open]);
  for (const { id, year } of saves) {
    const parent = byId.get(parents.get(id) ?? "");
    const forks = parent !== undefined && children.get(parent.id)!.length > 1;
    if (parent?.year !== year || forks) stays.add(id);
    if (forks) stays.add(parent.id);
    if (children.has(id)) continue;
    let last: string | null = id;
    for (let i = 0; i < LAST_SAVES && last !== null; i++) {
      stays.add(last);
      last = parents.get(last) ?? null;
    }
  }
  return saves.flatMap(({ id, copy }) => (copy !== null && !stays.has(id) ? [{ id, copy }] : []));
}
