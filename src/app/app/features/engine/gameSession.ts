import { useEffect, useSyncExternalStore } from "react";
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
import { registerAnalysisTerminator } from "./analysisLifecycle";
import type { AnalysisChange } from "./analysisLifecycle";
import type { SaveGameInput } from "./engineStore";

// A finger held on iOS would select the text near the canvas, or open a callout.
const CANVAS_CLASS =
  "h-full w-full touch-none select-none outline-none [-webkit-touch-callout:none]";

/**
 * The part of the progress bar for the download of an uploaded save. On a slow
 * connection the download takes most of the load.
 */
const DOWNLOAD_PERCENT = 60;

/** Allow a short gap between page owners before releasing the session. */
const UNCLAIMED_MS = 1_000;

export interface LoadProgress {
  percent: number;
  stage: string;
}

/**
 * The status of the save on screen, named as in TanStack Query. A step keeps
 * its save on screen while the next save loads, as a refetch keeps its data.
 */
export type SessionSnapshot<Store> =
  /** A new map loads, so no save is on screen. */
  | { status: "pending"; progress: LoadProgress }
  /** With `stepping`, a save of the campaign loads into the map on screen. */
  | { status: "success"; data: Store; stepping: boolean }
  | { status: "error"; error: unknown };

const initialSnapshot: SessionSnapshot<never> = {
  status: "pending",
  progress: { percent: 0, stage: "Starting workers" },
};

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
  /** Still being read when a new map starts, so that the map can start beside it */
  source: Promise<Source>;
  /** Null when the save goes on the map that is there, whose camera stays. */
  map: NewMap | null;
  /** The last save on screen, for the settings that the next one keeps */
  previous: Store | null;
  /** The increments of a new map and its save come to 100. */
  onProgress: (increment: number, stage: string) => void;
}

/**
 * A save that is open in the workers. The session calls `prepare`, `show` and, on a new map,
 * `placeCamera`, and then gives the store to the page. It calls `dispose` once, also when one of
 * these fails or the session ends before that. The save lives as long as it is open, so it must not
 * hold on to the `source` or the `previous` of its request, which are large.
 */
export interface GameSave<Store> {
  /** Get the save ready for the page. A map that is kept still shows the save before it. */
  prepare: () => Promise<Store>;
  show: () => Promise<void>;
  /** The save opens without this if it fails. */
  placeCamera: () => Promise<void>;
  dispose: () => void;
}

interface GameWorkers<Input, Source, Store> {
  /**
   * Null when the save cannot go on the map that is there, or when the open save has no map. It
   * then loads again with a new one.
   */
  load: (request: LoadRequest<Input, Source, Store>) => Promise<GameSave<Store> | null>;
  terminate: () => void;
}

/** How one game opens a save. The session owns the order in which it happens. */
export interface SessionGame<Input, Source, Store> {
  game: CampaignGame;
  isSame: (a: Input, b: Input) => boolean;
  /** The save of the home page, if it is one of this game */
  inputOf: (input: SaveGameInput | null) => Input | null;
  readSave: (input: Input, onDownload?: (progress: DownloadProgress) => void) => Promise<Source>;
  createWorkers: () => GameWorkers<Input, Source, Store>;
}

/** `save` is the input as it was read, which gives the same save when it is read again. */
type SourceOf<Input> = { save: Input };

/** What a session knows of a save on screen, enough to bring it back */
interface Shown<Input, Store> {
  input: Input;
  source: Input;
  store: Store;
}

/** Keep the canvas and workers available across compatible save changes. */
class GameSession<Input extends { kind: string }, Source extends SourceOf<Input>, Store> {
  readonly host: CanvasCourierHost;

  private snapshot: SessionSnapshot<Store> = initialSnapshot;
  private listeners = new Set<() => void>();
  private unregisterTerminator: () => void;
  private life = new AbortController();

  private surface = Promise.withResolvers<[CanvasCourierSurface, CanvasCourierTransport]>();
  private workers: GameWorkers<Input, Source, Store> | null = null;
  private open: GameSave<Store> | null = null;
  /** The last save on screen */
  private shown: Shown<Input, Store> | null = null;

