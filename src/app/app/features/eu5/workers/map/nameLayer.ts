import latin from "@fontsource/public-sans/files/public-sans-latin-600-normal.woff2?url";
import latinExt from "@fontsource/public-sans/files/public-sans-latin-ext-600-normal.woff2?url";
import vietnamese from "@fontsource/public-sans/files/public-sans-vietnamese-600-normal.woff2?url";
import type { MapNames } from "./map-module";
import {
  CAPITAL_SPACING,
  CAPITALS_FROM,
  MAX_SIZE,
  SIZE_STEP,
  placeNames,
  realmShape,
  realmSpots,
} from "./atlas";
import type { MeasureText, PlacedName, RealmName, RealmShape, Rect, WorldPoint } from "./atlas";
import { inkOn, meanColor } from "./ink";

/** The face of the page's game text, with the ranges that each file holds */
const FACES = [
  {
    url: latin,
    unicodeRange:
      "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  },
  {
    url: latinExt,
    unicodeRange:
      "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
  },
  {
    url: vietnamese,
    unicodeRange:
      "U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB",
  },
];

const font = (size: number) => `600 ${size}px "Public Sans", system-ui, sans-serif`;

/** The size that a text is measured at. Widths scale with the size. */
const MEASURE_SIZE = 100;

type Frame = { width: number; height: number; scaleFactor: number };

/** The point of a location that is not on the map */
const NOT_ON_MAP = 0xffffffff;

/** A realm's land and its shape */
type Shaped = { land: Uint16Array; shape: RealmShape | null; spots: WorldPoint[] };

/** How long a name takes to come, go or change size, in milliseconds */
const CHANGE = 180;
/** The names are placed again when the map zooms by this factor */
const BAND = 1 / SIZE_STEP;
/** How far past its band a zoom goes before the next one, so that one notch back and forth does not swap names */
const BAND_SLACK = 1.05;

/** A name on the map, and the size that it had if it was here before */
type Shown = { name: PlacedName; before: number | null };

function sameLand(a: Uint16Array, b: Uint16Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** A key for a list of locations: its length and a hash of its ids */
function landKey(locations: Uint16Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < locations.length; i++) hash = Math.imul(hash ^ locations[i], 0x01000193);
  return `${locations.length}:${hash >>> 0}`;
}

/**
 * The names on the map, drawn on their own canvas over it. The map worker
 * draws them in the same frame as the map, and they are placed in the world,
 * so a pan moves them only with their land.
 */
export class MapNameLayer {
  private readonly ctx: OffscreenCanvasRenderingContext2D;
  private names: RealmName[] = [];
  /** The shapes of the last names, by a key of their land */
  private shapes = new Map<string, Shaped>();
  /** Names that have come but have no shapes yet */
  private pending: MapNames | null = null;
  /** The scale that the names are placed at, or null to place them again */
  private band: number | null = null;
  private shown = new Map<string, Shown>();
  private leaving: PlacedName[] = [];
  /** When the names were placed last */
  private placedAt = -Infinity;
  private colors: Uint32Array | null = null;
  private inks = new WeakMap<PlacedName, ReturnType<typeof inkOn>>();
  private visible = true;
  /** The names, colors or canvas changed since the last draw, or a name is in a change */
  private dirty = true;
  private lastView: Rect | null = null;
  /** The canvas has nothing on it */
  private blank = true;
  private readonly widths = new Map<string, number>();
  private frame: Frame;

  /**
   * @param map Each location's middle as `[x, y]` pairs by color id, the
   * width of the world, and the location at a point. They are of one map, so
   * a shape stays true.
   */
  constructor(
    private readonly canvas: OffscreenCanvas,
    frame: Frame,
    private readonly map: {
      points: Uint32Array;
      worldWidth: number;
      locationAt: (x: number, y: number) => number;
    },
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No 2D context for the map names");
    this.ctx = ctx;
    this.frame = frame;
    this.resize(frame);
    // A canvas that lost its picture draws the names again.
    canvas.addEventListener("contextrestored", () => {
      this.dirty = true;
    });
    void this.loadFont();
  }

  /** Take the names for the map. They get their shapes when they show. */
  setNames(names: MapNames): void {
    this.pending = names;
    this.dirty = true;
  }

  /** Take the color of each location, by color id. The ink of a name comes from its land. */
  setColors(colors: Uint32Array): void {
    this.colors = colors;
    this.inks = new WeakMap();
    this.dirty = true;
  }

  /** Give the names their shapes, only when they are about to show. */
  private shapeNames(): void {
    if (this.pending === null) return;
    const { names, locations } = this.pending;
    const { points, worldWidth } = this.map;
    this.pending = null;
    this.band = null;
    const shapes = new Map<string, Shaped>();
    const keys = new Map<string, number>();
    let start = 0;
    this.names = names.flatMap(({ text, locationCount }) => {
      const land = locations.subarray(start, start + locationCount);
      start += locationCount;
      // A step on the timeline changes the land of few realms. The others keep their shape.
      const key = landKey(land);
      let known = shapes.get(key) ?? this.shapes.get(key);
      // Two lists of land can have one key, so the land must also be the same.
      if (!known || !sameLand(known.land, land)) {
        const at = new Float64Array(land.length * 2);
        let size = 0;
        for (const id of land) {
          const x = points[id * 2];
          if (x === undefined || x === NOT_ON_MAP) continue;
          at[size++] = x;
          at[size++] = points[id * 2 + 1];
        }
        const on = at.subarray(0, size);
        const shape = realmShape(on, worldWidth);
        known = { land, shape, spots: shape ? realmSpots(shape, on, worldWidth) : [] };
      }
      shapes.set(key, known);
      // Two realms can share a name.
      const count = keys.get(text) ?? 0;
      keys.set(text, count + 1);
      const { shape, spots } = known;
      return shape ? [{ key: `${text}#${count}`, text, land, shape, spots }] : [];
    });
    // No names, as over a snapshot, keep the shapes for when the names come back.
    if (names.length > 0) this.shapes = shapes;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.dirty = true;
  }

  /** Match the size of the map canvas, in device pixels */
  resize(frame: Frame): void {
    const same =
      frame.width === this.frame.width &&
      frame.height === this.frame.height &&
      frame.scaleFactor === this.frame.scaleFactor;
    if (same && this.canvas.width === frame.width && this.canvas.height === frame.height) return;
    this.frame = frame;
    this.canvas.width = frame.width;
    this.canvas.height = frame.height;
    this.blank = true;
    this.dirty = true;
  }

  /** Place the names for this scale, if a zoom, the names or the face has made that due. */
  private place(scale: number, now: number): void {
    const { band } = this;
    if (band !== null && scale >= band / BAND_SLACK && scale < band * BAND * BAND_SLACK) return;
    // One change ends before the next, so a fast zoom skips the bands that it passes.
    if (now - this.placedAt < CHANGE) {
      this.dirty = true;
      return;
    }
    this.placedAt = now;
    // The low end of the band, so that a name in it has at least the room that it was given.
    const low = BAND ** Math.floor(Math.log(scale) / Math.log(BAND));
    this.band = low;

    const { worldWidth, locationAt } = this.map;
    const before = this.shown;
    this.shown = new Map();
    for (const name of placeNames(this.names, low, worldWidth, locationAt, this.measure)) {
      const { key } = name.realm;
      const last = before.get(key);
      const stays = last !== undefined && samePlace(last.name, name);
      if (stays) before.delete(key);
      this.shown.set(key, { name, before: stays ? last.name.size : null });
    }
    this.leaving = [...before.values()].map(({ name }) => name);
  }

  /** Draw the names for this view, when it or the names changed. */
  draw(view: Rect): void {
    const last = this.lastView;
    if (
      !this.dirty &&
      last &&
      last.x === view.x &&
      last.y === view.y &&
      last.width === view.width &&
      last.height === view.height
    ) {
      return;
    }
    this.dirty = false;
    this.lastView = view;

    const { ctx, frame } = this;
    const width = frame.width / frame.scaleFactor;
    const height = frame.height / frame.scaleFactor;
    const scale = { x: width / view.width, y: height / view.height };
    const now = performance.now();
    if (this.visible) {
      this.shapeNames();
      this.place(scale.x, now);
    } else {
      this.shown.clear();
      this.leaving = [];
      this.band = null;
      this.placedAt = -Infinity;
    }

    const done = Math.min(1, (now - this.placedAt) / CHANGE);
    if (done < 1) this.dirty = true;
    else this.leaving = [];
    const empty = this.shown.size === 0 && this.leaving.length === 0;
    if (empty && this.blank) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, frame.width, frame.height);
    this.blank = empty;

    ctx.setTransform(frame.scaleFactor, 0, 0, frame.scaleFactor, 0, 0);
    ctx.lineJoin = "round";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const { worldWidth } = this.map;
    const drawAt = (name: PlacedName, alpha: number, worldSize = name.size) => {
      // Letters grow with their land up to the largest size, and then hold it.
      const size = Math.min(worldSize * scale.x, name.capitals ? MAX_SIZE : CAPITALS_FROM - 1);
      const reach = (this.measure(name.realm.text, name.capitals) * size) / 2 + size;
      const span = worldWidth * scale.x;
      // The copy of the world that the view shows
      const x = modulo((name.x - view.x) * scale.x + reach, span) - reach;
      const y = (name.y - view.y) * scale.y;
      if (x - reach > width || y + reach < 0 || y - reach > height) return;
      ctx.globalAlpha = alpha;
      drawName(ctx, name, { x, y, size }, this.inkOf(name));
    };
    for (const name of this.leaving) drawAt(name, 1 - done);
    for (const { name, before } of this.shown.values()) {
      if (before === null) drawAt(name, done);
      else drawAt(name, 1, before + (name.size - before) * done);
    }
    ctx.globalAlpha = 1;
  }

  private inkOf(name: PlacedName): ReturnType<typeof inkOn> {
    let ink = this.inks.get(name);
    if (ink === undefined) {
      // The size in the band, so that a zoom inside it does not change the ink.
      const size = name.size * (this.band ?? 1);
      ink = inkOn(this.colors ? meanColor(this.colors, name.realm.land) : [128, 128, 128], size);
      this.inks.set(name, ink);
    }
    return ink;
  }

  private readonly measure: MeasureText = (text, capitals) => {
    const key = `${capitals ? "^" : "_"}${text}`;
    let width = this.widths.get(key);
    if (width === undefined) {
      this.ctx.font = font(MEASURE_SIZE);
      this.ctx.letterSpacing = "0px";
      const shown = capitals ? text.toUpperCase() : text;
      width =
        this.ctx.measureText(shown).width / MEASURE_SIZE +
        (capitals ? shown.length * CAPITAL_SPACING : 0);
      this.widths.set(key, width);
    }
    return width;
  };

  /**
   * Load the face into this worker. Until then, the names use a fallback
   * face. Each file changes the widths of its letters when it loads.
   */
  private async loadFont(): Promise<void> {
    const { fonts } = self as unknown as { fonts?: FontFaceSet };
    if (!fonts) return;
    await Promise.all(
      FACES.map(async ({ url, unicodeRange }) => {
        const face = new FontFace("Public Sans", `url(${url})`, { weight: "600", unicodeRange });
        fonts.add(face);
        try {
          await face.load();
        } catch (error) {
          console.warn("The map names keep a fallback face for some letters", error);
          return;
        }
        this.widths.clear();
        this.band = null;
        this.dirty = true;
      }),
    );
  }
}

const modulo = (value: number, by: number) => ((value % by) + by) % by;

/** True for one name in one place. Another case is another name, because its letters differ. */
const samePlace = (a: PlacedName, b: PlacedName) =>
  a.x === b.x && a.y === b.y && a.angle === b.angle && a.capitals === b.capitals;

function drawName(
  ctx: OffscreenCanvasRenderingContext2D,
  name: PlacedName,
  at: { x: number; y: number; size: number },
  ink: { letters: string; halo: string },
): void {
  const { size } = at;
  const text = name.capitals ? name.realm.text.toUpperCase() : name.realm.text;
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate(name.angle);
  ctx.font = font(size);
  const spacing = name.capitals ? size * CAPITAL_SPACING : 0;
  ctx.letterSpacing = `${spacing}px`;
  // The space after the last letter would move the text off its middle.
  ctx.translate(spacing / 2, 0);
  ctx.strokeStyle = ink.halo;
  ctx.lineWidth = 4;
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = ink.letters;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}
