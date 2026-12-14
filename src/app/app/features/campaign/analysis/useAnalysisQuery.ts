import { use } from "react";
import { promiseCache } from "@/lib/promiseCache";
import type { AnalysisStore, Answers, Batch, TypesOf } from "./session";
import type { AnalysisWorkerClient } from "./workerClient";

export type QueryAnswer<R> = {
  result: R | null;
  /** The snapshots that the result read, in date order. */
  snapshotIds: readonly string[];
  error: string | null;
};

const NONE: QueryAnswer<never> = { result: null, snapshotIds: [], error: null };

const answers = promiseCache();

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
    /** The session generation of the snapshots, so that a failure is not kept past a clear. */
    generation: number;
    ids: readonly string[];
    queries: B;
  },
): QueryAnswer<Answers<TypesOf<S>, B>> {
  const { campaignId, generation, ids, queries } = ask;
  if (!campaignId || !ids.length || Object.values(queries).every((query) => query === null))
    return NONE;
  const key = JSON.stringify([campaignId, generation, ids, queries]);
  return use(
    answers(key, () =>
      client.query({ campaignId, selection: { kind: "ids", ids: [...ids] }, queries }).then(
        // A reply of another generation is for snapshots that are gone.
        ({ outcome, snapshotIds }) =>
          outcome.status === "ok" ? { result: outcome.value, snapshotIds, error: null } : NONE,
        (error: unknown) => ({ ...NONE, error: String(error) }),
      ),
    ),
  );
}
