import type { DateComponents } from "@/features/timeline/date";
import type { Descriptor } from "@/wasm/wasm_eu5";

/**
 * The common fields of a snapshot of any game, as JavaScript reads them. Each
 * game module generates the same shared analysis types from the
 * campaign-analysis crate.
 */
export type SnapshotDescriptor = Descriptor<unknown>;

export function descriptorDate(descriptor: Pick<SnapshotDescriptor, "dateSort">): DateComponents {
  const { dateSort } = descriptor;
  const year = Math.floor(dateSort / 10000);
  // Month and day count up from the year, also before year 0.
  const rest = dateSort - year * 10000;
  return { year, month: Math.floor(rest / 100), day: rest % 100 };
}

/** Date order. Snapshots on the same date have a stable order. */
export function compareDescriptors(a: SnapshotDescriptor, b: SnapshotDescriptor) {
  return a.dateSort - b.dateSort || a.id.localeCompare(b.id);
}
