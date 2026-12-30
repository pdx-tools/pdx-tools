import { CampaignAnalysisProvider } from "./history/CampaignAnalysisProvider";
import { useMapHistory } from "./history/context";
import { resetPreview } from "./history/previewSession";
import { memo, useCallback, useEffect, useRef } from "react";
import { cx } from "class-variance-authority";
import { Plate } from "@/components/atlas/Plate";
import { TopLine } from "@/components/atlas/TopLine";
import { mapTheme, useColorScheme } from "@/components/atlas/colorScheme";
import { Eu5Inset } from "./Eu5Inset";
import { useGameSession } from "@/features/engine/gameSession";
import { ogImageUrl } from "@/lib/media";
import {
  eu5Game,
  Eu5StoreProvider,
  useEu5SelectionState,
  useEu5CursorHint,
  useEu5Context,
  useEu5Engine,
  useEu5SelectionPress,
  useSetEu5PlateCover,
} from "./store";
import { useClearArea, useFrameSubject } from "./useJumpToEntity";
import type { Eu5SaveInput } from "./store/types";
import { Eu5CursorTooltip } from "./Eu5CursorTooltip";
import { Eu5Toolbar } from "./Eu5Toolbar";
import { BoxSelectOverlay } from "./BoxSelectOverlay";
import { Eu5DateRule } from "./timeline/Eu5DateRule";
import { Eu5MapTools } from "./plate/Eu5MapTools";
import { ScreenshotButton } from "@/components/atlas/ExportActions";
import { useEu5Screenshot } from "./plate/useEu5Screenshot";
import { Eu5PanelProvider } from "./panel";
import { Eu5UndoProvider } from "./Eu5UndoProvider";
import { ShareSave } from "./plate/ShareSave";
import { Eu5SaveMenu } from "./plate/Eu5SaveMenu";
import { AddSavesInputs } from "@/features/campaign/AddSaves";
import { useAddEu5Saves } from "./plate/AddCampaignSaves";
import { Eu5ModeMenu } from "./plate/Eu5ModeMenu";
import { Legend } from "./plate/Legend";
import { Eu5CampaignProvider } from "./campaign";
import { SaveSurface } from "@/features/engine/SaveSurface";
import type { Surface } from "@/features/engine/SaveSurface";

type Eu5UiProps = {
  save: Eu5SaveInput;
};

export const Eu5Ui = ({ save }: Eu5UiProps) => {
  const load = useGameSession(eu5Game, save);
  const { host } = load;
  // A step opens the next save before `save` changes to it.
  const opening = load.status === "error" ? save : load.input;

  // The preview is global state. Reset it when the session ends, so that the next one does not start
  // with it.
  useEffect(() => resetPreview, [host]);

  return (
    <SaveSurface
      load={load}
      game="EU5"
      filename={saveFilename(opening)}
      preview={opening.kind === "server" ? ogImageUrl(opening.saveId, "eu5") : undefined}
    >
      {(store, surface) => (
        <Eu5StoreProvider store={store}>
          <Eu5CampaignProvider step={load.step}>
            <CampaignAnalysisProvider>
              <Eu5UiContent {...surface} />
            </CampaignAnalysisProvider>
          </Eu5CampaignProvider>
        </Eu5StoreProvider>
      )}
    </SaveSurface>
  );
};

function saveFilename(save: Eu5SaveInput): string {
  return save.kind === "file" ? save.file.name : save.name;
}

/** Inner component rendered inside Eu5StoreProvider so it can access the store. */
const Eu5UiContent = ({ cursorRef, host, busy }: Surface) => {
  const clearArea = useClearArea();
  const frameSubject = useFrameSubject();
  const setPlateCover = useSetEu5PlateCover();
  const setStripHeight = useCallback((px: number) => setPlateCover("top", px), [setPlateCover]);
  const scheme = useColorScheme();
  const isEmpty = useEu5SelectionState()?.isEmpty ?? true;
  const selectionPress = useEu5SelectionPress();
  const store = useEu5Context();
  const cursorHint = useEu5CursorHint();
  const engine = useEu5Engine();
  const preview = useMapHistory()?.preview;
  const addSaves = useAddEu5Saves();

  useEffect(() => {
    host.setCursor(cursorHint);
  }, [cursorHint, host]);

  useEffect(() => {
    engine.trigger.setMapTheme(mapTheme());
  }, [engine, scheme]);

  // A first press opens the inset, which can cover the place that was pressed.
  const wasEmptyRef = useRef(isEmpty);
  useEffect(() => {
    if (!isEmpty && wasEmptyRef.current && selectionPress) {
      void engine.trigger.revealPress(selectionPress, clearArea());
    }
    wasEmptyRef.current = isEmpty;
  }, [isEmpty, selectionPress, clearArea, engine]);

  // Wait for the first layout, because the frame stays clear of the inset.
  useEffect(() => {
    if (store.getState().openedOnPlayers) frameSubject();
  }, [store, frameSubject]);

  return (
    <div
      className="pointer-events-none absolute inset-0"
      // A save that loads for a preview keeps the timeline usable, also
      // when the playhead moves during the load.
      inert={busy && !preview}
      aria-busy={busy || undefined}
    >
      {/* Canvas overlays */}
      <BoxSelectOverlay />
      {!preview ? <Eu5CursorTooltip cursorRef={cursorRef} /> : null}

      <AddSavesInputs saves={addSaves} />
      <Eu5PanelProvider>
        <Eu5UndoProvider>
          <Plate
            top={
              <TopLine
                save={<Eu5SaveMenu addSaves={addSaves} />}
                search={
                  // A preview takes no search, and the line keeps its place.
                  <div inert={!!preview} className={cx("flex shrink-0", preview && "opacity-50")}>
                    <Eu5Toolbar />
                  </div>
                }
                lens={<Eu5ModeMenu />}
                legend={<Legend />}
                tools={<Eu5MapTools />}
                actions={
                  <>
                    <Eu5ScreenshotButton />
                    <ShareSave />
                  </>
                }
                onStripHeight={setStripHeight}
              />
            }
            bottom={<Eu5DateRule addSaves={addSaves} />}
          >
            <Eu5Inset />
          </Plate>
        </Eu5UndoProvider>
      </Eu5PanelProvider>
    </div>
  );
};

/** The date on the map names the file, and only this renders with it. */
const Eu5ScreenshotButton = () => <ScreenshotButton screenshot={useEu5Screenshot()} />;

export default memo(Eu5Ui);
