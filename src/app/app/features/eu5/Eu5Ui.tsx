import { CampaignAnalysisProvider } from "./history/CampaignAnalysisProvider";
import { useMapHistory } from "./history/context";
import "@fontsource/public-sans/latin-400.css";
import "@fontsource/public-sans/latin-500.css";
import "@fontsource/public-sans/latin-600.css";
import "@fontsource/public-sans/latin-700.css";
import "@fontsource/public-sans/latin-ext-400.css";
import "@fontsource/public-sans/latin-ext-500.css";
import "@fontsource/public-sans/latin-ext-600.css";
import "@fontsource/public-sans/latin-ext-700.css";
import "@fontsource/public-sans/vietnamese-400.css";
import "@fontsource/public-sans/vietnamese-500.css";
import "@fontsource/public-sans/vietnamese-600.css";
import "@fontsource/public-sans/vietnamese-700.css";
import { memo, useEffect, useRef } from "react";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { Eu5ControlPanel } from "./control-panel/Eu5ControlPanel";
import { Eu5InsightPanel, MAP_MODE_TITLES } from "./Eu5InsightPanel";
import { Eu5Loading, Eu5StepProgress } from "./Eu5Loading";
import { developerLog } from "@/lib/log";
import { ogImageUrl } from "@/lib/media";
import {
  useLoadEu5,
  Eu5StoreProvider,
  useEu5SelectionState,
  useEu5CursorHint,
  useEu5Context,
  useEu5Engine,
  useEu5GroupSave,
  useEu5InsightPanelOpen,
  useEu5MapMode,
  useSetEu5InsightPanelOpen,
} from "./store";
import { useFrameSelection } from "./useFrameSelection";
import type { Eu5SaveInput } from "./store/types";
import { Eu5CursorTooltip } from "./Eu5CursorTooltip";
import { useCursorPosition } from "@/hooks/useCursorPosition";
import { Eu5ErrorDisplay } from "./Eu5ErrorDisplay";
import { Eu5Toolbar } from "./Eu5Toolbar";
import { Eu5SelectionPill } from "./Eu5SelectionPill";
import { BoxSelectOverlay } from "./BoxSelectOverlay";
import { useMapNamesKey } from "./useMapNamesKey";
import { TimelineBar } from "./timeline/TimelineBar";
import { useCanvasCourierSurface } from "@/lib/canvas_courier";
import type { CanvasCourierHost } from "@/lib/canvas_courier";
import ChevronLeftIcon from "@heroicons/react/24/solid/ChevronLeftIcon";
import type { CursorPosition } from "@/components/CursorTooltip";
import { GameThemeProvider } from "@/components/GameThemeProvider";
import { Eu5CampaignProvider } from "./campaign";

type Eu5UiProps = {
  save: Eu5SaveInput;
};

export const Eu5Ui = ({ save }: Eu5UiProps) => {
  const load = useLoadEu5(save);
  const { host } = load;
  const { surfaceRef, focus } = useCanvasCourierSurface(host);
  const cursorRef = useCursorPosition(surfaceRef);
  const error = load.status === "error" ? load.error : null;
  const stepping = load.status === "success" && load.stepping;

  useEffect(() => {
    focus();
  }, [focus]);

  useEffect(() => {
    if (error !== null) {
      developerLog(`Eu5 surface error: ${error}`);
    }
  }, [error]);

  return (
    <GameThemeProvider theme="eu5">
      <div className="absolute inset-0 bg-game-page" />

      <div className="absolute inset-0 overflow-hidden" ref={surfaceRef} />

      {/* UI layer — only when data loaded */}
      {load.status === "success" && host !== null ? (
        <Eu5StoreProvider store={load.data}>
          <Eu5CampaignProvider>
            <CampaignAnalysisProvider>
              <Eu5UiContent cursorRef={cursorRef} host={host} busy={stepping} />
            </CampaignAnalysisProvider>
          </Eu5CampaignProvider>
        </Eu5StoreProvider>
      ) : null}

      {stepping ? <Eu5StepProgress /> : null}

      <Eu5Loading
        loading={load.status === "pending" ? load.progress : null}
        filename={saveFilename(save)}
        done={load.status !== "pending"}
        preview={save.kind === "server" ? ogImageUrl(save.saveId, "eu5") : undefined}
      />

      {error !== null ? <Eu5ErrorDisplay error={error} /> : null}
    </GameThemeProvider>
  );
};

