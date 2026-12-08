import type { CountryWar } from "@/wasm/wasm_eu4";
import { dayNumber, parseDate } from "@/features/timeline/date";

/** A war of the followed country on the time axis, from its join to its exit. */
export type LaneWar = {
  name: string;
  from: number;
  /** Null while it is still at war in the open save. */
  to: number | null;
  defender: boolean;
  menLost: number;
};

export function laneWars(wars: readonly CountryWar[]): LaneWar[] {
  const day = (text: string) => {
    const date = parseDate(text);
    return date ? dayNumber(date) : null;
  };
  return wars.flatMap((war) => {
    const from = day(war.joined);
    if (from === null) return [];
    const to = war.exited ? day(war.exited) : null;
    return [{ name: war.name, from, to, defender: war.defender, menLost: war.menLost }];
  });
}

/** The wars that a day falls in; a running war lasts to `end`, the open save's day. */
export const warsAt = (wars: readonly LaneWar[], day: number, end: number) =>
  wars.filter((war) => war.from <= day && day <= (war.to ?? end));

/**
 * A bar of the lane: a stretch of a war, in its row where other wars run at
 * the same time, else alone.
 */
export type LaneBar = { war: number; from: number; to: number; row: number; alone: boolean };

/**
 * The lane's bars, split wherever the number of wars running changes, so a
 * war takes a row of its own only while another runs beside it. A war keeps
 * one row throughout, the first that is free where it starts, and `rows` is
 * as many as ever run at once.
 */
export function laneBars(wars: readonly LaneWar[], end: number): { bars: LaneBar[]; rows: number } {
  const span = wars.map((war) => [war.from, Math.min(war.to ?? end, end)] as const);
  const order = wars.map((_, i) => i).sort((a, b) => span[a][0] - span[b][0]);
  const rows: number[] = [];
  // Where each row is taken up to.
  const taken: number[] = [];
  for (const i of order) {
    const free = taken.findIndex((to) => span[i][0] >= to);
    const row = free >= 0 ? free : taken.length;
    rows[i] = row;
    taken[row] = span[i][1];
  }
  const cuts = [...new Set(span.flat())].sort((a, b) => a - b);
  const bars: LaneBar[] = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const [from, to] = [cuts[k], cuts[k + 1]];
    const on = span.flatMap(([a, b], i) => (a <= from && b >= to ? [i] : []));
    for (const war of on) bars.push({ war, from, to, row: rows[war], alone: on.length === 1 });
  }
  return { bars, rows: Math.max(1, taken.length) };
}

/**
 * The saves that open a war's window: the last at or before the join, else
 * the first, and the first at or after the exit, else the open save while
 * the war runs. The window always holds the save that records what came at
 * the peace.
 */
export function warWindow(
  days: readonly number[],
  war: Pick<LaneWar, "from" | "to">,
  open: number,
): { from: number; to: number } {
  const from = Math.max(
    0,
    days.findLastIndex((day) => day <= war.from),
  );
  const last = open >= 0 ? open : days.length - 1;
  const after = war.to === null ? -1 : days.findIndex((day) => day >= war.to!);
  return { from, to: after >= 0 ? after : last };
}
