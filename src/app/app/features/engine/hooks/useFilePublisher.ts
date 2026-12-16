import type { FileKind } from "@/hooks/useFileDrop";
import { extensionType, useEngineActions } from "../engineStore";
import type { SaveGameInput } from "../engineStore";
import { localSaveInput, registerLocalSaves } from "@/features/campaign/localSaves";
import { localSaveName } from "@/features/campaign/types";
import type { LocalSaveRef } from "@/features/campaign/types";
import { captureException } from "@/lib/captureException";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { toast } from "@/lib/toast";

type AnalyzeInput = FileKind;

async function inputSaveGame(input: AnalyzeInput): Promise<SaveGameInput> {
  const game = extensionType(input.file.name);
  switch (game) {
    case "vic3":
    case "eu4": {
      if (input.kind === "handle") {
        const name = (await input.file.getFile()).name;
        return {
          kind: game,
          data: {
            kind: "handle",
            file: input.file,
            name,
          },
        };
      } else {
        return {
          kind: game,
          data: input,
        };
      }
    }
    case "eu5": {
      if (input.kind === "handle") {
        const name = (await input.file.getFile()).name;
        return {
          kind: "eu5",
          data: {
            kind: "handle",
            file: input.file,
            name,
          },
        };
      } else {
        return {
          kind: "eu5",
          data: input,
        };
      }
    }
    case "ck3":
    case "hoi4":
    case "imperator": {
      const file = input.kind === "handle" ? await input.file.getFile() : input.file;
      return {
        kind: game,
        file,
      };
    }
    default: {
      const file = input.kind === "handle" ? await input.file.getFile() : input.file;
      return {
        kind: game,
        file,
      };
    }
  }
}

type ResolvedFile = { input: AnalyzeInput; ref: LocalSaveRef; lastModified: number };

async function resolveFile(input: AnalyzeInput): Promise<ResolvedFile> {
  if (input.kind === "file") {
    return { input, ref: input, lastModified: input.file.lastModified };
  }
  const file = await input.file.getFile();
  const ref: LocalSaveRef = { kind: "handle", file: input.file, name: file.name };
  return { input, ref, lastModified: file.lastModified };
}

/**
 * Which save of several opens: the newest, or the last of an ordered
 * selection, such as saves a program sent oldest first.
 */
export type OpenChoice = "newest" | "last";

/** Register campaign files and return the candidate to open first. */
async function publishFiles(
  inputs: AnalyzeInput[],
  open: OpenChoice,
): Promise<SaveGameInput | null> {
  // One unreadable file must not block the other selected files.
  const results = await Promise.allSettled(inputs.map(resolveFile));
  const files = results.flatMap((x) => (x.status === "fulfilled" ? [x.value] : []));
  if (files.length === 0) {
    const failure = results.find((x) => x.status === "rejected");
    if (failure !== undefined) throw failure.reason;
  }
  const latest =
    open === "last"
      ? (files.at(-1) ?? null)
      : files.reduce<ResolvedFile | null>(
          (best, file) => (best === null || file.lastModified > best.lastModified ? file : best),
          null,
        );
  if (latest === null) return null;

  const game = extensionType(localSaveName(latest.ref));
  if (game !== "eu4" && game !== "eu5") {
    return inputSaveGame(latest.input);
  }

  const ofGame = files.filter((file) => extensionType(localSaveName(file.ref)) === game);
  const entries = await registerLocalSaves(
    game,
    ofGame.map((file) => file.ref),
  );
  // Use the registered reference to preserve the local entry ID.
  const opened = entries[ofGame.indexOf(latest)];
  return localSaveInput(game, opened.ref);
}

/** Drops and home-page selections open a save; sidebar additions only extend the campaign. */
export function useFilePublisher({ openSave = true }: { openSave?: boolean } = {}) {
  const { fileInput } = useEngineActions();
  return async (input: AnalyzeInput | AnalyzeInput[], open: OpenChoice = "newest") => {
    const save = await publishFiles(Array.isArray(input) ? input : [input], open);
    if (save === null || !openSave) return;
    fileInput(save);
  };
}

/**
 * Opens dropped or selected saves. A file that cannot be read or registered is
 * reported in a toast instead of rejecting, so callers can fire and forget.
 */
export function useSaveOpener() {
  const publishFile = useFilePublisher();
  return (input: AnalyzeInput | AnalyzeInput[], open?: OpenChoice) => {
    publishFile(input, open).catch((error: unknown) => {
      captureException(error);
      toast.error("Unable to open save", { description: getErrorMessage(error), duration: 5000 });
    });
  };
}
