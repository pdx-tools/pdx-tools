import { proxy, transfer } from "comlink";
import type { MapTheme } from "@/components/atlas/colorScheme";
import { fetchBundle, mapControls, startMapWorker } from "@/features/map/map-adapter";
import type { MapEngine } from "@/features/map/map-adapter";
import type { CanvasPoint } from "@/features/map/map-module";
import { captureException } from "@/lib/captureException";
import { CanvasCourierHost } from "@/lib/canvas_courier";
import type { CanvasCourierSurface, CanvasCourierTransport } from "@/lib/canvas_courier";
import type { MapBorders } from "@/wasm/wasm_eu4";
import type { DateComponents, MapViewport } from "@pdx.tools/timelapse";
import type { MapEvents } from "../worker/map";
import type { MapColors } from "../worker/module";
import { getEu4Worker } from "../worker/getEu4Worker";

/** The size of the world, in map pixels */
export const EU4_WORLD = { width: 5632, height: 2048 };

/** EU4's page has one look, so its map does not follow the site's color scheme. The paper is slate-900. */
const THEME: MapTheme = { paper: 0x0f172a, sea: 0x455e77, ink: 0xffffff };

/** Scroll lines of a press on a zoom button */
const ZOOM_STEPS = 4;

type OpenMap = { release: string; worker: Worker | null; engine: Promise<MapEngine> };

/** The canvas of the page and the map on it, which saves of one patch share. */
export class Eu4MapHost {
  readonly courier: CanvasCourierHost;
  #surface = Promise.withResolvers<[CanvasCourierSurface, CanvasCourierTransport]>();
  #open: OpenMap | null = null;
  #disposed = false;

  constructor() {
    this.courier = new CanvasCourierHost(
      "h-full w-full touch-none select-none outline-none",
      (...surface) => this.#surface.resolve(surface),
    );
  }

  get isEmpty() {
    return this.#open === null;
  }

  /** Whether the map on screen is that of a patch. */
  shows(release: string) {
    return this.#open?.release === release;
  }

  /** The map of a patch: the one on screen, or a new one on a new canvas. */
  engine(release: string, url: string): Promise<MapEngine> {
    if (this.#open && this.shows(release)) return this.#open.engine;
    if (this.#open !== null) {
      this.#open.worker?.terminate();
      this.#surface = Promise.withResolvers();
      this.courier.renew();
    }
    const open: OpenMap = { release, worker: null, engine: null! };
    open.engine = this.#start(url, (worker) => (open.worker = worker));
    // The next save starts a map that failed again, also of this patch.
    open.engine.catch(() => (open.release = ""));
    this.#open = open;
    return open.engine;
  }

  async #start(url: string, started: (worker: Worker) => void): Promise<MapEngine> {
    const [{ offscreen }, transport] = await this.#surface.promise;
    if (this.#disposed) throw new DOMException("The page closed", "AbortError");
    const { raw, map } = startMapWorker(getEu4Worker());
    started(raw);
    const engine = await map.createMapEngine(
      transfer(
        {
          canvas: offscreen,
          namesVisible: false,
          display: transport.currentSize(),
          inputConfig: transport.inputConfig,
          theme: THEME,
        },
        [offscreen],
      ),
      proxy({ mapBundle: { fetch: () => fetchBundle(url) }, onProgress() {} }),
    );
    void engine.startHoverTracking();
    return engine;
  }

  dispose() {
    this.#disposed = true;
    this.#open?.worker?.terminate();
    this.courier.dispose();
  }
}

type Listeners = { [K in keyof MapEvents]: Set<MapEvents[K]> };

/** The map as the page of one save uses it. */
export class Eu4Map {
  readonly #controls: ReturnType<typeof mapControls>;
  readonly #listeners: Listeners = { hover: new Set(), press: new Set() };
  /** Where the map looks. Null until its first frame. */
  viewport: MapViewport | null = null;

  constructor(
    private readonly host: CanvasCourierHost,
    private readonly engine: MapEngine,
  ) {
    this.#controls = mapControls(engine, () => false);
    this.#controls.onViewportChange((viewport) => (this.viewport = viewport));
    this.#controls.onCursorHintUpdate((hint) => host.setCursor(hint));
    void getEu4Worker().eu4OnMapEvents(
      proxy({
        hover: (id: number | null) => this.#listeners.hover.forEach((x) => x(id)),
        press: (id: number | null, at: CanvasPoint) =>
          this.#listeners.press.forEach((x) => x(id, at)),
      }),
    );
  }

