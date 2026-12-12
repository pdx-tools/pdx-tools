import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useStore } from "zustand";
import { AnalysisQuery } from "./query";
import type { StoreApi } from "zustand";
import type { SnapshotDescriptor } from "./descriptor";
import type { AnalysisStore, Answers, Batch, SnapshotSelection, TypesOf } from "./session";
import type { AnalysisWorkerClient } from "./workerClient";

/** The snapshots of a history, whatever the game adds to their descriptors. */
type SnapshotHistory = Pick<
  StoreApi<{ snapshots: readonly SnapshotDescriptor[] }>,
  "getState" | "getInitialState" | "subscribe"
>;

/**
 * Run named game queries on the snapshots of a campaign, or on the selected
 * ones, and run them again when snapshots arrive or leave. Every query reads
 * the same snapshots. A null query is not asked; a batch of none does not run.
 */
export function useAnalysisQuery<S extends AnalysisStore, B extends Batch<TypesOf<S>>>(
  client: AnalysisWorkerClient<S>,
  history: SnapshotHistory,
  campaignId: string | null,
  queries: B,
  selection?: SnapshotSelection,
) {
  type R = Answers<TypesOf<S>, B>;
  const snapshots = useStore(history, (state) => state.snapshots);
  const dataset = useMemo(
    () =>
      snapshots
        .filter((snapshot) => snapshot.campaignId === campaignId)
        .map((snapshot) => snapshot.id)
        .join("\n"),
    [snapshots, campaignId],
  );
  const asked = Object.values(queries).some((query) => query !== null);
  const active = !!campaignId && asked && dataset !== "";
  // A change of selection is a change of the dataset: the last result stays until the new one.
  const identity = active ? JSON.stringify([campaignId, queries]) : "";
  const selected = selection ? JSON.stringify(selection) : "";
  const [subscription] = useState(() => new AnalysisQuery<R>(client.generation));
  useSyncExternalStore(subscription.subscribe, subscription.snapshot, subscription.snapshot);
  useEffect(() => () => subscription.deactivate(), [subscription]);
  useEffect(() => {
    if (!active || !campaignId) {
      subscription.deactivate();
      return;
    }
    subscription.update({
      identity,
      dataset: `${dataset}\n${selected}`,
      run: (identity, sequence) =>
        client.query({ campaignId, identity, sequence, queries, selection }),
    });
    // An equal batch keeps its identity, so it does not run again.
  }, [subscription, identity, dataset, selected, active, campaignId, queries, selection, client]);
  const current = subscription.current(identity);
  // A result stays while the snapshots that it read are still there and selected.
  const available = useMemo(() => {
    const stored = new Set(dataset.split("\n"));
    return selection?.kind === "ids"
      ? new Set(selection.ids.filter((id) => stored.has(id)))
      : stored;
  }, [selection, dataset]);
  const state = current.snapshotIds.every((id) => available.has(id))
    ? current
    : { ...current, result: null, snapshotIds: [] };
  return { ...state, loading: active && state.result === null && state.error === null };
}
