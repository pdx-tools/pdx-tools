const urls = import.meta.glob<true, string, string>(
  "../../../../../assets/game/hoi4/*/flags/flags-*.webp",
  { query: "?url", eager: true, import: "default" },
);

const byName = new Map(
  Object.entries(urls).map(([path, url]) => [path.split("/hoi4/")[1], url] as const),
);

/** An atlas of flags is loaded once a flag of it shows. */
export const flagAtlas = (version: string, atlas: number) =>
  byName.get(`${version}/flags/flags-${String(atlas).padStart(2, "0")}.webp`);
