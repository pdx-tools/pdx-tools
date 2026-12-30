import { atlasTextButton } from "@/components/atlas/buttons";
import { formatIsoDate } from "@/features/timeline/date";
import { csvLine } from "@/lib/csv";
import { downloadData } from "@/lib/downloadData";
import { useEu5PlaythroughName } from "../store";
import type { Eu5SnapshotDescriptor } from "./analysisTypes";
import { mapFrameDate } from "./mapPlayback";
import type { CampaignSaves } from "./useCampaignSeries";

/** Rebase values so the first finite observation is 100, preserving gaps. */
export function indexedValues(
  raw: readonly (number | null | undefined)[],
  indexed: boolean,
): (number | null)[] {
  const baseline = raw.find((value) => value != null && Number.isFinite(value));
  return raw.map((value) =>
    value == null || !Number.isFinite(value)
      ? null
      : !indexed
        ? value
        : baseline != null && baseline > 0
          ? (value / baseline) * 100
          : null,
  );
}

export interface CsvSeriesRow {
  entity: string;
  /** Optional per-line metric override when one chart plots multiple lines */
  metric?: string;
  values: readonly (number | null | undefined)[];
}

/** Build a CSV string for EU5 campaign history series using the shared formula-safe `csvLine`. */
export function campaignHistoryCsv(
  snapshots: Readonly<Record<string, Eu5SnapshotDescriptor>>,
  snapshotIds: readonly string[],
  series: readonly CsvSeriesRow[],
  options: { metric: string; good?: string; indexed?: boolean },
): string {
  const header = [
    "date",
    "campaign",
    "game_version",
    "entity",
    "good",
    "metric",
    "value_basis",
    "value",
    "save_content_hash",
  ];
  const indexed = options.indexed ?? false;
  const basis = indexed ? "first_observation_100" : "raw";
  const good = options.good ?? "";
  const plotted = series.map((line) => ({
    entity: line.entity,
    metric: line.metric ?? options.metric,
    values: indexedValues(line.values, indexed),
  }));
  const rows: (string | number)[][] = [header];
  for (let i = 0; i < snapshotIds.length; i++) {
    const snap = snapshots[snapshotIds[i]];
    if (!snap) continue;
    const date = formatIsoDate(mapFrameDate(snap));
    for (const line of plotted) {
      const value = line.values[i];
      rows.push([
        date,
        snap.campaignId,
        snap.gameVersion,
        line.entity,
        good,
        line.metric,
        basis,
        value == null ? "" : Number(value.toPrecision(7)),
        snap.contentHash,
      ]);
    }
  }
  return rows.map(csvLine).join("");
}

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Quiet CSV download button for campaign history sections. */
export function HistoryCsvButton({
  saves,
  snapshotIds,
  series,
  metric,
  good,
  indexed = false,
  label = "CSV",
}: {
  saves: CampaignSaves;
  snapshotIds: readonly string[];
  series: readonly CsvSeriesRow[];
  metric: string;
  good?: string;
  indexed?: boolean;
  label?: string;
}) {
  const playthroughName = useEu5PlaythroughName();
  if (snapshotIds.length === 0 || series.length === 0) return null;
  const onExport = () => {
    const csv = campaignHistoryCsv(saves.snapshots, snapshotIds, series, {
      metric,
      good,
      indexed,
    });
    const parts = [playthroughName, good, metric].filter(Boolean).map((p) => slug(p!));
    downloadData(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
      `${parts.join("-") || "eu5-history"}.csv`,
    );
  };
  return (
    <button
      type="button"
      className={atlasTextButton}
      aria-label={`Export ${metric} CSV`}
      onClick={onExport}
    >
      {label}
    </button>
  );
}
