import { useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { sameFileVersion } from "@/features/campaign/types";
import type { FileVersion, LocalSaveRef } from "@/features/campaign/types";
import { useEu4FileVersion, useEu4SaveInput } from "../../store";
import { startUploads } from "./uploadQueue";

/** A local save as it was read. */
export type UploadSource = Readonly<{
  ref: LocalSaveRef;
  /** The size and time of the file that was read. */
  version: FileVersion | null;
}>;

/** The save on screen, or null for an uploaded one. */
export function useOpenLocalSave(): UploadSource | null {
  const input = useEu4SaveInput();
  const version = useEu4FileVersion();
  return useMemo(
    () => (input.kind === "server" ? null : { ref: input, version }),
    [input, version],
  );
}

/** The file of a save, if it still is the one that was read. */
async function sourceFile({ ref, version }: UploadSource): Promise<File> {
  if (ref.kind === "file") return ref.file;
  const file = await ref.file.getFile();
  if (version === null || !sameFileVersion(file, version)) {
    throw new Error("The save file changed on disk after it was opened. Open the save again.");
  }
  return file;
}

/** Upload saves, oldest first. The AAR goes to the last one. */
export function useUploadSaves(saves: readonly UploadSource[]) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (aar: string) => {
      const files = await Promise.all(saves.map(sourceFile));
      const last = files.length - 1;
      void startUploads(
        files.map((file, i) => (i === last ? { file, aar } : { file })),
        queryClient,
      );
    },
  });
}
