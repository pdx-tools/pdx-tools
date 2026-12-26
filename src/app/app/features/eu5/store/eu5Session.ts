import { CanvasCourierHost } from "@/lib/canvas_courier";
import { mapTheme } from "@/components/atlas/colorScheme";
import type { CanvasCourierSurface, CanvasCourierTransport } from "@/lib/canvas_courier";
import { captureException } from "@/lib/captureException";
import { emitEvent } from "@/lib/events";
import { registerAnalysisTerminator } from "@/features/engine/analysisLifecycle";
import type { AnalysisChange } from "@/features/engine/analysisLifecycle";
import { campaignTransitions } from "@/features/campaign/transitions";
import { applyEu5Carry } from "../campaignCarry";
import type { Eu5Carry } from "../campaignCarry";
import { Eu5GameAdapter } from "../game-adapter";
import { openEngine, readSaveData } from "../ui-engine";
import type { OpenedSave } from "../ui-engine";
import { createEu5Store, eu5ViewState, isGroupSave } from "./eu5Store";
import type { Eu5Store } from "./eu5Store";
import { sameEu5Save } from "./types";
import type { Eu5SaveData, Eu5SaveInput } from "./types";
import { initialEu5SessionSnapshot } from "./eu5SessionState";
import type { Eu5SessionSnapshot } from "./eu5SessionState";

export type { Eu5LoadingState, Eu5SessionSnapshot } from "./eu5SessionState";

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

/** Keep the canvas and workers available across compatible save changes. */
class Eu5Session {
  readonly host: CanvasCourierHost;

  private snapshot: Eu5SessionSnapshot = initialEu5SessionSnapshot;
  private listeners = new Set<() => void>();
  private unregisterTerminator: () => void;
  private workers: Eu5GameAdapter | null = null;

  /** Reject work superseded by a newer load. */
  private generation = 0;
  /** Serialize loads to limit memory use. */
  private queue: Promise<void> = Promise.resolve();
  /** Allow both page owners during a save transition. */
  private pageSaves: Eu5SaveInput[];

  private claims = 0;
  /** The names setting of the last shown save, for the next new map */
  private mapNamesVisible = true;

  private unclaimed: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  private pendingStep: {
    save: Eu5SaveInput;
    /** The save to restore if the step fails. */
    fallback: Eu5SaveInput;
    /** The step failure, kept until the fallback save shows. */
    failure: { error: unknown } | null;
    resolve: () => void;
    reject: (error: unknown) => void;
  } | null = null;

  constructor(private save: Eu5SaveInput) {
    this.pageSaves = [save];
    this.unregisterTerminator = registerAnalysisTerminator((next) => this.terminate(next));
    this.host = new CanvasCourierHost(CANVAS_CLASS, (surface, transport) =>
      this.startMap(surface, transport),
    );
  }

  getSnapshot = (): Eu5SessionSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  shows(save: Eu5SaveInput): boolean {
    return this.pageSaves.some((x) => sameEu5Save(x, save));
  }

  /** Prepare the next save before navigation. Restore the current save if preparation fails. */
  async step(save: Eu5SaveInput): Promise<void> {
    if (this.destroyed) throw new DOMException("The session ended", "AbortError");
    if (this.snapshot.status === "error") throw new Error("No save is open");
    if (this.snapshot.status === "pending" || this.snapshot.stepping || this.pendingStep !== null) {
      throw new Error("A save is already loading");
    }
    if (this.shows(save)) return;
    const generation = ++this.generation;
    this.setStepping(true);

    let source: Eu5SaveData;
    try {
      source = await readSaveData(save);
    } catch (error) {
      if (this.isCurrent(generation)) this.setStepping(false);
      throw error;
    }

    if (!this.isCurrent(generation)) {
      throw new DOMException("The load was replaced", "AbortError");
    }
    const completion = Promise.withResolvers<void>();
    this.pendingStep = {
      save,
      fallback: this.save,
      failure: null,
      resolve: () => completion.resolve(),
      reject: completion.reject,
    };
    this.save = save;
    this.pageSaves = [...this.pageSaves, save];
    this.enqueue((generation) => this.loadInPlace(save, source, generation));
    await completion.promise;
  }

  /** Retain the session while a page owns it. Return a function that releases ownership. */
  claim(save: Eu5SaveInput): () => void {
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
        this.unclaimed = setTimeout(() => endSession(this), UNCLAIMED_MS);
      }
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.generation += 1;
    this.rejectStep(new DOMException("The session ended", "AbortError"));
    if (this.unclaimed !== null) clearTimeout(this.unclaimed);
    this.unregisterTerminator();

