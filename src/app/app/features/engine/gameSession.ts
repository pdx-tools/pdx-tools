import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { mapTheme } from "@/components/atlas/colorScheme";
import type { MapTheme } from "@/components/atlas/colorScheme";
import type { CampaignGame } from "@/features/campaign/types";
import { CanvasCourierHost } from "@/lib/canvas_courier";
import type {
  CanvasCourierSurface,
  CanvasCourierTransport,
  SharedCanvasInputConfig,
} from "@/lib/canvas_courier";
import { captureException } from "@/lib/captureException";
import type { DownloadProgress } from "@/lib/download";
import { emitEvent } from "@/lib/events";
import { check } from "@/lib/isPresent";

// A finger held on iOS would select the text near the canvas, or open a callout.
const CANVAS_CLASS =
  "h-full w-full touch-none select-none outline-none [-webkit-touch-callout:none]";

/**
 * How much of the progress bar the download of an uploaded save fills. On a
 * slow connection, the download is most of the wait.
 */
const DOWNLOAD_PERCENT = 60;

/** How far the load is, from 0 to 100, and what it does now */
export interface LoadProgress {
  percent: number;
  stage: string;
}

/**
 * What the page shows, with the status names of TanStack Query. During a step,
 * the current save stays on screen while the next one loads.
 */
export type SessionSnapshot<Input, Store> =
  /** `input` loads on a new map, so no save is on screen. */
  | { status: "pending"; input: Input; progress: LoadProgress }
  /** `input` is on screen. While `stepping`, another save loads into its map. */
  | { status: "success"; input: Input; data: Store; stepping: boolean }
  | { status: "error"; error: unknown };

const pendingSnapshot = <Input>(input: Input): SessionSnapshot<Input, never> => ({
  status: "pending",
  input,
  progress: { percent: 0, stage: "Starting workers" },
});

/** What the workers draw a new map with */
export interface NewMap {
  canvas: OffscreenCanvas;
  display: { width: number; height: number; scaleFactor: number };
  inputConfig: SharedCanvasInputConfig;
  /** The page's colors, so the first frame is on the right ground. */
  theme: MapTheme;
}

export interface LoadRequest<Input, Source, Store> {
  input: Input;
  /** The save file. It can still be downloading, so a new map can start at the same time. */
  source: Promise<Source>;
  /** Null to load into the map on screen, which keeps its camera. */
  map: NewMap | null;
  /** The last save on screen, for the settings that the next one keeps */
  previous: Store | null;
  /**
   * Report finished work, in percent of the load without the download. The
   * increments of one load must not add up to more than 100.
   */
  onProgress: (increment: number, stage: string) => void;
}

/**
 * A save that is open in the workers. The session calls `prepare`, then `show`, then
 * `placeCamera` if the map is new, and then gives the store to the page. It always calls `dispose`
 * once, even if one of these fails.
 *
 * Do not keep the `source` or `previous` of the request here. They are large, and would stay in
 * memory for as long as the save is open.
 */
export interface GameSave<Store> {
  /** Load what the page needs. During a step, the map must still show the previous save. */
  prepare: () => Promise<Store>;
  /** Draw the save on the map. Resolves when it is on screen. */
  show: () => Promise<void>;
  /** Move the camera of a new map. If this fails, the save still opens. */
  placeCamera: () => Promise<void>;
  dispose: () => void;
}

interface GameWorkers<Input, Source, Store> {
  /**
   * Null when the save needs another map than the one on screen, such as that of another game
   * version. The session then calls `load` again with a new map.
   */
  load: (request: LoadRequest<Input, Source, Store>) => Promise<GameSave<Store> | null>;
  terminate: () => void;
}

/** How one game opens a save. The session owns the order in which it happens. */
export interface SessionGame<Input, Source, Store> {
  game: CampaignGame;
  isSame: (a: Input, b: Input) => boolean;
  readSave: (input: Input, onDownload?: (progress: DownloadProgress) => void) => Promise<Source>;
  createWorkers: () => GameWorkers<Input, Source, Store>;
}

/**
 * `save` is the input to read this save a second time. It is not always the original input: the
 * game can write a new save to the same file handle, but a `File` read from it keeps its content.
 */
type SourceOf<Input> = { save: Input };

