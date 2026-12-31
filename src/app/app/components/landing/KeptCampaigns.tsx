import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { Dialog } from "@/components/Dialog";
import { forgetCampaign, keptCampaigns } from "@/features/campaign/keptSaves";
import type { KeptSave } from "@/features/campaign/keptSaves";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import { useEngineActions, useSaveFileInput } from "@/features/engine/engineStore";
import { formatLongDate } from "@/lib/gameDate";
import { captureException } from "@/lib/captureException";
import { pluralize } from "@/lib/format";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { toast } from "@/lib/toast";

/** The EU4 campaigns that this browser keeps, each to open at its newest save. */
export function KeptCampaigns() {
  const [campaigns, setCampaigns] = useState<KeptSave[][]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const { fileInput } = useEngineActions();
  const read = useCallback(() => keptCampaigns().then(setCampaigns).catch(captureException), []);
  // This page stays mounted behind the viewer, which keeps the saves that it opens.
  const viewing = useSaveFileInput() !== null;
  useEffect(() => {
    if (!viewing) void read();
  }, [viewing, read]);

  // Registered as a file that the player gives, a copy would compete with the game's own file.
  const open = (saves: KeptSave[]) => {
    const [newest] = localSaveRegistry.addKept(saves);
    fileInput({ kind: "eu4", data: newest.ref });
  };

  if (campaigns.length === 0) return null;
  return (
    // On a narrow page, the margin clears the .EU4 icon that hangs out of the drop box.
    <div className="-mb-6 w-full max-w-[26rem] min-w-0 justify-self-center max-lg:mt-8 lg:col-start-2">
      <h2 ref={heading} tabIndex={-1} className="px-2 text-sm text-gray-300 outline-none">
        Recent campaigns in this browser
      </h2>
      {/* Two and a half rows, so that a longer list shows that it scrolls. */}
      <ul className="mt-1 max-h-25 overflow-y-auto scheme-dark">
        {campaigns.map((saves) => {
          const [{ identity, country }] = saves;
          return (
            <li key={identity.playthroughId} className="flex h-10 items-center gap-1 text-base">
              <button
                type="button"
                className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-left hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2"
                onClick={() => open(saves)}
              >
                <span className="truncate font-semibold text-sky-300">{country}</span>{" "}
                <span className="shrink-0 tabular-nums">{formatLongDate(identity.date)}</span>
              </button>
              <ForgetCampaign
                saves={saves}
                onForget={read}
                // Radix then focuses the button that opened the dialog, unless it went with its row.
                onCloseAutoFocus={() => heading.current?.focus()}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ForgetCampaign({
  saves,
  onForget,
  onCloseAutoFocus,
}: {
  saves: KeptSave[];
  onForget: () => void;
  onCloseAutoFocus: () => void;
}) {
  const [{ identity, country }] = saves;
  // The date tells two campaigns of one country apart.
  const name = `${country} ${formatLongDate(identity.date)}`;
  const forget = async () => {
    try {
      await forgetCampaign(identity.playthroughId);
    } catch (error) {
      toast.error("Unable to forget the campaign", { description: getErrorMessage(error) });
    }
    // Also after an error, to show what is really there.
    onForget();
  };
  return (
    <Dialog>
      <Dialog.Trigger
        aria-label={`Forget ${name}`}
        className="h-full shrink-0 cursor-pointer rounded-md px-2 text-sm text-gray-300 hover:text-white focus-visible:outline-2 focus-visible:-outline-offset-2"
      >
        Forget
      </Dialog.Trigger>
      <Dialog.Content onCloseAutoFocus={onCloseAutoFocus}>
        <Dialog.Header>
          <Dialog.Title>Forget {name}?</Dialog.Title>
          <Dialog.Description>
            This deletes {pluralize("save", saves.length)} from this browser. The game&apos;s own
            files stay.
          </Dialog.Description>
        </Dialog.Header>
        <Dialog.Footer>
          <Dialog.Close asChild>
            <Button>Keep it</Button>
          </Dialog.Close>
          <Button variant="danger" onClick={() => void forget()}>
            Forget
          </Button>
        </Dialog.Footer>
      </Dialog.Content>
    </Dialog>
  );
}