    try {
      this.shown()?.getState().engine.destroy();
      this.workers?.terminate();
      this.host.dispose();
    } catch (error) {
      captureException(error);
    } finally {
      this.workers = null;
      this.listeners.clear();
    }
  }

  /** Keep the session when the next input uses it or another route owns it. */
  private terminate({ from, to }: AnalysisChange): boolean {
    if (from?.kind !== "eu5" || !this.shows(from.data)) return false;
    if (to?.kind === "eu5" && this.shows(to.data)) return false;

    endSession(this);
    return true;
  }

  private isCurrent(generation: number): boolean {
    return !this.destroyed && generation === this.generation;
  }

  private enqueue(load: (generation: number) => Promise<void>): void {
    const generation = ++this.generation;
    this.queue = this.queue.then(async () => {
      if (!this.isCurrent(generation)) return;
      try {
        await load(generation);
      } catch (error) {
        if (!this.isCurrent(generation)) return;
        const step = this.pendingStep;
        if (step !== null && step.failure === null) {
          // A step can replace the map. Load the current save again on a new map.
          step.failure = { error };
          step.save = step.fallback;
          this.save = step.fallback;
          this.pageSaves = [step.fallback];
          this.host.renew();
          return;
        }
        this.update({ status: "error", error });
        this.rejectStep(error);
      }
    });
  }

  /** Recreate workers when the canvas is replaced. */
  private startMap(surface: CanvasCourierSurface, transport: CanvasCourierTransport): void {
    if (this.destroyed) return;
    this.workers?.terminate();
    const workers = Eu5GameAdapter.create();
    this.workers = workers;
    const save = this.save;
    this.enqueue((generation) => this.loadNewMap(workers, save, surface, transport, generation));
  }

  private async loadNewMap(
    workers: Eu5GameAdapter,
    save: Eu5SaveInput,
    surface: CanvasCourierSurface,
    transport: CanvasCourierTransport,
    generation: number,
  ): Promise<void> {
    // A new map keeps the names setting of the map it replaces, also when a load fails.
    this.mapNamesVisible =
      this.shown()?.getState().appState.mapNamesVisible ?? this.mapNamesVisible;
    this.update({ status: "pending", progress: { percent: 0, stage: "Starting workers" } });

    const downloadPercent = save.kind === "server" ? DOWNLOAD_PERCENT : 0;
    let downloaded = 0;
    let prepared = 0;
    const report = (stage: string) => {
      if (!this.isCurrent(generation) || this.snapshot.status !== "pending") return;
      const percent = Math.floor(
        downloaded * downloadPercent + (prepared / 100) * (100 - downloadPercent),
      );
      const { progress } = this.snapshot;
      if (percent === progress.percent && stage === progress.stage) return;
      this.update({ status: "pending", progress: { percent, stage } });
    };

    const source = readSaveData(save, ({ received, total }) => {
      downloaded = received / total;
      report(`Downloading ${Math.ceil(total / 1e6)} MB`);
    }).then((data) => {
      // Without a length from the server, the download reported no progress.
      downloaded = 1;
      return data;
    });
    const game = await workers.start(
      {
        canvas: surface.offscreen,
        namesVisible: this.mapNamesVisible,
        display: transport.currentSize(),
        inputConfig: transport.inputConfig,
        theme: mapTheme(),
        save: source,
      },
      (increment, stage) => {
        prepared += increment;
        report(stage);
      },
    );

    const opened = await openEngine(game, { mapNamesVisible: this.mapNamesVisible });
    if (!this.isCurrent(generation)) {
      opened.engine.destroy();
      return;
    }

    const carry = campaignTransitions.takeView("eu5", opened.playthroughId);
    const reload = this.pendingStep?.failure != null;
    const openedOnPlayers = await this.openView(opened, carry);
    if (!this.isCurrent(generation)) {
      opened.engine.destroy();
      return;
    }

    const view = carry ? { insetOpen: carry.insetOpen } : undefined;
    const { save: saveInput } = await source;
    this.show(createEu5Store({ opened, input: save, saveInput, view, openedOnPlayers }), {
      reload,
    });
  }

  /** Keep the current map visible until the replacement view is ready. */
  private async loadInPlace(
    save: Eu5SaveInput,
    source: Eu5SaveData,
    generation: number,
  ): Promise<void> {
    const workers = this.workers;
    const previous = this.shown();
    if (workers === null || !workers.mapStarted || previous === null) {
      this.host.renew();
      return;
    }

    const { engine: previousEngine, appState } = previous.getState();
    previousEngine.destroy();
    // Clear hover state before suspending input.
    previous.setState({ appState: { ...appState, hoverDisplayData: null } });
    this.setStepping(true);

    try {
      await this.showInPlace(workers, save, source, previous, generation);
    } catch (error) {
      if (!this.isCurrent(generation)) return;
      // Recover the current save if loading its replacement fails.
      const { input, saveInput } = previous.getState();
      this.save = input;
      this.pageSaves = [input];
      const data = await readSaveData(saveInput);
      await this.showInPlace(workers, input, data, previous, generation, { reload: true });
      if (this.isCurrent(generation)) this.rejectStep(error);
    }
  }

  /** Replace the displayed save, or restore it after a failed step. */
  private async showInPlace(
    workers: Eu5GameAdapter,
    save: Eu5SaveInput,
    source: Eu5SaveData,
    previous: Eu5Store,
    generation: number,
    { reload = false }: { reload?: boolean } = {},
  ): Promise<void> {
    const game = await workers.load(source);
    if (game === null) {
      // Different map bundles require a new canvas.
      if (this.isCurrent(generation)) this.host.renew();
      return;
    }

    if (!this.isCurrent(generation)) {
      game.release();
      return;
    }

    const opened = await openEngine(game, {
      ownerBordersEnabled: previous.getState().appState.ownerBordersEnabled,
      mapNamesVisible: previous.getState().appState.mapNamesVisible,
    });
    if (!this.isCurrent(generation)) {
      opened.engine.destroy();
      return;
    }

    const carry = campaignTransitions.takeView("eu5", opened.playthroughId);
    // The retained canvas already has the current camera position.
    const openedOnPlayers = await this.openView(opened, carry && { ...carry, viewport: null });

    await game.show();
    if (!this.isCurrent(generation)) {
      opened.engine.destroy();
      return;
    }

    const store = createEu5Store({
      opened,
      input: save,
      saveInput: source.save,
      view: eu5ViewState(previous),
      openedOnPlayers,
    });
    this.show(store, { reload });
  }

  /**
   * A campaign step keeps the view of the save before it, also when nothing
   * is selected. Otherwise a group's save opens on the players. Returns true
   * when the save opened on the players.
   */
  private async openView(opened: OpenedSave, carry: Eu5Carry | null): Promise<boolean> {
    if (carry !== null) {
      await this.applyCarry(opened.engine, carry);
      return false;
    }
    if (!isGroupSave(opened.players)) return false;
    try {
      await opened.engine.commands.selectPlayers();
    } catch (error) {
      captureException(error, { tags: { msg: "open-on-players" } });
      return false;
    }
    return true;
  }

  private async applyCarry(...args: Parameters<typeof applyEu5Carry>): Promise<void> {
    try {
      await applyEu5Carry(...args);
    } catch (error) {
      captureException(error, { tags: { msg: "campaign-carry" } });
      return;
    }
  }

  /** Exclude recovery loads from parse analytics. */
  private show(store: Eu5Store, { reload = false }: { reload?: boolean } = {}): void {
    if (!reload) {
      emitEvent({
        kind: "Save parsed",
        game: "eu5",
        source: store.getState().input.kind === "server" ? "remote" : "local",
        step: this.pendingStep !== null,
      });
    }
    this.update({ status: "success", data: store, stepping: false });
    const step = this.pendingStep;
    if (step !== null && sameEu5Save(step.save, store.getState().input)) {
      this.pendingStep = null;
      if (step.failure === null) step.resolve();
      else step.reject(step.failure.error);
    }
  }

  private rejectStep(error: unknown): void {
    const step = this.pendingStep;
    this.pendingStep = null;
    step?.reject(error);
  }

  private shown(): Eu5Store | null {
    return this.snapshot.status === "success" ? this.snapshot.data : null;
  }

  private setStepping(stepping: boolean): void {
    if (this.snapshot.status === "success") this.update({ ...this.snapshot, stepping });
  }

  private update(next: Eu5SessionSnapshot): void {
    this.snapshot = next;
    this.listeners.forEach((listener) => listener());
  }
}

