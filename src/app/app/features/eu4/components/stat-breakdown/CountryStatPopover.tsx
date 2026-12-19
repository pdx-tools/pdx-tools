import { useCallback } from "react";
import type { CountryStat, StatSummary } from "@/wasm/wasm_eu4";
import { check } from "@/lib/isPresent";
import type { Eu4Worker } from "../../worker";
import { StatBreakdownCard, StatPopover } from "./StatPopover";

const stats = {
  landMorale: { label: "Land morale", digits: 2, percent: false },
  discipline: { label: "Discipline", digits: 1, percent: true },
  militaryTactics: { label: "Military tactics", digits: 2, percent: false },
  infantryCombatAbility: { label: "Infantry combat ability", digits: 1, percent: true },
  cavalryCombatAbility: { label: "Cavalry combat ability", digits: 1, percent: true },
  artilleryCombatAbility: { label: "Artillery combat ability", digits: 1, percent: true },
  landForceLimit: { label: "Land force limit", digits: 0, percent: false },
} satisfies Record<CountryStat, { label: string; digits: number; percent: boolean }>;

const useLoad = (tag: string, stat: CountryStat) =>
  useCallback(
    async (worker: Eu4Worker) =>
      check(await worker.eu4GetCountryStat(tag, stat), "Unknown country"),
    [tag, stat],
  );

/** What a stat of a country is made of, as the popover shows it, for a passive tooltip */
export function CountryStatBreakdown({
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
  const { label, digits, percent } = stats[stat];
  return (
    <StatBreakdownCard
      stat={label}
      subject={name}
      total={summary.total}
      range={summary.range}
      digits={digits}
      percent={percent}
      load={useLoad(tag, stat)}
    />
  );
}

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
  const { label, digits, percent } = stats[stat];
  return (
    <StatPopover
      stat={label}
      subject={name}
      total={summary.total}
      range={summary.range}
      digits={digits}
      percent={percent}
      load={useLoad(tag, stat)}
    />
  );
}
