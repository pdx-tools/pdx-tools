import latin from "@fontsource/sofia-sans/files/sofia-sans-latin-600-normal.woff2?url";
import latinExt from "@fontsource/sofia-sans/files/sofia-sans-latin-ext-600-normal.woff2?url";
import widerLatinExt from "@fontsource/public-sans/files/public-sans-latin-ext-600-normal.woff2?url";
import vietnamese from "@fontsource/public-sans/files/public-sans-vietnamese-600-normal.woff2?url";
import type { CanvasSize } from "@/lib/canvas_courier";
import type { WorldRect } from "@pdx.tools/timelapse";
import type { MapNames } from "./map-module";
import {
  CAPITAL_SPACING,
  CAPITALS_FROM,
  MAX_SIZE,
  PLACE_LINE,
  PLACE_SIZE,
  SIZE_STEP,
  modulo,
  placeNames,
  placeNamesNow,
  realmShape,
  realmSpots,
} from "./atlas";
import type { MeasureText, NamedMap, PlacedName, RealmName, RealmShape, WorldPoint } from "./atlas";
import { inkOn, meanColor } from "./ink";

const LATIN_EXT =
  "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";

/**
 * The face of the page's game text, with the ranges that each file holds.
 * Sofia Sans has no letters with a dot below, which "Đại Việt" needs, so
 * Public Sans has them.
 */
