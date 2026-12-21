import type { CampaignSave } from "./types";

/**
 * The save that each local save was played on from, by registry entry. Null
 * for a save that no other one leads to. A save that is missing has no known
 * place yet.
 */
export type SaveParents = ReadonlyMap<string, string | null>;

/** Saves that were played on from an older one beside the open line. */
export type OtherLine = Readonly<{
  /** The save that the line left from, or null when there is none. */
  from: CampaignSave | null;
  /** The saves after that one, by date. */
  saves: readonly CampaignSave[];
}>;

/** How the saves of a campaign follow from each other. A player who goes back starts a line. */
export type CampaignLines = Readonly<{
  /** The registry entry that names the open line, or null when no save has a known place. */
  key: string | null;
  /**
   * The open line by date, with the past that it shares with others. Saves
   * without a known place, such as uploads without a copy, are on it.
   */
  open: readonly CampaignSave[];
  /** The one that the game wrote last is first. */
  others: readonly OtherLine[];
  /** The saves that lead to the open save, then that save. Empty when its place is not known. */
  past: readonly CampaignSave[];
}>;

type Node = {
  save: CampaignSave;
  parent: Node | null;
  children: Node[];
  /** When the game last wrote this save or one played on from it. */
  last: number;
};

function pathTo(node: Node): Node[] {
  const path = [node];
  while (path[0].parent !== null) path.unshift(path[0].parent);
  return path;
}

/** The saves played on from a node, on the line that was played last. */
function onward(node: Node): Node[] {
  const path: Node[] = [];
  let children = node.children;
  while (children.length > 0) {
    const next = children.reduce((a, b) => (b.last >= a.last ? b : a));
    path.push(next);
    children = next.children;
  }
  return path;
}

/**
 * Lay out the saves, which are in date order, by line. The open line is that
 * of `key` while it holds the open save, so a save of the past that lines
 * share does not change it. A `key` that is gone gives the line written last.
 */
export function linesOf(
  saves: readonly CampaignSave[],
  parents: SaveParents,
  key: string | null,
): CampaignLines {
  const nodes = new Map<string, Node>();
  for (const save of saves) {
    const { entryId } = save.source;
    if (entryId !== null && parents.has(entryId))
      nodes.set(entryId, { save, parent: null, children: [], last: save.written });
  }
  const placed = [...nodes.values()];
  if (placed.length === 0) return { key: null, open: saves, others: [], past: [] };
  for (const [entryId, node] of nodes) {
    node.parent = nodes.get(parents.get(entryId) ?? "") ?? null;
    node.parent?.children.push(node);
  }
  for (const node of placed.toReversed()) {
    if (node.parent) node.parent.last = Math.max(node.parent.last, node.last);
  }

  const latest = placed.reduce((a, b) => (b.save.written >= a.save.written ? b : a));
  let named = nodes.get(key ?? "") ?? latest;
  let line = [...pathTo(named), ...onward(named)];
  const open = placed.find((x) => x.save.isOpen);
  if (open && !line.includes(open)) {
    named = open;
    line = [...pathTo(open), ...onward(open)];
  }

  const taken = new Set(line);
  const others: { from: Node | null; nodes: Node[] }[] = [];
  for (const node of placed) {
    if (taken.has(node)) continue;
    const own = [node, ...onward(node)];
    for (const x of own) taken.add(x);
    others.push({ from: node.parent, nodes: own });
  }
  const beside = new Set(others.flatMap((x) => x.nodes.map((node) => node.save)));
  return {
    key: named.save.source.entryId,
    open: saves.filter((save) => !beside.has(save)),
    others: others
      .sort((a, b) => b.nodes[0].last - a.nodes[0].last)
      .map(({ from, nodes }) => ({ from: from?.save ?? null, saves: nodes.map((x) => x.save) })),
    past: open ? pathTo(open).map((x) => x.save) : [],
  };
}
