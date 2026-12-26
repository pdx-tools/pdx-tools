import { compareNames } from "@/lib/compareNames";
import type { Form } from "./forms";
import type { ReactNode } from "react";

export interface Column<R> {
  key: string;
  head: string;
  /** Quiet, after the head: the first column's says what the whole table is in. */
  unit?: string;
  /** On the first column: what these rows are only a part of, such as "of 9 countries" */
  of?: string;
  /** On the first column: its cells begin with a rank, and the table writes no second one. */
  ranked?: true;
  /** The "?" of the table, on its first column */
  help?: string;
  form: Form | "text";
  /** The panel width from which it shows: always, 420, 680, 860. 5 steps aside from 420 to 470. */
  w: 1 | 2 | 3 | 4 | 5;
  /** Null when the save does not record it */
  value: (row: R) => number | string | null;
  /** In place of the value's text */
  cell?: (row: R) => ReactNode;
  /**
   * What Total and Other show: the sum of the values or of another figure, or a rate from two
   * sums. With a null in it a sum is not known, so a figure that does not apply to a row is 0 here.
   */
  sum?: "add" | { of: (row: R) => number | null; per?: (row: R) => number | null };
  /** The bar shows this figure as the part of a whole that is held, or lost. */
  cut?: { whole: (row: R) => number; lost?: boolean };
  /** The first figure has a bar while the table goes by it. True keeps it under every order, and false has none. */
  bar?: boolean;
  /** A change: a sign, no bar, and sorted by its size at first */
  signed?: true;
  /** Rows whose rate says little come last in either order, under a line: "Under 1M people" */
  floor?: { under: (row: R) => boolean; from: string };
}

/** `size` takes a change without its sign, the largest first. */
export type Order = "ascending" | "descending" | "size";

export interface Sort {
  key: string;
  /** Without it, the first of the column's orders */
  by?: Order;
}

/** The orders of a column, in the turn in which presses on its head go through them */
const ordersOf = <R>({ form, signed }: Column<R>): Order[] =>
  form === "text"
    ? ["ascending", "descending"]
    : signed
      ? ["size", "descending", "ascending"]
      : ["descending", "ascending"];

export const orderOf = <R>(column: Column<R>, sort: Sort): Order => sort.by ?? ordersOf(column)[0];

/** The order after this one, and the first one for a column that the rows do not go by */
export function nextOrder<R>(column: Column<R>, sort: Sort | undefined): Order | undefined {
  const orders = ordersOf(column);
  return sort && orders[orders.indexOf(orderOf(column, sort)) + 1];
}

/**
 * The rows in the order of a column. Rows without a value come after the others,
 * and those under its floor last, so that the line over these is true of all.
 */
export function orderRows<R>(
  rows: readonly R[],
  columns: readonly Column<R>[],
  sort: Sort,
  group?: (row: R) => string,
): R[] {
  const column = columns.find((c) => c.key === sort.key);
  if (!column) return [...rows];
  const { value, floor } = column;
  const order = orderOf(column, sort);
  const direction = order === "ascending" ? 1 : -1;
  const groups = group && [...new Set(rows.map(group))];
  return rows
    .map((row) => ({
      row,
      value: value(row),
      last: floor?.under(row) ? 1 : 0,
      group: groups ? groups.indexOf(group(row)) : 0,
    }))
    .sort((a, b) => {
      if (a.group !== b.group) return a.group - b.group;
      if (a.last !== b.last) return a.last - b.last;
      if (a.value === null || b.value === null)
        return Number(a.value === null) - Number(b.value === null);
      if (typeof a.value === "string" || typeof b.value === "string")
        return compareNames(String(a.value), String(b.value)) * direction;
      return order === "size"
        ? Math.abs(b.value) - Math.abs(a.value)
        : (a.value - b.value) * direction;
    })
    .map((x) => x.row);
}

/** A column's figure for several rows; null if it does not add up, or a row's part is not recorded. */
export function sumRows<R>(rows: readonly R[], column: Column<R>): number | null {
  const { sum, value } = column;
  if (sum === undefined) return null;
  const add = (figure: (row: R) => number | string | null) => {
    let total = 0;
    for (const row of rows) {
      const part = figure(row);
      if (part === null) return null;
      total += Number(part);
    }
    return total;
  };
  const of = add(sum === "add" ? value : sum.of);
  if (sum === "add" || !sum.per) return of;
  const per = add(sum.per);
  return of === null || !per ? null : of / per;
}

/**
 * Each row's place by a column's figure, 1 for the largest. Equal ones share
 * it, and rows without a figure or under the floor have none. Most tables show
 * no place, so the rows are ranked when the first one is asked for.
 */
export function placesOf<R>(
  ordered: readonly R[],
  column: Column<R>,
): (row: R) => number | undefined {
  let places: Map<R, number> | undefined;
  return (row) => (places ??= rank(ordered, column)).get(row);
}

function rank<R>(ordered: readonly R[], column: Column<R>): Map<R, number> {
  const places = new Map<R, number>();
  let last: number | null = null;
  let place = 0;
  const figures = ordered
    .filter((row) => typeof column.value(row) === "number" && !column.floor?.under(row))
    .map((row) => ({ row, value: Number(column.value(row)) }))
    .sort((a, b) => b.value - a.value);
  figures.forEach(({ row, value }, i) => {
    if (value !== last) place = i + 1;
    last = value;
    places.set(row, place);
  });
  return places;
}

/** One or two rows are never folded away: the button would take as much room. */
const SPARE = 2;

export interface TableView<R> {
  /** The rows that show, in order; the tail is apart */
  shown: R[];
  /** The members that Other stands for */
  hidden: R[];
  tail: R[];
  /** Whether there are more rows than a closed table shows */
  folds: boolean;
}

/** Which of the ordered rows a table shows. */
export function viewOf<R>(
  ordered: readonly R[],
  {
    first,
    open,
    tail,
    own,
  }: { first: number; open: boolean; tail?: (row: R) => boolean; own?: (row: R) => boolean },
): TableView<R> {
  const members = tail ? ordered.filter((row) => !tail(row)) : [...ordered];
  const folds = members.length > first + SPARE;
  const keep = (row: R, i: number) => i < first || !!own?.(row);
  return {
    shown: folds && !open ? members.filter(keep) : members,
    hidden: folds && !open ? members.filter((row, i) => !keep(row, i)) : [],
    tail: tail ? ordered.filter(tail) : [],
    folds,
  };
}
