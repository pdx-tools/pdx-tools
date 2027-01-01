import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { UndoProvider } from "@/components/atlas/Undo";
import type { UndoView } from "@/components/atlas/Undo";
import type { Trail } from "@/components/panel/nav";
import { useLatest } from "@/hooks/useLatest";
import type { Eu5DateComponents, LastingFilter, Paint } from "@/wasm/wasm_eu5";
import { useMapHistory } from "./history/context";
import { usePanelNav } from "@/components/panel/nav";
import {
  useEu5Engine,
  useEu5Paint,
  useEu5SelectionState,
  useEu5Timelapse,
  useEu5TimelineDate,
} from "./store";

interface Eu5View extends UndoView {
  pick: { filter: LastingFilter; focus: number | undefined };
  mode: Paint;
  date: Eu5DateComponents;
  /** The keys of the pages, which a page keeps as Undo opens it again */
  path: number[];
  trail: Trail;
}

/** Undo for the plate and its panels. A preview or a recording holds the map, so it stands down. */
export function Eu5UndoProvider({ children }: { children: ReactNode }) {
  const engine = useEu5Engine();
  const selection = useEu5SelectionState();
  const date = useEu5TimelineDate();
  const mode = useEu5Paint();
  const isPreview = !!useMapHistory()?.preview;
  const isRecording = useEu5Timelapse().status !== "idle";
  const { trail, follow } = usePanelNav();

  const pick = {
    filter: selection?.filter ?? [],
    focus: selection?.focusedLocation,
  };

  const latest = useLatest(follow);

  return (
    <UndoProvider<Eu5View>
      save={engine}
      view={{ pick, mode, date, path: trail.steps.slice(1).map(({ key }) => key), trail }}
      disabled={isPreview || isRecording}
      map={engine.trigger}
      restore={async ({ pick, mode: paint, date, trail }) => {
        await engine.trigger.restoreView({ ...pick, paint, date });
        // The pages stand under the selection, so they come back once it has rendered.
        flushSync(() => {});
        flushSync(() => latest.current(trail));
      }}
    >
      {children}
    </UndoProvider>
  );
}
