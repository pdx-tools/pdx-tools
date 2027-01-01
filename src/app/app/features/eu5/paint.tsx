import { cx } from "class-variance-authority";
import MapIcon from "@heroicons/react/24/outline/MapIcon";
import type { Paint } from "@/wasm/wasm_eu5";
import { atlasIconButton } from "@/components/atlas/buttons";
import { dequal } from "@/lib/dequal";
import { useEu5Context, useEu5Engine, useEu5MapMode, useEu5Paint, useEu5Timelapse } from "./store";

/** Puts a subject on the map, and takes the same off again for the map mode that it is over. */
export function PaintButton({ paint }: { paint: Paint }) {
  const { trigger } = useEu5Engine();
  const store = useEu5Context();
  const isOn = dequal(useEu5Paint(), paint);
  const mode = useEu5MapMode();
  return (
    <button
      type="button"
      // As the map modes, which a film does not let the reader change
      disabled={useEu5Timelapse().status !== "idle"}
      aria-pressed={isOn}
      aria-label="Show on map"
      title="Show on map"
      onClick={() => {
        void trigger.paint(isOn ? { kind: "mode", mode } : paint);
        // A phone's full sheet hides the map.
        if (!isOn) store.getState().showPick();
      }}
      className={cx(
        atlasIconButton,
        "border border-edge hover:border-ink aria-pressed:border-ink aria-pressed:hover:bg-ink-2 pointer-coarse:size-9",
      )}
    >
      <MapIcon className="size-[18px]" />
    </button>
  );
}
