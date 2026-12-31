import { useIsomorphicLayoutEffect } from "@/hooks/useIsomorphicLayoutEffect";
import { fetchOk } from "@/lib/fetch";
import { log } from "@/lib/log";
import { emitEvent } from "@/lib/events";
import { timeAsync } from "@/lib/timeit";
import { useCallback, useRef, useEffect, useReducer, useState } from "react";
import type { Dispatch } from "react";
import { releaseUrls } from "../features/map/resources";
import { Eu4Map, Eu4MapHost } from "../map/eu4Map";
import { getEu4Worker } from "../worker/getEu4Worker";
import { initialEu4CountryFilter, createEu4Store, isShownInput, loadSettings } from "./eu4Store";
import type { Eu4Store } from "./eu4Store";
import { pdxAbortController } from "@/lib/abortController";
import { captureException } from "@/lib/captureException";
import { UnsupportedEnvironmentError } from "@/lib/unsupportedEnvironment";
import { campaignTransitions } from "@/features/campaign/transitions";
import type { LocalSaveRef } from "@/features/campaign/types";

export type Eu4SaveInput = LocalSaveRef | { kind: "server"; saveId: string };

type Eu4LoadState = {
  loading: {
    percent: number;
  } | null;
  data: Eu4Store | null;
  error: unknown | null;
};

type Eu4LoadActions =
  | { kind: "start" }
  | { kind: "progress"; value: number }
  | { kind: "data"; data: Eu4Store }
  | { kind: "error"; error: unknown };

const loadStateReducer = (state: Eu4LoadState, action: Eu4LoadActions): Eu4LoadState => {
  switch (action.kind) {
    case "start": {
      return {
        ...state,
        error: null,
        loading: {
          percent: 0,
        },
      };
    }
    case "progress": {
      // Tasks still running after the load ended do not bring the bar back.
      if (state.loading === null) {
        return state;
      }

      return {
        ...state,
        loading: {
          percent: state.loading.percent + action.value,
        },
      };
    }
    case "data": {
      return {
        ...state,
        loading: null,
        data: action.data,
      };
    }
    case "error": {
      return {
        ...state,
        loading: null,
        error: action.error,
      };
    }
  }
};

type Task<T> = {
  fn: () => T | Promise<T>;
  name: string;
  progress: number;
};

function runTask<T>(dispatch: Dispatch<Eu4LoadActions>, { fn, name, progress }: Task<T>) {
  return timeAsync(name, fn).then((result) => {
    dispatch({ kind: "progress", value: progress });
    return result;
  });
}

function getSaveInfo(
  save: Eu4SaveInput,
): { kind: "async"; saveId: string } | { kind: "sync"; data: string } {
  switch (save.kind) {
    case "server":
      return { kind: "async", saveId: save.saveId };
    case "file":
      return { kind: "sync", data: save.file.name };
    case "handle":
      return { kind: "sync", data: save.name };
  }
}