  /** Allow both page owners during a save transition. */
  private pageSaves: Input[];
  private claims = 0;
  private unclaimed: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private game: SessionGame<Input, Source, Store>,
    input: Input,
    private end: (session: GameSession<Input, Source, Store>) => void,
  ) {
    this.pageSaves = [input];
    this.unregisterTerminator = registerAnalysisTerminator((change) => this.terminate(change));
    this.host = new CanvasCourierHost(CANVAS_CLASS, (...surface) => {
      if (this.life.signal.aborted) return;
      // Workers belong to one canvas. They start before the page goes on to render, which is
      // time that they need to load their code.
      this.workers?.terminate();
      this.workers = this.game.createWorkers();
      this.surface.resolve(surface);
    });
    void this.start(input);
  }

  getSnapshot = (): SessionSnapshot<Store> => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  shows(save: Input): boolean {
    return this.pageSaves.some((x) => this.game.isSame(x, save));
  }

  /** Prepare the next save before navigation. Restore the current save if preparation fails. */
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

  /** Retain the session while a page owns it. Return a function that releases ownership. */
  claim(save: Input): () => void {
    this.pageSaves = [save];
    this.claims += 1;
    if (this.unclaimed !== null) {
      clearTimeout(this.unclaimed);
      this.unclaimed = null;
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.claims -= 1;
      if (this.claims === 0) {
        this.unclaimed = setTimeout(() => this.end(this), UNCLAIMED_MS);
      }
    };
  }

  destroy(): void {
    if (this.life.signal.aborted) return;
    this.life.abort(new DOMException("The session ended", "AbortError"));
    if (this.unclaimed !== null) clearTimeout(this.unclaimed);
    this.unregisterTerminator();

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

  /** Keep the session when the next input uses it or another route owns it. */
  private terminate({ from, to }: AnalysisChange): boolean {
    const isHere = (input: SaveGameInput | null) => {
      const save = this.game.inputOf(input);
      return save !== null && this.shows(save);
    };
    if (!isHere(from) || isHere(to)) return false;

    this.end(this);
    return true;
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

    this.pageSaves = [...this.pageSaves, input];
    try {
      if (!(await this.loadInPlace(input, source))) await this.renewMap(input);
    } catch (error) {
      signal.throwIfAborted();
      this.pageSaves = [shown.input];
      await this.restore(shown, this.workers === workers);
      throw error;
    }
    this.reportParse(input, true);
  }

  /** Bring back the save that a failed step took off the screen. */
  private async restore({ input, source }: Shown<Input, Store>, isMapKept: boolean) {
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
    this.update(initialSnapshot);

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
      this.update({ status: "pending", progress: { percent, stage } });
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
    // The workers free the last save before they read the next one, which limits their memory. So
    // its page lets go of it first, and its picture stays on the map.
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
      this.shown = { input: request.input, source, store };
      this.update({ status: "success", data: store, stepping: false });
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

  private update(next: SessionSnapshot<Store>): void {
    this.snapshot = next;
    this.listeners.forEach((listener) => listener());
  }
}

const getInitialSnapshot = () => initialSnapshot;
const subscribeInitial = () => () => {};
const getNoSession = () => null;

/** The sessions of one game. One is open at a time, and the page of a save finds the one that shows it. */
export function createGameSessions<
  Input extends { kind: string },
  Source extends SourceOf<Input>,
  Store,
>(game: SessionGame<Input, Source, Store>) {
  type Session = GameSession<Input, Source, Store>;
  let current: Session | null = null;
  const listeners = new Set<() => void>();

  const setCurrent = (session: Session | null) => {
    current = session;
    listeners.forEach((listener) => listener());
  };
  const end = (session: Session) => {
    if (current === session) setCurrent(null);
    session.destroy();
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const find = (save: Input) => (current?.shows(save) ? current : null);
  const terminate = () => {
    if (current !== null) end(current);
  };
  const get = (save: Input): Session => {
    const found = find(save);
    if (found !== null) return found;

    terminate();
    const session = new GameSession(game, save, end);
    setCurrent(session);
    return session;
  };

  return {
    find,
    get,
    terminate,
    subscribe,
    /** Prepare a save in the current session before changing pages. */
    step: async (save: Input): Promise<void> => {
      if (current === null) throw new Error("No session is open");
      await current.step(save);
    },
    /** The fully loaded view after a campaign step finishes. */
    activeStore: (): Store | null => {
      const snapshot = current?.getSnapshot();
      return snapshot?.status === "success" ? snapshot.data : null;
    },
    /** The session of a page's save, for as long as the page shows */
    useSession: (save: Input) => {
      // Create the session after the previous page releases its analysis.
      useEffect(() => get(save).claim(save), [save]);

      const session = useSyncExternalStore(subscribe, () => find(save), getNoSession);
      const snapshot: SessionSnapshot<Store> = useSyncExternalStore(
        session?.subscribe ?? subscribeInitial,
        session?.getSnapshot ?? getInitialSnapshot,
        getInitialSnapshot,
      );
      return { host: session?.host ?? null, ...snapshot };
    },
  };
}
