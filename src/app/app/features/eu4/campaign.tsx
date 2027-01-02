import { syncKeptSaves } from "@/features/campaign/keptSaves";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import { useEffect, useMemo, useRef } from "react";
import { CampaignProvider } from "@/features/campaign/CampaignProvider";
import type { CampaignAdapter } from "@/features/campaign/useCampaignNav";
import type { OpenSave } from "@/features/campaign/types";
import { parseDate } from "@/lib/gameDate";
import { captureException } from "@/lib/captureException";
import { captureEu4Carry } from "./campaignCarry";
import { Eu4CampaignWatch, useEu4Watch } from "./campaignWatch";
import {
  useEu4Context,
  useEu4Meta,
  useEu4SaveInput,
  useEu4FileVersion,
  useSaveFilename,
  useServerSaveFile,
} from "./store";

export function useEu4OpenSave(): OpenSave | null {
  // Use the save on screen while its replacement loads.
  const input = useEu4SaveInput();
  const fileVersion = useEu4FileVersion();
  const meta = useEu4Meta();
  const name = useSaveFilename();
  const upload = useServerSaveFile();
  const uploaderId = upload?.user_id ?? null;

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
          : localSaveRegistry.sourceFor("eu4", input, fileVersion),
    };
  }, [meta, name, input, uploaderId, fileVersion]);
}

/** Bring back the campaign's kept saves, and keep the save on screen. */
function useKeptSaves(open: OpenSave | null) {
  const country = useEu4Meta().player_tag_name;
  const watching = useEu4Watch((state) => state.watching !== null);
  const store = useEu4Context();
  const synced = useRef<typeof store>(null);
  useEffect(() => {
    if (!open?.playthroughId) return;
    // A watched game writes many saves in an evening, all into the store of the save that the
    // player opened. Of them, only the one on screen when the player stops the watch is kept.
    if (watching && synced.current === store) return;
    synced.current = store;
    const { playthroughId, date, source } = open;
    syncKeptSaves({ playthroughId, date }, country, source).catch((error: unknown) => {
      // The storage is full or private, or the game writes the file now. The save is open all the same.
      if (!(error instanceof DOMException)) captureException(error, { tags: { msg: "keep-save" } });
    });
  }, [open, country, watching, store]);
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
  useKeptSaves(open);
  const adapter = useMemo(
    (): CampaignAdapter => ({
      completion: "after-navigation",
      captureCarry: async () => ({ game: "eu4", payload: await captureEu4Carry(store) }),
    }),
    [store],
  );

  return (
    <CampaignProvider open={open} adapter={adapter} loadError={loadError}>
      <Eu4CampaignWatch open={open} />
      {children}
    </CampaignProvider>
  );
}