/** The save on screen, and the input to read it again if a step fails */
interface Shown<Input, Store> {
  source: Input;
  store: Store;
}

/**
 * Opens the saves of one page, one at a time. A step to a save that fits the map on screen reuses
 * the canvas and the workers.
 */
export class GameSession<Input extends { kind: string }, Source extends SourceOf<Input>, Store> {
  readonly host: CanvasCourierHost;

  private snapshot: SessionSnapshot<Input, Store>;
  private listeners = new Set<() => void>();
  private life = new AbortController();

  private surface = Promise.withResolvers<[CanvasCourierSurface, CanvasCourierTransport]>();
  private workers: GameWorkers<Input, Source, Store> | null = null;
  private open: GameSave<Store> | null = null;
  /** The last save on screen */
  private shown: Shown<Input, Store> | null = null;

  constructor(
    private game: SessionGame<Input, Source, Store>,
    /** The last save on screen, or the first save until it opens */
    private input: Input,
  ) {
    this.snapshot = pendingSnapshot(input);
    this.host = new CanvasCourierHost(CANVAS_CLASS, (...surface) => {
      if (this.life.signal.aborted) return;
      // Workers belong to one canvas. Start them now, before the page renders, so that their code
      // loads sooner.
      this.workers?.terminate();
      this.workers = this.game.createWorkers();
      this.surface.resolve(surface);
    });
    void this.start(input);
  }

  getSnapshot = (): SessionSnapshot<Input, Store> => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  shows(save: Input): boolean {
    return this.game.isSame(this.input, save);
  }

  /** Open another save on this page. If that fails, bring back the current save, then reject. */
  async step(input: Input): Promise<void> {
    const { signal } = this.life;
    signal.throwIfAborted();
    if (this.snapshot.status === "error") throw new Error("No save is open");
    if (this.snapshot.status === "pending" || this.snapshot.stepping || this.shown === null) {
      throw new Error("A save is already loading");
    }
    if (this.shows(input)) return;

    // Workers that end in the middle of a load never answer it.
    const ended = Promise.withResolvers<never>();
    signal.addEventListener("abort", () => ended.reject(signal.reason));
    await Promise.race([this.replace(this.shown, input), ended.promise]);
  }

  destroy(): void {
    if (this.life.signal.aborted) return;
    this.life.abort(new DOMException("The session ended", "AbortError"));

    try {
      this.close();
      this.workers?.terminate();
      this.host.dispose();
    } catch (error) {
      captureException(error);
    } finally {
      this.listeners.clear();
    }
  }

  private async start(input: Input): Promise<void> {
    try {
      await this.loadOnNewMap(input);
      this.reportParse(input, false);
    } catch (error) {
      this.update({ status: "error", error });
    }
  }

  private async replace(shown: Shown<Input, Store>, input: Input): Promise<void> {
    const { signal } = this.life;
    const { workers } = this;
    this.setStepping(true);
    let source: Source;
    try {
      source = await this.game.readSave(input);
    } catch (error) {
      this.setStepping(false);
      throw error;
    }
    signal.throwIfAborted();

    const last = this.input;
    try {
      if (!(await this.loadInPlace(input, source))) await this.renewMap(input);
    } catch (error) {
      signal.throwIfAborted();
      await this.restore(last, shown.source, this.workers === workers);
      throw error;
    }
    this.reportParse(input, true);
  }

  /** Bring back the save that a failed step took off the screen. */
  private async restore(input: Input, source: Input, isMapKept: boolean) {
    try {
      if (isMapKept && (await this.loadInPlace(input, await this.game.readSave(source)))) return;
    } catch {
      // The map or its workers can be what failed, and new ones do not have that.
    }
    try {
      await this.renewMap(input);
    } catch (error) {
      this.update({ status: "error", error });
      throw error;
    }
  }

  /** The map on screen stays until the save is ready. False when the save needs another map. */
  private loadInPlace(input: Input, source: Source): Promise<boolean> {
    return this.load({ input, source: Promise.resolve(source), map: null, onProgress: () => {} });
  }

  private renewMap(input: Input): Promise<void> {
    this.life.signal.throwIfAborted();
    this.surface = Promise.withResolvers();
    this.host.renew();
    return this.loadOnNewMap(input);
  }

