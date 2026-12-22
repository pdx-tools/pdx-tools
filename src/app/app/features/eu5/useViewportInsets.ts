import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type { WasmViewportInsets } from "@/wasm/wasm_eu5_map";
import { useEu5Context } from "./store";
import type { Eu5ViewState } from "./store/eu5Store";

// Panel geometry changes do NOT trigger auto-pan — see PRD §Viewport Behavior.
// The visible-region check exists only for explicit selection actions.
const CONTROL_SIDEBAR_WIDTH = 332;

/** The parts of the map that the panels cover. */
export function viewportInsets(view: Eu5ViewState): WasmViewportInsets {
  return {
    left: CONTROL_SIDEBAR_WIDTH,
    right: view.insightPanelOpen ? view.insightPanelWidth : 0,
    top: 0,
    bottom: view.timelineBarHeight,
  };
}

export function useViewportInsets(): WasmViewportInsets {
  return useStore(useEu5Context(), useShallow(viewportInsets));
}
