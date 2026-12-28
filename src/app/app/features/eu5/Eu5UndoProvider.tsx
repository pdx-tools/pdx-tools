import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { UndoProvider } from "@/components/atlas/Undo";
import type { UndoView } from "@/components/atlas/Undo";
import type { Trail } from "@/components/panel/nav";
import { dequal } from "@/lib/dequal";
import { sameDate } from "@/lib/gameDate";
import type { Eu5DateComponents, LastingFilter, MapMode } from "@/wasm/wasm_eu5";
import { useMapHistory } from "./history/context";
import { usePanelNav } from "./panel";
import {
  useEu5Engine,
  useEu5MapMode,
  useEu5SelectionState,
  useEu5Timelapse,
  useEu5TimelineDate,
} from "./store";

interface Eu5View extends UndoView {
  pick: { filter: LastingFilter; focusedLocation: number | null };
  mode: MapMode;
  date: Eu5DateComponents;
  /** The keys of the pages, which a page keeps as Undo opens it again */
  path: number[];
  trail: Trail;
}

/** Undo for the plate and its panels. A preview or a recording holds the map, so it stands down. */
export function Eu5UndoProvider({ children }: { children: ReactNode }) {
  const engine = useEu5Engine();
  const selection = useEu5SelectionState();
  const mode = useEu5MapMode();
  const date = useEu5TimelineDate();
  const isPreview = !!useMapHistory()?.preview;
  const isRecording = useEu5Timelapse().status !== "idle";
  const { trail, follow } = usePanelNav();

  const pick = {
    filter: selection?.filter ?? [],
    focusedLocation: selection?.focusedLocation ?? null,
  };

  const latest = useRef(follow);
  useLayoutEffect(() => {
    latest.current = follow;
  });

  return (
    <UndoProvider<Eu5View>
      save={engine}
      view={{ pick, mode, date, path: trail.steps.map(({ key }) => key), trail }}
      disabled={isPreview || isRecording}
      map={engine.trigger}
      restore={async (view) => {
        const { trigger } = engine;
        trigger.pauseTimeline();
        const isPick = !dequal(view.pick, pick);
        if (isPick || view.mode !== mode)
          await trigger.restoreCampaignView(
            { mapMode: view.mode, ...view.pick, isSameSave: true },
            isPick,
          );
        if (!sameDate(engine.getState().timelineDate, view.date))
          trigger.setTimelineDate(view.date);
        // The pages stand under the selection, so they come back once it has rendered.
        flushSync(() => {});
        flushSync(() => latest.current(view.trail));
      }}
    >
      {children}
    </UndoProvider>
  );
}
