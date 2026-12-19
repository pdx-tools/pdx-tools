import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import type { PauseReason } from "@/features/campaign/analysis/analysisState";
import { useEu4Watch } from "@/features/eu4/campaignWatch";
import { useCampaignSheet, useEu4Meta } from "@/features/eu4/store";
import { readEu4Uploads } from "@/features/eu4/analysis/analyzeSaves";
import {
  UPLOAD_BUDGET,
  analysisSaves,
  campaignPoints,
  dueUploads,
  isUnread,
  nextUploads,
  withLastWrite,
} from "@/features/eu4/analysis/campaignSaves";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { useEu4History } from "@/features/eu4/analysis/store";
import { eu4Analysis } from "@/features/eu4/analysis/analysisClient";
import { nextSelection } from "@/features/campaign/analysis/selection";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";
import { dayNumber, formatLongDate } from "@/features/timeline/date";
import { pluralize } from "@/lib/format";
import { setUploadBudget, useSelectedKey, useUploadBudget } from "./view";

/**
 * The open campaign, the saves that analysis reads and what analysis has of
 * them. While the sheet is open, this reads the uploads that are due.
 */
export function useEu4Campaign() {
  const nav = useCampaignNavigation();
  const playthroughId = useEu4Meta().playthroughId;
  const snapshots = useEu4History((state) => state.snapshots);
  const sources = useEu4History((state) => state.sources);
  const failedSources = useEu4History((state) => state.failedSources);
  const analyzingEntryIds = useEu4History((state) => state.analyzingEntryIds);
  const uploads = useEu4History((state) => state.uploads);
  const analyzingUploadIds = useEu4History((state) => state.analyzingUploadIds);
  const issues = useEu4History((state) => state.issues);
  const pause = useEu4History((state) =>
    playthroughId ? state.pausedCampaigns[playthroughId] : undefined,
  );
  const paused = pause !== undefined;
  const importing = useEu4History((state) => state.progress !== null);
  const enabled = useEu4History(
    (state) => !!playthroughId && state.analysisEnabledCampaigns.includes(playthroughId),
  );
  const campaignPointMap = useEu4History((state) => state.points);
  const points = useMemo(
    () =>
      campaignPoints(
        nav?.saves ?? [],
        { snapshots, points: campaignPointMap, sources, uploads },
        playthroughId,
      ),
    [nav?.saves, snapshots, campaignPointMap, sources, uploads, playthroughId],
  );
  const watched = useEu4Watch((state) => state.watching?.entryId);
  const read = useMemo(
    () =>
      analysisSaves(
        points,
        {
          snapshots: snapshots.filter((snapshot) => snapshot.campaignId === playthroughId),
          sources,
          failedSources,
          analyzingEntryIds,
          uploads,
          analyzingUploadIds,
        },
        watched,
      ),
    [
      watched,
      points,
      snapshots,
      sources,
      failedSources,
      analyzingEntryIds,
      uploads,
      analyzingUploadIds,
      playthroughId,
    ],
  );
  // The snapshots are deferred: new ones keep the figure on screen until it has their
  // answers, so the chart never shows empty or half drawn.
  const selection = useDeferredValue(useCampaignSelection(playthroughId, read));
  const selected = useMemo(() => new Set(selection?.ids), [selection]);
  // The watched save's last write that is drawn, until the next one is too.
  const write = read.find(
    (x) => x.save.source.kind === "local" && x.save.source.entryId === watched,
  );
  const [last, setLast] = useState(write);
  const writeDrawn = !!write?.snapshot && selected.has(write.snapshot.id);
  if (writeDrawn && write.snapshot !== last?.snapshot) setLast(write);
  const lastStands =
    !writeDrawn &&
    write?.save.key === last?.save.key &&
    !!last?.snapshot &&
    selected.has(last.snapshot.id);
  const saves = useMemo(
    () =>
      lastStands && write && last?.snapshot ? withLastWrite(read, write, last.snapshot) : read,
    [read, write, last, lastStands],
  );
  const budget = useUploadBudget(playthroughId);
  const due = dueUploads(saves, budget);
  const { open: sheetOpen } = useCampaignSheet();
  const uploadsDue = sheetOpen && enabled && !paused && due.length > 0;
  const listed = nav?.saves;
  useEffect(() => {
    if (!uploadsDue || !playthroughId || !listed) return;
    const reading = new AbortController();
    // Each batch asks the store, which can know of reads that no render has shown yet.
    const next = () => {
      const now = analysisSaves(listed, useEu4History.getState());
      return nextUploads(now, budget);
    };
    void readEu4Uploads(playthroughId, next, reading.signal);
    return () => reading.abort();
  }, [uploadsDue, playthroughId, listed, budget]);

  const drawn = saves.filter((x) => x.snapshot && selected.has(x.snapshot.id));
  const selectedKey = useSelectedKey(playthroughId);
  const selectedSave =
    saves.find((x) => x.save.key === selectedKey) ?? saves.find((x) => x.save.isOpen) ?? null;
  const unreadFiles = saves.filter(
    (x) => x.save.source.kind === "local" && x.save.source.entryId !== null && isUnread(x),
  );
  // A save is on its way until its points are drawn; an unread file only while an import runs,
  // as one that an import could not finish waits for a change. The watched file never is:
  // each write of the game would mark it again.
  const onTheirWay = [
    ...saves.filter((x) => x.snapshot && !selected.has(x.snapshot.id)),
    ...(paused ? [] : due),
    ...(importing && !paused ? unreadFiles : []),
  ].filter(({ save: { source } }) => source.kind !== "local" || source.entryId !== watched);
  const listedUploads = saves.filter((x) => x.save.source.kind === "upload");
  const unreadUploads = listedUploads.filter(isUnread).length;
  const uploadsComing = onTheirWay.some((x) => x.save.source.kind === "upload");
  const missing = missingSaves({
    pause,
    unread: due.length + unreadFiles.length,
    uploadsComing,
    lost: saves.filter((x) => x.status === "failed" && x.retry),
    // With nothing drawn, what failed comes first.
    more: drawn.length ? Math.min(UPLOAD_BUDGET, unreadUploads) : 0,
    drawn: drawn.length,
    known: saves.length,
  });
  return {
    nav,
    playthroughId,
    saves,
    enabled,
    paused,
    issues,
    /** The snapshots that the figures on screen are of. */
    selection,
    /** The save whose figures show: the reader's choice, else the open save. */
    selected: selectedSave,
    /** The selected save while it has no figures, whatever the reason, else null. */
    waiting: selectedSave && !drawn.includes(selectedSave) ? selectedSave : null,
    /** The days to mark on the axis. A drawn save has its points, and one that waits for a press has no mark. */
    marks: {
      onTheirWay: onTheirWay.map((x) => dayNumber(x.date)),
      failed: saves.filter((x) => x.status === "failed").map((x) => dayNumber(x.date)),
    },
    missing,
    /** The state of the reading, for a screen reader: nothing until the uploads are drawn. */
    status:
      missing?.text ??
      (uploadsComing || !drawn.length ? "" : `${pluralize("save", drawn.length)} read.`),
    /** Read the uploads that failed to download, or all that a pause left unread. */
    tryAgain: () => {
      useEu4History.setState(({ uploads }) => ({
        uploads: Object.fromEntries(
          Object.entries(uploads).map(([saveId, x]) => [
            saveId,
            x.kind === "failed" && x.reason === "download" ? { kind: "again" } : x,
          ]),
        ),
      }));
      if (paused && playthroughId) useEu4History.getState().enableAnalysis(playthroughId);
    },
    /** Read more uploads than those read or failed by now, also those that a step opened. */
    readMore: () =>
      playthroughId &&
      setUploadBudget(playthroughId, listedUploads.length - unreadUploads + UPLOAD_BUDGET),
  };
}

