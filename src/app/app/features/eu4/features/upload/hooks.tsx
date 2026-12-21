import { localSaveRegistry } from "@/features/campaign/localSaves";
import { useEu4SaveInput } from "../../store";

/**
 * The file of the save on screen, which is the browser's own copy once there
 * is one, or null for an uploaded save.
 */
export function useOpenLocalSave(): File | null {
  const input = useEu4SaveInput();
  const entries = localSaveRegistry.useEntries();
  if (input.kind === "server") return null;
  const { entryId } = localSaveRegistry.sourceFor(input.file);
  return entries.find((x) => x.id === entryId)?.file ?? input.file;
}
