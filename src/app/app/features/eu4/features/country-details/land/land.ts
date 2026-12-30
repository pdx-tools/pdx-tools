import type { CountryLand, LandProvince, LocalizedTag } from "@/wasm/wasm_eu4";
import { dateFromDayNumber, dayNumber, formatLongDate, parseDate } from "@/features/timeline/date";
import { check } from "@/lib/isPresent";
import type { LaneWar } from "../../campaign/wars";

export const dateText = (day: number) => formatLongDate(dateFromDayNumber(day));

/** Provinces that the country gained from, or lost to, another on one day. */
export type LandChange = {
  day: number;
  gained: boolean;
  /** Null for land that nobody owned. */
  other: LocalizedTag | null;
  war: LaneWar | null;
  provinces: readonly LandProvince[];
  /** Its place in the periods. */
  period: number;
  /** How many provinces the country held before it and after it. */
  before: number;
  after: number;
};

/** What the country gained, or lost, in one war, or in changes outside war that follow each other. */
export type LandRow = {
  id: number;
  gained: boolean;
  war: LaneWar | null;
  changes: LandChange[];
};

/** The day that a row was complete. */
export const rowDay = (row: LandRow) => row.changes.at(-1)!.day;
export const rowProvinces = (row: LandRow) => row.changes.flatMap((x) => x.provinces);

/** Whether a row is another's in a later write of the save, which can have added to it. */
export const sameRow = (a: LandRow, b: LandRow) =>
  a.gained === b.gained &&
  a.changes[0].day === b.changes[0].day &&
  a.changes[0].provinces[0].id === b.changes[0].provinces[0].id;

/** A span of days whose land has one shade. */
export type LandPeriod = { from: number; to: number; years: string };

/** Round years, in at most nine periods. A first or last one shorter than a third joins its neighbor. */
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

/** What last happened to a province. */
type Fate = { gained: boolean; period: number };

export type LandModel = ReturnType<typeof landModel>;

/**
 * A country's land from the start of the campaign to the open save. The land
 * of the start counts as gained in the first period.
 */
export function landModel(land: CountryLand, wars: readonly LaneWar[], end: number) {
  const byId = new Map(land.provinces.map((x) => [x.id, x]));
  const start = dayNumber(check(parseDate(land.start)));
  const periods = landPeriods(start, end);
  let held = land.heldAtStart.length;
  const changes = land.changes.map((change): LandChange => {
    const day = dayNumber(check(parseDate(change.date)));
    const before = held;
    held += change.gained ? change.provinces.length : -change.provinces.length;
    return {
      day,
      gained: change.gained,
      other: change.other ?? null,
      // Wars of one campaign can share a name.
      war:
        wars.find(
          (x) => x.name === change.war && x.from <= day && (x.to === null || day <= x.to),
        ) ?? null,
      provinces: change.provinces.map((x) => check(byId.get(x))),
      period: periods.findLastIndex((x) => x.from <= day),
      before,
      after: held,
    };
  });

  const rows: Omit<LandRow, "id">[] = [];
  for (const change of changes) {
    const { gained, war } = change;
    const last = rows.at(-1);
    const row = war
      ? rows.find((x) => x.war === war && x.gained === gained)
      : last && !last.war && last.gained === gained && follows(last.changes.at(-1)!, change)
        ? last
        : undefined;
    if (row) row.changes.push(change);
    else rows.push({ gained, war, changes: [change] });
  }
  const dated = rows.map((row, id): LandRow => ({ id, ...row }));
  dated.sort((a, b) => rowDay(a) - rowDay(b));

  const periodsOf = (gained: boolean) => {
    const own = new Set(changes.filter((x) => x.gained === gained).map((x) => x.period));
    if (gained && land.heldAtStart.length) own.add(0);
    return [...own].sort((a, b) => a - b);
  };
  return {
    start,
    end,
    periods,
    /** The periods with a change of each kind, over which the kind spreads its shades. */
    gained: periodsOf(true),
    lost: periodsOf(false),
    heldAtStart: land.heldAtStart,
    changes,
    rows: dated,
    most: changes.reduce((most, x) => Math.max(most, x.after), land.heldAtStart.length),
  };
}

/** Whether a change outside war belongs in the row of the one before it. */
function follows(last: LandChange, next: LandChange) {
  if (last.other?.tag === next.other?.tag) return last.period === next.period;
  return last.day === next.day && last.other !== null && next.other !== null;
}

export const heldOn = (model: LandModel, day: number) =>
  model.changes.findLast((x) => x.day <= day)?.after ?? model.heldAtStart.length;

/** Every province that the country ever held up to a day, by ID. */
export function landOn(model: LandModel, day: number): Map<number, Fate> {
  const land = new Map<number, Fate>(
    model.heldAtStart.map((id) => [id, { gained: true, period: 0 }]),
  );
  for (const { gained, period, provinces, ...change } of model.changes) {
    if (change.day > day) break;
    for (const { id } of provinces) land.set(id, { gained, period });
  }
  return land;
}

type Rgb = readonly [number, number, number];
/** From the oldest to the newest. */
const GAINED: readonly Rgb[] = [
  [29, 67, 173],
  [79, 151, 240],
  [185, 220, 255],
];
const LOST: readonly Rgb[] = [
  [156, 47, 8],
  [238, 132, 36],
  [255, 217, 138],
];
/** What the map adds to each channel of a color that it draws. */
const MAP_LIGHT = 26;
/** Land that the country never had. */
const OTHER_LAND: Rgb = [82, 90, 104];

/** The color of land by what last happened to it: deeper is longer ago. */
export function shadeOf(model: LandModel, { gained, period }: Fate): Rgb {
  const own = gained ? model.gained : model.lost;
  const ramp = gained ? GAINED : LOST;
  const at = own.length > 1 ? (own.indexOf(period) / (own.length - 1)) * 2 : 0;
  const i = Math.min(1, Math.floor(at));
  const mix = (c: 0 | 1 | 2) => Math.round(ramp[i][c] + (ramp[i + 1][c] - ramp[i][c]) * (at - i));
  return [mix(0), mix(1), mix(2)];
}

export const cssShade = (model: LandModel, fate: Fate) => `rgb(${shadeOf(model, fate).join(" ")})`;

/**
 * The map's colors with the country's land in its shades. The rest of the land
 * goes grey, and what a map mode leaves to the terrain, such as wasteland, stays.
 */
export function paintLand(
  model: LandModel,
  colorIndex: Uint16Array,
  day: number,
  colors: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const painted = new Uint8Array(colors);
  const set = (color: Rgb, i: number) =>
    painted.set([...color.map((x) => Math.max(0, x - MAP_LIGHT)), 255], i);
  for (let i = 0; i < painted.length; i += 4) {
    if (painted[i + 3] !== 0) set(OTHER_LAND, i);
  }
  for (const [id, fate] of landOn(model, day)) {
    set(shadeOf(model, fate), colorIndex[id] * 4);
  }
  return painted;
}
