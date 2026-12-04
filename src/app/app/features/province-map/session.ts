import { proxy, transfer, wrap } from "comlink";
import type { Remote } from "comlink";
import { CanvasCourierHost } from "@/lib/canvas_courier";
import type { CanvasCourierSurface, CanvasCourierTransport } from "@/lib/canvas_courier";
import { captureException } from "@/lib/captureException";
import { isWebGPUSupported } from "@/lib/compatibility";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { getLogLevel } from "@/lib/isDeveloper";
import { trackWorker } from "@/lib/sentryWorker";
import { isUnsupportedEnvironment } from "@/lib/unsupportedEnvironment";
import { registerAnalysisTerminator } from "@/features/engine/analysisLifecycle";
import type { SaveGameInput } from "@/features/engine/engineStore";
import type { createProvinceMapModule } from "./map-module";

const GPU_UNAVAILABLE = "This browser or device does not support WebGPU.";
const CANVAS_CLASS = "h-full w-full touch-none outline-none";

type ProvinceMapWorker = ReturnType<
  typeof createProvinceMapModule<unknown, ReturnType<typeof getLogLevel>>
>;

/** The save worker functions that the map needs, which each game's save worker has */
export type ProvinceMapSaveWorker<Country, Details> = {
  loadGameBundle(url: string): Promise<Country[]>;
  locationArrays(): Promise<Uint32Array>;
  locationFlags(tag: string | null): Promise<Uint32Array>;
  capitalProvince(tag: string): Promise<number | null>;
  provinceDetails(provinceId: number): Promise<Details | null>;
};

/** How a game's analysis gives its save to the map */
export type ProvinceMapGame<Save, Meta, Country, Details> = {
  /** The game in messages, such as "HOI4" */
  name: string;
  /** Whether the input of the home page analysis is `save` */
  isSave: (input: SaveGameInput | null, save: Save) => boolean;
  saveWorker: () => ProvinceMapSaveWorker<Country, Details>;
  /** Start the game's map worker */
  createMapWorker: () => Worker;
  /** The asset bundle for the save, or null when none was compiled */
  resolveBundle: (meta: Meta) => { game: string; map: string } | null;
  /** The country whose capital the map opens on */
  capitalTag: (meta: Meta) => string | null;
};

export type ProvinceMapStatus =
  | { kind: "waiting" }
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "unavailable"; reason: string };

export type ProvinceMapSnapshot<Country> = {
  status: ProvinceMapStatus;
  /** Countries that own land, with their names and map colors */
  countries: Country[];
};

/**
 * Coordinates the map worker and the save worker for one save.
 *
 * The map is optional: when the browser cannot render it, the session
 * reports the reason and the rest of the page keeps working.
 */
export class ProvinceMapSession<
  Save,
  Meta,
  Country,
  Details extends { owner?: { tag: string } | null },
