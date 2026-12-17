import { useEffect } from "react";
import { captureException } from "@/lib/captureException";
import { IMPORT_BUSY_ERROR, analysisAdmission } from "./admission";
import { heldSnapshots, isAnalysisPaused, withoutSnapshots } from "./analysisState";
import type { AnalysisHistory } from "./analysisState";
import { campaignDir, unkeptPoints, withRestored } from "./campaignStore";
import { STALE_GENERATION_ERROR } from "./session";
import type { AnalysisStore, DescriptorOf } from "./session";
import type { CampaignSave } from "@/features/campaign/types";
import type { StoringAnalysisWorkerClient } from "./workerClient";

/** A release of the session or a new generation ends a call; that is not an error. */
function report(error: unknown) {
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  if (name === "AbortError" || name === STALE_GENERATION_ERROR) return;
  captureException(error, { tags: { msg: "campaign-store" } });
}

/** Whether this browser keeps a folder of the campaign, without starting a worker. */
async function keptFolder(
  game: string,
  campaignId: string,
): Promise<"found" | "none" | "unavailable"> {
  try {
    await navigator.storage.getDirectory();
  } catch {
    return "unavailable";
  }
  try {
    await campaignDir(game, campaignId, false);
    return "found";
  } catch (error) {
    // Any other failure is for the worker's restore to judge.
    return error instanceof DOMException && error.name === "NotFoundError" ? "none" : "found";
  }
}

/** The import lease, once no other import holds it. */
async function importLease() {
  for (;;) {
    try {
      return analysisAdmission().acquireImport();
    } catch (error) {
      if (!(error instanceof Error && error.name === IMPORT_BUSY_ERROR)) throw error;
      await analysisAdmission().idle();
    }
  }
}

/** Ask the browser once to keep this site's files, as it may clear them otherwise. */
let durable: Promise<boolean> | null = null;
export const keepDurable = () =>
  (durable ??= navigator.storage?.persist().catch(() => false) ?? Promise.resolve(false));

/**
 * Keep the points of the open campaign in this browser between visits.
 * They come back when the campaign opens, as saves with figures only. A new
 * point is written after a short pause, and a kept point that this tab
 * removes is deleted; a kept point is never written again.
 */
export function useCampaignStore<S extends AnalysisStore>({
  history,
  analysis,
  game,
  playthroughId,
}: {
  history: AnalysisHistory<DescriptorOf<S>>;
  analysis: StoringAnalysisWorkerClient<S>;
  /** The game whose worker keeps the campaign's points. */
  game: string;
  playthroughId: string | null;
}) {
  useEffect(() => {
    if (!playthroughId) return;
    return keepCampaignPoints({ history, analysis, game, campaignId: playthroughId });
  }, [playthroughId, history, analysis, game]);
}

