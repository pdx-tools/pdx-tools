import { memo, useCallback, useEffect, useRef } from "react";
import { Plate } from "@/components/atlas/Plate";
import { TopLine } from "@/components/atlas/TopLine";
import { mapTheme, useColorScheme } from "@/components/atlas/colorScheme";
import { useGameSession } from "@/features/engine/gameSession";
import { SaveSurface } from "@/features/engine/SaveSurface";
import type { Surface } from "@/features/engine/SaveSurface";
import { localSaveName } from "@/features/campaign/types";
import type { LocalSaveRef } from "@/features/campaign/types";
import { useCamera } from "./camera";
import { Vic3CampaignProvider } from "./campaign";
import { AddSavesProvider } from "./plate/AddSaves";
import {
  Vic3Legend,
  Vic3MapTools,
  Vic3ModeMenu,
  Vic3SaveMenu,
  Vic3ScreenshotButton,
  Vic3Search,
} from "./plate/TopParts";
import { Vic3CursorTooltip } from "./plate/Vic3CursorTooltip";
import { Vic3DateRule } from "./plate/Vic3DateRule";
import { formatIsoDate } from "@/lib/gameDate";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { vic3Game } from "./store/session";
import { useEngine, useVic3, useVic3Context, Vic3Context } from "./store/vic3Store";
import { Vic3Inset } from "./Vic3Inset";
import { Vic3PanelProvider } from "./Vic3PanelProvider";
import { Vic3UndoProvider } from "./Vic3UndoProvider";

const Vic3Ui = ({ save }: { save: LocalSaveRef }) => {
  const load = useGameSession(vic3Game, save);
  // A step opens the next save before `save` changes to it.
  const opening = load.status === "error" ? save : load.input;
  return (
    <SaveSurface load={load} game="Victoria 3" filename={localSaveName(opening)}>
      {(store, surface) => (
        <Vic3Context value={store}>
          <Vic3CampaignProvider step={load.step}>
            <AddSavesProvider>
              <Vic3PanelProvider>
                <Vic3UndoProvider>
                  <Vic3Page {...surface} />
                </Vic3UndoProvider>
              </Vic3PanelProvider>
            </AddSavesProvider>
          </Vic3CampaignProvider>
        </Vic3Context>
      )}
    </SaveSurface>
  );
};

function Vic3Page({ cursorRef, host, busy }: Surface) {
  const engine = useEngine();
  const store = useVic3Context();
  const camera = useCamera();
  const map = useVic3(({ loaded }) => loaded.map);
  const scheme = useColorScheme();
  const cursorHint = useVic3((state) => state.cursorHint);
  const filename = useVic3(({ saveInput }) => localSaveName(saveInput));
  const date = useVic3(({ loaded }) => loaded.save.date);
  useDocumentTitle(`${filename.replace(".v3", "")} - Vic3 (${formatIsoDate(date)}) - PDX Tools`);
  const setStripHeight = useCallback((px: number) => engine.setPlateCover("top", px), [engine]);

  useEffect(() => host.setCursor(cursorHint), [cursorHint, host]);

  useEffect(() => {
    map?.setMapTheme(mapTheme());
    // The neutral is the page's.
    engine.paint();
  }, [map, engine, scheme]);

  // Wait for the first layout, because the view stays clear of the inset.
  useEffect(() => {
    const { hasCamera, view } = store.getState();
    if (hasCamera) return;
    if (view.pick) camera.frame({ kind: "country", row: view.pick.country });
    else void camera.frameWorld();
  }, [store, camera]);

  // A first press opens the inset, which can cover the place that was pressed.
  const press = useVic3((state) => state.press);
  const isOpen = useVic3((state) => state.insetOpen);
  const wasOpen = useRef(isOpen);
  useEffect(() => {
    if (press && isOpen && !wasOpen.current) void map?.revealPress(press, camera.clearArea());
    wasOpen.current = isOpen;
  }, [press, isOpen, map, camera]);

  return (
    <div
      className="pointer-events-none absolute inset-0"
      inert={busy}
      aria-busy={busy || undefined}
    >
      <Vic3CursorTooltip cursorRef={cursorRef} />
      <Plate
        top={
          <TopLine
            save={<Vic3SaveMenu />}
            search={<Vic3Search />}
            lens={<Vic3ModeMenu />}
            legend={<Vic3Legend />}
            tools={<Vic3MapTools />}
            actions={map && <Vic3ScreenshotButton />}
            onStripHeight={setStripHeight}
          />
        }
        bottom={<Vic3DateRule />}
      >
        <Vic3Inset />
      </Plate>
    </div>
  );
}

export default memo(Vic3Ui);
