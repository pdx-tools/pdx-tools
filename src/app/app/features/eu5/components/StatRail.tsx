import { useEffect, useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { sectionLabel } from "@/components/game/SectionTitle";
import { formatInt } from "@/lib/format";
import { formatRank } from "../numberFormatting";
import { DefinedTerm, glossaryTerm } from "./EntityName";
import type { DefinedTermKey } from "./EntityName";
import { RailFigureName } from "./ExactValue";

/**
 * StatRail — the EU5 "dense rail" stat display (Design Spec §10).
 *
 * A single dense, sectioned rail of metrics for entity profiles. Each row
 * carries only the pieces it has: a label, an optional mark of its place in
 * the cohort, the value and an optional rank. The rail is one column, and two
 * in a wide container, where whole sections flow into them, so it reads down
 * each column. In a narrow container the rows drop their marks.
 */

export interface StatRailRowProps {
  label: string;
  value: ReactNode;
  /** Bounded ratio in [0, 1]. Omit for raw counts — the track stays empty. */
  bar?: number;
  /** 1-based rank within the rail's cohort, as "#293". */
  rank?: number;
  /** How many countries share this rank, with this one */
  tied?: number;
  /** The tool's own term that the label names, defined on hover and focus. */
  term?: DefinedTermKey;
}

/** The label, the mark, the value and the rank. */
const columns =
  "grid-cols-[1fr_52px_76px_72px] gap-x-1.5 @max-[360px]/sg:grid-cols-[1fr_52px_44px]";
/** Hidden in a narrow rail, which has room for the names and the figures. */
const wideOnly = "@max-[360px]/sg:hidden";

function Rank({ rank, tied }: { rank: number | undefined; tied: number }) {
  return (
    <span
      title={tied > 1 ? `${formatInt(tied)} countries share this rank` : undefined}
      className="text-right font-game-num text-[12px] whitespace-nowrap text-game-ink-300 tabular-nums"
    >
      {rank !== undefined && formatRank(rank, tied)}
    </span>
  );
}

function Row({ label, value, bar, rank, tied = 1, term }: StatRailRowProps) {
  return (
    <div
      className={cx(
        "grid h-[30px] items-center border-b border-game-line bg-game-panel px-3",
        columns,
        "last:border-b-0",
      )}
    >
      <DefinedTerm term={term}>
        {/* The term's mark trails the label outside its truncation, so a cut label keeps it. */}
        <span
          tabIndex={term ? 0 : undefined}
          className={cx(
            "flex min-w-0 items-center font-game-ui text-[12px] text-game-ink-100",
            term && cx(glossaryTerm, focusRing),
          )}
        >
          <span className="truncate">{label}</span>
        </span>
      </DefinedTerm>

      {/* Bar track — only painted for bounded ratios. */}
      <span className={cx("flex items-center", wideOnly)}>
        {bar !== undefined && (
          <span className="relative h-1 w-full rounded-[1px] bg-game-track">
            <span
              className="absolute inset-y-0 left-0 rounded-[1px] bg-game-ink-500"
              style={{ width: `${Math.max(0, Math.min(1, bar)) * 100}%` }}
            />
          </span>
        )}
      </span>

      <span className="text-right font-game-num text-[12px] text-game-ink-100 tabular-nums">
        <RailFigureName.Provider value={label}>{value}</RailFigureName.Provider>
      </span>

      {/* Rank — this country's standing for the metric among all countries. */}
      <Rank rank={rank} tied={tied} />
    </div>
  );
}

/**
 * A band over a group of rows. With the cohort that the ranks are out of, it
 * names the columns of the rows under it.
 */
function Section({
  label,
  cohort,
  children,
}: {
  label: string;
  cohort?: number;
  children: ReactNode;
}) {
  return (
    <div className="break-inside-avoid border-b border-game-line last:border-b-0">
      <div
        className={cx(
          "grid border-b border-game-line bg-game-panel-2 px-3 pt-2 pb-1",
          columns,
          sectionLabel,
        )}
      >
        <span>{label}</span>
        {cohort !== undefined && (
          <>
            <span className={wideOnly} />
            <span className="text-right">Value</span>
            <span className="justify-self-end whitespace-nowrap">
              Rank<span className={wideOnly}> of {formatInt(cohort)}</span>
            </span>
          </>
        )}
      </div>
      {children}
    </div>
  );
}

export function StatRail({ children }: { children: ReactNode }) {
  // The figures are one stop for Tab, and the arrow keys go from figure to figure.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const values = [...(ref.current?.querySelectorAll<HTMLElement>("[data-rail-value]") ?? [])];
    if (values.length > 0 && values.every((value) => value.tabIndex !== 0)) {
      values[0].tabIndex = 0;
    }
  });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const values = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-rail-value]")];
    const at = values.indexOf(document.activeElement as HTMLElement);
    const next = values[at + (event.key === "ArrowDown" ? 1 : -1)];
    if (at < 0 || !next) return;
    event.preventDefault();
    values[at].tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  };

  return (
    <div
      ref={ref}
      onKeyDown={onKeyDown}
      className="@container/sg @container overflow-hidden rounded-panel border border-game-line-strong bg-game-panel"
    >
      <div className="@[720px]/sg:columns-2 @[720px]/sg:gap-px @[720px]/sg:[column-rule:1px_solid_var(--game-line-strong)]">
        {children}
      </div>
    </div>
  );
}

StatRail.Section = Section;
StatRail.Row = Row;
