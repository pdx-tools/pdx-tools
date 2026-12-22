import { holdCopies, keptSaves } from "@/features/campaign/keptSaves";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import { useEffect, useMemo, useState } from "react";
import { CampaignProvider } from "@/features/campaign/CampaignProvider";
import type { CampaignAdapter } from "@/features/campaign/useCampaignNav";
import type { OpenSave, PlaythroughId } from "@/features/campaign/types";
import { parseDate } from "@/features/timeline/date";
import { captureEu4Carry } from "./campaignCarry";
import { Eu4CampaignWatch } from "./campaignWatch";
import { useSaveParents } from "./saveTree";
import { getEu4Worker } from "./worker/getEu4Worker";
import {
  useEu4Context,
  useEu4Meta,
  useEu4SaveInput,
  useSaveFilename,
  useServerSaveFile,
} from "./store";

export function useEu4OpenSave(): OpenSave | null {
  // Use the save on screen while its replacement loads.
  const input = useEu4SaveInput();
  const meta = useEu4Meta();
  const name = useSaveFilename();
  const upload = useServerSaveFile();
  const uploaderId = upload?.user_id ?? null;
  const entryId = localSaveRegistry.useEntryId(input.kind === "server" ? null : input.file);

  return useMemo((): OpenSave | null => {
    const date = parseDate(meta.date);
    // EU4 metadata campaign IDs can change within one playthrough.
    const { playthroughId } = meta;
    if (date === null || playthroughId === null) return null;
    return {
      game: "eu4",
      playthroughId,
      multiplayer: meta.multiplayer,
      date,
      name,
      source:
        input.kind === "server"
          ? { kind: "upload", saveId: input.saveId, uploaderId }
          : { kind: "local", file: input.file, entryId },
    };
  }, [meta, name, input, uploaderId, entryId]);
}

/**
 * List what the browser keeps of the open campaign, and read the open save
 * from its copy. True once the campaign is listed.
 */
function useKeptCampaign(open: OpenSave | null): boolean {
  const playthroughId = open?.playthroughId ?? null;
  const [listed, setListed] = useState<PlaythroughId | null>(null);
  useEffect(() => {
    if (playthroughId === null) return;
    return holdCopies(playthroughId);
  }, [playthroughId]);
  useEffect(() => {
    if (playthroughId === null) return;
    let left = false;
    void keptSaves(playthroughId).then((saves) => {
      if (left) return;
      localSaveRegistry.add(
        "eu4",
        saves.map(({ copyName, ...save }) => ({ ...save, kept: copyName })),
      );
      setListed(playthroughId);
    });
    return () => {
      left = true;
    };
  }, [playthroughId]);

  const local = open?.source.kind === "local" ? open.source : null;
  const entry = localSaveRegistry.useEntries().find((x) => x.id === local?.entryId);
  const file = local?.file ?? null;
  const copy = entry?.kept ? entry.file : null;
  useEffect(() => {
    // The game can write over the file that the save was read from.
    if (file && copy && file !== copy) void getEu4Worker().eu4UseCopy(file, copy);
  }, [file, copy]);
  return playthroughId !== null && listed === playthroughId;
}

export function Eu4CampaignProvider({
  loadError,
  children,
}: {
  /** A failed load keeps the current save visible. */
  loadError: unknown;
  children: React.ReactNode;
}) {
  const store = useEu4Context();
  const open = useEu4OpenSave();
  const listed = useKeptCampaign(open);
  const parents = useSaveParents(open);
  const adapter = useMemo(
    (): CampaignAdapter => ({
      completion: "after-navigation",
      captureCarry: async () => ({ game: "eu4", payload: await captureEu4Carry(store) }),
    }),
    [store],
  );

  return (
    <CampaignProvider open={open} adapter={adapter} loadError={loadError} parents={parents}>
      <Eu4CampaignWatch open={open} listed={listed} />
      {children}
    </CampaignProvider>
  );
}
