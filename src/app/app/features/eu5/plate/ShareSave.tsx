import { useState } from "react";
import { cx } from "class-variance-authority";
import ArrowDownTrayIcon from "@heroicons/react/24/outline/ArrowDownTrayIcon";
import ArrowUpTrayIcon from "@heroicons/react/24/outline/ArrowUpTrayIcon";
import CheckIcon from "@heroicons/react/24/outline/CheckIcon";
import LinkIcon from "@heroicons/react/24/outline/LinkIcon";
import { useCopyLink } from "@/features/saves/useCopyLink";
import { Link } from "@/components/Link";
import { Popover } from "@/components/Popover";
import { atlasButton, atlasCommitButton, atlasLineButton } from "@/components/atlas/buttons";
import { menuPanel } from "@/components/atlas/Menu";
import { topLineWords } from "@/components/atlas/TopLine";
import { useSession } from "@/features/account";
import { steamLoginHref } from "@/components/layout/auth/SteamButton";
import { hasFeature } from "@/lib/auth";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { SaveExistsError } from "@/lib/saveExistsError";
import { DISCORD_INVITE_URL } from "@/lib/links";
import { downloadData } from "@/lib/downloadData";
import { emitEvent } from "@/lib/events";
import { toast } from "@/lib/toast";
import { pdxApi } from "@/services/appApi";
import { useMapHistory } from "../history/context";
import {
  useEu5SaveInput,
  useEu5UploadedSaveId,
  useSaveFilename,
  useSetEu5UploadedSaveId,
} from "../store";
import styles from "./ShareSave.module.css";

/**
 * What Share can be, in the order a player meets them: a guest who
 * must sign in, a player outside the closed beta, a player who can share
 * this file, an upload in flight, and a save that has its permalink. A
 * permalink's visitor can download the file.
 */
type ShareState =
  | { kind: "guest" }
  | { kind: "closed-beta" }
  | { kind: "ready"; share: () => void }
  | { kind: "uploading"; progress: number; stage: "compressing" | "uploading" }
  | { kind: "shared"; saveId: string; origin: "session" }
  | { kind: "shared"; saveId: string; origin: "permalink"; download: SaveDownload };

/** A download of the shared file: its percent while it runs. */
type SaveDownload = { start: () => void; percent: number | null };

/**
 * The state of Share. The button holds it, outside the box it opens, so an
 * upload or a download that runs while the box is closed still lands.
 */
function useShareState(): ShareState {
  const session = useSession();
  const save = useEu5SaveInput();
  const filename = useSaveFilename();
  const uploadedSaveId = useEu5UploadedSaveId();
  const setUploadedSaveId = useSetEu5UploadedSaveId();
  const upload = pdxApi.eu5Saves.useAdd();
  const [progress, setProgress] = useState(0);
  const download = useSaveDownload(save.kind === "server" ? save.saveId : null, filename);

  // A save opened from its permalink is shared, but the visitor did not
  // share it.
  if (save.kind === "server") {
    return { kind: "shared", saveId: save.saveId, origin: "permalink", download };
  } else if (uploadedSaveId !== null) {
    return { kind: "shared", saveId: uploadedSaveId, origin: "session" };
  } else if (upload.isPending) {
    return {
      kind: "uploading",
      progress,
      // The mutation compresses in the first half and uploads in the second.
      stage: progress < 50 ? "compressing" : "uploading",
    };
  } else if (session.id === undefined) {
    return { kind: "guest" };
  } else if (!hasFeature(session, "eu5-upload")) {
    return { kind: "closed-beta" };
  }

  const share = () => {
    setProgress(0);
    upload.mutate(
      { save, filename, dispatch: setProgress },
      {
        onSuccess: (data) => setUploadedSaveId(data.save_id),
        // A save that is already uploaded is shared: show its permalink.
        onError: (error) =>
          error instanceof SaveExistsError
            ? setUploadedSaveId(error.saveId)
            : toast.error("Could not share the save", {
                description: getErrorMessage(error),
                duration: Infinity,
                closeButton: true,
              }),
      },
    );
  };

  return { kind: "ready", share };
}

/**
 * Share, in the top line. Sharing has no settings, so it takes no dialog: the
 * button opens one line that states the one consequence ("public permalink")
 * beside the one control that commits to it. While the upload runs, the
 * line's own hairline fills as the track, and when it lands the permalink and
 * its Copy button take the same line, so the eye that watched the track fill
 * is already where the link appears. The button carries the track too, for a
 * box that is closed.
 */
export function ShareSave() {
  const state = useShareState();
  const unavailable = !!useMapHistory()?.preview;
  const percent =
    state.kind === "uploading"
      ? state.progress
      : state.kind === "shared" && state.origin === "permalink"
        ? state.download.percent
        : null;
  return (
    <Popover>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={cx(atlasLineButton, "relative")}
          disabled={unavailable}
          title={unavailable ? "Available when the selected save has loaded" : undefined}
        >
          <ArrowUpTrayIcon className="size-4" />
          <span className={topLineWords}>Share</span>
          {percent !== null && <Track percent={percent} />}
        </button>
      </Popover.Trigger>
      <Popover.Content
        side="bottom"
        align="end"
        sideOffset={6}
        collisionPadding={8}
        aria-label="Share"
        className={cx(menuPanel, "w-80 max-w-[calc(100vw-16px)] py-1.5")}
      >
        <ShareRow state={state} unavailable={unavailable} />
      </Popover.Content>
    </Popover>
  );
}