async function loadEu4Save(
  save: Eu4SaveInput,
  host: Eu4MapHost,
  dispatch: Dispatch<Eu4LoadActions>,
  signal: AbortSignal,
) {
  const run = async <T,>(task: Task<T>) => {
    signal.throwIfAborted();
    const result = await runTask(dispatch, task);
    signal.throwIfAborted();
    return result;
  };

  dispatch({ kind: "start" });

  const worker = getEu4Worker();

  const initTasks = Promise.all([
    run({
      fn: () => worker.initializeWasm(),
      name: "initialized eu4 wasm",
      progress: 7,
    }),

    run({
      fn: () => worker.fetchData(save),
      name: "save data read",
      progress: 7,
    }),
  ]);

  const [, fileVersion] = await initTasks;
  const release = await run({
    fn: () => worker.saveRelease(),
    name: "parsed eu4 metadata",
    progress: 5,
  });

  emitEvent({
    kind: "Save parsed",
    game: "eu4",
    source: save.kind === "server" ? "remote" : "local",
    step: campaignTransitions.opening() !== null,
  });

  const resources = releaseUrls(release);

  const loadMap = () => host.engine(release, resources.map);
  // The first map loads next to the save. A later one takes the map off the
  // screen, so it waits until the save is known to open.
  const isMapKept = host.shows(release);
  if (host.isEmpty) loadMap().catch(() => {});

  const [gameData, provincesUniqueIndex] = await Promise.all([
    run({
      fn: () =>
        fetchOk(resources.data)
          .then((x) => x.arrayBuffer())
          .then((x) => new Uint8Array(x)),
      name: `fetch game data (${release})`,
      progress: 3,
    }),
    run({
      fn: () =>
        fetchOk(resources.provincesUniqueIndex)
          .then((x) => x.arrayBuffer())
          .then((x) => new Uint16Array(x)),
      name: "fetch province unique index",
      progress: 3,
    }),
  ]);

  const { meta, achievements, defaultSelectedTag } = await run({
    fn: () => worker.eu4GameParse(gameData, provincesUniqueIndex),
    name: "save deserialized",
    progress: 40,
  });
  const countries = await run({
    fn: () => worker.eu4GetCountries(),
    name: "get countries",
    progress: 3,
  });

  const { primary: initialPoliticalMapColors } = await run({
    fn: () =>
      worker.eu4MapColors({
        date: undefined,
        kind: "political",
        paintSubjectInOverlordHue: false,
        tagFilter: initialEu4CountryFilter,
      }),
    name: "calculate political map",
    progress: 4,
  });

  const engine = await run({ fn: loadMap, name: "map loaded", progress: 20 });
  const map = new Eu4Map(host.courier, engine);

  const carry = campaignTransitions.takeView("eu4", meta.playthroughId);
  // A step on the same map keeps its view.
  if (!carry || !isMapKept) await map.open(carry?.viewport ?? null, !meta.multiplayer);

  const saveInfo = getSaveInfo(save);

  return {
    map,
    meta,
    achievements,
    countries,
    initialPoliticalMapColors,
    defaultSelectedCountry: defaultSelectedTag,
    saveInfo,
    input: save,
    fileVersion,
    carry,
  };
}

export const useLoadEu4 = (save: Eu4SaveInput) => {
  const [{ loading, data, error }, dispatch] = useReducer(loadStateReducer, {
    loading: null,
    data: null,
    error: null,
  });

  const storeRef = useRef(data);
  useIsomorphicLayoutEffect(() => {
    storeRef.current = data;
  });

  const [host, setHost] = useState<Eu4MapHost | null>(null);
  /** The map lives as long as the element that holds its canvas. */
  const mapContainer = useCallback((container: HTMLDivElement) => {
    // The map draws in a worker, which shares memory with the page for its input.
    const hasOffscreen = "transferControlToOffscreen" in HTMLCanvasElement.prototype;
    if (!hasOffscreen || !window.crossOriginIsolated) {
      const error = new UnsupportedEnvironmentError(
        `${hasOffscreen ? "Shared memory" : "OffscreenCanvas"} is not available in this browser`,
      );
      dispatch({ kind: "error", error });
      return;
    }
    const host = new Eu4MapHost();
    host.courier.attach(container);
    // The keys move the map without a press on it first.
    host.courier.canvas?.focus({ preventScroll: true, focusVisible: false });
    setHost(host);
    return () => host.dispose();
  }, []);

  useEffect(() => {
    if (host === null) {
      return;
    }

    if (isShownInput(save) && storeRef.current !== null) {
      return;
    }

    const controller = pdxAbortController();
    loadEu4Save(save, host, dispatch, controller.signal)
      .then(async ({ map, carry, ...rest }) => {
        const store = await runTask(dispatch, {
          fn: () =>
            createEu4Store({
              store: storeRef.current,
              save: rest,
              map,
              settings: loadSettings(),
              carry,
            }),
          name: "first render",
          progress: 8,
        });

        dispatch({ kind: "data", data: store });
      })
      .catch((error) => {
        if (controller.signal.aborted) {
          log("ignoring signal abortion");
          return;
        }

        dispatch({ kind: "error", error });
        captureException(error);
      });

    return () => {
      controller.abort();
    };
  }, [save, host]);

  return { loading, data, error, mapContainer };
};
