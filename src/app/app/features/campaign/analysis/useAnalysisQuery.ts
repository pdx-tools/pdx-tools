import { startTransition, useEffect, useRef, useState } from "react";
import { scopedPromiseCache, useCachedAnswer } from "@/lib/promiseCache";
import type { AnalysisStore, Answers, Batch, TypesOf } from "./session";
import type { AnalysisWorkerClient } from "./workerClient";

type QueryAnswer<R> = {
  result: R | null;
  /** The snapshots that the result read, in date order. */
  snapshotIds: readonly string[];
  error: string | null;
};

const NONE: QueryAnswer<never> = { result: null, snapshotIds: [], error: null };

/** While the snapshots keep changing, as in an import, they are asked for at most this often. */
const REFRESH_MS = 1000;

/** The answers of each session, which a clear or another campaign ends. */
const answers = scopedPromiseCache();

/**
 * Run named game queries on snapshots of a campaign. Every query reads the
 * same snapshots. This suspends until the worker answers, so a parent that
 * defers what it asks keeps the last answer on screen until the next one. A
 * null query is not asked; with no snapshots or no queries nothing runs.
 */
export function useAnalysisQuery<S extends AnalysisStore, B extends Batch<TypesOf<S>>>(
  client: AnalysisWorkerClient<S>,
  ask: {
    campaignId: string | null;
    /**
     * The session of the snapshots, from `client.signal()` as the deferred
     * campaign read it, so a render of the last campaign keeps its answers.
     */
    session: object;
    ids: readonly string[];
    queries: B;
  },
): QueryAnswer<Answers<TypesOf<S>, B>> {
  const { campaignId, session, queries } = ask;
  const throttled = useThrottled(JSON.stringify(ask.ids), REFRESH_MS);
  // A clear empties the snapshots at once, so the ones it removed are not asked for.
  const ids = ask.ids.length ? throttled : "[]";
  const key =
    campaignId && ids !== "[]" && Object.values(queries).some((query) => query !== null)
      ? JSON.stringify([campaignId, ids, queries])
      : null;
  const answer = useCachedAnswer(answers(session), key, () =>
    client
      .query({
        campaignId: campaignId!,
        selection: { kind: "ids", ids: JSON.parse(ids) as string[] },
        queries,
      })
      .then(
        // A reply that a clear made stale has no answer.
        ({ outcome, snapshotIds }) =>
          outcome.status === "ok" ? { result: outcome.value, snapshotIds, error: null } : NONE,
        (error: unknown) => ({ ...NONE, error: String(error) }),
      ),
  );
  return answer ?? NONE;
}

/** The value, which changes at most once a period while it keeps changing, and to the latest at the end. */
function useThrottled<T>(value: T, period: number): T {
  const [shown, setShown] = useState(value);
  // When the value last changed, which a render may not show yet while its answer comes.
  const changed = useRef(0);
  useEffect(() => {
    if (Object.is(value, shown)) return;
    const timer = setTimeout(
      () => {
        changed.current = Date.now();
        // A transition, so the figure keeps its answer on screen until the next.
        startTransition(() => setShown(value));
      },
      changed.current + period - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [value, shown, period]);
  return shown;
}
