import { CampaignAnalysisProvider } from "./history/CampaignAnalysisProvider";
import { useMapHistory } from "./history/context";
import { resetPreview } from "./history/previewSession";
import "@fontsource/sofia-sans/latin-400.css";
import "@fontsource/sofia-sans/latin-500.css";
import "@fontsource/sofia-sans/latin-600.css";
import "@fontsource/sofia-sans/latin-700.css";
import "@fontsource/sofia-sans/latin-ext-400.css";
import "@fontsource/sofia-sans/latin-ext-500.css";
import "@fontsource/sofia-sans/latin-ext-600.css";
import "@fontsource/sofia-sans/latin-ext-700.css";
import "@fontsource/sofia-sans-semi-condensed/latin-400.css";
import "@fontsource/sofia-sans-semi-condensed/latin-500.css";
import "@fontsource/sofia-sans-semi-condensed/latin-600.css";
import "@fontsource/sofia-sans-semi-condensed/latin-700.css";
import "@fontsource/sofia-sans-semi-condensed/latin-ext-400.css";
import "@fontsource/sofia-sans-semi-condensed/latin-ext-500.css";
import "@fontsource/sofia-sans-semi-condensed/latin-ext-600.css";
import "@fontsource/sofia-sans-semi-condensed/latin-ext-700.css";
// The letters that Sofia Sans lacks, such as those of "Đại Việt".
import "@fontsource/public-sans/latin-ext-400.css";
import "@fontsource/public-sans/latin-ext-500.css";
import "@fontsource/public-sans/latin-ext-600.css";
import "@fontsource/public-sans/latin-ext-700.css";
import "@fontsource/public-sans/vietnamese-400.css";
import "@fontsource/public-sans/vietnamese-500.css";
import "@fontsource/public-sans/vietnamese-600.css";
import "@fontsource/public-sans/vietnamese-700.css";
import { memo, useCallback, useEffect, useRef } from "react";
import { cx } from "class-variance-authority";
import { Plate } from "@/components/atlas/Plate";
import { TopLine } from "@/components/atlas/TopLine";
import { mapTheme, useChosenColorScheme, useColorScheme } from "@/components/atlas/colorScheme";
import { Eu5Inset } from "./Eu5Inset";
import { Eu5Loading, Eu5StepProgress } from "./Eu5Loading";
import { useGameSession } from "@/features/engine/gameSession";
import { developerLog } from "@/lib/log";
import { ogImageUrl } from "@/lib/media";
import { useToastSurface } from "@/lib/toast";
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
import { useCursorPosition } from "@/hooks/useCursorPosition";
import { Eu5ErrorDisplay } from "./Eu5ErrorDisplay";
import { Eu5Toolbar } from "./Eu5Toolbar";
import { BoxSelectOverlay } from "./BoxSelectOverlay";
import { Eu5DateRule } from "./timeline/Eu5DateRule";
import { Eu5MapTools } from "./plate/Eu5MapTools";
import { ScreenshotButton } from "./plate/ExportActions";
import { ShareSave } from "./plate/ShareSave";
import { Eu5SaveMenu } from "./plate/Eu5SaveMenu";
import { AddSavesInputs, useAddEu5Saves } from "./plate/AddCampaignSaves";
import { ModeMenu } from "./plate/ModeMenu";
import { Legend } from "./plate/Legend";
import { useCanvasCourierSurface } from "@/lib/canvas_courier";
import type { CanvasCourierHost } from "@/lib/canvas_courier";
import type { CursorPosition } from "@/components/CursorTooltip";
import { GameThemeProvider } from "@/components/GameThemeProvider";
import { Eu5CampaignProvider } from "./campaign";

type Eu5UiProps = {
  save: Eu5SaveInput;
};

export const Eu5Ui = ({ save }: Eu5UiProps) => {
  useChosenColorScheme();
  const load = useGameSession(eu5Game, save);
  const { host } = load;
  const { surfaceRef, focus } = useCanvasCourierSurface(host);
  const cursorRef = useCursorPosition(surfaceRef);
  const error = load.status === "error" ? load.error : null;
  const stepping = load.status === "success" && load.stepping;
  // A step opens the next save before `save` changes to it.
  const opening = load.status === "error" ? save : load.input;

  useEffect(() => {
    focus();
  }, [focus]);

  useEffect(() => {
    useToastSurface.setState("plate");
    return () => useToastSurface.setState("page");
  }, []);

  // The preview is global state. Reset it when the session ends, so that the next one does not start
  // with it.
  useEffect(() => resetPreview, [host]);

  useEffect(() => {
    if (error !== null) {
      developerLog(`Eu5 surface error: ${error}`);
    }
  }, [error]);

  return (
    <GameThemeProvider theme="atlas">
      <div className="absolute inset-0 bg-paper" />

      <div className="absolute inset-0 overflow-hidden" ref={surfaceRef} />

      {/* UI layer — only when data loaded */}
      {load.status === "success" && host !== null ? (
        <Eu5StoreProvider store={load.data}>
          <Eu5CampaignProvider step={load.step}>
            <CampaignAnalysisProvider>
              <Eu5UiContent cursorRef={cursorRef} host={host} busy={stepping} />
            </CampaignAnalysisProvider>
          </Eu5CampaignProvider>
        </Eu5StoreProvider>
      ) : null}

      {stepping ? <Eu5StepProgress /> : null}

      <Eu5Loading
        loading={load.status === "pending" ? load.progress : null}
        filename={saveFilename(opening)}
        done={load.status !== "pending"}
        preview={opening.kind === "server" ? ogImageUrl(opening.saveId, "eu5") : undefined}
      />

      {error !== null ? <Eu5ErrorDisplay error={error} /> : null}
    </GameThemeProvider>
  );
};

function saveFilename(save: Eu5SaveInput): string {
  return save.kind === "file" ? save.file.name : save.name;
}

/** Inner component rendered inside Eu5StoreProvider so it can access the store. */
const Eu5UiContent = ({
  cursorRef,
  host,
  busy,
}: {
  cursorRef: React.RefObject<CursorPosition>;
  host: CanvasCourierHost;
  /** The next save of the campaign loads, and this save no longer takes input. */
  busy: boolean;
}) => {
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
            lens={<ModeMenu />}
            legend={<Legend />}
            tools={<Eu5MapTools />}
            actions={
              <>
                <ScreenshotButton />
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
    </div>
  );
};

export default memo(Eu5Ui);
