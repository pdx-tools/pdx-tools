import type { MapWorldSettings } from "@/features/map/map-module";

export const EU4_WORLD: MapWorldSettings = {
  width: 5632,
  height: 2048,
  // Provinces are larger on the map than EU5's locations, and the map is a third of the size.
  zooms: { borders: 0.8, jumpBelow: 1, jump: 2 },
};
