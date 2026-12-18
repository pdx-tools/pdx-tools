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
 * the cohort, the value and an optional rank. The rail is narrow by default (one column) and reflows into 2 then 3
 * columns in wide containers via a container query — section headers always
 * span the full width and rows flow into as many columns as the container
 * affords, leaving ragged (never blank) tails.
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
        "grid h-[30px] grid-cols-[1fr_52px_76px_72px] items-center gap-x-1.5 border-b border-game-line bg-game-panel px-3",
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
      <span className="flex items-center">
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

/** The band's label, and the names of the columns under it. Rank names its cohort. */
function ColumnHeads({
  label,
  cohort,
  className,
}: {
  label?: string;
  cohort: number;
  className?: string;
}) {
  return (
    <div
      aria-hidden={label === undefined || undefined}
      className={cx(
        "grid-cols-[1fr_52px_76px_72px] items-center gap-x-1.5 px-3 pt-2 pb-1",
        className,
      )}
    >
      <span>{label}</span>
      <span />
      <span className="text-right">Value</span>
      <span className="justify-self-end whitespace-nowrap">Rank of {formatInt(cohort)}</span>
    </div>
  );
}

const sectionBand =
  "col-span-full border-t border-b border-game-line bg-game-panel-2 first:border-t-0 " +
  sectionLabel;

/**
 * A band over a group of rows. With the cohort that the ranks are out of, it
 * names the columns of the rows under it.
 */
function Section({ label, cohort }: { label: string; cohort?: number }) {
  if (cohort === undefined) return <div className={cx(sectionBand, "px-3 pt-2 pb-1")}>{label}</div>;
  return (
    <div
      className={cx(
        sectionBand,
        "@[720px]/sg:grid @[720px]/sg:grid-cols-2 @[720px]/sg:gap-x-px @[1040px]/sg:grid-cols-3",
      )}
    >
      <ColumnHeads label={label} cohort={cohort} className="grid" />
      {/* A wide rail has more than one column of rows, so each column gets its names. */}
      <ColumnHeads cohort={cohort} className="hidden @[720px]/sg:grid" />
      <ColumnHeads cohort={cohort} className="hidden @[1040px]/sg:grid" />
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
      {/* Single column by default; wraps to 2 then 3 columns only in genuinely
          wide containers (above the profile panel's max width, so the rail
          stays a single readable column there). The line-colored grid
          background + 1px column gap draws the vertical rules, so ragged
          (orphan) cells simply read as empty. */}
      <div className="flex flex-col @[720px]/sg:grid @[720px]/sg:grid-cols-2 @[720px]/sg:gap-x-px @[720px]/sg:bg-game-line @[1040px]/sg:grid-cols-3">
        {children}
      </div>
    </div>
  );
}

StatRail.Section = Section;
StatRail.Row = Row;
