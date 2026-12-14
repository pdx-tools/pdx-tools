import { useCallback } from "react";
import type { CountryStat, StatSummary } from "@/wasm/wasm_eu4";
import { check } from "@/lib/isPresent";
import { StatPopover } from "./StatPopover";

const stats = {
  landMorale: { label: "Land morale", digits: 2 },
  discipline: { label: "Discipline", digits: 1 },
} satisfies Record<CountryStat, { label: string; digits: number }>;

/** A stat of a country that shows what it is made of */
export function CountryStatPopover({
  tag,
  name,
  stat,
  summary,
}: {
  tag: string;
  name: string;
  stat: CountryStat;
  summary: StatSummary;
}) {
  const { label, digits } = stats[stat];
  return (
    <StatPopover
      stat={label}
      subject={name}
      total={summary.total}
      range={summary.range}
      digits={digits}
      load={useCallback(
        async (worker) => check(await worker.eu4GetCountryStat(tag, stat), "Unknown country"),
        [tag, stat],
      )}
    />
  );
}
