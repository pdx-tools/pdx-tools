import { createContext, useContext } from "react";
import { check } from "@/lib/isPresent";
import type { DateComponents } from "@/lib/gameDate";
import type { WasmCameraView } from "@/wasm/wasm_pdx_map";
import type { SubjectKind, SubjectRow } from "./set";

/**
 * What the panels ask of the game around them. A game gives one value of it, and
 * nothing under `components/panel` knows which game that is.
 */
export interface PanelHost {
  /** The identity of the open save. Pages hold rows of its tables, so another save closes them. */
  save: object;
  saveDate: DateComponents;
  /** The map shows the save's date, which all figures are of. */
  isLive: boolean;
  /** The key of the map mode */
  mapMode: string;
  /** Changes with the selected land, also as the date moves it. Each save can count from 0. */
  selectionRevision: number;
  /** Changes only as the reader selects */
  userSelectionRevision: number;
  /** The one subject whose page the selection opens. `key` tells it from others of its kind. */
  picked: { kind: SubjectKind; key: string | number } | null;
  /** What the panel of a map mode covers where nothing is picked */
  scope: "world" | "players" | "selection";
  /** What several of a kind are called: "countries" */
  plurals: Readonly<Record<SubjectKind, string>>;
  /** They do nothing for a kind without land, and until the names of the save are read. */
  commands: PanelCommands;
}

export interface PanelCommands {
  /** Lights the land of a subject, or none. */
  highlight: (subject: SubjectRow | null) => void;
  /** Paints only the land of these rows, or all of it with null. */
  narrow: (part: { kind: SubjectKind; rows: ReadonlySet<number> } | null) => void;
  /** Outlines the land of the page that shows. */
  outline: (subject: SubjectRow | null) => void;
  /**
   * Adds a country to the selection or takes it out, and says whether that changes it: a country
   * that is gone cannot join. Absent where the reader selects one thing at a time.
   */
  changeFilter?: (change: "replace" | "add" | "remove", row: number) => boolean;
  /** Brings the land of a subject into view. */
  jumpTo: (subject: SubjectRow) => void;
  mapView: () => Promise<WasmCameraView>;
  /** Undoes the jumps since `view`, unless the reader has moved the map since. */
  returnToView: (view: WasmCameraView) => void;
}

export const PanelHostContext = createContext<PanelHost | null>(null);

export const usePanelHost = () => check(useContext(PanelHostContext), "Missing PanelHostContext");
