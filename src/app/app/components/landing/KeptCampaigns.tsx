import { useEffect, useRef, useState } from "react";
import ChevronRightIcon from "@heroicons/react/16/solid/ChevronRightIcon";
import TrashIcon from "@heroicons/react/24/outline/TrashIcon";
import { cx } from "class-variance-authority";
import { InThisBrowser } from "@/features/campaign/InThisBrowser";
import { forgetCampaign, keptCampaigns } from "@/features/campaign/keptSaves";
import type { KeptCampaign } from "@/features/campaign/keptSaves";
import { localSaveInput, localSaveRegistry } from "@/features/campaign/localSaves";
import { useEngineActions, useSaveFileInput } from "@/features/engine";
import { Flag } from "@/features/eu4/components/avatars";
import { formatLongDate } from "@/features/timeline/date";
import { captureException } from "@/lib/captureException";
import { formatFloat } from "@/lib/format";

const megabytes = (bytes: number) => `${formatFloat(bytes / 1e6, bytes < 1e7 ? 1 : 0)} MB`;

const focusRing =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white";

/**
 * The campaigns that this browser keeps saves of, in the place of the
 * headline. `localStorage.kept` hides the headline before the first paint, so
 * it goes with the last campaign.
 */
export function KeptCampaigns() {
  const [campaigns, setCampaigns] = useState<readonly KeptCampaign[]>([]);
  const viewing = useSaveFileInput() !== null;
  const listRef = useRef<HTMLDivElement>(null);

  // What the viewer kept shows once it closes.
  useEffect(() => {
    if (viewing) return;
    let left = false;
    void keptCampaigns().then((kept) => {
      if (!left) setCampaigns(kept);
      document.documentElement.toggleAttribute("data-kept", kept.length > 0);
      if (kept.length === 0) localStorage.removeItem("kept");
    });
    return () => {
      left = true;
    };
  }, [viewing]);

  const forget = async ({ playthroughId }: KeptCampaign) => {
    await forgetCampaign(playthroughId);
    localSaveRegistry.remove("eu4", playthroughId);
    const kept = campaigns.filter((x) => x.playthroughId !== playthroughId);
    setCampaigns(kept);
    if (kept.length > 0) {
      listRef.current?.focus();
    } else {
      document.documentElement.removeAttribute("data-kept");
      localStorage.removeItem("kept");
    }
  };

  if (campaigns.length === 0) return null;
  return (
    <div
      ref={listRef}
      tabIndex={-1}
      className="absolute inset-0 flex flex-col justify-center outline-none"
    >
      <h1 className="sr-only">Saves in this browser</h1>
      <ul className="-mx-2 flex min-h-0 flex-col overflow-y-auto">
        {campaigns.map((campaign) => (
          <CampaignRow key={campaign.playthroughId} campaign={campaign} onForget={forget} />
        ))}
      </ul>
      <p className="mt-2 shrink-0 text-sm text-gray-300">
        <InThisBrowser />
      </p>
    </div>
  );
}

function CampaignRow({
  campaign,
  onForget,
}: {
  campaign: KeptCampaign;
  onForget: (campaign: KeptCampaign) => Promise<void>;
}) {
  const { fileInput } = useEngineActions();
  const { identity, tag, country, file } = campaign.latest;
  const [forgetting, setForgetting] = useState<"no" | "armed" | "now">("no");
  const size = megabytes(campaign.size);

  const open = () => {
    const [entry] = localSaveRegistry.add("eu4", [{ identity, file, kept: true }]);
    fileInput(localSaveInput("eu4", entry.file));
    void navigator.storage.persist();
    // The browser asks for the folder only on a press.
    void import("@/features/eu4/campaignWatch").then((x) => x.resumeWatching({ ask: true }));
  };

  const pressForget = async (button: HTMLButtonElement) => {
    if (forgetting === "no") {
      // Safari does not focus a pressed button, and the blur turns it back.
      button.focus();
      setForgetting("armed");
      return;
    }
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
        <button
          type="button"
          aria-label={
            forgetting === "no" ? `Forget ${country}, ${size}` : `Forget ${size} of ${country}`
          }
          disabled={forgetting === "now"}
          onClick={(event) => void pressForget(event.currentTarget)}
          onBlur={() => forgetting === "armed" && setForgetting("no")}
          onKeyDown={(event) => event.key === "Escape" && setForgetting("no")}
          className={cx(
            "ml-auto flex h-11 cursor-pointer items-center justify-end gap-2 rounded-md px-3 text-sm whitespace-nowrap tabular-nums",
            forgetting === "no"
              ? "text-gray-300 hover:bg-white/10 hover:text-white"
              : "absolute top-0.5 right-0 bg-rose-700 font-medium text-white hover:bg-rose-600 disabled:opacity-60",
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
      </span>
    </li>
  );
}
