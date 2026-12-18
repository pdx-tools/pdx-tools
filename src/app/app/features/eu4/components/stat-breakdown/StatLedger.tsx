import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { MONTH_ABBR } from "@/features/timeline/date";
import type { StatBreakdown, StatGroup, StatLine } from "@/wasm/wasm_eu4";
import { AdjustmentLabel } from "./AdjustmentRow";
import { WideRow } from "./WideRow";

const tone = {
  neutral: "text-gray-900 dark:text-slate-100",
  name: "text-gray-700 dark:text-slate-300",
  muted: "text-gray-500 dark:text-slate-400",
  good: "text-emerald-700 dark:text-emerald-400",
  bad: "text-rose-700 dark:text-rose-400",
};

const withMinus = (text: string) => text.replace("-", "−");

const percentFormat = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});
const formatPercent = (x: number) => withMinus(percentFormat.format(x));

const amountFormat = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});
const formatAmount = (x: number) => withMinus(amountFormat.format(x));

const formatFactor = (x: number) => `×${(1 + x).toFixed(2)}`;

function formatTotal(x: number, digits: number, percent = false) {
  const text = x.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return withMinus(percent ? `${text}%` : text);
}

/** When a line ends, or what it is from */
function formatNote({ until, kind, subject_type }: StatLine) {
  if (until) {
    const [year, month] = until.split("-");
    return `until ${MONTH_ABBR[Number(month)]} ${year}`;
  }
  return kind?.replaceAll("-", " ") ?? subject_type;
}

export type StatTotal = {
  total: number;
  /** The least and greatest value, when it is uncertain */
  range?: readonly [number, number];
  digits?: number;
  /** A percentage, like discipline */
  percent?: boolean;
};

export function StatTotalText({ total, range, digits = 0, percent }: StatTotal) {
  if (!range) {
    return formatTotal(total, digits, percent);
  }

  const [lo, hi] = range.map((x) => formatTotal(x, digits, percent));
  return (
    <>
      <span aria-hidden="true">
        {lo}–{hi}
      </span>
      <span className="sr-only">
        {lo} to {hi}
      </span>
    </>
  );
}

/** What a sum would be, and what limits it to */
function Capped({ uncapped, children }: { uncapped: string; children: ReactNode }) {
  return (
    <>
      <span className={tone.muted}>
        {uncapped} <span aria-hidden="true">→</span>
        <span className="sr-only">limited to</span>{" "}
      </span>
      {children}
    </>
  );
}

function Row({
  name,
  note,
  value,
  className,
  valueClassName = className,
  ruled,
}: {
  name: ReactNode;
  note?: string;
  value: ReactNode;
  className?: string;
  valueClassName?: string;
  /** Draw a dashed rule above */
  ruled?: boolean;
}) {
  const padding = ruled ? "pt-1.5 pb-0.5" : "py-0.5";
  return (
    <tr className={cx(ruled && "border-t border-dashed border-gray-300 dark:border-slate-600")}>
      <th
        scope="row"
        className={cx("pr-4 text-left align-top font-normal wrap-anywhere", padding, className)}
      >
        {name}
        {note ? (
          <>
            {/* Not a margin, which would indent a note that wraps */}
            {"\u2002"}
            <span className={cx("inline-block text-xs not-italic", tone.muted)}>{note}</span>
          </>
        ) : null}
      </th>
      <td
        className={cx(
          "text-right align-top whitespace-nowrap tabular-nums",
          padding,
          valueClassName,
        )}
      >
        {value}
      </td>
    </tr>
  );
}

/**
 * Everything that adds up to a stat.
 *
 * `adjustment` is the table row that edits the user's adjustment. It stands in
 * for the line of that adjustment, at the end of the last group. `replacement`
 * is the row of what the user has the stat be instead.
 */
