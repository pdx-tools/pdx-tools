import { expect, it } from "vitest";
import type { AppEngine, AppState, OpenedSave } from "../ui-engine";
import { createEu5Store } from "./eu5Store";
import type { Eu5SaveInput } from "./types";

it("opens the inset for a first selection, and not for the next one", () => {
  const appState = (isEmpty: boolean) => ({ selectionState: { isEmpty } }) as AppState;
  let select: (state: AppState) => void = () => {};
  const engine = {
    getState: () => appState(true),
    subscribe: (listener) => {
      select = listener;
      return () => {};
    },
  } as AppEngine;
  const input: Eu5SaveInput = { kind: "file", file: new File([], "save.eu5") };
  const store = createEu5Store({
    opened: { engine } as OpenedSave,
    input,
    saveInput: input,
    openedOnPlayers: false,
  });
  expect(store.getState().insetOpen).toBe(false);

  select(appState(false));
  expect(store.getState().insetOpen).toBe(true);

  // The viewer closed the inset, so it stays closed while something is selected.
  store.getState().setInsetOpen(false);
  select(appState(false));
  expect(store.getState().insetOpen).toBe(false);
});
