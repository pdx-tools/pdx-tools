import type { CarriedView } from "../../campaignCarry";
import type { LocationClickChangeEvent } from "@/features/map/map-module";
import { SharedCanvasModifierBits } from "@/lib/canvas_courier";
import type { Eu5App, MapChangeData } from "@/wasm/wasm_eu5";

type ClickApp = Pick<Eu5App, "click" | "toggle" | "clear_focus_or_selection">;

type ViewApp = ClickApp &
  Pick<
    Eu5App,
    | "set_map_mode"
    | "restore_filter"
    | "restore_focus"
    | "focus_in_selection"
    | "get_selection_summary"
  >;

/** Change the selection as a click on the map does. */
export function clickChange(app: ClickApp, event: LocationClickChangeEvent): MapChangeData {
  if (event.kind === "clear") return app.clear_focus_or_selection();
  if (event.kind === "hold") return app.toggle(event.locationIdx);
  const op =
    event.modifiers & SharedCanvasModifierBits.Shift
      ? "add"
      : event.modifiers & SharedCanvasModifierBits.Alt
        ? "remove"
        : "replace";
  return app.click(op, event.locationIdx);
}

/** Restore a campaign view within the game worker, before publishing its buffers. */
export function restoreCampaignView(app: ViewApp, carry: CarriedView) {
  const change = app.set_map_mode(carry.mapMode);
  const merge = (next: MapChangeData) => {
    change.colorsChanged ||= next.colorsChanged;
    change.flagsChanged ||= next.flagsChanged;
    change.gradient = next.gradient;
  };
  merge(app.restore_filter(carry.filter));
  const { focusedLocation } = carry;
  if (focusedLocation !== null) {
    merge(
      carry.isSameSave
        ? app.restore_focus(focusedLocation)
        : app.focus_in_selection(focusedLocation),
    );
  }
  // A click on a snapshot applies to the save of that snapshot.
  if (carry.inspection) merge(clickChange(app, carry.inspection.click));

  return { change, selection: app.get_selection_summary() };
}
