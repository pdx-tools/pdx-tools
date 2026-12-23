import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { change, figure } from "./forms";
import type { Form } from "./forms";
import { Help } from "./Help";
import { Value } from "./Panel";
import type { Rank } from "./Panel";

const num = "text-right font-game-num tabular-nums";
/** A row with a link has the height of a press. */
const fact = "h-7 has-[button]:h-8 pointer-coarse:h-8 pointer-coarse:has-[button]:h-11";

export type Fact = {
  label: string;
  help?: ReactNode;
  /** Quiet, after the value */
  after?: ReactNode;
} & (
  | {
      /** Null for one that the save does not record */
      value: number | null;
      form: Form;
    }
  | { value: Exclude<ReactNode, number>; form?: undefined }
);

/** Names and values that have no rank and add up to nothing */
export function Facts({ title, rows }: { title: string; rows: Fact[] }) {
  return (
    <table aria-label={title} className="w-full">
      <tbody className="border-b border-rule">
        {rows.map(({ label, value, form, help, after }) => (
          <tr key={label} className={cx(fact, "border-b border-hair last:border-0")}>
            <th scope="row" className="text-left font-normal text-ink-2">
              {label}
              {help && <Help of={label}>{help}</Help>}
            </th>
            <td className={cx(num, "pl-3.5")}>
              <span className="inline-flex items-center gap-[7px] align-middle">
                {form ? <Value value={value} form={form} /> : value}
                {after && <span className="text-ink-2">{after}</span>}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface StandingRow {
  label: string;
  /** Quiet, after the label: "ducats a month" */
  unit?: string;
  value: number | null;
  form: Form;
  rank?: Rank;
  /** The first of the kind and its value; absent where that is this subject, or says nothing */
  first?: { name: ReactNode; value: number };
}

/** How a subject stands among the `of` of its kind */
export function Standing({
  title = "Standing",
  name,
  of,
  rows,
}: {
  title?: string;
  name: string;
  of: number;
  rows: StandingRow[];
}) {
  const firsts = rows.some((row) => row.first);
  const head = "h-8 border-b border-rule whitespace-nowrap";
  const figureHead = cx(head, "text-[12px] font-normal text-ink-2");
  const step = "@max-[420px]/panel:hidden";
  return (
    // A table cannot be the container that a half of the panel is.
    <div>
      <table aria-label={title} className="w-full">
        <thead>
          <tr>
            <th scope="col" className={cx(head, "text-left text-[14px] font-semibold text-ink")}>
              {title}
            </th>
            <th scope="col" className={cx(figureHead, "text-right")}>
              <span className={name.length > 16 ? "hidden" : step}>{name}</span>
              <span className={name.length > 16 ? "" : "@min-[420px]/panel:hidden"}>Value</span>
            </th>
            <th scope="col" className={cx(figureHead, "pl-3.5 text-right")}>
              Rank of {figure(of, "rank")}
            </th>
            {firsts && (
              <th scope="col" colSpan={2} className={cx(figureHead, step, "pl-3.5 text-left")}>
                First
              </th>
            )}
          </tr>
        </thead>
        <tbody className="border-b border-rule">
          {rows.map(({ label, unit, value, form, rank, first }) => (
            <tr key={label} className={cx(fact, "border-b border-hair last:border-0")}>
              <th scope="row" className="text-left font-normal">
                {label}
                {unit && <span className="ml-2 text-ink-2">{unit}</span>}
              </th>
              <td className={num}>
                <Value value={value} form={form} />
              </td>
              <td className={num}>{rank && figure(rank.rank, "rank")}</td>
              {firsts && (
                <>
                  <td className={cx(step, "pl-3.5")}>
                    <span className="flex max-w-40 items-center gap-[7px]">{first?.name}</span>
                  </td>
                  <td className={cx(num, step, "pl-3.5")}>
                    {first && <Value value={first.value} form={form} />}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface LedgerEntry {
  label: ReactNode;
  /** Null for one that the save does not record */
  value: number | null;
  own?: boolean;
  /** It stands there also with 0. */
  always?: boolean;
}

export interface LedgerSide {
  title: string;
  rows: LedgerEntry[];
  /** More than the rows add up to, when the save does not name the rest; that is Other. */
  total?: number;
  /** Figures under the total that are no part of it */
  after?: { label: string; value: number }[];
}

/** One height for all rows of a ledger, so that the totals of both sides stand on one line */
const entry =
  "h-[26px] group-has-[tbody_button]/ledger:h-8 pointer-coarse:group-has-[tbody_button]/ledger:h-11";

/** Less than this is what rounding leaves, and no kind of its own, */
const DUST = 0.05;
/** and so is less than this part of the total. */
const DUST_SHARE = 0.005;

/** The rows of a side, the largest first, and the `rest` that they leave of its total: Other, or 0 for dust */
export function ledgerRows({ rows, total }: LedgerSide): {
  whole: number;
  rest: number;
  rows: LedgerEntry[];
} {
  const named = rows.reduce((sum, row) => sum + (row.value ?? 0), 0);
  const whole = total ?? named;
  const sorted = rows
    .filter((row) => row.value !== 0 || row.always)
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const left = whole - named;
  const rest = Math.abs(left) > Math.max(DUST, whole * DUST_SHARE) ? left : 0;
  return { whole, rest, rows: rest === 0 ? sorted : [...sorted, { label: "Other", value: rest }] };
}

/** What makes up a total, on one side and the other */
export function Ledger({
  sides,
  form,
  stacks = false,
}: {
  sides: LedgerSide[];
  form: Form;
  /** Under 420 px the sides stand under each other, for rows with two names. */
  stacks?: boolean;
}) {
  const all = sides.map((side) => ({ title: side.title, after: side.after, ...ledgerRows(side) }));
  const tallest = Math.max(...all.map((side) => side.rows.length));
  return (
    <div
      className={cx(
        "group/ledger grid items-start gap-x-7 @max-[420px]/panel:gap-x-5",
        // The facts that can follow have a rule of their own.
        "last:border-b last:border-rule",
        sides.length > 1 && "grid-cols-2",
        stacks && "@max-[420px]/panel:grid-cols-1 @max-[420px]/panel:gap-y-3.5",
      )}
    >
      {all.map(({ title, whole, rows, after }) => (
        <table key={title} aria-label={title} className="w-full table-fixed">
          <colgroup>
            <col />
            <col className="w-12" />
          </colgroup>
          <thead>
            <tr className="h-6 border-b border-rule text-[12px]">
              <th
                scope="col"
                colSpan={2}
                className="text-left font-normal @max-[420px]/panel:font-game-num"
              >
                {title}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, value, own }, i) => (
              <tr key={i} className={cx(entry, own && "font-semibold")}>
                <th scope="row" className={cx("truncate text-left", !own && "font-normal")}>
                  <span className="flex min-w-0 items-center gap-[7px] @max-[420px]/panel:font-game-num">
                    {typeof label === "string" ? <span className="truncate">{label}</span> : label}
                  </span>
                </th>
                <td className={num}>
                  <Value value={value} form={form} />
                </td>
              </tr>
            ))}
            {rows.length > 0 &&
              Array.from({ length: tallest - rows.length }, (_, i) => (
                <tr
                  key={`empty ${i}`}
                  aria-hidden
                  className={cx(entry, stacks && "@max-[420px]/panel:hidden")}
                />
              ))}
          </tbody>
          <tfoot>
            <tr className="h-[26px] border-t border-ink font-semibold">
              <th scope="row" className="text-left">
                Total
              </th>
              <td className={num}>
                <Value value={whole} form={form} />
              </td>
            </tr>
            {after?.map(({ label, value }) => (
              <tr key={label} className="h-6 text-ink-2">
                <th scope="row" className="truncate text-left font-normal">
                  {label}
                </th>
                <td className={num}>
                  <Value value={value} form={form} />
                </td>
              </tr>
            ))}
          </tfoot>
        </table>
      ))}
    </div>
  );
}

/**
 * A signed figure. `judged` is for one whose loss is bad for its owner, such as
 * a balance or land: a loss has its color. A change of people is neutral.
 */
export function Change({ value, form, judged }: { value: number; form: Form; judged?: boolean }) {
  return <span className={cx(judged && value < 0 && "text-loss")}>{change(value, form)}</span>;
}
