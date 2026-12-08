import { cx } from "class-variance-authority";
import { Button } from "@/components/Button";
import { useIsCampaignAnalysisEnabled } from "@/features/campaign/analysis/useIsCampaignAnalysisEnabled";
import { useEu4History } from "@/features/eu4/analysis/store";
import { useEu4OpenSave } from "../../campaign";
import { startWatching, stopWatching, useEu4Watch } from "../../campaignWatch";
import type { WatchedFile } from "../../campaignWatch";

/** What a full store means for the player: the figures of new saves are not kept. */
export const STORAGE_FULL = "Storage full: new saves won't be here next visit";

/** The open file, if the browser can read it again, so it can be watched. */
export function useWatchable() {
  const open = useEu4OpenSave();
  if (open?.source.kind !== "local") return null;
  const { ref, entryId } = open.source;
  return ref.kind === "handle" && entryId !== null ? { open, name: ref.name } : null;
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
      onClick={() => startWatching(watchable.open, keepFigures)}
    >
      Watch {watchable.name}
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
