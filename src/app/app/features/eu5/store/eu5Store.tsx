import { check } from "@/lib/isPresent";
import { createContext, useContext } from "react";
import { createStore, useStore } from "zustand";
import type { StoreApi } from "zustand";
import { isTimelineLive } from "../ui-engine";
import type { AppEngine, AppState } from "../ui-engine";
import type { Eu5DateComponents, Eu5PlayerData, WorldSummary } from "@/wasm/wasm_eu5";
import type { Eu5ParsedSave, Eu5SaveInput } from "./types";
import type { OpenedSave } from "../ui-engine";
import type { PlaythroughId } from "@/features/campaign/types";
import type { PlateCover } from "@/components/atlas/plateLayout";

type Eu5State = {
  engine: AppEngine;
  appState: AppState;
  filename: string;
  /** Retain the original input for future file reads. */
  input: Eu5SaveInput;
  saveInput: Eu5ParsedSave;
  saveDate: Eu5DateComponents;

  playthroughId: PlaythroughId | null;
  playthroughName: string;
  /** Use the server multiplayer rule for campaign grouping. */
  multiplayer: boolean;
  /** Human players in save order. Empty for observer games. */
  players: Eu5PlayerData[];
  /** The save opened on the players: their panel is open and the map frames them. */
  openedOnPlayers: boolean;
  /** The whole map: the scope of every insight when nothing is selected. */
  world: WorldSummary;
  insetOpen: boolean;
  setInsetOpen: (open: boolean) => void;
  /** The picks the inset has shown, counted: a phone's sheet comes to half for each. */
  insetPicks: number;
  /** Show a new pick: open the inset, and bring a phone's full sheet to half. */
  showPick: () => void;
  /** What a phone's map tools and sheet cover of the plate, so the camera frames between them. */
  plateCover: PlateCover;
  setPlateCover: (part: keyof PlateCover, px: number) => void;
  /**
   * The permalink id of a local save that this session uploaded. It is in
   * the store and not in the share row, so the row keeps offering the link
   * if it remounts. A save opened from its permalink has its id in
   * `saveInput`.
   */
  uploadedSaveId: string | null;
  setUploadedSaveId: (id: string) => void;
};

export type Eu5Store = StoreApi<Eu5State>;

export const Eu5Context = createContext<Eu5Store | null>(null);

/** View state preserved across save changes. */
type Eu5ViewState = Pick<Eu5State, "insetOpen" | "insetPicks">;

const hasSelection = ({ selectionState }: AppState) => selectionState?.isEmpty === false;

export const createEu5Store = ({
  opened,
  input,
  saveInput,
  view,
  openedOnPlayers,
}: {
  opened: OpenedSave;
  input: Eu5SaveInput;
  saveInput: Eu5ParsedSave;
  openedOnPlayers: boolean;
  view?: Partial<Eu5ViewState>;
}): Eu5Store => {
  const { engine } = opened;
  const filename = saveInput.kind === "file" ? saveInput.file.name : saveInput.name;
  const store = createStore<Eu5State>()((set) => ({
    engine,
    input,
    saveInput,
    appState: engine.getState(),
    filename,
    saveDate: opened.saveDate,
    playthroughId: opened.playthroughId,
    playthroughName: opened.playthroughName,
    multiplayer: opened.multiplayer,
    players: opened.players,
    openedOnPlayers,
    world: opened.world,
    insetOpen: openedOnPlayers || (view?.insetOpen ?? false),
    plateCover: { top: 0, sheet: 0 },
    setInsetOpen: (open) => set({ insetOpen: open }),
    insetPicks: view?.insetPicks ?? 0,
    showPick: () => set((state) => ({ insetOpen: true, insetPicks: state.insetPicks + 1 })),
    setPlateCover: (part, px) =>
      set((state) => ({ plateCover: { ...state.plateCover, [part]: px } })),
    uploadedSaveId: null,
    setUploadedSaveId: (id) => set({ uploadedSaveId: id }),
  }));

  engine.subscribe((appState) => {
    // Show the first pick, when nothing was selected before. The store does it,
    // so a frame of the new selection stays clear of the inset.
    const first = hasSelection(appState) && !hasSelection(store.getState().appState);
    store.setState({ appState });
    if (first) store.getState().showPick();
  });

  return store;
};