  private async loadOnNewMap(input: Input): Promise<void> {
    const [surface, transport] = await this.surface.promise;
    this.life.signal.throwIfAborted();
    this.update(pendingSnapshot(input));

    const downloadPercent = input.kind === "server" ? DOWNLOAD_PERCENT : 0;
    let downloaded = 0;
    let prepared = 0;
    const report = (stage: string) => {
      if (this.life.signal.aborted || this.snapshot.status !== "pending") return;
      const percent = Math.floor(
        downloaded * downloadPercent + (prepared / 100) * (100 - downloadPercent),
      );
      const { progress } = this.snapshot;
      if (percent === progress.percent && stage === progress.stage) return;
      this.update({ status: "pending", input, progress: { percent, stage } });
    };
    const read = async () => {
      const source = await this.game.readSave(input, ({ received, total }) => {
        downloaded = received / total;
        report(`Downloading ${Math.ceil(total / 1e6)} MB`);
      });
      // Without a length from the server, the download reported no progress.
      downloaded = 1;
      return source;
    };

    const isOpen = await this.load({
      input,
      source: read(),
      map: {
        canvas: surface.offscreen,
        display: transport.currentSize(),
        inputConfig: transport.inputConfig,
        theme: mapTheme(),
      },
      onProgress: (increment, stage) => {
        prepared += increment;
        report(stage);
      },
    });
    if (!isOpen) throw new Error("The save did not open on a new map");
  }

  private async load(
    request: Omit<LoadRequest<Input, Source, Store>, "previous">,
  ): Promise<boolean> {
    const { signal } = this.life;
    // Free the open save before the workers read the next one, so that they never hold two. The map
    // still shows its last frame.
    this.close();

    const workers = check(this.workers, "A save loads after the first map");
    const save = await workers.load({ ...request, previous: this.shown?.store ?? null });
    if (save === null) return false;
    this.open = save;
    try {
      const { save: source } = await request.source;
      signal.throwIfAborted();
      const store = await save.prepare();
      signal.throwIfAborted();
      await save.show();
      signal.throwIfAborted();
      if (request.map) {
        await save.placeCamera().catch((error: unknown) => {
          captureException(error, { tags: { msg: "place-camera" } });
        });
        signal.throwIfAborted();
      }
      this.input = request.input;
      this.shown = { source, store };
      this.update({ status: "success", input: request.input, data: store, stepping: false });
      return true;
    } catch (error) {
      this.close();
      throw error;
    }
  }

  private close(): void {
    const save = this.open;
    this.open = null;
    save?.dispose();
  }

  private reportParse(input: Input, step: boolean): void {
    emitEvent({
      kind: "Save parsed",
      game: this.game.game,
      source: input.kind === "server" ? "remote" : "local",
      step,
    });
  }

  private setStepping(stepping: boolean): void {
    if (this.snapshot.status === "success") this.update({ ...this.snapshot, stepping });
  }

  private update(next: SessionSnapshot<Input, Store>): void {
    this.snapshot = next;
    this.listeners.forEach((listener) => listener());
  }
}

const subscribeInitial = () => () => {};

/**
 * Open `save` for the life of the page. After a step, the session already shows the next save when
 * `save` changes to it, so the session stays. A change to any other save starts a new session.
 */
export function useGameSession<
  Input extends { kind: string },
  Source extends SourceOf<Input>,
  Store,
>(game: SessionGame<Input, Source, Store>, save: Input) {
  const current = useRef<GameSession<Input, Source, Store>>(null);
  const [session, setSession] = useState<GameSession<Input, Source, Store> | null>(null);

  useEffect(() => {
    if (current.current?.shows(save)) return;
    current.current?.destroy();
    current.current = new GameSession(game, save);
    setSession(current.current);
  }, [game, save]);

  useEffect(
    () => () => {
      current.current?.destroy();
      current.current = null;
    },
    [],
  );

  const initial = useMemo(() => pendingSnapshot(save), [save]);
  const getInitial = () => initial;
  const snapshot: SessionSnapshot<Input, Store> = useSyncExternalStore(
    session?.subscribe ?? subscribeInitial,
    session?.getSnapshot ?? getInitial,
    getInitial,
  );
  const step = useCallback(
    (next: Input) => check(current.current, "A page with a save has a session").step(next),
    [],
  );
  return { host: session?.host ?? null, step, ...snapshot };
}
