import type { FileKind } from "@/hooks/useFileDrop";
import { extensionType, useEngineActions } from "../engineStore";
import type { SaveGameInput } from "../engineStore";
import { compareWritten } from "@/features/campaign/keptSaves";
import { localSaveInput, localSaveRegistry } from "@/features/campaign/localSaves";
import { captureException } from "@/lib/captureException";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { toast } from "@/lib/toast";

/**
 * The files of a selection, without those that can't be read, unless that is
 * all of them. A `File` keeps to what the game wrote by now: a later write
 * makes it unreadable.
 */
export async function selectedFiles(inputs: readonly FileKind[]): Promise<File[]> {
  const results = await Promise.allSettled(
    inputs.map(async (x) => (x.kind === "handle" ? x.file.getFile() : x.file)),
  );
  const files = results.flatMap((x) => (x.status === "fulfilled" ? [x.value] : []));
  const failure = results.find((x) => x.status === "rejected");
  if (files.length === 0 && failure !== undefined) throw failure.reason;
  return files;
}

/**
 * Which save of several opens: the newest, or the first of an ordered
 * selection, such as the save a program sent first.
 */
export type OpenChoice = "newest" | "first";

/** Register campaign files and return the candidate to open first. */
async function publishFiles(inputs: FileKind[], open: OpenChoice): Promise<SaveGameInput | null> {
  const files = await selectedFiles(inputs);
  if (files.length === 0) return null;
  if (open === "newest") files.sort((a, b) => b.lastModified - a.lastModified);
  const [opened] = files;

  const game = extensionType(opened.name);
  if (game === "vic3") return { kind: game, data: { kind: "file", file: opened } };
  if (game !== "eu4" && game !== "eu5") return { kind: game, file: opened };
  const saves = localSaveRegistry.register(
    game,
    files.filter((file) => extensionType(file.name) === game),
  );
  const tied = saves.filter(({ entry }) => entry.file.lastModified === opened.lastModified);
  if (open === "newest" && tied.length > 1) {
    // A copy can give all saves one time. Then the date in the save tells which is the newest.
    const latest = (await Promise.all(tied.map((x) => x.read)))
      .flatMap((entry) => (entry?.identity ? [{ ...entry, identity: entry.identity }] : []))
      .sort(compareWritten)
      .at(-1);
    if (latest) return localSaveInput(game, latest.file);
  }
  return localSaveInput(game, opened);
}

/** Register dropped or selected saves, and open one of them. */
export function useFilePublisher() {
  const { fileInput } = useEngineActions();
  return async (input: FileKind | FileKind[], open: OpenChoice = "newest") => {
    const save = await publishFiles(Array.isArray(input) ? input : [input], open);
    if (save === null) return;
    fileInput(save);
  };
}

/**
 * Opens dropped or selected saves. A file that cannot be read or registered is
 * reported in a toast instead of rejecting, so callers can fire and forget.
 */
export function useSaveOpener() {
  const publishFile = useFilePublisher();
  return (input: FileKind | FileKind[], open?: OpenChoice) => {
    publishFile(input, open).catch((error: unknown) => {
      captureException(error);
      toast.error("Unable to open save", { description: getErrorMessage(error), duration: 5000 });
    });
  };
}
