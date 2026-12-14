import { transfer, wrap } from "comlink";
import { trackWorker } from "@/lib/sentryWorker";
import { isWorkerFailure } from "@/lib/workerQueue";
import { analysisAdmission } from "./admission";
import type { AnalysisAdmission, ImportLease } from "./admission";
import { MEMORY_LIMIT_ERROR, staleGenerationError } from "./session";
import type { PersistReply, PersistRequest, RestoreReply } from "./campaignStore";
import type { CampaignStoreApi } from "./campaignStoreWorker";
import type {
  AnalysisStore,
  Answers,
  DescriptorOf,
  ResidentMemory,
  Async,
  Batch,
  QueryOutcome,
  QueryReply,
  SnapshotOf,
  SnapshotSelection,
  StoreApi,
  StoreAppendReply,
  StoreTypes,
  TypesOf,
} from "./session";

/** The methods of a worker that keeps points between visits, as `campaignStoreApi` gives them. */
type CampaignStoreServer<D> = Omit<CampaignStoreApi, "restore"> & {
  restore: (
    generation: number,
    campaignId: string,
    limitBytes: number,
  ) => Promise<RestoreReply<D> & { memory: ResidentMemory }>;
};

/** The frame methods that an analysis worker gives to game workers. */
export type FrameServer = {
  connectFrames: (id: string, port: MessagePort) => void;
  disconnectFrames: (id: string) => void;
};

export type AnalysisWorkerOptions = {
  /** The session name in the tab admission, such as the game. */
  session: string;
  admission?: AnalysisAdmission;
  /** Construct the worker with new Worker(new URL(...)) so the bundler can find it. */
  start: () => Worker;
  /**
   * Remove the state that the lost worker held, and stop the analysis of its
   * campaign. Calls after this start a new worker.
   */
  onFailure: (error: Error, campaignId: string | null) => void;
  /** Remove the state of a campaign that the session no longer keeps. */
  onRelease?: () => void;
  /** The time for an append, after which the worker has failed. */
  appendTimeoutMs?: number;
};

export type QueryCall<B> = {
  campaignId: string;
  /** All snapshots of the campaign when not given. */
  selection?: SnapshotSelection;
  identity: string;
  sequence: number;
  /** One request: every query reads the same snapshots. */
  queries: B;
};

export type AnalysisWorkerClient<S extends AnalysisStore> = {
  /**
   * The worker methods that do not change the store. A worker failure rejects
   * each pending call. Use `append` and `clear` to change the store.
   */
  remote: () => Pick<StoreApi<StoreTypes>, "memory">;
  /** Changes when the session clears, releases or the worker stops. */
  generation: () => number;
  /** Aborts when the current generation ends. */
  signal: () => AbortSignal;
  /**
   * Store parser output from an import that started in `generation`, in
   * place of the snapshot `replaces` of its date. The import must hold the
   * lease, which gives the resident limit.
   */
  append: (
    generation: number,
    output: SnapshotOf<S>,
    lease: ImportLease,
    replaces?: string,
  ) => Promise<StoreAppendReply<TypesOf<S>>>;
  /** Release all snapshots of the campaign and stop imports. */
  clear: () => Promise<void>;
  /**
   * Release these snapshots, such as a save that the campaign replaced with
   * another of its date. Hold the import lease. Frame connections are not
   * told, so EU5, which serves frames, does not call this.
   */
  remove: (ids: string[]) => Promise<void>;
  /**
   * Keep only this campaign in the tab. Stop the workers of other games, and
   * this worker when it was for another campaign, so their memory is released.
   */
  claim: (campaignId: string) => void;
  /** Stop the worker and forget its campaign. The next call starts a new worker. */
  release: () => void;
  /** Run named game queries on one set of snapshots in the current generation. */
  query: <B extends Batch<TypesOf<S>>>(
    call: QueryCall<B>,
  ) => Promise<QueryReply<Answers<TypesOf<S>, B>>>;
};

