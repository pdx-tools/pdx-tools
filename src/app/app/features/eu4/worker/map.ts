import { proxy, transfer, wrap } from "comlink";
import type { Remote } from "comlink";
import type { CanvasPoint, MapEndpoint } from "@/features/map/map-module";
import type { LogLevel } from "@/lib/isDeveloper";
import type { LandGroups, WasmViewportInsets } from "@/wasm/wasm_pdx_map";
import type { MapBorders } from "@/wasm/wasm_eu4";
import { wasm } from "./common";
import type { MapColors } from "./module";

export type { LandGroups, WasmViewportInsets };

/** A province that the player points at or presses, there on the canvas. Null is no province. */
export type MapEvents = {
  hover: (provinceId: number | null) => void;
  press: (provinceId: number | null, at: CanvasPoint) => void;
};

/** The map of the page. Each new canvas brings a new one. */
let map: { endpoint: Remote<MapEndpoint>; hasLocations: boolean } | null = null;
let events: MapEvents | null = null;

/** What the map shows, painted again when a part of it changes */
const shown: { colors: Required<MapColors> | null; borders: MapBorders; lit: Uint16Array } = {
  colors: null,
  borders: { province: true, country: true, mapMode: false },
  lit: new Uint16Array(),
};

/** Join the map's worker, which `startMapWorker` calls. */
export async function initialize(port: MessagePort, _level: LogLevel) {
  const endpoint = wrap<MapEndpoint>(port);
  map = { endpoint, hasLocations: false };
  void endpoint.onLocationHoverUpdate(
    proxy((event) => events?.hover(event.kind === "update" ? event.locationIdx || null : null)),
  );
  void endpoint.onLocationClickUpdate(
    proxy((event, at) =>
      events?.press(event.kind === "clear" ? null : event.locationIdx || null, at),
    ),
  );
  await wasm.initializeModule();
  void endpoint.describeWorld(wasm.module.map_settings());
}

/** Send the map's events to the page of a save, which starts with no province outlined. */
export function eu4OnMapEvents(next: MapEvents) {
  events = next;
  shown.lit = new Uint16Array();
}

/** Paint what is shown. Resolves once the map has it, so that a film's next frame shows it. */
async function paint() {
  if (map === null || shown.colors === null) return;
  const { primary, secondary, country } = shown.colors;
  const arrays = wasm.save.paint_provinces(primary, secondary, country, shown.borders, shown.lit);
  // The colors are of a save of another patch, whose page is still up while the next one opens.
  if (!arrays) return;
  if (!map.hasLocations) {
    map.hasLocations = true;
    const groupingTable = new Uint32Array();
    await map.endpoint.syncSave(
      transfer({ locations: arrays, groupingTable }, [arrays.buffer, groupingTable.buffer]),
    );
    return;
  }
  // The primary, border and secondary colors, then the flags
  const count = arrays.length / 5;
  const colors = arrays.slice(0, count * 3);
  const flags = arrays.slice(count * 3, count * 4);
  await map.endpoint.syncMapData(transfer({ colors, flags }, [colors.buffer, flags.buffer]));
}

/** Without country colors, the map keeps the ones before. */
export function eu4PaintMap({ primary, secondary, country }: MapColors) {
  shown.colors = { primary, secondary, country: country ?? shown.colors?.country ?? primary };
  return paint();
}

export function eu4SetMapBorders(borders: MapBorders) {
  shown.borders = borders;
  return paint();
}

/** Outline these provinces and no others. */
export function eu4LightProvinces(provinceIds: Uint16Array) {
  shown.lit = provinceIds;
  return paint();
}

/** Open the map on the capital of the player, or on the whole world. */
export async function eu4OpenMapView(onPlayer: boolean) {
  const capital = onPlayer ? wasm.save.capital_color_index() : undefined;
  await map?.endpoint.openView(capital);
}

/**
 * Provinces as land for the map to frame. Each is on its own, so the map shows all of them, or
 * the first when they are too far apart to fit.
 */
export function eu4LandOfProvinces(provinceIds: readonly number[]): LandGroups {
  const colorIndex = wasm.save.province_id_to_color_index();
  return { groups: provinceIds.flatMap((id) => (id in colorIndex ? [[colorIndex[id]]] : [])) };
}

export function eu4LandOfCapital(tag: string): LandGroups {
  const capital = wasm.save.capital_color_index(tag);
  return { groups: capital === undefined ? [] : [[capital]] };
}