function ShareRow({ state, unavailable }: { state: ShareState; unavailable: boolean }) {
  return (
    <div
      // A preview can start while the box is open, and then the map shows another save.
      inert={unavailable}
      className={cx(
        "relative flex min-h-11 items-center gap-2 px-3 py-1.5",
        unavailable && "opacity-50",
        state.kind === "shared" && state.origin === "session" && styles.landed,
      )}
    >
      {state.kind === "shared" ? (
        <Shared state={state} />
      ) : state.kind === "uploading" ? (
        <Uploading state={state} />
      ) : state.kind === "ready" ? (
        <Ready onShare={state.share} />
      ) : state.kind === "closed-beta" ? (
        <ClosedBeta />
      ) : (
        <Guest />
      )}
    </div>
  );
}

/** A hairline under its box that fills left to right in ink. */
function Track({ percent }: { percent: number }) {
  return (
    <span
      aria-hidden
      className={cx("absolute bottom-0 left-0 h-0.5 w-full bg-ink", styles.track)}
      style={{ transform: `scaleX(${Math.max(0.02, percent / 100)})` }}
    />
  );
}

const status = "min-w-0 flex-1 truncate text-[13px] text-ink-2";

function Ready({ onShare }: { onShare: () => void }) {
  return (
    <>
      <span className={status}>Public permalink</span>
      <button type="button" className={atlasCommitButton} onClick={onShare}>
        Share save
      </button>
    </>
  );
}

function Uploading({ state }: { state: Extract<ShareState, { kind: "uploading" }> }) {
  const percent = Math.round(state.progress);
  return (
    <>
      <span className={status} aria-live="polite" aria-atomic="true">
        {state.stage === "compressing"
          ? "Compressing"
          : state.progress >= 100
            ? "Finishing"
            : "Uploading"}
      </span>
      <span
        className="font-game-num text-[13px] text-ink tabular-nums"
        aria-label={`${percent} percent done`}
      >
        {percent}%
      </span>
      <Track percent={state.progress} />
    </>
  );
}

function Shared({ state }: { state: Extract<ShareState, { kind: "shared" }> }) {
  const path = `/eu5/saves/${state.saveId}`;
  // The row only renders in the game UI, which is always on the client.
  const url = new URL(path, window.location.origin).toString();
  const { copied, copy } = useCopyLink(path);

  const copyLabel = copied ? (
    <>
      <CheckIcon className="h-3.5 w-3.5" /> Copied
    </>
  ) : (
    "Copy link"
  );

  // On the permalink page the visitor is already on the link and did not
  // share the save, so the row offers a quiet copy and no commit. The
  // visitor does not have the file, so the row also offers it.
  if (state.origin === "permalink") {
    return (
      <>
        <button type="button" className={atlasButton} onClick={copy} aria-live="polite">
          {copied ? <CheckIcon className="h-4 w-4" /> : <LinkIcon className="h-4 w-4" />}
          {copied ? "Copied" : "Copy link"}
        </button>
        <DownloadSave download={state.download} />
      </>
    );
  }

  return (
    <>
      <Link
        to={path}
        target="_blank"
        variant="ghost"
        title={url}
        className="min-w-0 flex-1 truncate text-[13px] text-ink underline decoration-edge underline-offset-2 hover:decoration-ink"
      >
        Open permalink
      </Link>
      <button
        type="button"
        className={cx(copied ? atlasButton : atlasCommitButton, "w-24 shrink-0 justify-center")}
        onClick={copy}
        aria-live="polite"
      >
        {copyLabel}
      </button>
    </>
  );
}

/**
 * Download the shared save: the file, then restoring its original format.
 * The state lives with that of Share, outside the box.
 */
function useSaveDownload(saveId: string | null, filename: string): SaveDownload {
  const download = pdxApi.eu5Saves.useDownload();
  const [progress, setProgress] = useState(0);

  const start = () => {
    if (download.isPending || saveId === null) return;
    setProgress(0);
    download.mutate(
      // Round the progress, so that React renders only when the percent changes.
      { saveId, dispatch: (value) => setProgress(Math.round(value)) },
      {
        onSuccess: (data) => {
          emitEvent({ kind: "Save downloaded", game: "eu5" });
          downloadData(data, filename);
        },
        onError: (error) =>
          toast.error("Could not download the save", {
            description: getErrorMessage(error),
            duration: Infinity,
            closeButton: true,
          }),
      },
    );
  };

  return { start, percent: download.isPending ? Math.round(progress) : null };
}

/**
 * While the file downloads, the row's hairline is the track, as it is for
 * an upload. The button shows the percent in place of its label.
 */
function DownloadSave({ download: { start, percent } }: { download: SaveDownload }) {
  const pending = percent !== null;
  return (
    <>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {!pending ? "" : percent < 50 ? "Downloading" : "Preparing the save"}
      </span>
      <button
        type="button"
        className={cx(atlasButton, "min-w-[6.5rem]")}
        onClick={start}
        aria-disabled={pending}
        aria-label={pending ? `Downloading, ${percent} percent done` : undefined}
      >
        <ArrowDownTrayIcon className="h-4 w-4" />
        {pending ? (
          <span className="font-game-num text-[13px] tabular-nums">{percent}%</span>
        ) : (
          "Download"
        )}
      </button>
      {pending && <Track percent={percent} />}
    </>
  );
}

function ClosedBeta() {
  return (
    <>
      <span className={status}>Closed beta</span>
      <AskOnDiscord />
    </>
  );
}

/** Both steps into the beta, in order. An admin enables an account that has signed in. */
function Guest() {
  const returnTo = `${window.location.pathname}${window.location.search}`;
  return (
    <>
      <span className={status}>Closed beta</span>
      <a href={steamLoginHref(returnTo)} className={atlasButton}>
        Sign in
      </a>
      <AskOnDiscord />
    </>
  );
}

function AskOnDiscord() {
  return (
    <a href={DISCORD_INVITE_URL} target="_blank" rel="noreferrer" className={atlasButton}>
      Ask on Discord
    </a>
  );
}
