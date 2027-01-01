import { useMemo } from "react";
import type { ReactNode } from "react";
import type { DateComponents } from "@/lib/gameDate";
import { CampaignProvider } from "./CampaignProvider";
import { localSaveRegistry } from "./localSaves";
import type { CampaignCarry } from "./transitions";
import { localSaveName } from "./types";
import type { LocalSaveRef, OpenSave, PlaythroughId } from "./types";
import type { CampaignAdapter } from "./useCampaignNav";

/** The campaign of a game whose saves have no uploads. The props stay the same between renders. */
export function LocalCampaignProvider({
  game,
  playthroughId,
  multiplayer,
  date,
  input,
  file,
  captureCarry,
  step,
  children,
}: {
  game: OpenSave["game"];
  playthroughId: PlaythroughId | null;
  multiplayer: boolean;
  date: DateComponents;
  input: LocalSaveRef;
  /** What `input` was read as */
  file: File;
  captureCarry: () => CampaignCarry;
  step: (save: LocalSaveRef) => Promise<void>;
  children: ReactNode;
}) {
  const open = useMemo(
    (): OpenSave | null =>
      playthroughId && {
        game,
        playthroughId,
        multiplayer,
        date,
        name: localSaveName(input),
        source: localSaveRegistry.sourceFor(game, input, file),
      },
    [game, playthroughId, multiplayer, date, input, file],
  );
  const adapter = useMemo(
    (): CampaignAdapter => ({
      completion: "before-navigation",
      captureCarry,
      prepare: async (target) => {
        if (target.kind === "local") await step(target.ref);
      },
    }),
    [captureCarry, step],
  );
  return (
    <CampaignProvider open={open} adapter={adapter}>
      {children}
    </CampaignProvider>
  );
}