/** A client of a worker that keeps the campaign's points between visits, as `campaignStoreApi` gives them. */
export type StoringAnalysisWorkerClient<S extends AnalysisStore> = AnalysisWorkerClient<S> & {
  /**
   * Add the points that this browser kept of the campaign. Hold the import
   * lease, which gives the resident limit.
   */
  restore: (
    campaignId: string,
    lease: ImportLease,
  ) => Promise<{ generation: number; reply: RestoreReply<DescriptorOf<S>> }>;
  /**
   * Keep these points in this browser. A release lets the writes in flight
   * finish before the worker stops.
   */
  persist: (campaignId: string, request: PersistRequest) => Promise<PersistReply>;
  /** Remove what this browser keeps of the campaign. */
  forget: (campaignId: string) => Promise<void>;
};

/** A client of a worker that also serves frames, as `frameServer` gives them. */
export type FrameAnalysisWorkerClient<S extends AnalysisStore> = AnalysisWorkerClient<S> & {
  /** Connect a game worker to the frames of this worker. Return the disconnect. */
  connectFrames: (
    connect: (id: string, port: MessagePort | null) => Promise<void>,
  ) => Promise<() => void>;
};

const FAILURE_MESSAGE =
  "Campaign analysis stopped unexpectedly. Reimport the original saves to rebuild it.";

/** The sessions of this tab. A claim releases the others. */
const sessions = new Set<{ release: () => void }>();

/** An analysis worker that also keeps the campaign's points in this browser. */
export function createStoringAnalysisWorker<S extends AnalysisStore>(
  options: AnalysisWorkerOptions,
): StoringAnalysisWorkerClient<S> {
  const { connectFrames: _, ...client } = createSession<S>(options);
  return client;
}

/** An analysis worker that also serves snapshot frames to game workers. */
export function createFrameAnalysisWorker<S extends AnalysisStore>(
  options: AnalysisWorkerOptions,
): FrameAnalysisWorkerClient<S> {
  const { restore: _r, persist: _p, forget: _f, ...client } = createSession<S>(options);
  return client;
}