> {
  /** Owns the canvas, which stays with the session while the page shows it */
  readonly host: CanvasCourierHost;
  private snapshot: ProvinceMapSnapshot<Country> = { status: { kind: "waiting" }, countries: [] };
  private listeners = new Set<() => void>();
  // The hovered province changes often, so it has a store that is separate
  // from the snapshot. Thus a hover does not render the side panel again.
  private hovered: Details | null = null;
  private hoverListeners = new Set<() => void>();
  private surface: CanvasCourierSurface | null = null;
  private meta: Meta | null = null;
  private started = false;
  private destroyed = false;
  private transport: CanvasCourierTransport | null = null;
  private rawWorker: Worker | null = null;
  private mapWorker: Remote<ProvinceMapWorker> | null = null;
  private hoverSequence = 0;
  private highlightSequence = 0;
  private unregisterTerminator: () => void;
  private onSelectCountry: ((tag: string) => void) | null = null;

  constructor(
    readonly save: Save,
    private readonly game: ProvinceMapGame<Save, Meta, Country, Details>,
    onEnd: () => void,
  ) {
    this.host = new CanvasCourierHost(CANVAS_CLASS, (surface, transport) =>
      this.attachMap(surface, transport),
    );
    // End the map when the input changes, unless the input is still this save.
    this.unregisterTerminator = registerAnalysisTerminator(({ from, to }) => {
      if (!game.isSave(from, save) || game.isSave(to, save)) {
        return false;
      }
      onEnd();
      return true;
    });
  }

  getSnapshot = (): ProvinceMapSnapshot<Country> => this.snapshot;

  /**
   * Listen for clicks on provinces that a country owns. The listener gets
   * the owner. Returns an unsubscribe function.
   */
  listenForCountryClicks(listener: (tag: string) => void): () => void {
    this.onSelectCountry = listener;
    return () => {
      if (this.onSelectCountry === listener) {
        this.onSelectCountry = null;
      }
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The province under the cursor */
  getHovered = (): Details | null => this.hovered;

  subscribeHover = (listener: () => void): (() => void) => {
    this.hoverListeners.add(listener);
    return () => {
      this.hoverListeners.delete(listener);
    };
  };

  /** Start the map when the host gives it a canvas */
  private attachMap(surface: CanvasCourierSurface, transport: CanvasCourierTransport): void {
    this.surface = surface;
    this.transport = transport;
    void this.start();
  }

  /** Start loading once the save is parsed */
  setSave(meta: Meta): void {
    this.meta = meta;
    void this.start();
  }

  /** Highlight the provinces that `tag` owns. Null removes the highlight. */
  async highlightCountry(tag: string | null): Promise<void> {
    const sequence = ++this.highlightSequence;
    if (this.snapshot.status.kind !== "ready" || this.mapWorker === null) {
      return;
    }

    const flags = await this.game.saveWorker().locationFlags(tag);
    if (sequence === this.highlightSequence && !this.destroyed) {
      await this.mapWorker.syncFlags(transfer(flags, [flags.buffer]));
    }
  }

  /** Center the map on the capital of `tag` */
  async centerOnCountry(tag: string): Promise<void> {
    const province = await this.game.saveWorker().capitalProvince(tag);
    if (province !== null) {
      await this.mapWorker?.centerOnProvince(province);
    }
  }

  private async start(): Promise<void> {
    if (
      this.started ||
      this.surface === null ||
      this.transport === null ||
      this.meta === null ||
      this.destroyed
    ) {
      return;
    }
    this.started = true;
    const surface = this.surface;
    const transport = this.transport;
    const meta = this.meta;

    const bundle = this.game.resolveBundle(meta);
    if (bundle === null) {
      this.update({
        status: {
          kind: "unavailable",
          reason: `The ${this.game.name} map assets are not available.`,
        },
      });
      return;
    }

    this.update({ status: { kind: "loading" } });
    const saveWorker = this.game.saveWorker();
    // This handles its own failure, because the paths below that stop
    // early do not await it.
    const countriesLoaded = saveWorker.loadGameBundle(bundle.game).then(
      (countries) => {
        if (!this.destroyed) {
          this.update({ countries });
        }
        return true;
      },
      (error: unknown) => {
        if (!this.destroyed) {
          captureException(error);
          this.update({ status: { kind: "unavailable", reason: getErrorMessage(error) } });
        }
        return false;
      },
    );

    try {
      if (!isWebGPUSupported()) {
        this.update({ status: { kind: "unavailable", reason: GPU_UNAVAILABLE } });
        return;
      }

      this.rawWorker = this.game.createMapWorker();
      trackWorker(this.rawWorker);
      const mapWorker = wrap<ProvinceMapWorker>(this.rawWorker);
      this.mapWorker = mapWorker;

      await mapWorker.createMap(
        transfer(
          {
            canvas: surface.offscreen,
            display: transport.currentSize(),
            inputConfig: transport.inputConfig,
            mapUrl: bundle.map,
            logLevel: getLogLevel(),
          },
          [surface.offscreen],
        ),
        proxy({
          onHover: (provinceId: number) => void this.hover(provinceId),
          onClick: (provinceId: number) => void this.click(provinceId),
          onError: (message: string) => this.failMap(message),
        }),
      );

      if (!(await countriesLoaded)) {
        this.releaseMap();
        return;
      }
      const arrays = await saveWorker.locationArrays();
      await mapWorker.syncLocations(transfer(arrays, [arrays.buffer]));

      const capitalTag = this.game.capitalTag(meta);
      const capital = capitalTag ? await saveWorker.capitalProvince(capitalTag) : null;
      if (capital !== null) {
        await mapWorker.centerOnProvince(capital);
      }

      // The map worker can fail on the first frame and stop before this point.
      if (!this.destroyed && this.mapWorker === mapWorker) {
        this.update({ status: { kind: "ready" } });
      }
    } catch (error) {
      if (this.destroyed) {
        return;
      }

      this.releaseMap();
      if (isUnsupportedEnvironment(error)) {
        // An expected outcome on devices without a WebGPU adapter.
        console.warn(getErrorMessage(error));
        this.update({ status: { kind: "unavailable", reason: GPU_UNAVAILABLE } });
      } else {
        captureException(error);
        this.update({ status: { kind: "unavailable", reason: getErrorMessage(error) } });
      }
    }
  }

  private async hover(provinceId: number): Promise<void> {
    const sequence = ++this.hoverSequence;
    const hovered =
      provinceId === 0 ? null : await this.game.saveWorker().provinceDetails(provinceId);
    if (sequence === this.hoverSequence && !this.destroyed) {
      this.hovered = hovered;
      this.hoverListeners.forEach((listener) => listener());
    }
  }

  private async click(provinceId: number): Promise<void> {
    if (provinceId === 0) {
      return;
    }

    const details = await this.game.saveWorker().provinceDetails(provinceId);
    if (details?.owner && !this.destroyed) {
      this.onSelectCountry?.(details.owner.tag);
    }
  }

  /** The map worker cannot show the save, so stop it and keep the rest of the page */
  private failMap(message: string): void {
    if (this.destroyed) {
      return;
    }
    captureException(new Error(message));
    this.releaseMap();
    this.update({ status: { kind: "unavailable", reason: message } });
  }

  private releaseMap(): void {
    this.rawWorker?.terminate();
    this.rawWorker = null;
    this.mapWorker = null;
  }

  destroy(): void {
    this.destroyed = true;
    this.unregisterTerminator();
    this.releaseMap();
    this.host.dispose();
    this.listeners.clear();
    this.hoverListeners.clear();
  }

  private update(next: Partial<ProvinceMapSnapshot<Country>>): void {
    this.snapshot = { ...this.snapshot, ...next };
    this.listeners.forEach((listener) => listener());
  }
}

/**
 * The session of the save that the page shows. A new save ends the session
 * of the last one. `create` makes the session of a save, and gives it the
 * function that ends it.
 */
export function createProvinceMapSessions<Save, Session extends { save: Save; destroy(): void }>(
  create: (save: Save, onEnd: () => void) => Session,
) {
  let current: Session | null = null;

  const end = () => {
    const session = current;
    current = null;
    session?.destroy();
  };

  return (save: Save): Session => {
    if (current?.save === save) {
      return current;
    }

    end();
    current = create(save, end);
    return current;
  };
}
