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

type ResolvedFile = { file: File; ref: LocalSaveRef };

async function resolveFile(input: AnalyzeInput): Promise<ResolvedFile> {
  if (input.kind === "file") {
    return { file: input.file, ref: input };
  }
  const file = await input.file.getFile();
  return { file, ref: { kind: "handle", file: input.file, name: file.name } };
}

/**
 * Which save of several opens: the newest, or the first of an ordered
 * selection, such as the save a program sent first.
 */
export type OpenChoice = "newest" | "first";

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
    open === "first"
      ? (files[0] ?? null)
      : files.reduce<ResolvedFile | null>(
          (best, next) =>
            best === null || next.file.lastModified > best.file.lastModified ? next : best,
          null,
        );
  if (latest === null) return null;

  const game = extensionType(localSaveName(latest.ref));
  if (game === "ck3" || game === "imperator") return { kind: game, file: latest.file };
  if (game === "vic3") return { kind: game, data: latest.ref };

  const ofGame = files.filter((file) => extensionType(localSaveName(file.ref)) === game);
  const entries = await registerLocalSaves(
    game,
    ofGame.map((file) => file.ref),
  );
  // Use the registered reference to preserve the local entry ID.
  const opened = entries[ofGame.indexOf(latest)];
  return localSaveInput(game, opened.ref);
}

/** Register dropped or selected saves, and open one of them. */
export function useFilePublisher() {
  const { fileInput } = useEngineActions();
  return async (input: AnalyzeInput | AnalyzeInput[], open: OpenChoice = "newest") => {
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
  return (input: AnalyzeInput | AnalyzeInput[], open?: OpenChoice) => {
    publishFile(input, open).catch((error: unknown) => {
      captureException(error);
      toast.error("Unable to open save", { description: getErrorMessage(error), duration: 5000 });
    });
  };
}