function createSession<S extends AnalysisStore>({
  session,
  admission: custom,
  start,
  onFailure,
  onRelease = () => {},
  appendTimeoutMs = 60_000,
}: AnalysisWorkerOptions): FrameAnalysisWorkerClient<S> & StoringAnalysisWorkerClient<S> {
  type Api = StoreApi<TypesOf<S>> & Async<FrameServer> & CampaignStoreServer<DescriptorOf<S>>;
  // The shared admission reads the device memory, so get it when first used.
  const admission = () => custom ?? analysisAdmission();
  /** One started worker. A call keeps the instance that it started on. */
  type Instance = {
    client: Api;
    /** Resolves when the worker answers its open. */
    ready: Promise<void>;
    /** The frame connections to this worker, by ID, with their disconnect. */
    frames: Map<string, () => void>;
    /** The persists in flight, which a release lets finish. */
    writes: Set<Promise<unknown>>;
    /** Stop the worker, as failed when an error is given. Later calls do nothing. */
    stop: (failure?: Error) => void;
  };
  let current: Instance | undefined;
  let generation = 1;
  let stop = new AbortController();
  /** The campaign of the last claim. The worker keeps only this campaign. */
  let claimed: string | null = null;

  /** Start a new generation. The snapshots of the earlier one are gone. */
  const advance = (reason: unknown) => {
    generation++;
    stop.abort(reason);
    stop = new AbortController();
  };

  const instance = (): Instance => {
    if (current) return current;
    const worker = start();
    const untrack = trackWorker(worker);
    // comlink's Remote wraps each argument in a conditional type, which
    // TypeScript cannot resolve for the bytes of a generic game. The Rust
    // store has these methods.
    const target = wrap(worker) as unknown as Api;
    const pending = new Set<(error: Error) => void>();
    let failure: Error | undefined;
    const client = new Proxy(target, {
      get: (target, key) => {
        const value: unknown = Reflect.get(target, key);
        if (typeof value !== "function") return value;
        const method = value as (...args: unknown[]) => unknown;
        return (...args: unknown[]) => {
          if (failure) return Promise.reject(failure);
          return new Promise((resolve, reject) => {
            pending.add(reject);
            void Promise.resolve()
              .then(() => {
                if (failure) throw failure;
                return method(...args);
              })
              .then(
                (value) => {
                  pending.delete(reject);
                  resolve(value);
                },
                (error) => {
                  pending.delete(reject);
                  reject(error);
                },
              );
          });
        };
      },
    });
    let opened = false;
    let ended = false;
    const end = (error: Error) => {
      if (ended) return;
      ended = true;
      failure = error;
      for (const reject of pending) reject(failure);
      pending.clear();
      worker.removeEventListener("error", onError);
      worker.removeEventListener("messageerror", failed);
      worker.terminate();
      untrack();
    };
    const stopped = (lost?: Error) => {
      if (current === self) {
        current = undefined;
        for (const disconnect of self.frames.values()) disconnect();
        advance(lost ?? new DOMException("Campaign analysis was released", "AbortError"));
        admission().setResident(session, 0);
        if (lost) onFailure(lost, claimed);
      }
      // A release, such as a switch to another campaign, lets the last writes finish.
      const released = new DOMException("Campaign analysis was released", "AbortError");
      if (lost || !self.writes.size) end(lost ?? released);
      else void Promise.allSettled(self.writes).then(() => end(released));
    };
    const failed = () => stopped(new Error(FAILURE_MESSAGE));
    // An uncaught exception before the open reply can mean that the worker
    // module did not load, so the worker cannot answer.
    const onError = (event: Event) => {
      if (isWorkerFailure(event) || !opened) failed();
    };
    worker.addEventListener("error", onError);
    worker.addEventListener("messageerror", failed);
    // The worker reads messages in order, so this comes before other calls.
    // A worker that cannot load its WASM fails each call, so start a new one.
    const ready = client.open(generation).then(
      () => {
        opened = true;
      },
      (error: unknown) => {
        stopped(new Error(FAILURE_MESSAGE, { cause: error }));
        throw error;
      },
    );
    ready.catch(() => {});
    const self: Instance = { client, ready, frames: new Map(), writes: new Set(), stop: stopped };
    current = self;
    return self;
  };

  const append: AnalysisWorkerClient<S>["append"] = async (requested, output, lease, replaces) => {
    if (!lease.active()) throw Error("Campaign analysis can only store snapshots of an import");
    if (requested !== generation) throw staleGenerationError();
    const worker = instance();
    // Do not count the time that a new worker takes to load.
    await worker.ready;
    // A worker that does not answer has failed. This rejects the append. The
    // worker stores appends one at a time, so the time includes earlier appends.
    const timer = setTimeout(() => worker.stop(new Error(FAILURE_MESSAGE)), appendTimeoutMs);
    const reply = await worker.client
      .append(
        requested,
        transfer(output.data, [output.data.buffer]),
        lease.residentLimit(),
        replaces ?? null,
      )
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === MEMORY_LIMIT_ERROR)
          error.message = `Campaign analysis is full. It keeps at most ${mib(admission().limits.residentBytes)} of snapshots in memory.`;
        throw error;
      })
      .finally(() => clearTimeout(timer));
    // A clear after this append removed the snapshot, and the import stops.
    if (requested !== generation) throw staleGenerationError();
    admission().setResident(session, reply.memory.bufferBytes);
    return reply;
  };

  const clear = async () => {
    advance(new DOMException("Campaign analysis was cleared", "AbortError"));
    const memory = await instance().client.clear(generation);
    admission().setResident(session, memory.bufferBytes);
  };

  const remove = async (ids: string[]) => {
    if (!ids.length) return;
    const memory = await instance().client.remove(generation, ids);
    admission().setResident(session, memory.bufferBytes);
  };

  const release = () => {
    if (current) current.stop();
    else advance(new DOMException("Campaign analysis was released", "AbortError"));
    claimed = null;
    onRelease();
  };

  const claim = (campaignId: string) => {
    for (const other of sessions) if (other !== self) other.release();
    if (claimed !== null && claimed !== campaignId) release();
    claimed = campaignId;
  };

  const query = async <B extends Batch<TypesOf<S>>>(
    call: QueryCall<B>,
  ): Promise<QueryReply<Answers<TypesOf<S>, B>>> => {
    const { identity, sequence, campaignId, selection = { kind: "all" }, queries } = call;
    const named = Object.entries(queries);
    const asked = named.flatMap(([, query]) => (query === null ? [] : [query]));
    const reply = await instance().client.query({
      generation,
      campaignId,
      selection,
      queries: asked,
    });
    let outcome: QueryOutcome<Answers<TypesOf<S>, B>> = { status: "stale" };
    if (reply.outcome.status === "ok") {
      const { answers } = reply.outcome;
      if (answers.length !== asked.length || answers.some((x, i) => x.kind !== asked[i].kind))
        throw Error("The queries got the answers of other queries");
      let at = 0;
      const value = Object.fromEntries(
        named.map(([key, query]) => [key, query === null ? null : answers[at++].value]),
      );
      outcome = { status: "ok", value: value as Answers<TypesOf<S>, B> };
    }
    return {
      generation: reply.generation,
      identity,
      sequence,
      snapshotIds: reply.snapshotIds,
      outcome,
    };
  };

  const restore: StoringAnalysisWorkerClient<S>["restore"] = async (campaignId, lease) => {
    if (!lease.active()) throw Error("Restoring kept points needs the import lease");
    const worker = instance();
    await worker.ready;
    const requested = generation;
    const { memory, ...reply } = await worker.client.restore(
      requested,
      campaignId,
      lease.residentLimit(),
    );
    admission().setResident(session, memory.bufferBytes);
    return { generation: requested, reply };
  };
  const persist: StoringAnalysisWorkerClient<S>["persist"] = (campaignId, request) => {
    const { client, writes } = instance();
    const write = client.persist(campaignId, request);
    writes.add(write);
    void write.catch(() => {}).finally(() => writes.delete(write));
    return write;
  };
  const forget: StoringAnalysisWorkerClient<S>["forget"] = (campaignId) =>
    instance().client.forget(campaignId);

  let sequence = 0;
  const connectFrames: FrameAnalysisWorkerClient<S>["connectFrames"] = async (connect) => {
    const id = `frame:${++sequence}`;
    const channel = new MessageChannel();
    const storage = instance();
    const disconnect = () => {
      storage.frames.delete(id);
      void storage.client.disconnectFrames(id).catch(() => {});
      void connect(id, null).catch(() => {});
    };
    storage.frames.set(id, disconnect);
    try {
      await Promise.all([
        storage.client.connectFrames(id, transfer(channel.port1, [channel.port1])),
        connect(id, channel.port2),
      ]);
      return disconnect;
    } catch (error) {
      disconnect();
      channel.port1.close();
      channel.port2.close();
      throw error;
    }
  };

  const self: FrameAnalysisWorkerClient<S> & StoringAnalysisWorkerClient<S> = {
    remote: () => instance().client,
    generation: () => generation,
    signal: () => stop.signal,
    append,
    clear,
    remove,
    claim,
    release,
    query,
    restore,
    persist,
    forget,
    connectFrames,
  };
  sessions.add(self);
  return self;
}

const mib = (bytes: number) => `${Math.round(bytes / 1024 ** 2)} MiB`;
