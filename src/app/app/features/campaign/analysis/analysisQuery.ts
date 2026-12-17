import { queryOptions } from "@tanstack/react-query";
import type { AnalysisSelection } from "./selection";
import type { AnalysisStore, Batch, TypesOf } from "./session";
import type { AnalysisWorkerClient } from "./workerClient";

/** The saves changed under a read: expected, so not reported, and the next selection asks again. */
const changed = () => new DOMException("The saves changed while they were read.", "AbortError");

/**
 * One round trip of named game queries on the selected snapshots, for
 * `useSuspenseQuery` and `queryClient.query` alike. The key has the session, so a
 * clear asks again and the answers of the last session expire unread.
 */
export function analysisQuery<S extends AnalysisStore, B extends Batch<TypesOf<S>>>(
  client: AnalysisWorkerClient<S>,
  selection: AnalysisSelection,
  queries: B,
) {
  return queryOptions({
    queryKey: ["campaign-analysis", selection, queries] as const,
    queryFn: async () => {
      // A selection of an ended session, as a CSV press after a clear, would
      // start a worker for snapshots that it does not hold.
      if (selection.generation !== client.generation()) throw changed();
      const { campaignId, ids } = selection;
      const reply = await client.query({
        campaignId,
        selection: { kind: "ids", ids: [...ids] },
        queries,
      });
      // A clear while the worker answered gives a stale reply; a release
      // rejects with an AbortError.
      if (reply.outcome.status !== "ok") throw changed();
      return { result: reply.outcome.value, snapshotIds: reply.snapshotIds };
    },
    staleTime: Infinity,
    // Each selection of an import is a key that is not asked again.
    gcTime: 5_000,
    retry: false,
  });
}