/** Keep the points of a campaign, until the function that it gives back stops it. */
export function keepCampaignPoints<S extends AnalysisStore>({
  history,
  analysis,
  game,
  campaignId,
}: {
  history: AnalysisHistory<DescriptorOf<S>>;
  analysis: StoringAnalysisWorkerClient<S>;
  /** The game whose worker keeps the campaign's points. */
  game: string;
  campaignId: string;
}): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing = false;
  let again = false;
  /** Kept points that this tab removed, whose files go with the next write. */
  const removed = new Set<string>();
  const restored = () => {
    const { stored } = history.getState();
    return stored?.campaignId === campaignId && stored.generation === analysis.generation();
  };
  const ready = () => restored() && history.getState().stored?.state !== "unavailable";
  /** What to write now, or null while there is nothing, so no worker starts for it. */
  const request = () => {
    const points = unkeptPoints(history.getState(), campaignId);
    return points.length || removed.size ? { points, removed: [...removed] } : null;
  };
  const write = async () => {
    if (writing) {
      again = true;
      return;
    }
    writing = true;
    try {
      do {
        again = false;
        const next = request();
        if (cancelled || !ready() || !next) return;
        const reply = await analysis.persist(campaignId, next);
        for (const id of next.removed) removed.delete(id);
        history.setState((state) => {
          // A restore cut short stays said until a write does not fit.
          const { stored } = state;
          const status = reply.full ? "full" : stored?.state === "partial" ? "partial" : "ready";
          const points = { ...state.points };
          for (const id of reply.kept) {
            // Removed during the write: its files go with the next one.
            if (!points[id]) {
              removed.add(id);
              again = true;
            } else points[id] = { ...points[id], kept: true };
          }
          return {
            points: reply.kept.length ? points : state.points,
            stored:
              stored?.campaignId === campaignId && stored.state !== status
                ? { ...stored, state: status }
                : stored,
          };
        });
        // Firefox asks the player, and the answer can take any time.
        if (reply.kept.length) void keepDurable();
      } while (again);
    } catch (error) {
      report(error);
    } finally {
      writing = false;
    }
  };

  // A failed or released worker drops the restored points, so they are read
  // again once the campaign is not paused.
  let restoring = false;
  let failedIn: number | null = null;
  const restoreWhenNeeded = () => {
    if (cancelled || restoring || restored()) return;
    if (isAnalysisPaused(history.getState(), campaignId)) return;
    // A restore that failed waits for the next session.
    if (failedIn === analysis.generation()) return;
    restoring = true;
    // A failure moves the session to a new generation; one retry follows a resume.
    const started = analysis.generation();
    void restore()
      .catch((error: unknown) => {
        failedIn = started;
        report(error);
      })
      .finally(() => (restoring = false));
  };
  const unsubscribe = history.subscribe((state, before) => {
    if (state.stored !== before.stored || state.pausedCampaigns !== before.pausedCampaigns)
      restoreWhenNeeded();
    if (state.points === before.points) return;
    // A release or a Forget changes the status too; those files stay or are gone already.
    if (state.stored === before.stored && state.stored?.campaignId === campaignId)
      for (const [id, point] of Object.entries(before.points))
        if (point.kept && !state.points[id]) removed.add(id);
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void write();
    }, 1000);
  });

  const restore = async () => {
    const generation = analysis.generation();
    const found = await keptFolder(game, campaignId);
    // Nothing kept yet: no worker starts until there is a point to keep.
    if (found !== "found") {
      if (cancelled || generation !== analysis.generation()) return;
      if (isAnalysisPaused(history.getState(), campaignId)) return;
      const state = found === "none" ? "ready" : "unavailable";
      history.setState({ stored: { campaignId, generation, state } });
      return write();
    }
    // Another campaign may have opened during the look.
    if (cancelled) return;
    analysis.claim(campaignId);
    const claimed = analysis.generation();
    const lease = await importLease();
    let result;
    try {
      // Or during the wait for the lease, or the claim was released, or
      // the player stopped reading, which a resume restores after.
      if (cancelled || claimed !== analysis.generation()) return;
      if (isAnalysisPaused(history.getState(), campaignId)) return;
      result = await analysis.restore(campaignId, lease);
    } finally {
      lease.release();
    }
    const { reply } = result;
    // A failure moves the session to a new generation, and waits for a resume.
    if (cancelled || result.generation !== analysis.generation()) return;
    history.setState((state) => ({
      ...withRestored(state, reply),
      // A paused campaign, such as after a failure, stays paused.
      ...(reply.descriptors.length && {
        analysisEnabledCampaigns: [...new Set([...state.analysisEnabledCampaigns, campaignId])],
      }),
      stored: {
        campaignId,
        generation: result.generation,
        state: reply.full ? "partial" : "ready",
      },
    }));
    await write();
  };
  restoreWhenNeeded();

  return () => {
    cancelled = true;
    unsubscribe();
    // Close Save and a switch to another campaign do not wait: a change of
    // the last second is written now, and the worker stops after it.
    if (timer !== undefined || again) {
      clearTimeout(timer);
      const next = request();
      if (ready() && next) void analysis.persist(campaignId, next).catch(report);
    }
  };
}

/**
 * Remove what this browser keeps of the campaign, and the points that no
 * open file or listed upload holds. The open files are kept again from now on.
 */
export async function forgetCampaign<S extends AnalysisStore>(
  history: AnalysisHistory<DescriptorOf<S>>,
  analysis: StoringAnalysisWorkerClient<S>,
  campaignId: string,
  /** The saves of the campaign now. */
  saves: readonly CampaignSave[],
) {
  const lease = await importLease();
  try {
    const state = history.getState();
    const held = heldSnapshots(state, saves);
    const ids = state.snapshots
      .filter((x) => x.campaignId === campaignId && !held.has(x.id))
      .map((x) => x.id);
    // Out of the analysis first, so a write queued behind the Forget cannot keep them again.
    await analysis.remove(ids);
    // The analysis dropped them, so the page does too, even if the files stay.
    try {
      await analysis.forget(campaignId);
    } finally {
      history.setState((state) => withoutSnapshots(state, ids));
    }
    history.setState((state) => {
      // The open files are kept again.
      const points = Object.fromEntries(
        Object.entries(state.points).map(([id, point]) => [id, { ...point, kept: undefined }]),
      );
      // A new status, so the store does not delete the files of these points again.
      const stored = state.stored && { ...state.stored, state: "ready" as const };
      return { points, stored };
    });
  } finally {
    lease.release();
  }
}
