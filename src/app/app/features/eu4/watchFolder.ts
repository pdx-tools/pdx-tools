import type { PlaythroughId } from "@/features/campaign/types";

/** The game's save folder that the player watches, kept across page loads. */
export type WatchFolder = Readonly<{
  folder: FileSystemDirectoryHandle;
  /** The campaign that was open when the player chose the folder. */
  campaign: PlaythroughId;
  /** When the player chose the folder, in ms since the epoch. */
  begun: number;
  /**
   * When the game wrote the last save of the folder that was read, in ms since
   * the epoch: every save until then is kept. Null until the first look ends.
   */
  since: number | null;
}>;

const KEY = "eu4";

/** IndexedDB holds it, as only that stores a folder that the page can open again. */
async function withStore<T>(
  mode: IDBTransactionMode,
  request: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const opening = indexedDB.open("watch-folder", 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore("folders");
  const db = await settled(opening);
  try {
    return await settled(request(db.transaction("folders", mode).objectStore("folders")));
  } finally {
    db.close();
  }
}

const settled = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export const readWatchFolder = () =>
  withStore<WatchFolder | undefined>("readonly", (store) => store.get(KEY));

export const writeWatchFolder = (folder: WatchFolder) =>
  withStore("readwrite", (store) => store.put(folder, KEY));

export const forgetWatchFolder = () => withStore("readwrite", (store) => store.delete(KEY));
