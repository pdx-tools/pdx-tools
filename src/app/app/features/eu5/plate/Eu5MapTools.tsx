import { useEffect, useEffectEvent, useRef } from "react";
import { LayersMenu, MapTools, ToolButton } from "@/components/atlas/MapTools";
import { isPlateKey } from "@/components/atlas/plateKey";
import { usePlateLayout } from "@/components/atlas/plateLayout";
import { ThemeMenuItems, ThemeSwitch } from "@/components/atlas/ThemeSwitch";
import {
  useEu5Engine,
  useEu5MapNamesVisible,
  useEu5OwnerBorders,
  useEu5SelectionState,
} from "../store";
import { useClearArea, useFrameSubject } from "../useJumpToEntity";

/**
 * Zoom, frame the subject, show the whole map, the layers over the paint, and
 * the theme on its own track beside them. A phone has
 * room for four tools, so it leaves out the frame, and the theme goes into the
 * layers.
 */
export function Eu5MapTools() {
  const engine = useEu5Engine();
  const clearArea = useClearArea();
  const selection = useEu5SelectionState();
  const ownerBorders = useEu5OwnerBorders();
  const namesVisible = useEu5MapNamesVisible();
  const frameSubject = useFrameSubject();
  const layout = usePlateLayout();
  const phone = layout === "phone";
  const wholeMapButton = useRef<HTMLButtonElement>(null);
  const hasSubject = selection != null && !selection.isEmpty;

  // Zoom about the middle of the clear area, so the inset does not pull the
  // subject sideways.
  const zoom = (steps: number) => {
    const insets = clearArea();
    engine.trigger.zoomMap(
      {
        x: insets.left + (window.innerWidth - insets.left - insets.right) / 2,
        y: insets.top + (window.innerHeight - insets.top - insets.bottom) / 2,
      },
      steps,
    );
  };
  const frame = () => hasSubject && frameSubject();
  const wholeMap = () => engine.trigger.fitWholeMap();

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!isPlateKey(event, wholeMapButton.current)) return;
    const action = {
      "-": () => zoom(-3),
      "+": () => zoom(3),
      "=": () => zoom(3),
      f: frame,
      "0": wholeMap,
      n: () => !event.repeat && engine.trigger.setMapNamesVisible(!namesVisible),
    }[event.key.toLowerCase()];
    if (!action) return;
    event.preventDefault();
    action();
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex items-start gap-1.5">
      <MapTools>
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
            label="Frame the selection"
            shortcut="F"
            disabled={!hasSubject}
            onClick={frame}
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
        <ToolButton ref={wholeMapButton} label="Whole map" shortcut="0" onClick={wholeMap}>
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
        <LayersMenu
          label={phone ? "Layers and theme" : "Layers"}
          layers={[
            {
              label: "Names",
              shortcut: "N",
              checked: namesVisible,
              onCheckedChange: (checked) => engine.trigger.setMapNamesVisible(checked),
            },
            {
              label: "Owner borders",
              checked: ownerBorders,
              onCheckedChange: () => engine.trigger.toggleOwnerBorders(),
            },
          ]}
          collapsed={phone && <ThemeMenuItems />}
        />
      </MapTools>
      {!phone && <ThemeSwitch className="pointer-events-auto border border-edge bg-paper-2" />}
    </div>
  );
}
