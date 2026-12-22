import type { SaveParents } from "@/features/campaign/lines";

/** The last saves of a line that the watch leaves, to go back to. */
const LAST_SAVES = 12;

/** A kept save, by its registry entry. */
export type ThinnedSave = Readonly<{
  id: string;
  /** The game year of the save. */
  year: number;
  /** The watch kept the save, and the player never gave it. */
  byWatch: boolean;
}>;

/**
 * The saves of a campaign that the watch deletes again, once it has newer
 * ones. What stays of each line, which is a save that no other follows and all
 * that lead to it: its last saves, the first of each game year, and both sides
 * of each fork. Those without a parent in `parents` stay, and those in `stay`.
 */
export function savesToThin(
  saves: readonly ThinnedSave[],
  parents: SaveParents,
  stay: ReadonlySet<string>,
): string[] {
  const byId = new Map(saves.map((save) => [save.id, save]));
  const children = Map.groupBy(saves, (save) => parents.get(save.id) ?? null);
  const kept = new Set(stay);
  for (const { id, year } of saves) {
    const parent = byId.get(parents.get(id) ?? "");
    const forks = parent !== undefined && children.get(parent.id)!.length > 1;
    if (parent?.year !== year || forks) kept.add(id);
    if (forks) kept.add(parent.id);
    if (children.has(id)) continue;
    let last: string | null = id;
    for (let i = 0; i < LAST_SAVES && last !== null; i++) {
      kept.add(last);
      last = parents.get(last) ?? null;
    }
  }
  return saves.flatMap(({ id, byWatch }) => (byWatch && !kept.has(id) ? [id] : []));
}