/**
 * What the foot says of the saves that the chart lacks, and which of its
 * buttons get them: Try again, and how many uploads a press on Read more
 * adds. Uploads on their way need neither.
 */
function missingSaves({
  pause,
  unread,
  uploadsComing,
  lost,
  more,
  drawn,
  known,
}: {
  pause: PauseReason | undefined;
  /** The saves that would be read without a press, if not for a pause. */
  unread: number;
  uploadsComing: boolean;
  /** The uploads that failed to download. */
  lost: readonly AnalysisSave[];
  more: number;
  drawn: number;
  known: number;
}): { text: string; tryAgain: boolean; more: number } | null {
  if (pause && unread > 0) {
    const one = unread === 1;
    // The memory stays as full on another try.
    if (pause === "memory")
      return {
        text: one ? "1 save doesn't fit in memory" : `${unread} saves don't fit in memory`,
        tryAgain: false,
        more: 0,
      };
    const text = one ? "1 save wasn't read" : `${unread} saves weren't read`;
    return { text, tryAgain: true, more: 0 };
  }
  if (uploadsComing) return null;
  if (lost.length > 0) {
    const which = lost.length === 1 ? formatLongDate(lost[0].date) : `${lost.length} saves`;
    return { text: `${which} couldn't be downloaded`, tryAgain: true, more };
  }
  return more > 0 ? { text: `${drawn} of ${known} saves`, tryAgain: false, more } : null;
}

export type Eu4Campaign = ReturnType<typeof useEu4Campaign>;

/**
 * The snapshots that the figures read: those of the saves that the chart
 * shows, as one value with their campaign and session. A snapshot that the
 * campaign list left out, such as of a date it shows another save of, adds
 * no tag switches. While an import adds snapshots, the selection changes
 * at most once a second, then to the latest; another campaign, a clear or
 * none at all changes it at once.
 */
function useCampaignSelection(playthroughId: string | null, saves: readonly AnalysisSave[]) {
  const generation = eu4Analysis.generation();
  const wanted = useMemo((): AnalysisSelection | null => {
    const ids = saves.flatMap((x) => (x.snapshot ? [x.snapshot.id] : []));
    return playthroughId && ids.length ? { campaignId: playthroughId, generation, ids } : null;
  }, [playthroughId, generation, saves]);
  const [shown, setShown] = useState(wanted);
  // Another campaign, session or none shows in this render; more snapshots wait.
  const next = nextSelection(shown, wanted);
  if ("show" in next && next.show !== shown) setShown(next.show);
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, [shown]);
  useEffect(() => {
    const due = nextSelection(shown, wanted, Date.now() - shownAt.current);
    if (!("wait" in due)) return;
    const timer = setTimeout(() => setShown(wanted), due.wait);
    return () => clearTimeout(timer);
  }, [shown, wanted]);
  return shown;
}
