import type { HeldProvince } from "@/wasm/wasm_eu4";

/** The development of a province in each group of a distribution. */
export const DEVELOPMENT_GROUPS = [
  "0–4",
  "5–9",
  "10–14",
  "15–19",
  "20–24",
  "25–29",
  "30–34",
  "35–39",
  "40+",
] as const;

/** How many of the provinces with these developments are in each group. */
export function developmentDistribution(developments: readonly number[]): number[] {
  const counts = DEVELOPMENT_GROUPS.map(() => 0);
  for (const x of developments) counts[Math.min(Math.floor(x / 5), counts.length - 1)]++;
  return counts;
}

/** The development of each province held at a snapshot of the reply. */
export const developmentsAt = (provinces: readonly HeldProvince[], snapshot: number): number[] =>
  provinces.flatMap(({ runs }) => runs.findLast((run) => run.from <= snapshot)?.development ?? []);
