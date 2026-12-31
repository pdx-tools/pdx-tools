const ASSETS = "../../../../../../../assets/game/eu4";
const releaseFiles = import.meta.glob<true, string, string>(
  [
    "../../../../../../../assets/game/eu4/1.*/data.bin",
    "../../../../../../../assets/game/eu4/1.*/map/map.zip",
    "../../../../../../../assets/game/eu4/1.*/map/color-index.bin",
  ],
  { query: "?url", eager: true, import: "default" },
);

/** The URLs of the assets that show a save, by the release that wasm finds for it. */
export function releaseUrls(release: string) {
  const file = (path: string) => {
    const url = releaseFiles[`${ASSETS}/${release}/${path}`];
    if (!url) throw new Error(`The compiled EU4 ${release} assets lack ${path}`);
    return url;
  };
  return {
    data: file("data.bin"),
    map: file("map/map.zip"),
    provincesUniqueIndex: file("map/color-index.bin"),
  };
}
