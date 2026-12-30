import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { captureException } from "@/lib/captureException";
import { isAbortError } from "@/lib/abortController";
import { isTypingTarget } from "@/features/timeline/controller";
import { useLatest } from "@/hooks/useLatest";
import { useWindowListener } from "@/hooks/useWindowListener";
import type { WasmCameraView } from "@/wasm/wasm_pdx_map";
import { ToolButton } from "./MapTools";
import { UndoHistory } from "./undoHistory";
import type { UndoView } from "./undoHistory";

export type { UndoView };

interface Undo {
  canUndo: boolean;
  undo: () => void;
  /** What the present press changes is no step, such as the way up that Esc takes without one. */
  skip: () => void;
}

interface UndoMap {
  mapView: () => Promise<WasmCameraView>;
  /** Undoes the jumps since `view`, unless the reader has moved the map since. */
  returnToView: (view: WasmCameraView) => Promise<void>;
}

const UndoContext = createContext<Undo | null>(null);

/** Null on a plate without an `UndoProvider` */
export const useUndo = () => useContext(UndoContext);

/**
 * One Undo for a pick, a map mode, a date and a page, with the camera. It
 * watches `view`, so nothing that changes it has to tell. Tabs, sorting and what
 * a chart measures are not in the view and are no steps.
 */
export function UndoProvider<View extends UndoView>({
  save,
  view,
  disabled = false,
  map,
  restore,
  children,
}: {
  /** Another save begins without steps. */
  save: object;
  view: View;
  /** Something else moves the view, such as a recording. What it leaves is seen at its end. */
  disabled?: boolean;
  /** The map whose camera comes back too */
  map: UndoMap;
  /**
   * Shows a view again. It is done once the view is that, so state of React is
   * set in a `flushSync`: what renders later would be a new step.
   */
  restore: (view: View) => Promise<void> | void;
  children: ReactNode;
}) {
  const begin = () => ({
    save,
    steps: new UndoHistory<View, Promise<WasmCameraView>>(view),
  });
  const [history, setHistory] = useState(begin);
  if (history.save !== save) setHistory(begin());
  const { steps } = history;
  const canUndo = useSyncExternalStore(steps.subscribe, steps.hasSteps, () => false);

  // A press is heard before what it changes can move the map.
  const onPress = () => steps.pressed(map.mapView());
  useWindowListener("pointerdown", onPress, { capture: true });
  useWindowListener("keydown", onPress, { capture: true });

  useLayoutEffect(() => {
    if (!disabled) steps.see(view);
  });

  const shown = useLatest({ map, restore });
  // A second press waits for the first, whose view it goes back from.
  const last = useRef(Promise.resolve());
  const undo = useCallback(() => {
    last.current = last.current.then(async () => {
      const step = steps.pop();
      if (!step) return;
      try {
        try {
          await shown.current.restore(step.view);
        } finally {
          // The view is seen as it renders, and what is seen from here on is a step
          // again. The map is still on its way, and a press need not wait for it.
          flushSync(() => {});
          steps.restored();
        }
        if (!step.camera) return;
        const { map } = shown.current;
        const camera = await step.camera;
        // A search frames its find, which counts as a move of the reader's, and goes back too.
        const { moves } = await map.mapView();
        await map.returnToView({ ...camera, moves });
      } catch (error) {
        if (!isAbortError(error)) captureException(error);
      }
    });
  }, [steps, shown]);

  const value = useMemo(
    () => ({ canUndo: canUndo && !disabled, undo, skip: () => steps.skip() }),
    [canUndo, disabled, undo, steps],
  );
  return <UndoContext value={value}>{children}</UndoContext>;
}

/** The first of the map tools, while there is something to undo. Ctrl+Z presses it; Esc does too, in the order that the inset keeps. */
export function UndoButton() {
  const undo = useUndo();
  const button = useRef<HTMLButtonElement>(null);
  useWindowListener("keydown", (event) => {
    const isUndo =
      (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z";
    if (!isUndo || event.defaultPrevented || isTypingTarget(event.target)) return;
    if (!undo?.canUndo || button.current?.closest("[inert]")) return;
    event.preventDefault();
    undo.undo();
  });
  if (!undo?.canUndo) return null;
  return (
    <ToolButton ref={button} label="Undo" shortcut="Esc" onClick={undo.undo}>
      <svg
        viewBox="0 0 16 16"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        aria-hidden
      >
        <path d="M6 3 2.5 6.5 6 10M3 6.5h6.5a3.5 3.5 0 0 1 0 7H7" />
      </svg>
    </ToolButton>
  );
}
