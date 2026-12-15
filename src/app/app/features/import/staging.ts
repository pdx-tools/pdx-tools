/**
 * Saves that a program on this computer handed to the import page wait in
 * this browser's private files until the viewer opens them. The page that
 * receives them cannot be cross-origin isolated, so the saves cross to the
 * viewer through storage rather than memory.
 *
 * Each import is a folder `imports/<id>/<index>/<name>`: a folder per save,
 * since programs may send several saves of the same name. Whichever page uses
 * an import holds its lock for as long as the page lives; an import nobody
 * holds goes at the next sweep.
 */

/**
 * Long enough for the import page to hand its lock to the viewer, counted
 * from the last save it wrote.
 */
const SWEEP_AFTER_MS = 10 * 60 * 1000;

export const newImportId = () => crypto.randomUUID();

export const isImportId = (id: string) => /^[0-9a-f-]{36}$/.test(id);

async function importsDir(create: boolean) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle("imports", { create });
}

export async function importDir(id: string, create: boolean) {
  return (await importsDir(create)).getDirectoryHandle(id, { create });
}

export async function removeImport(id: string) {
  await (await importsDir(false)).removeEntry(id, { recursive: true });
}

/** Keep an import for as long as this page lives, once the lock is granted. */
export function holdImport(id: string) {
  return new Promise<void>((granted, refused) => {
    navigator.locks
      .request(`import ${id}`, () => {
        granted();
        return new Promise<never>(() => {});
      })
      .catch(refused);
  });
}

const notFound = (error: unknown) =>
  error instanceof DOMException && error.name === "NotFoundError";

const entriesOf = (dir: FileSystemDirectoryHandle) =>
  (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();

/** The saves of an import in the order they were sent, or null when it is gone. */
export async function stagedSaves(id: string): Promise<FileSystemFileHandle[] | null> {
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await importDir(id, false);
  } catch (error) {
    if (notFound(error)) return null;
    throw error;
  }
  const saves: [number, FileSystemFileHandle][] = [];
  for await (const [index, slot] of entriesOf(dir)) {
    if (slot.kind !== "directory") continue;
    for await (const [, file] of entriesOf(slot as FileSystemDirectoryHandle)) {
      if (file.kind === "file") saves.push([Number(index), file as FileSystemFileHandle]);
    }
  }
  return saves.sort(([a], [b]) => a - b).map(([, file]) => file);
}

/** Remove the imports that no page holds. */
export async function sweepImports() {
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await importsDir(false);
  } catch {
    // None yet, or a browser without private files, such as a private window.
    return;
  }
  const names: string[] = [];
  for await (const [name] of entriesOf(dir)) names.push(name);
  for (const name of names) {
    await navigator.locks.request(`import ${name}`, { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      const saves = await stagedSaves(name);
      // Another tab's sweep removed it already.
      if (saves === null) return;
      // A copy holds its lock before it creates the import, so one without saves was abandoned.
      const files = await Promise.all(saves.map((save) => save.getFile()));
      const written = Math.max(0, ...files.map((file) => file.lastModified));
      if (Date.now() - written >= SWEEP_AFTER_MS) await dir.removeEntry(name, { recursive: true });
    });
  }
}
