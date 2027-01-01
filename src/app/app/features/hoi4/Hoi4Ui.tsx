import { useCallback, useEffect } from "react";
import { mapTheme, useColorScheme } from "@/components/atlas/colorScheme";
import { ScreenshotButton } from "@/components/atlas/ExportActions";
import { Plate } from "@/components/atlas/Plate";
import { TopLine } from "@/components/atlas/TopLine";
import { AddSavesInputs } from "@/features/campaign/AddSaves";
import type { AddSaves } from "@/features/campaign/AddSaves";
import { localSaveName } from "@/features/campaign/types";
import type { LocalSaveRef } from "@/features/campaign/types";
import { useGameSession } from "@/features/engine/gameSession";
import { SaveSurface } from "@/features/engine/SaveSurface";
import type { Surface } from "@/features/engine/SaveSurface";
import { Hoi4CampaignProvider, useAddHoi4Saves } from "./campaign";
import { Hoi4CursorTooltip } from "./Hoi4CursorTooltip";
import { Hoi4Inset } from "./Hoi4Inset";
import { Hoi4UndoProvider } from "./Hoi4UndoProvider";
import { Hoi4PanelProvider } from "./panel";
import { Hoi4DateRule } from "./plate/Hoi4DateRule";
import {
  Hoi4Legend,
  Hoi4MapTools,
  Hoi4ModeMenu,
  Hoi4SaveMenu,
  Hoi4Search,
  useHoi4Screenshot,
} from "./plate/controls";
import { hoi4Game } from "./store/hoi4Session";
import { formatIsoDate } from "@/lib/gameDate";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { changeView, Hoi4Context, useHoi4, useHoi4Store } from "./store/hoi4Store";

export default function Hoi4Ui({ save }: { save: LocalSaveRef }) {
  const load = useGameSession(hoi4Game, save);
  // A step opens the next save before `save` changes to it.
  const opening = load.status === "error" ? save : load.input;
  return (
    <SaveSurface load={load} game="HOI4" filename={localSaveName(opening)}>
      {(store, surface) => (
        <Hoi4Context value={store}>
          <Hoi4CampaignProvider step={load.step}>
            <OpenSave {...surface} />
          </Hoi4CampaignProvider>
        </Hoi4Context>
      )}
    </SaveSurface>
  );
}

function OpenSave({ cursorRef, host, busy }: Surface) {
  const store = useHoi4Store();
  const engine = useHoi4((state) => state.engine);
  const cursorHint = useHoi4((state) => state.cursorHint);
  const scheme = useColorScheme();
  const addSaves = useAddHoi4Saves();
  const filename = useHoi4((state) => localSaveName(state.input));
  const date = useHoi4((state) => state.summary.date);
  useDocumentTitle(`${filename.replace(".hoi4", "")} - HOI4 (${formatIsoDate(date)}) - PDX Tools`);

  useEffect(() => host.setCursor(cursorHint), [cursorHint, host]);
  useEffect(() => {
    engine.map?.setMapTheme(mapTheme());
    changeView(store, { isDark: scheme === "dark" });
  }, [store, engine, scheme]);

  return (
    <div
      className="pointer-events-none absolute inset-0"
      inert={busy}
      aria-busy={busy || undefined}
    >
      <Hoi4CursorTooltip cursorRef={cursorRef} />
      <AddSavesInputs saves={addSaves} />
      <Hoi4PanelProvider>
        <Hoi4UndoProvider>
          <OpenPlate addSaves={addSaves} />
        </Hoi4UndoProvider>
      </Hoi4PanelProvider>
    </div>
  );
}

function OpenPlate({ addSaves }: { addSaves: AddSaves }) {
  const store = useHoi4Store();
  const hasMap = useHoi4((state) => state.summary.hasMap);
  const screenshot = useHoi4Screenshot();
  const setStripHeight = useCallback(
    (top: number) => store.setState(({ plateCover }) => ({ plateCover: { ...plateCover, top } })),
    [store],
  );
  return (
    <Plate
      top={
        <TopLine
          save={<Hoi4SaveMenu addSaves={addSaves} screenshot={screenshot} />}
          search={<Hoi4Search />}
          // Without a map there is nothing to paint, to move or to take a picture of.
          lens={hasMap && <Hoi4ModeMenu />}
          legend={<Hoi4Legend />}
          tools={<Hoi4MapTools />}
          actions={hasMap && <ScreenshotButton screenshot={screenshot} />}
          onStripHeight={setStripHeight}
        />
      }
      bottom={<Hoi4DateRule addSaves={addSaves} />}
    >
      <Hoi4Inset />
    </Plate>
  );
}
