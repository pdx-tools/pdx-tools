import { useEffect, useRef, useState } from "react";
import ChevronRightIcon from "@heroicons/react/16/solid/ChevronRightIcon";
import TrashIcon from "@heroicons/react/24/outline/TrashIcon";
import { cx } from "class-variance-authority";
import { InThisBrowser } from "@/features/campaign/InThisBrowser";
import { forgetCampaign, keptCampaigns } from "@/features/campaign/keptSaves";
import type { KeptCampaign } from "@/features/campaign/keptSaves";
import { isUnread, localSaveInput, localSaveRegistry } from "@/features/campaign/localSaves";
import { useEngineActions, useSaveFileInput } from "@/features/engine";
import { Flag } from "@/features/eu4/components/avatars";
import { formatLongDate } from "@/features/timeline/date";
import { captureException } from "@/lib/captureException";
import { formatMegabytes } from "@/lib/format";

const focusRing =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white";

/**
 * The campaigns that this browser keeps saves of, in the place of the
 * headline. `localStorage.kept` hides the headline before the first paint, so
 * it goes with the last campaign.
 */
export function KeptCampaigns() {
  const [campaigns, setCampaigns] = useState<readonly KeptCampaign[]>([]);
  // The sizes still grow.
  const [copying, setCopying] = useState(false);
  const viewing = useSaveFileInput() !== null;
  const listRef = useRef<HTMLDivElement>(null);

  // What the viewer kept shows once it closes.
  useEffect(() => {
    if (viewing) return;
    let left = false;
    const list = async (copying: boolean) => {
      const kept = await keptCampaigns();
      if (left) return;
      setCampaigns(kept);
      setCopying(copying);
      document.documentElement.toggleAttribute("data-kept", kept.length > 0);
      if (kept.length === 0) localStorage.removeItem("kept");
    };
    // Saves of the viewer that it still copies, or that it closed before it could.
    const unread = localSaveRegistry.entries().filter((x) => x.game === "eu4" && isUnread(x));
    void list(unread.length > 0);
    if (unread.length > 0)
      void Promise.all(unread.map((x) => localSaveRegistry.read(x.id))).then(() => list(false));
    return () => {
      left = true;
    };
  }, [viewing]);

  const forget = async ({ playthroughId }: KeptCampaign) => {
    await forgetCampaign(playthroughId);
    localSaveRegistry.remove("eu4", playthroughId);
    const kept = campaigns.filter((x) => x.playthroughId !== playthroughId);
    setCampaigns(kept);
    listRef.current?.focus();
    if (kept.length === 0) {
      document.documentElement.removeAttribute("data-kept");
      localStorage.removeItem("kept");
    }
  };

  return (
    <div ref={listRef} tabIndex={-1} className="outline-none">
      {campaigns.length > 0 && (
        <div className="absolute inset-0 flex flex-col justify-center">
          <h1 className="sr-only">Saves in this browser</h1>
          {/* A list that is cut ends in the middle of a row, so it shows that it goes on. */}
          <ul className="-mx-2 flex max-h-[calc(round(down,100%-3.25rem,3rem)+1.5rem)] min-h-0 flex-col overflow-y-auto scheme-dark">
            {campaigns.map((campaign) => (
              <CampaignRow
                key={campaign.playthroughId}
                campaign={campaign}
                copying={copying}
                onForget={forget}
              />
            ))}
          </ul>
          <p className="mt-2 shrink-0 text-sm text-gray-300">
            <InThisBrowser />
          </p>
        </div>
      )}
    </div>
  );
}

function CampaignRow({
  campaign,
  copying,
  onForget,
}: {
  campaign: KeptCampaign;
  copying: boolean;
  onForget: (campaign: KeptCampaign) => Promise<void>;
}) {
  const { fileInput } = useEngineActions();
  const { identity, tag, country, file } = campaign.latest;
  const [forgetting, setForgetting] = useState<"no" | "armed" | "now">("no");
  const armedAt = useRef(0);
  const size = formatMegabytes(campaign.size);

  const open = () => {
    const [entry] = localSaveRegistry.add("eu4", [{ identity, file, kept: true }]);
    fileInput(localSaveInput("eu4", entry.file));
    void navigator.storage.persist();
    // The browser asks for the folder only on a press.
    void import("@/features/eu4/campaignWatch").then((x) => x.resumeWatching({ ask: true }));
  };

  const pressForget = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (forgetting === "no") {
      // Safari does not focus a pressed button, and the blur turns it back.
      event.currentTarget.focus();
      armedAt.current = event.timeStamp;
      setForgetting("armed");
      return;
    }
    // The second press of a double-click or a double tap confirms nothing.
    if (event.detail > 1 || event.timeStamp - armedAt.current < 500) return;
    setForgetting("now");
    try {
      await onForget(campaign);
    } catch (error) {
      setForgetting("no");
      captureException(error);
    }
  };

  return (
    <li className="relative flex shrink-0 items-center gap-2">
      <button
        type="button"
        onClick={open}
        className={cx(
          "group flex h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md px-2 text-left hover:bg-white/10",
          focusRing,
        )}
      >
        <Flag tag={tag} name={country}>
          <Flag.Image size="compact" />
        </Flag>
        <span className="flex min-w-0 items-baseline gap-3">
          <span className="truncate font-semibold">{country}</span>
          <span className="shrink-0 text-base text-gray-300 tabular-nums">
            {formatLongDate(identity.date)}
          </span>
        </span>
        <ChevronRightIcon
          aria-hidden
          className="size-4 shrink-0 opacity-75 transition-transform group-hover:translate-x-0.5"
        />
      </button>
      <span className="w-11 shrink-0 sm:w-36">
        {!copying && (
          <button
            type="button"
            aria-label={
              forgetting === "no" ? `Forget ${country}, ${size}` : `Forget ${size} of ${country}`
            }
            disabled={forgetting === "now"}
            onClick={(event) => void pressForget(event)}
            onBlur={() => forgetting === "armed" && setForgetting("no")}
            onKeyDown={(event) => {
              if (event.key === "Escape") setForgetting("no");
              // A held Enter presses again and again.
              if (event.repeat) event.preventDefault();
            }}
            className={cx(
              // The target is as tall as the row, and the button is not.
              "ml-auto flex h-9 cursor-pointer items-center justify-end gap-2 rounded-md px-3 text-sm whitespace-nowrap tabular-nums after:absolute after:-inset-y-1 after:right-0 after:w-11",
              forgetting === "no"
                ? "relative text-gray-300 hover:bg-white/10 hover:text-white"
                : "absolute top-1.5 right-0 bg-rose-700 font-medium text-white hover:bg-rose-600 disabled:opacity-60",
              focusRing,
            )}
          >
            {forgetting === "no" ? (
              <>
                <span className="max-sm:hidden">{size}</span>
                <TrashIcon aria-hidden className="size-5" />
              </>
            ) : (
              `Forget ${size}`
            )}
          </button>
        )}
      </span>
    </li>
  );
}