export function StatLedger({
  breakdown,
  adjustment,
  replacement,
}: {
  breakdown: StatBreakdown;
  adjustment?: ReactNode;
  replacement?: ReactNode;
}) {
  const adjustable = adjustment ? breakdown.groups.at(-1) : undefined;
  const groups = breakdown.groups.filter((x) => x.lines.length > 0 || x === adjustable);

  return (
    <table className="w-full border-collapse">
      {breakdown.base ? (
        <tbody>
          <Row
            name={breakdown.base.label}
            value={formatTotal(breakdown.base.value, breakdown.digits, breakdown.percent)}
            className={tone.name}
            valueClassName={tone.neutral}
          />
        </tbody>
      ) : null}
      {groups.map((group) => (
        <Group
          key={group.label}
          group={group}
          titled={groups.length > 1 || group.label !== breakdown.stat}
          compounds={group.op === "mul" && groups.length > 1}
          percent={breakdown.percent}
          toneOf={(x) =>
            x === 0 ? "neutral" : x < 0 === (breakdown.better === "lower") ? "good" : "bad"
          }
          adjustment={group === adjustable ? adjustment : undefined}
        />
      ))}
      {breakdown.cap ? (
        <tbody>
          <WideRow
            name="Limit"
            value={
              <Capped
                uncapped={formatTotal(breakdown.cap.uncapped, breakdown.digits, breakdown.percent)}
              >
                {formatTotal(breakdown.cap.limit, breakdown.digits, breakdown.percent)}
              </Capped>
            }
            className={tone.muted}
          />
        </tbody>
      ) : null}
      {replacement ? (
        <tbody className="[&>tr]:border-t [&>tr]:border-solid [&>tr]:border-gray-200 dark:[&>tr]:border-slate-700 [&>tr>*]:pt-1.5">
          {replacement}
        </tbody>
      ) : null}
    </table>
  );
}

function Group({
  group,
  titled,
  compounds,
  percent,
  toneOf,
  adjustment,
}: {
  group: StatGroup;
  titled: boolean;
  /** Whether the sum multiplies those of other groups */
  compounds: boolean;
  /** Whether the stat is a percentage, which its lines add to */
  percent?: boolean;
  toneOf: (x: number) => "neutral" | "good" | "bad";
  adjustment?: ReactNode;
}) {
  const formatLine = group.op === "mul" || percent ? formatPercent : formatAmount;
  // Percentages of two groups would look like they add up. A cap is a
  // percentage like the lines that exceed it.
  const formatSum = compounds && !group.cap ? formatFactor : formatLine;
  const lineClass = (line: StatLine) => (toneOf(line.value) === "bad" ? tone.bad : tone.name);

  const certain = group.lines.filter((x) => !x.uncertain && !x.user);
  const user = group.lines.filter((x) => x.user && !(adjustment && x.user === "province"));
  const uncertain = group.lines.filter((x) => x.uncertain);
  const bounds = group.bounds && [group.bounds.lo.sum, group.bounds.hi.sum].map(formatSum);

  return (
    <tbody className={cx(titled && "[&>tr:not(:first-child)>:first-child]:pl-3")}>
      {titled ? (
        <WideRow
          scope="rowgroup"
          name={group.label}
          value={
            <span className={tone[toneOf(group.sum)]}>
              {group.cap ? (
                <Capped uncapped={formatSum(group.cap.uncapped)}>{formatSum(group.sum)}</Capped>
              ) : (
                formatSum(group.sum)
              )}
            </span>
          }
          className={tone.neutral}
        />
      ) : null}
      {certain.map((line, i) => (
        <Row
          key={i}
          name={line.name}
          note={formatNote(line)}
          value={formatLine(line.value)}
          className={tone.name}
          valueClassName={lineClass(line)}
        />
      ))}
      {user.map((line) => (
        <Row
          key={line.user}
          name={<AdjustmentLabel>{line.name}</AdjustmentLabel>}
          value={formatLine(line.value)}
          valueClassName={lineClass(line)}
        />
      ))}
      {adjustment}
      {uncertain.map((line, i) => (
        <Row
          key={i}
          name={
            <>
              <span className="sr-only">May apply: </span>
              {line.name}
            </>
          }
          note={formatNote(line)}
          value={formatLine(line.value)}
          className={cx("italic", tone.muted)}
          ruled={i === 0}
        />
      ))}
      {bounds && bounds[0] !== bounds[1] ? (
        <WideRow
          name="Range"
          value={`${bounds[0]} to ${bounds[1]}`}
          className={cx("italic", tone.muted)}
        />
      ) : null}
    </tbody>
  );
}
