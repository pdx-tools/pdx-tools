import type { MapViewport } from "@pdx.tools/timelapse";
import { carryView } from "./store/view";
import type { CarriedView } from "./store/view";
import type { Vic3Store } from "./store/vic3Store";

/** What the next Vic3 save of the campaign keeps of the page. */
export interface Vic3Carry {
  view: CarriedView;
  viewport: MapViewport["viewport"] | null;
  insetOpen: boolean;
  namesVisible: boolean;
  bordersVisible: boolean;
}

export function captureVic3Carry(store: Vic3Store): Vic3Carry {
  const { view, loaded, viewport, insetOpen, namesVisible, bordersVisible } = store.getState();
  return {
    view: carryView(view, loaded.save),
    viewport,
    insetOpen,
    namesVisible,
    bordersVisible,
  };
}
