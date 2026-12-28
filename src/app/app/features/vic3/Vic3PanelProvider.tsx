import { useMemo } from "react";
import type { ReactNode } from "react";
import type { PanelHost } from "@/components/panel/host";
import { PanelProvider } from "@/components/panel/PanelProvider";
import { useEngine, useVic3 } from "./store/vic3Store";

/** Vic3 as the panels see it. The page follows the pick, and no row opens a page over another. */
export function Vic3PanelProvider({ children }: { children: ReactNode }) {
  const engine = useEngine();
  const country = useVic3(({ view }) => view.pick?.country ?? null);
  const picks = useVic3((state) => state.picks);
  const host = useMemo(
    (): PanelHost => ({
      save: engine,
      root: { kind: "world" },
      selection: {
        revision: picks,
        landRevision: picks,
        picked: country === null ? null : { kind: "country", key: country },
      },
      paint: {
        highlight: (subject) =>
          engine.light(
            subject?.kind === "country" || subject?.kind === "state"
              ? { kind: subject.kind, row: subject.row }
              : null,
          ),
      },
    }),
    [engine, picks, country],
  );
  return <PanelProvider host={host}>{children}</PanelProvider>;
}
