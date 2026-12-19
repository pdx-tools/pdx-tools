import { Button } from "@/components/Button";
import { useEu4SaveInput } from "../../store";
import { AddSaves } from "./AddSaves";
import { useWatchable } from "./LiveStatus";

/**
 * True where a save that the game writes comes in only by a drop: the browser
 * can't read a file again to watch it. The page of an upload takes no drops.
 */
export function useDropsSaves() {
  const input = useEu4SaveInput();
  return input.kind !== "server" && !("showOpenFilePicker" in window);
}

/**
 * How a campaign of one save gets its next point, in the part of the plot
 * that other saves will fill. Watch is the primary action where the open file
 * can be read again.
 */
export function NextStep() {
  const watchable = useWatchable();
  const dropsSaves = useDropsSaves();
  return (
    <div className="flex max-w-80 flex-col items-center gap-3 rounded-md bg-white p-4 text-center text-sm text-gray-600 dark:bg-slate-900 dark:text-gray-300">
      <span className="flex flex-wrap justify-center gap-3">
        {watchable && (
          <Button variant="primary" onClick={watchable.start}>
            {watchable.label}
          </Button>
        )}
        <AddSaves primary={!watchable} />
      </span>
      {dropsSaves && <p>Or drop saves on the page.</p>}
      <p>The chart lasts until you close or reload this tab, or open another campaign.</p>
    </div>
  );
}
