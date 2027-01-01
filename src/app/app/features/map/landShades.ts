import { dateFromDayNumber, dayNumber } from "@/lib/gameDate";

export type Rgb = readonly [number, number, number];

/** Three shades, with all the shades between them */
type Ramp = readonly [Rgb, Rgb, Rgb];

/** The shades of land by when it last changed hands, from the oldest to the newest. */
export const GAINED: Ramp = [
  [29, 67, 173],
  [79, 151, 240],
  [185, 220, 255],
];
export const LOST: Ramp = [
  [156, 47, 8],
  [238, 132, 36],
  [255, 217, 138],
];

/** The shade of `GAINED` or `LOST` at a part of its length, from 0 to 1 */
export function shadeAt(shades: Ramp, part: number): Rgb {
  const at = part * 2;
  const i = Math.min(1, Math.floor(at));
  const mix = (c: 0 | 1 | 2) =>
    Math.round(shades[i][c] + (shades[i + 1][c] - shades[i][c]) * (at - i));
  return [mix(0), mix(1), mix(2)];
}

/** A span of days whose land has one shade. */
export type LandPeriod = { from: number; to: number; years: string };

/** Round years, in at most nine periods. A first or last one shorter than 0.3 of a step joins its neighbor. */
export function landPeriods(start: number, end: number): LandPeriod[] {
  const [first, last] = [dateFromDayNumber(start).year, dateFromDayNumber(end).year];
  let years: number[] = [];
  for (const step of [5, 10, 20, 25, 50, 100, 200, 500]) {
    years = [first];
    for (let y = Math.ceil((first + step * 0.3) / step) * step; last - y >= step * 0.3; y += step)
      years.push(y);
    if (years.length <= 9) break;
  }
  const newYear = (year: number) => dayNumber({ year, month: 1, day: 1 });
  return years.map((year, i) => ({
    from: i === 0 ? start : newYear(year),
    to: i === years.length - 1 ? end : newYear(years[i + 1]),
    years: `${year}–${years[i + 1] ?? last}`,
  }));
}