let currentSession: Eu5Session | null = null;
const sessionListeners = new Set<() => void>();

function setCurrentSession(session: Eu5Session | null): void {
  currentSession = session;
  sessionListeners.forEach((listener) => listener());
}

function endSession(session: Eu5Session): void {
  if (currentSession === session) {
    setCurrentSession(null);
  }
  session.destroy();
}

export function subscribeEu5Session(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

export function findEu5Session(save: Eu5SaveInput): Eu5Session | null {
  return currentSession?.shows(save) ? currentSession : null;
}

export function getEu5Session(save: Eu5SaveInput): Eu5Session {
  const found = findEu5Session(save);
  if (found !== null) {
    return found;
  }

  terminateEu5Session();
  const session = new Eu5Session(save);
  setCurrentSession(session);
  return session;
}

/** Prepare a save in the current session before changing pages. */
export async function stepEu5Session(save: Eu5SaveInput): Promise<void> {
  if (currentSession === null) throw new Error("No EU5 session is open");
  await currentSession.step(save);
}

export function terminateEu5Session(): void {
  const session = currentSession;
  if (session !== null) {
    endSession(session);
  }
}

/** The fully loaded view after a campaign step finishes. */
export function activeEu5Store(): Eu5Store | null {
  const snapshot = currentSession?.getSnapshot();
  return snapshot?.status === "success" ? snapshot.data : null;
}