const InsightPanelTab = ({ onOpen }: { onOpen: () => void }) => {
  const mapMode = useEu5MapMode();
  const selectionState = useEu5SelectionState();
  const preview = useMapHistory()?.preview;
  const label =
    (!preview && selectionState?.isEmpty === false ? selectionState.scopeDisplayName : null) ??
    MAP_MODE_TITLES[mapMode] ??
    "Insights";

  return (
    <div className="pointer-events-auto absolute top-4 right-4 z-20 rounded-panel border border-game-line-strong bg-game-overlay p-1.5 font-game-ui shadow-xl backdrop-blur-md">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${label} panel`}
        className={cx(
          "flex h-7 max-w-56 items-center gap-2 rounded-control px-2 text-game-ink-500 transition-colors duration-150 hover:bg-game-panel-hover hover:text-game-ink-100",
          focusRing,
        )}
      >
        <ChevronLeftIcon className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate font-game-num text-game-label uppercase">{label}</span>
      </button>
    </div>
  );
};

function saveFilename(save: Eu5SaveInput): string {
  return save.kind === "file" ? save.file.name : save.name;
}

/**
 * Inner component rendered inside Eu5StoreProvider so it can access the store.
 * Manages insight panel open state and auto-opens when selection becomes non-empty.
 */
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
  const insightOpen = useEu5InsightPanelOpen();
  const setInsightOpen = useSetEu5InsightPanelOpen();
  const selectionState = useEu5SelectionState();
  const cursorHint = useEu5CursorHint();
  const engine = useEu5Engine();
  const wasEmptyRef = useRef(true);
  const preview = useMapHistory()?.preview;
  const groupSave = useEu5GroupSave();
  const store = useEu5Context();
  const frameSelection = useFrameSelection();
  const framedStoreRef = useRef<typeof store | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (event.key !== "Escape" || busy || preview) return;
      // Esc takes off a focus, then the selection. The players are the
      // default scope of a group's save, so there Esc goes back to them.
      // With nothing selected ("All"), Esc does nothing. Esc does not move
      // the map.
      const selection = engine.getState().selectionState;
      if (selection == null || selection.isEmpty) return;
      if (!groupSave || selection.focusedLocation != null) {
        void engine.commands.clearFocusOrSelection();
      } else if (selection.preset !== "players") {
        void engine.commands.selectPlayers();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [engine, busy, preview, groupSave]);

  useMapNamesKey(busy);

  useEffect(() => {
    host.setCursor(cursorHint);
  }, [cursorHint, host]);

  useEffect(() => {
    const isEmpty = selectionState?.isEmpty ?? true;
    if (!preview && !isEmpty && wasEmptyRef.current) {
      setInsightOpen(true);
    }
    wasEmptyRef.current = isEmpty;
  }, [selectionState, setInsightOpen, preview]);

  // A save that opened on the players frames them one time. After the effect
  // above, so that the frame clears the panel that it opens.
  useEffect(() => {
    if (!store.getState().openedOnPlayers || framedStoreRef.current === store) return;
    framedStoreRef.current = store;
    void frameSelection();
  }, [store, frameSelection]);

  return (
    <div
      className="pointer-events-none absolute inset-0"
      // A save that loads for a preview keeps the timeline usable, also
      // when the playhead moves during the load.
      inert={busy && !preview}
      aria-busy={busy || undefined}
    >
      {/* Left sidebar — always visible */}
      <Eu5ControlPanel />

      {/* Right panel — slides off right edge when closed */}
      <Eu5InsightPanel open={insightOpen} onClose={() => setInsightOpen(false)} />

      {!insightOpen ? <InsightPanelTab onOpen={() => setInsightOpen(true)} /> : null}

      {/* Canvas overlays */}
      <BoxSelectOverlay />
      {!preview ? <Eu5CursorTooltip cursorRef={cursorRef} /> : null}
      {!preview ? <Eu5SelectionPill /> : null}
      <TimelineBar />
      {!preview ? <Eu5Toolbar /> : null}
    </div>
  );
};

export default memo(Eu5Ui);
