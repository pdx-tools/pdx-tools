import { fold } from "@/lib/fold";
import type { SearchEntry } from "@/wasm/wasm_hoi4";

export interface SearchResult extends SearchEntry {
  /** The name that was found, where it is not the one that shows: "Germany" for the German Reich */
  found: string | null;
}

/** How many of a kind a search gives. Most names of countries are short, so a query finds many. */
const MOST = { war: 4, country: 6, city: 4 } as const;

/** Finds entries by any of their names: an exact one, then those that start with the query. */
export function searchIn(entries: readonly SearchEntry[]) {
  const folded = entries.map((entry) => ({
    entry,
    names: [entry.name, ...entry.names].map((name) => ({ name, text: fold(name) })),
  }));
  return (query: string): SearchResult[] => {
    const wanted = fold(query.trim());
    if (!wanted) return [];
    // The words of "axis comintern" find "Axis – Comintern".
    const words = wanted.split(/\s+/);
    const rank = (text: string) => {
      if (text === wanted) return 0;
      if (text.startsWith(wanted)) return 1;
      return words.every((word) => text.includes(word)) ? 2 : 3;
    };
    const hits = folded
      .flatMap(({ entry, names }) => {
        const [best] = names
          .map(({ name, text }) => ({ name, rank: rank(text) }))
          .sort((a, b) => a.rank - b.rank);
        const found = best.name === entry.name ? null : best.name;
        return best.rank < 3 ? { rank: best.rank, result: { ...entry, found } } : [];
      })
      .sort((a, b) => a.rank - b.rank)
      .map(({ result }) => result);
    return Object.entries(MOST).flatMap(([kind, most]) =>
      hits.filter((hit) => hit.kind === kind).slice(0, most),
    );
  };
}
