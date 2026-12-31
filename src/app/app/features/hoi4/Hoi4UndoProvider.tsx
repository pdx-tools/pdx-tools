import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { UndoProvider } from "@/components/atlas/Undo";
import type { UndoView } from "@/components/atlas/Undo";
import { usePanelNav } from "@/components/panel/nav";
import type { Trail } from "@/components/panel/nav";
import type { MapMode } from "@/wasm/wasm_hoi4";
import { useLatest } from "@/hooks/useLatest";
import { changeView, useHoi4, useHoi4Store } from "./store/hoi4Store";

interface Hoi4View extends UndoView {
  mode: MapMode;
  trail: Trail;
}

/** Undo for the pages and the map mode, with the camera */
export function Hoi4UndoProvider({ children }: { children: ReactNode }) {
  const store = useHoi4Store();
  const engine = useHoi4((state) => state.engine);
  const mode = useHoi4((state) => state.view.mode);
  const { trail, follow } = usePanelNav();
  const latest = useLatest(follow);

  return (
    <UndoProvider<Hoi4View>
      save={engine}
      // The pages are all that is picked, and one save has one date.
      view={{
        pick: null,
        date: null,
        mode,
        path: trail.steps.slice(1).map(({ key }) => key),
        trail,
      }}
      map={engine.map}
      restore={(view) => {
        changeView(store, { mode: view.mode });
        flushSync(() => latest.current(view.trail));
      }}
    >
      {children}
    </UndoProvider>
  );
}