export function eu5ViewState(store: Eu5Store): Eu5ViewState {
  const { insetOpen, insetPicks } = store.getState();
  return { insetOpen, insetPicks };
}

export function useEu5Context() {
  return check(useContext(Eu5Context), "Missing EU5 Context");
}

export function useInEu5Analysis() {
  return useContext(Eu5Context) != undefined;
}

const useEu5Store = <T,>(selector: (state: Eu5State) => T): T =>
  useStore(useEu5Context(), selector);

export const useEu5Engine = () => useEu5Store((x) => x.engine);
export const useEu5MapMode = () => useEu5Store((x) => x.appState.currentMapMode);
export const useEu5HoverData = () => useEu5Store((x) => x.appState.hoverDisplayData);
export const useEu5OwnerBorders = () => useEu5Store((x) => x.appState.ownerBordersEnabled);
export const useEu5MapNamesVisible = () => useEu5Store((x) => x.appState.mapNamesVisible);
export const useEu5IsGeneratingScreenshot = () =>
  useEu5Store((x) => x.appState.isGeneratingScreenshot);
export const useEu5MapModeGradient = () => useEu5Store((x) => x.appState.mapModeGradient);
export const useEu5PaletteGradients = () => useEu5Store((x) => x.appState.paletteGradients);
export const useEu5BoxSelectRect = () => useEu5Store((x) => x.appState.boxSelectRect);
export const useEu5CursorHint = () => useEu5Store((x) => x.appState.cursorHint);
export const useSaveFilename = () => useEu5Store((x) => x.filename);
export const useEu5SaveInput = () => useEu5Store((x) => x.saveInput);
export const useEu5Input = () => useEu5Store((x) => x.input);
export const useEu5SaveDate = () => useEu5Store((x) => x.saveDate);
export const useEu5World = () => useEu5Store((x) => x.world);
export const useEu5PlaythroughId = () => useEu5Store((x) => x.playthroughId);
export const useEu5PlaythroughName = () => useEu5Store((x) => x.playthroughName);
export const useEu5Players = () => useEu5Store((x) => x.players);
export const useEu5Multiplayer = () => useEu5Store((x) => x.multiplayer);

/** A save with two or more players is a group's save. Its default scope is the players. */
export function isGroupSave(players: readonly Eu5PlayerData[]): boolean {
  return players.length > 1;
}
export const useEu5GroupSave = () => useEu5Store((x) => isGroupSave(x.players));
/** The player's country in a save with one player. Other saves have none. */
export function useEu5HomeCountry(): number | null {
  const players = useEu5Players();
  return players.length === 1 ? players[0].countryIdx : null;
}
export const useEu5SelectionState = () => useEu5Store((x) => x.appState.selectionState);
export const useEu5SelectionPress = () => useEu5Store((x) => x.appState.selectionPress);
export const useEu5SelectionRevision = () => useEu5Store((x) => x.appState.selectionRevision);
export const useEu5UserSelectionRevision = () =>
  useEu5Store((x) => x.appState.userSelectionRevision);
export const useEu5InsetOpen = () => useEu5Store((x) => x.insetOpen);
export const useSetEu5InsetOpen = () => useEu5Store((x) => x.setInsetOpen);
export const useEu5InsetPicks = () => useEu5Store((x) => x.insetPicks);
export const useEu5Timeline = () => useEu5Store((x) => x.appState.timeline);
export const useEu5TimelineDate = () => useEu5Store((x) => x.appState.timelineDate);
export const useEu5TimelineMapDate = () => useEu5Store((x) => x.appState.timelineMapDate);
export const useEu5TimelineLive = () => useEu5Store((x) => isTimelineLive(x.appState));
export const useEu5TimelinePlayback = () => useEu5Store((x) => x.appState.timelinePlayback);
export const useEu5Timelapse = () => useEu5Store((x) => x.appState.timelapse);
export const useEu5MapViewport = () => useEu5Store((x) => x.appState.mapViewport);
export const useSetEu5PlateCover = () => useEu5Store((x) => x.setPlateCover);
export const useEu5UploadedSaveId = () => useEu5Store((x) => x.uploadedSaveId);
export const useSetEu5UploadedSaveId = () => useEu5Store((x) => x.setUploadedSaveId);
