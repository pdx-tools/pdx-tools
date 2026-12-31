import { createContext, useContext } from "react";
import { check } from "@/lib/isPresent";
import type { DateComponents } from "@/lib/gameDate";
import type { WasmCameraView } from "@/wasm/wasm_pdx_map";
import type { Page } from "./nav";
import type { SubjectKind, SubjectRow } from "./set";

/**
 * What the panels ask of the game around them. Nothing under `components/panel` knows which game
 * that is. A game leaves out what it does not have.
 */
export interface PanelHost {
  /** The identity of the open save. Pages hold rows of its tables, so another save closes them. */
  save: object;
  /**
   * The panel under the opened pages where nothing is picked. One of another kind or key begins
   * anew. Those of a kind, such as a map mode, share the tab last chosen.
   */
  root: { kind: string; key?: string };
  /** The pages that a save opens with, over the root */
  opening?: readonly Page[];
  /** Absent where a press on the map selects nothing for the panels to follow */
  selection?: PanelSelection;
  /** The date of the save, which all figures are of. The panels print it, so set it only while the map shows another. */
  figuresDate?: DateComponents;
  /** What the map paints for the panels. A subject without land paints nothing. */
  paint: PanelPaint;
  /** Where Back finds the map again. Absent without a map */
  camera?: PanelCamera;
}

/** What the reader has selected on the map */
export interface PanelSelection {
  /** Changes as the reader selects, which closes the opened pages. Each save can count from 0. */
  revision: number;
  /** Changes with the selected land, also as the date moves it, which ends what a chart narrowed */
  landRevision: number;
  /** The one subject whose page stands at the root. `key` tells it from others of its kind. */
  picked: { kind: SubjectKind; key: number } | null;
  /** Absent where the reader selects one thing at a time */
  countries?: {
    /** The reader has selected none, so one that is added begins a selection. */
    isEmpty: boolean;
    /** Each says whether it changes the selection: a country that is gone cannot join. */
    add: (row: number) => boolean;
    remove: (row: number) => boolean;
  };
}

export interface PanelPaint {
  /** Lights the land of a subject, or none. */
  highlight?: (subject: SubjectRow | null) => void;
  /** Paints only the land of these rows, or all of it with null. Without it, only charts and tables narrow. */
  narrow?: (part: { kind: SubjectKind; rows: ReadonlySet<number> } | null) => void;
}

export interface PanelCamera {
  mapView: () => Promise<WasmCameraView>;
  /** Undoes the jumps since `view`, unless the reader has moved the map since. */
  returnToView: (view: WasmCameraView) => void;
}

export const PanelHostContext = createContext<PanelHost | null>(null);

export const usePanelHost = () => check(useContext(PanelHostContext), "Missing PanelHostContext");
