import { queryOptions } from "@tanstack/react-query";
import type { AnalysisSelection } from "./selection";
import type { AnalysisStore, Batch, TypesOf } from "./session";
import type { AnalysisWorkerClient } from "./workerClient";

/**
 * One round trip of named game queries on the selected snapshots, for
 * `useSuspenseQuery` and `fetchQuery` alike. The key has the session, so a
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
      const { campaignId, ids } = selection;
      const reply = await client.query({
        campaignId,
        selection: { kind: "ids", ids: [...ids] },
        queries,
      });
      // A clear or a release started a new session of the figures.
      if (reply.outcome.status !== "ok")
        throw Error("The figures changed while they were read. Try again.");
      return { result: reply.outcome.value, snapshotIds: reply.snapshotIds };
    },
    staleTime: Infinity,
    gcTime: 30_000,
    retry: false,
  });
}
