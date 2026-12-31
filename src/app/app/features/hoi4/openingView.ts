import { insetWidth } from "@/components/atlas/insetWidth";
import { clearAreaInsets, plateLayout } from "@/components/atlas/plateLayout";
import type { MapViewport } from "@pdx.tools/timelapse";
import type { Hoi4Engine } from "./game-adapter";

const WORLD = { width: 5632, height: 2048 };
/** Europe from Ireland to the Caspian Sea, and from Trondheim to Crete: most saves have their front there. */
const EUROPE = { x: 2620, y: 240, width: 940, height: 580 };

/** Move the camera to what a save shows first: the view of the save before it, its country, or Europe. */
export async function openingView(
  { map }: Hoi4Engine,
  carried: MapViewport["viewport"] | null,
  country: number | undefined,
) {
  if (!map) return;
  if (carried) return map.fitWorldRect(carried);
  const layout = plateLayout();
  const { innerWidth, innerHeight } = window;
  // The sheet of a phone opens at half height.
  const sheet = layout === "phone" ? innerHeight / 2 : 0;
  const area = clearAreaInsets(layout, insetWidth(), { top: 0, sheet });
  if (country !== undefined) return map.frameCountry(country, area);

  const free = {
    width: innerWidth - area.left - area.right,
    height: innerHeight - area.top - area.bottom,
  };
  const scale = Math.max(
    Math.min(free.width / EUROPE.width, free.height / EUROPE.height),
    // The map fills the window at every zoom.
    innerWidth / WORLD.width,
    innerHeight / WORLD.height,
  );
  const x = EUROPE.x + EUROPE.width / 2 - (area.left + free.width / 2) / scale;
  const y = EUROPE.y + EUROPE.height / 2 - (area.top + free.height / 2) / scale;
  return map.fitWorldRect({
    x: Math.round(x),
    y: Math.max(0, Math.round(y)),
    width: Math.round(innerWidth / scale),
    height: Math.round(innerHeight / scale),
  });
}