  get canvas() {
    return this.host.canvas;
  }

  /** Give the map the keys. */
  focus() {
    this.canvas?.focus({ preventScroll: true, focusVisible: false });
  }

  /** Call `listener` as the pointer rests on, or presses, another province. Returns how to stop. */
  listen<K extends keyof MapEvents>(event: K, listener: MapEvents[K]): () => void {
    this.#listeners[event].add(listener);
    return () => this.#listeners[event].delete(listener);
  }

  /** Resolves once the map has the colors, so that the next frame of a film shows them. */
  updateProvinceColors(
    primary: Uint8Array,
    secondary: Uint8Array,
    options?: { country?: Uint8Array },
  ): Promise<void> {
    const colors = { primary, secondary, country: options?.country } as MapColors;
    return getEu4Worker().eu4PaintMap(colors);
  }

  setBorders(borders: MapBorders) {
    this.#controls.setOwnerBorders(borders.country || borders.mapMode);
    getEu4Worker().eu4SetMapBorders(borders).catch(captureException);
  }

  /** Outline these provinces and no others. */
  lightProvinces(provinceIds: readonly number[]): Promise<void> {
    return getEu4Worker().eu4LightProvinces(Uint16Array.from(provinceIds));
  }

  zoomIn() {
    this.#zoom(ZOOM_STEPS);
  }

  zoomOut() {
    this.#zoom(-ZOOM_STEPS);
  }

  #zoom(steps: number) {
    const { canvas } = this;
    if (canvas) this.#controls.zoomAbout(canvas.clientWidth / 2, canvas.clientHeight / 2, steps);
  }

  /** Show provinces whole in the part of the map that a panel on the right does not cover. */
  goToProvinces(provinceIds: readonly number[], panelWidth = 0) {
    return this.#controls.frame(
      () => getEu4Worker().eu4LandOfProvinces(provinceIds),
      insets(panelWidth),
    );
  }

  /** Move a pressed point out from under a panel on the right. */
  revealPress(at: CanvasPoint, panelWidth: number) {
    return this.#controls.revealPress(at, insets(panelWidth));
  }

  goToCapital(tag: string, panelWidth = 0) {
    return this.#controls.frame(() => getEu4Worker().eu4LandOfCapital(tag), insets(panelWidth));
  }

  /** Show a part of the world that was in view before, or the opening view of the save. */
  open(view: MapViewport["viewport"] | null, onPlayer: boolean): Promise<void> {
    return view ? this.engine.fitWorldRect(view) : getEu4Worker().eu4OpenMapView(onPlayer);
  }

  async screenshot(
    kind: "view" | 1 | 2,
    { date, fontFamily }: { date: string; fontFamily: string },
  ): Promise<Blob> {
    const image = drawDate(date, fontFamily, kind === "view" ? window.devicePixelRatio : kind * 4);
    const caption = transfer({ image, margin: 0 }, [image]);
    return kind === "view"
      ? this.engine.generateViewScreenshot(caption)
      : this.engine.generateWorldScreenshot(kind, caption, true);
  }

  beginRecording(options: Parameters<MapEngine["beginTimelapseRecording"]>[0]) {
    return this.engine.beginTimelapseRecording(options);
  }

  recordFrame(date: DateComponents) {
    return this.engine.recordTimelapseFrame(date);
  }

  finishRecording() {
    return this.engine.finishTimelapseRecording();
  }

  endRecording() {
    return this.engine.endTimelapseRecording();
  }
}

const insets = (right: number) => ({ left: 0, right, top: 0, bottom: 0 });

/** The date on a plate, for the bottom left corner of a screenshot */
function drawDate(date: string, fontFamily: string, scale: number): ImageBitmap {
  const context = (width: number, height: number) => {
    const ctx = new OffscreenCanvas(width, height).getContext("2d");
    if (!ctx) throw new Error("could not create the date of the screenshot");
    ctx.font = `700 ${20 * scale}px ${fontFamily}`;
    return ctx;
  };
  const text = context(1, 1).measureText(date);
  const textHeight = text.actualBoundingBoxAscent + text.actualBoundingBoxDescent;
  const textWidth = text.actualBoundingBoxLeft + text.actualBoundingBoxRight;
  const ctx = context(Math.ceil(textWidth + 32 * scale), Math.ceil(textHeight * 3));
  const { canvas } = ctx;
  ctx.fillStyle = "#20272c";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(date, 16 * scale, canvas.height - textHeight);
  return canvas.transferToImageBitmap();
}
