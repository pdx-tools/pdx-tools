import { useRef } from "react";
import { LayersMenu, MapTools, ToolButton } from "./MapTools";
import type { Layer } from "./MapTools";
import { UndoButton } from "./Undo";
import { usePlateKey } from "./plateKey";
import { usePlateLayout } from "./plateLayout";

/** What the map tools ask of a game's map */
export interface MapCamera {
  /** Zoom in (positive steps) or out about a point of the window, in CSS pixels. */
  zoom: (point: { x: number; y: number }, steps: number) => void;
  /** The part of the window that neither the margins nor the inset cover, as insets from its edges */
  clearArea: () => { left: number; right: number; top: number; bottom: number };
  /** Null when nothing is selected */
  frameSelection: (() => void) | null;
  frameWorld: () => void;
}

/**
 * Undo, zoom, frame the selection, show the whole map, and the layers over the
 * paint. A phone has no room for the frame. Its zoom stays, because not
 * everybody can pinch. A plate without a map has only Undo.
 */
export function PlateTools({ map, layers }: { map: MapCamera | null; layers: Layer[] }) {
  const phone = usePlateLayout() === "phone";
  return (
    <MapTools>
      <UndoButton />
      {map && (
        <>
          <CameraTools map={map} layers={layers} phone={phone} />
          <LayersMenu layers={layers} />
        </>
      )}
    </MapTools>
  );
}

function CameraTools({ map, layers, phone }: { map: MapCamera; layers: Layer[]; phone: boolean }) {
  const wholeMapButton = useRef<HTMLButtonElement>(null);
  // Zoom about the middle of the clear area, so the inset does not pull the
  // subject sideways.
  const zoom = (steps: number) => {
    const insets = map.clearArea();
    map.zoom(
      {
        x: insets.left + (window.innerWidth - insets.left - insets.right) / 2,
        y: insets.top + (window.innerHeight - insets.top - insets.bottom) / 2,
      },
      steps,
    );
  };

  usePlateKey(wholeMapButton, (event) => {
    const key = event.key.toLowerCase();
    const layer = layers.find(({ shortcut }) => shortcut?.toLowerCase() === key);
    const action = {
      "-": () => zoom(-3),
      "+": () => zoom(3),
      "=": () => zoom(3),
      f: () => map.frameSelection?.(),
      "0": map.frameWorld,
      ...(layer && { [key]: () => !event.repeat && layer.onCheckedChange(!layer.checked) }),
    }[key];
    if (!action) return;
    event.preventDefault();
    action();
  });

  return (
    <>
      <ToolButton label="Zoom out" shortcut="−" onClick={() => zoom(-3)}>
        <svg
          viewBox="0 0 16 16"
          className="size-4"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden
        >
          <path d="M3 8h10" />
        </svg>
      </ToolButton>
      <ToolButton label="Zoom in" shortcut="+" onClick={() => zoom(3)}>
        <svg
          viewBox="0 0 16 16"
          className="size-4"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden
        >
          <path d="M3 8h10M8 3v10" />
        </svg>
      </ToolButton>
      {!phone && (
        <ToolButton
          label="Zoom to selection"
          shortcut="F"
          disabled={!map.frameSelection}
          onClick={() => map.frameSelection?.()}
        >
          <svg
            viewBox="0 0 16 16"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            aria-hidden
          >
            <path d="M2 5.5V2h3.5M10.5 2H14v3.5M14 10.5V14h-3.5M5.5 14H2v-3.5" />
            <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
          </svg>
        </ToolButton>
      )}
      <ToolButton ref={wholeMapButton} label="Whole map" shortcut="0" onClick={map.frameWorld}>
        <svg
          viewBox="0 0 16 16"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          aria-hidden
        >
          <rect x="2" y="3.5" width="12" height="9" />
          <path d="M2 8h12M8 3.5v9" strokeOpacity="0.5" />
        </svg>
      </ToolButton>
    </>
  );
}
