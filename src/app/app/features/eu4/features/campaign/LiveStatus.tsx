import { cx } from "class-variance-authority";
import { Button } from "@/components/Button";
import { useIsCampaignAnalysisEnabled } from "@/features/campaign/analysis/useIsCampaignAnalysisEnabled";
import { useEu4History } from "@/features/eu4/analysis/store";
import { isAbortError } from "@/lib/abortController";
import { toast } from "@/lib/toast";
import { useEu4OpenSave } from "../../campaign";
import { useEu4Meta } from "../../store";
import { startWatching, stopWatching, useEu4Watch } from "../../campaignWatch";
import type { WatchedFile } from "../../campaignWatch";

/** What a full store means for the player: the figures of new saves are not kept. */
export const STORAGE_FULL = "Storage full: new saves won't be here next visit";

/**
 * How the open save can be watched. Ironman saves to one file, so the watch
 * reads it again. Outside of ironman, autosaves go to other files, so the
 * watch follows the save folder, as it does for a file the page can't read again.
 */
export function useWatchable() {
  const open = useEu4OpenSave();
  const ironman = useEu4Meta().is_ironman;
  if (open?.source.kind !== "local" || open.source.entryId === null) return null;
  const { ref } = open.source;
  if ((!ironman || ref.kind !== "handle") && "showDirectoryPicker" in window) {
    const start = async (keepFigures: boolean) => {
      const folder = await window.showDirectoryPicker({
        id: "eu4-saves",
        mode: "read",
        startIn: ref.kind === "handle" ? ref.file : undefined,
      });
      await startWatching(open, keepFigures, folder);
    };
    return {
      label: "Watch save folder",
      start: (keepFigures: boolean) =>
        start(keepFigures).catch((error: unknown) => {
          if (!isAbortError(error))
            toast.error("Can't watch the folder", { description: String(error) });
        }),
    };
  }
  if (ref.kind !== "handle") return null;
  return {
    label: `Watch ${ref.name}`,
    start: (keepFigures: boolean) => startWatching(open, keepFigures),
  };
}

/**
 * What the watched file is doing, in the figure's foot. It describes the
 * file, never the selected save. Watch is offered here only beside a chart;
 * without one, the next step offers it.
 */
export function LiveStatus() {
  const watching = useEu4Watch((state) => state.watching);
  const watchable = useWatchable();
  const keepFigures = useIsCampaignAnalysisEnabled();
  if (watching) return <Watching watching={watching} />;
  if (!watchable) return null;
  return (
    <Button
      className="h-8 px-3 py-0 text-sm font-normal"
      onClick={() => watchable.start(keepFigures)}
    >
      {watchable.label}
    </Button>
  );
}

/** The watched file under the narrow sheet's step, which has no foot of its own. */
export function WatchFoot() {
  const watching = useEu4Watch((state) => state.watching);
  if (!watching) return null;
  return (
    <div className="sticky bottom-0 -mx-4 mt-4 border-t border-gray-200 bg-white px-4 py-2 text-sm dark:border-slate-700 dark:bg-slate-900">
      <Watching watching={watching} />
    </div>
  );
}

function Watching({ watching }: { watching: WatchedFile }) {
  const full = useEu4History(
    (state) => state.stored?.campaignId === watching.playthroughId && state.stored.state === "full",
  );
  const lastWrite = new Date(watching.lastWrite).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  const status = watching.unreadable
    ? "can't be read"
    : watching.writing
      ? "being written, trying again when it changes"
      : watching.figuresError
        ? "new figures aren't saved"
        : full
          ? STORAGE_FULL
          : watching.firstWriteRead
            ? `last write ${lastWrite}`
            : "waiting for the game to save";
  const trouble = watching.unreadable || watching.writing || !!watching.figuresError || full;
  // Stop takes Watch's place and never moves; the name and status wrap beside it.
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Button className="h-8 shrink-0 px-3 py-0 text-sm font-normal" onClick={stopWatching}>
        Stop
      </Button>
      <span
        aria-hidden
        className={cx("size-2 shrink-0 rounded-full", trouble ? "bg-amber-500" : "bg-sky-500")}
      />
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        {/* The dot says watching; the file name is never cut. */}
        <span className="font-semibold break-all">
          <span className="sr-only">Watching </span>
          {watching.name}
        </span>
        <span
          role="status"
          title={watching.figuresError ?? undefined}
          className={
            trouble ? "text-amber-700 dark:text-amber-400" : "text-gray-600 dark:text-gray-300"
          }
        >
          {status}
        </span>
      </span>
    </span>
  );
}
