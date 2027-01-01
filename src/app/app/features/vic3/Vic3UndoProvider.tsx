import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { UndoProvider } from "@/components/atlas/Undo";
import type { UndoView } from "@/components/atlas/Undo";
import { useEngine, useVic3 } from "./store/vic3Store";
import type { View } from "./store/view";

interface Vic3UndoView extends UndoView {
  view: View;
}

/** Undo for a pick, a map mode and a date. A tab and what a chart measures come back with them. */
export function Vic3UndoProvider({ children }: { children: ReactNode }) {
  const engine = useEngine();
  const view = useVic3((state) => state.view);
  const map = useVic3(({ loaded }) => loaded.map);
  return (
    <UndoProvider<Vic3UndoView>
      save={engine}
      view={{ pick: view.pick, mode: view.mode, date: view.day, path: null, view }}
      map={map}
      restore={({ view }) => flushSync(() => engine.restore(view))}
    >
      {children}
    </UndoProvider>
  );
}
