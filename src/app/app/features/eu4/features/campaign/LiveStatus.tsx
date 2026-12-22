import { cx } from "class-variance-authority";
import { Button } from "@/components/Button";
import { isAbortError } from "@/lib/abortController";
import { toast } from "@/lib/toast";
import { useEu4OpenSave } from "../../campaign";
import { startWatching, stopWatching, useEu4Watch } from "../../campaignWatch";
import type { Watching as WatchState } from "../../campaignWatch";

/** How the campaign's save folder can be watched, or null where the browser can't, or for an upload. */
export function useWatchable() {
  const open = useEu4OpenSave();
  if (open?.source.kind !== "local" || !("showDirectoryPicker" in window)) return null;
  const { playthroughId } = open;
  if (playthroughId === null) return null;
  const start = async () => {
    try {
      const folder = await window.showDirectoryPicker({ id: "eu4-saves", mode: "read" });
      await startWatching(folder, playthroughId);
    } catch (error) {
      if (!isAbortError(error))
        toast.error("Can't watch the folder", { description: String(error) });
    }
  };
  return {
    label: "Watch save folder",
    note: "Keeps the last saves, and the first of each year.",
    start,
  };
}

/**
 * What the watched folder is doing, in the figure's foot. It describes the
 * folder, never the selected save. With one save, the plot offers Watch instead.
 */
export function LiveStatus() {
  const watching = useEu4Watch((state) => state.watching);
  const watchable = useWatchable();
  if (watching) return <Watching watching={watching} />;
  if (!watchable) return null;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Button className="h-8 shrink-0 px-3 py-0 text-sm font-normal" onClick={watchable.start}>
        {watchable.label}
      </Button>
      <span className="text-gray-600 dark:text-gray-300">{watchable.note}</span>
    </span>
  );
}

function Watching({ watching }: { watching: WatchState }) {
  const { lastWrite, unreadable } = watching;
  const time =
    lastWrite && new Date(lastWrite).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const status = unreadable
    ? "can't be read"
    : time
      ? `last write ${time}`
      : "waiting for the game to save";
  // Stop takes Watch's place and never moves; the name and status wrap beside it.
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Button className="h-8 shrink-0 px-3 py-0 text-sm font-normal" onClick={stopWatching}>
        Stop
      </Button>
      <span
        aria-hidden
        className={cx("size-2 shrink-0 rounded-full", unreadable ? "bg-amber-500" : "bg-sky-500")}
      />
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        {/* The dot says watching; the folder name is never cut. */}
        <span className="font-semibold break-all">
          <span className="sr-only">Watching </span>
          {watching.name}
        </span>
        <span
          role="status"
          className={
            unreadable ? "text-amber-700 dark:text-amber-400" : "text-gray-600 dark:text-gray-300"
          }
        >
          {status}
        </span>
      </span>
    </span>
  );
}
