import type { SaveParents } from "@/features/campaign/lines";

/** The last saves of a line that the watch leaves, to go back to. */
const LAST_SAVES = 12;

/** A save of the campaign, by its registry entry. */
export type ThinnedSave = Readonly<{
  id: string;
  /** The game year of the save. */
  year: number;
  /** The name of the browser's copy. Null for a save that is gone with the page. */
  copy: string | null;
  /** The watch kept the copy by itself. Others stay. */
  byWatch: boolean;
}>;

/**
 * The saves of a campaign that the watch deletes again, once it has newer
 * ones. What stays of each line, which is a save that no other follows and all
 * that lead to it: its last copies, the first of each game year, and both sides
 * of each fork. Those without a parent in `parents` stay, and the open one.
 */
export function savesToThin(
  saves: readonly ThinnedSave[],
  parents: SaveParents,
  open: string | null,
): { id: string; copy: string }[] {
  const byId = new Map(saves.map((save) => [save.id, save]));
  const children = Map.groupBy(saves, (save) => parents.get(save.id) ?? null);
  const parentOf = ({ id }: ThinnedSave) => byId.get(parents.get(id) ?? "");
  const copyBefore = (save: ThinnedSave) => {
    let before = parentOf(save);
    while (before?.copy === null) before = parentOf(before);
    return before;
  };

  const stays = new Set([open]);
  for (const save of saves) {
    const parent = parentOf(save);
    if (parent && children.get(parent.id)!.length > 1) stays.add(save.id).add(parent.id);
    if (copyBefore(save)?.year !== save.year) stays.add(save.id);
    if (children.has(save.id)) continue;
    let last = save.copy === null ? copyBefore(save) : save;
    for (let i = 0; i < LAST_SAVES && last; i++) {
      stays.add(last.id);
      last = copyBefore(last);
    }
  }
  return saves.flatMap(({ id, copy, byWatch }) =>
    copy !== null && byWatch && !stays.has(id) ? [{ id, copy }] : [],
  );
}