const FACES = [
  {
    family: "Sofia Sans",
    url: latin,
    unicodeRange:
      "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  },
  { family: "Sofia Sans", url: latinExt, unicodeRange: LATIN_EXT },
  { family: "Public Sans", url: widerLatinExt, unicodeRange: LATIN_EXT },
  {
    family: "Public Sans",
    url: vietnamese,
    unicodeRange:
      "U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB",
  },
];

const FALLBACK = "system-ui, sans-serif";

const font = (size: number, family: string) => `600 ${size}px ${family}`;

/** The size that a text is measured at. Widths scale with the size. */
const MEASURE_SIZE = 100;

/** The point of a location that is not on the map */
const NOT_ON_MAP = 0xffffffff;

/** Names in their places, by key */
export type PlacedNames = ReadonlyMap<string, PlacedName>;

/** A realm's land and its shape */
type Shaped = { land: Uint16Array; shape: RealmShape | null; spots: WorldPoint[] };

const GRAY: [number, number, number] = [128, 128, 128];

/** How long a name takes to come, go or change size, in milliseconds */
const CHANGE = 180;
/**
 * How long a frame can spend on placing and drawing names, in milliseconds:
 * little while the map moves, so that it stays smooth, and more while it
 * rests, so that the names settle in fewer frames
 */
const BUDGET = { moving: 4, resting: 10 };
/** How often the names alone can change the map, in milliseconds */
const STEP = 25;
/** The names are placed again when the map zooms by this factor */
const BAND = 1 / SIZE_STEP;
/** How far past its band a zoom goes before the next one, so that one notch back and forth does not swap names */
const BAND_SLACK = 1.05;

/** The width of the halo around the letters, in CSS pixels */
const HALO = 4;
/** The height of a name's picture over the size of its letters, with room for accents */
const LINE = 1.6;

/** A part of the atlas with the picture of a name, and the size of its letters there */
type Picture = {
  x: number;
  y: number;
  width: number;
  height: number;
  size: number;
  ink: string;
  /** In an ink from before the colors changed, until it is drawn again */
  stale: boolean;
};

/** A name in the view: its middle in the world, and the size of its letters in device pixels */
type Seen = {
  name: PlacedName;
  standIn: PlacedName | null;
  x: number;
  y: number;
  size: number;
  alpha: number;
};

/** The map under the names */
type MapUnder = NamedMap & {
  /** Each location's middle as `[x, y]` pairs by color id */
  points: Uint32Array;
  /** The size of the map's atlas of labels */
  atlas: { width: number; height: number };
  /** Put a picture in the atlas */
  loadLabel: (x: number, y: number, picture: ImageData) => void;
  /** Show these labels, as `show_labels` of the map takes them */
  showLabels: (labels: Float32Array) => void;
};

/**
 * A name on the map, the size that it had if it was here before, and the
 * name whose picture it shows until its own is drawn
 */
type Shown = { name: PlacedName; before: number | null; standIn: PlacedName | null };

function sameLand(a: Uint16Array, b: Uint16Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * The names on the map. Each becomes a picture that the map draws in its own
 * frame, and they are placed in the world, so a pan moves them only with
 * their land.
 */
export class MapNameLayer {
  /** Where the letters are measured, and drawn on their way to the atlas */
  private readonly ctx: OffscreenCanvasRenderingContext2D;
  private pictures = new Map<PlacedName, Picture>();
  /** The pictures from before the atlas was last cleared. Each shows until another is drawn over it. */
  private cleared = new Map<PlacedName, Picture>();
  /** Where the next picture goes in the atlas, and the height of its row */
  private pen = { x: 0, y: 0, row: 0 };
  /** The atlas has pictures that later ones replaced, whose room a clear gives back */
  private replaced = false;
  private names: RealmName[] = [];
  /** The shapes of the last names, by the key of the name */
  private shapes = new Map<string, Shaped>();
  /** Names that have come but have no shapes yet */
  private pending: MapNames | null = null;
  /** The scale that the names are placed at */
  private band = 1;
  /** The names are to be placed again, also when the scale is the same */
  private due = true;
  /** The names on their way to their places for a scale, over some frames */
  private placing: { band: number; names: Generator<void, PlacedName[]> } | null = null;
  private shown = new Map<string, Shown>();
  private leaving: PlacedName[] = [];
  /** When the names were placed last */
  private placedAt = -Infinity;
  private colors: Uint32Array | null = null;
  /** The names show on the map */
  visible = true;
  /** The names, their colors or the frame changed since the last draw, or a name is in a change */
  private dirty = true;
  private lastView: WorldRect | null = null;
  /** When the names last gave the map their labels */
  private shownAt = -Infinity;
  private readonly widths = new Map<string, number>();
  private family = FALLBACK;

  constructor(
    private frame: CanvasSize,
    private readonly map: MapUnder,
  ) {
    const ctx = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("No 2D context for the map names");
    this.ctx = ctx;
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
    // A step of the timeline changes the colors of few realms. The other
    // names keep their pictures, and the rest show theirs until they are drawn again.
    for (const [name, picture] of this.pictures) {
      picture.stale = inkKey(this.inkOf(name, this.band)) !== picture.ink;
    }
    this.dirty = true;
  }

  /**
   * The ink of a name at a scale, from its land. The map gives its band, which
   * is the low end, so that the ink is the same wherever in the band the name shows.
   */
  private inkOf(name: PlacedName, scale: number) {
    const land = this.colors ? meanColor(this.colors, name.realm.land) : GRAY;
    return inkOn(land, name.size * scale, name.realm.isPlace);
  }

  /** Give the names their shapes, only when they are about to show. */
  private shapeNames(): void {
    if (this.pending === null) return;
    const { names, locations } = this.pending;
    const { points, worldWidth } = this.map;
    this.pending = null;
    this.due = true;
    const shapes = new Map<string, Shaped>();
    const counts = new Map<string, number>();
    let start = 0;
    this.names = names.flatMap(({ text, locationCount, pieceCount, isQuiet, isPlace }) => {
      const land = locations.subarray(start, start + locationCount);
      start += locationCount;
      // Two realms can share a name.
      const count = counts.get(text) ?? 0;
      counts.set(text, count + 1);
      const key = `${isPlace ? "place " : ""}${text}#${count}`;
      // A step on the timeline changes the land of few realms. The others keep their shape.
      let known = this.shapes.get(key);
      if (!known || !sameLand(known.land, land)) {
        // The name stands on its main piece, in its shape. The land across a
        // strait is the realm's too, so the name can reach over to it.
        const piece = land.subarray(0, pieceCount);
        const at = new Float64Array(piece.length * 2);
        let size = 0;
        for (const id of piece) {
          const x = points[id * 2];
          if (x === undefined || x === NOT_ON_MAP) continue;
          at[size++] = x;
          at[size++] = points[id * 2 + 1];
        }
        const on = at.subarray(0, size);
        const shape = realmShape(on, worldWidth);
        known = { land, shape, spots: shape ? realmSpots(shape, on, worldWidth) : [] };
      }
      // The new land, because the last is a part of the buffer of all the names of its date.
      shapes.set(key, { ...known, land });
      const { shape, spots } = known;
      return shape ? [{ key, text, land, shape, spots, isQuiet, isPlace }] : [];
    });
    // No names, as over a snapshot, keep the shapes for when the names come
    // back. The names of the save go at once, because the land under them is
    // of another date.
    if (names.length > 0) this.shapes = shapes;
    else {
      this.shown.clear();
      this.leaving = [];
      this.placing = null;
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.dirty = true;
  }

  /** Match the size of the map */
  resize(frame: CanvasSize): void {
    if (frame.scaleFactor !== this.frame.scaleFactor) this.clearAtlas();
    this.frame = frame;
    this.dirty = true;
  }

  /** Place the names for this scale, if a zoom, the names or the face has made that due. */
  private place(scale: number, now: number, end: number): void {
    // A placement ends before the next, as names that come with each step of
    // the timeline would otherwise never show.
    if (this.placing === null) {
      const { band } = this;
      const inBand = scale >= band / BAND_SLACK && scale < band * BAND * BAND_SLACK;
      if (inBand && !this.due) return;
      // One change ends before the next, so a fast zoom skips the bands that it passes.
      if (now - this.placedAt < CHANGE) {
        this.dirty = true;
        return;
      }
      this.due = false;
      // The low end of the band, so that a name in it has at least the room that it was given.
      const low = BAND ** Math.floor(Math.log(scale) / Math.log(BAND));
      const last = new Map(
        low === this.band ? [...this.shown].map(([k, { name }]) => [k, name]) : [],
      );
      const names = placeNames(this.names, low, this.map, this.measure, last);
      this.placing = { band: low, names };
    }

    const { band, names } = this.placing;
    let step = names.next();
    while (!step.done && performance.now() < end) step = names.next();
    if (!step.done) {
      // The old names stay until then.
      this.dirty = true;
      return;
    }
    this.placing = null;
    this.placedAt = now;

    const before = this.shown;
    this.shown = new Map();
    for (const name of step.value) {
      const { key } = name.realm;
      const last = before.get(key);
      const stays = last !== undefined && samePlace(last.name, name);
      if (stays) before.delete(key);
      const standIn = stays ? (this.drawn(last.name) ? last.name : last.standIn) : null;
      this.shown.set(key, { name, before: stays ? last.name.size : null, standIn });
      // Letters of the same size keep their picture.
      const picture = stays && this.pictures.get(last.name);
      if (picture && Math.abs(last.name.size * this.band - name.size * band) < 0.01) {
        this.pictures.delete(last.name);
        this.pictures.set(name, picture);
      }
    }
    this.band = band;
    this.leaving = [...before.values()].map(({ name }) => name);
    // A name that keeps its picture can have new land, of another color.
    for (const { name } of this.shown.values()) {
      const picture = this.pictures.get(name);
      if (picture) picture.stale ||= inkKey(this.inkOf(name, this.band)) !== picture.ink;
    }
  }

  /** Give the map the names of this view for its next frame, when it or the names changed. */
  draw(view: WorldRect): void {
    const last = this.lastView;
    const moved =
      !last ||
      last.x !== view.x ||
      last.y !== view.y ||
      last.width !== view.width ||
      last.height !== view.height;
    if (!this.dirty && !moved) return;
    this.dirty = false;
    this.lastView = view;

    const { width, height, scaleFactor } = this.frame;
    const scale = { x: width / view.width, y: height / view.height };
    const now = performance.now();
    const end = now + (moved ? BUDGET.moving : BUDGET.resting);
    if (this.visible) {
      this.shapeNames();
      this.place(scale.x / scaleFactor, now, end);
    } else {
      this.shown.clear();
      this.leaving = [];
      this.due = true;
      this.placedAt = -Infinity;
      this.placing = null;
    }

    const done = Math.min(1, (now - this.placedAt) / CHANGE);
    if (done < 1) this.dirty = true;
    else this.leaving = [];

    const { worldWidth } = this.map;
    const seen: Seen[] = [];
    const see = (
      name: PlacedName,
      standIn: PlacedName | null,
      alpha: number,
      worldSize = name.size,
    ) => {
      // Letters grow with their land up to the largest size, and then hold it.
      const size = Math.min(worldSize * scale.x, largest(name) * scaleFactor);
      const reach = this.reach(name, size);
      const y = (name.y - view.y) * scale.y;
      if (y + reach < 0 || y - reach > height) return;
      for (const x of copies((name.x - view.x) * scale.x, reach, width, worldWidth * scale.x)) {
        seen.push({ name, standIn, x: view.x + x / scale.x, y: name.y, size, alpha });
      }
    };
    for (const { name, before, standIn } of this.shown.values()) {
      if (before === null) see(name, standIn, done);
      else see(name, standIn, 1, before + (name.size - before) * done);
    }
    // Last, so that they are the ones that do not fit in a full atlas.
    for (const name of this.leaving) see(name, null, 1 - done);
    const labels = this.labels(seen, end);
    // A frame of a large map is costly, so the names alone change it only
    // every few frames. They change with each frame of a moving map.
    if (moved || now - this.shownAt >= STEP) {
      this.map.showLabels(labels);
      this.shownAt = now;
    } else {
      this.dirty = true;
    }
  }

  /**
   * Draw the names on an image of this view, at this many pixels to a world
   * unit, also while they are hidden on the map. In a film, each frame takes
   * the names that the last one gave, so that they keep their places.
   */
  drawImage(
    ctx: OffscreenCanvasRenderingContext2D,
    view: WorldRect,
    scale: number,
    last?: PlacedNames,
  ): PlacedNames {
    this.shapeNames();
    const [width, height] = [view.width * scale, view.height * scale];
    const placed = placeNamesNow(this.names, scale, this.map, this.measure, last);
    for (const name of placed) {
      const size = Math.min(name.size * scale, largest(name));
      const reach = this.reach(name, size);
      const y = (name.y - view.y) * scale;
      if (y + reach < 0 || y - reach > height) continue;
      const ink = this.inkOf(name, scale);
      const span = this.map.worldWidth * scale;
      for (const x of copies((name.x - view.x) * scale, reach, width, span)) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(name.angle);
        drawName(ctx, name, { x: 0, y: 0, size, halo: HALO }, ink, this.family);
        ctx.restore();
      }
    }
    return new Map(placed.map((name) => [name.realm.key, name]));
  }

  /** How far a name of this size reaches from its middle, whatever its turn */
  private reach(name: PlacedName, size: number): number {
    return (this.measure(name.realm.text, name.capitals) * size) / 2 + size;
  }

  /** The labels of these names, as the map takes them */
  private labels(seen: Seen[], end: number): Float32Array {
    // New pictures take what is left of the frame, and the rest wait for the next.
    const inView = new Set(seen.map(({ name }) => name));
    for (const name of inView) {
      if (this.pictures.get(name)?.stale === false) continue;
      if (performance.now() > end) {
        this.dirty = true;
        break;
      }
      if (this.picture(name) !== null) continue;
      // A full atlas makes room by dropping old pictures and the names that are
      // out of view. If it has none, the names that do not fit do not show.
      const needed = [...this.pictures].every(([other, { stale }]) => !stale && inView.has(other));
      if (needed && !this.replaced) continue;
      this.clearAtlas();
      // From the first name again, as the first ones get the room.
      return this.labels(seen, end);
    }
    return Float32Array.from(
      seen.flatMap(({ name, standIn, x, y, size, alpha }) => {
        const picture = this.drawn(name) ?? (standIn && this.drawn(standIn));
        if (!picture) return [];
        // Inside the clear edge, as the map blends the edge with its outside.
        const [left, top] = [picture.x + 1, picture.y + 1];
        const [width, height] = [picture.width - 2, picture.height - 2];
        const by = size / picture.size;
        return [x, y, width * by, height * by, name.angle, alpha, left, top, width, height];
      }),
    );
  }

  /** The picture of a name, also one from before the atlas was cleared that is still in it */
  private drawn(name: PlacedName): Picture | undefined {
    const cleared = this.cleared.get(name);
    return this.pictures.get(name) ?? (cleared && this.intact(cleared) ? cleared : undefined);
  }

  /** True for a picture from before the atlas was cleared that no new one is drawn over */
  private intact({ x, y }: Picture): boolean {
    const { pen } = this;
    return y >= pen.y + pen.row || (y >= pen.y && x >= pen.x);
  }

  /** Draw the picture of a name in the atlas, or give null when the atlas is full */
  private picture(name: PlacedName): Picture | null {
    const { atlas } = this.map;
    // The map draws a picture between its pixels, which at one for one blurs the letters.
    const detail = Math.max(2, this.frame.scaleFactor);
    // The size at the high end of the band, so that a zoom inside it does not stretch the letters.
    const top = name.size * this.band * BAND * BAND_SLACK;
    const size = Math.min(top, largest(name)) * detail;
    const halo = HALO * detail;
    // A picture has a clear edge, so that a label does not show what is next to it in the atlas.
    const width = Math.ceil(this.measure(name.realm.text, name.capitals) * size + halo) + 2;
    const line = name.realm.isPlace ? PLACE_LINE : LINE;
    const height = Math.ceil(size * line + halo) + 2;
    const { pen } = this;
    if (pen.x + width > atlas.width) {
      pen.x = 0;
      pen.y += pen.row;
      pen.row = 0;
    }
    if (width > atlas.width || pen.y + height > atlas.height) return null;

    const ink = this.inkOf(name, this.band);
    this.map.loadLabel(
      pen.x,
      pen.y,
      drawPicture(this.ctx, name, { width, height, size, halo }, ink, this.family),
    );
    const picture = { x: pen.x, y: pen.y, width, height, size, ink: inkKey(ink), stale: false };
    this.replaced ||= this.pictures.has(name);
    this.pictures.set(name, picture);
    pen.x += width;
    pen.row = Math.max(pen.row, height);
    return picture;
  }

  private clearAtlas(): void {
    const kept = [...this.cleared].filter(([, picture]) => this.intact(picture));
    this.cleared = new Map([...kept, ...this.pictures]);
    this.pictures = new Map();
    this.replaced = false;
    this.pen = { x: 0, y: 0, row: 0 };
  }

  private readonly measure: MeasureText = (text, capitals) => {
    const key = `${capitals ? "^" : "_"}${text}`;
    let width = this.widths.get(key);
    if (width === undefined) {
      this.ctx.font = font(MEASURE_SIZE, this.family);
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
   * Load the faces into this worker. Until all are there, the names use a fallback and do not
   * ask for them: Chromium keeps the fallback for each font string that a worker used too early.
   */
  private async loadFont(): Promise<void> {
    const { fonts } = self as unknown as { fonts?: FontFaceSet };
    if (!fonts) return;
    await Promise.all(
      FACES.map(async ({ family, url, unicodeRange }) => {
        const face = new FontFace(family, `url(${url})`, { weight: "600", unicodeRange });
        fonts.add(face);
        try {
          await face.load();
        } catch (error) {
          console.warn("The map names keep a fallback face for some letters", error);
        }
      }),
    );
    this.family = `"Sofia Sans", "Public Sans", ${FALLBACK}`;
    this.widths.clear();
    this.clearAtlas();
    this.due = true;
    this.dirty = true;
  }
}

const inkKey = ({ letters, halo }: { letters: string; halo: string }) => `${letters} ${halo}`;

/**
 * Where a name shows in a view this wide: once for each copy of the world,
 * which is `span` wide, that the name reaches into the view from
 */
function copies(x: number, reach: number, width: number, span: number): number[] {
  const found = [];
  for (let at = modulo(x + reach, span) - reach; at - reach <= width; at += span) found.push(at);
  return found;
}

/** True for one name in one place. Another case is another name, because its letters differ. */
const samePlace = (a: PlacedName, b: PlacedName) =>
  a.x === b.x && a.y === b.y && a.angle === b.angle && a.capitals === b.capitals;

/** The largest letters of a name, in CSS pixels */
const largest = ({ capitals, realm }: PlacedName) =>
  capitals ? MAX_SIZE : realm.isPlace ? PLACE_SIZE : CAPITALS_FROM - 1;

/** Draw the name in the middle of a picture */
function drawPicture(
  ctx: OffscreenCanvasRenderingContext2D,
  name: PlacedName,
  { width, height, size, halo }: { width: number; height: number; size: number; halo: number },
  ink: { letters: string; halo: string },
  family: string,
): ImageData {
  const { canvas } = ctx;
  // A new size clears the canvas and its settings, so it only grows.
  if (canvas.width < width) canvas.width = width;
  if (canvas.height < height) canvas.height = height;
  ctx.clearRect(0, 0, width, height);
  drawName(ctx, name, { x: width / 2, y: height / 2, size, halo }, ink, family);
  return ctx.getImageData(0, 0, width, height);
}

/** Draw a name with its middle at a point */
function drawName(
  ctx: OffscreenCanvasRenderingContext2D,
  name: PlacedName,
  at: { x: number; y: number; size: number; halo: number },
  ink: { letters: string; halo: string },
  family: string,
): void {
  const { size } = at;
  const spacing = name.capitals ? size * CAPITAL_SPACING : 0;
  const text = name.capitals ? name.realm.text.toUpperCase() : name.realm.text;
  ctx.font = font(size, family);
  ctx.letterSpacing = `${spacing}px`;
  ctx.lineJoin = "round";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.strokeStyle = ink.halo;
  ctx.lineWidth = at.halo;
  // The space after the last letter would move the text off its middle.
  const x = at.x + spacing / 2;
  const y = name.realm.isPlace ? at.y - size : at.y;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = ink.letters;
  ctx.fillText(text, x, y);
  if (!name.realm.isPlace) return;
  ctx.beginPath();
  ctx.arc(at.x, at.y, size * 0.32, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.fill();
}
