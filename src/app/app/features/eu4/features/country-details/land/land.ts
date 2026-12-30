import type { CountryLand, LandHow, LandProvince, LocalizedTag } from "@/wasm/wasm_eu4";
import {
  dateFromDayNumber,
  dayNumber,
  formatIsoDate,
  formatLongDate,
  parseDate,
} from "@/features/timeline/date";
import { check } from "@/lib/isPresent";
import { csvLine } from "../../campaign/model";
import type { LaneWar } from "../../campaign/wars";

export type LandCause = "Start" | LandHow;

export const landCauses: Record<LandCause, { side: "held" | "gone"; label: string }> = {
  Start: { side: "held", label: "Held at start" },
  TakenInWar: { side: "held", label: "Conquered" },
  Integrated: { side: "held", label: "Integrated" },
  Returned: { side: "held", label: "Returned" },
  Settled: { side: "held", label: "Settled" },
  Received: { side: "held", label: "Transferred" },
  Founding: { side: "held", label: "Held at founding" },
  LostInWar: { side: "gone", label: "Lost in war" },
  HandedOver: { side: "gone", label: "Handed over" },
  NewCountry: { side: "gone", label: "New country" },
  GivenAway: { side: "gone", label: "Transferred" },
  Annexed: { side: "gone", label: "Annexed" },
  Abandoned: { side: "gone", label: "Abandoned" },
};

export const dateText = (day: number) => formatLongDate(dateFromDayNumber(day));

/** Provinces that the country gained from, or lost to, another on one day, or held at the start. */
export type LandRow = {
  /** Its place in the history. */
  id: number;
  day: number;
  cause: LandCause;
  other: LocalizedTag | null;
  war: LaneWar | null;
  provinces: readonly LandProvince[];
};

/** The days, from the first and until the last, that a province spent in one layer. */
type Stay = {
  province: LandProvince;
  from: number;
  to: number;
  /** The row that the layer counts the province from. */
  row: LandRow;
};

const isHeld = (stay: Stay) => landCauses[stay.row.cause].side === "held";

export type LandModel = ReturnType<typeof landModel>;

/**
 * Where each province that the country ever held was on each day: with the
 * country, by where it came from, or gone, by who took it, whoever has it
 * now. Land that a subject returns keeps the origin it had.
 */
export function landModel(land: CountryLand, wars: readonly LaneWar[]) {
  const byId = new Map(land.provinces.map((x) => [x.id, x]));
  const dayOf = (date: string) => dayNumber(check(parseDate(date)));
  const start = {
    date: land.start,
    how: "Start" as const,
    other: undefined,
    war: undefined,
    provinces: land.heldAtStart,
  };
  const rows = [start, ...land.changes].map((change, id): LandRow => {
    const day = dayOf(change.date);
    return {
      id,
      day,
      cause: change.how,
      other: change.other ?? null,
      // Wars of one campaign can share a name, and a war can outlast the peace that gave land.
      war:
        wars.find(
          (x) => x.name === change.war && x.from <= day && (x.to === null || day <= x.to),
        ) ?? null,
      provinces: change.provinces.map((x) => check(byId.get(x))),
    };
  });

  const stays: Stay[] = [];
  const latest = new Map<LandProvince, Stay>();
  const origins = new Map<LandProvince, LandRow>();
  for (const row of rows) {
    for (const province of row.provinces) {
      const before = latest.get(province);
      if (before) before.to = row.day;
      const origin = (row.cause === "Returned" && origins.get(province)) || row;
      const stay = { province, from: row.day, to: Infinity, row: origin };
      if (isHeld(stay)) origins.set(province, origin);
      latest.set(province, stay);
      stays.push(stay);
    }
  }

  const days = [...new Set(rows.map((x) => x.day))];
  // Land taken and passed on in a day was in no layer of the day.
  const lasting = stays.filter((x) => x.from < x.to);
  const held = lasting.filter(isHeld);
  const gone = lasting.filter((x) => !isHeld(x));
  return {
    rows: rows.filter((x) => x.provinces.length > 0),
    /** The start and the days on which the land changed, which are the steps of every count. */
    days,
    held: { stays: held, counts: countsOf(held, days) },
    gone: { stays: gone, counts: countsOf(gone, days) },
  };
}

/** How many of the stays go on at each step. */
function countsOf(stays: readonly Stay[], days: readonly number[]): number[] {
  const step = new Map(days.map((day, i) => [day, i]));
  const changes = days.map(() => 0);
  for (const { from, to } of stays) {
    changes[step.get(from)!]++;
    if (to !== Infinity) changes[step.get(to)!]--;
  }
  let count = 0;
  return changes.map((x) => (count += x));
}

/** The last step at or before a day. */
export const stepAt = (days: readonly number[], day: number) =>
  Math.max(
    0,
    days.findLastIndex((x) => x <= day),
  );

/** The land of one color in the chart, and a line of the list beside it. */
export type LandLayer = {
  id: string;
  side: "held" | "gone";
  of:
    | { kind: "cause"; cause: LandCause }
    /** Null for land that nobody owned. */
    | { kind: "country"; country: LocalizedTag | null }
    | { kind: "others" };
  stays: readonly Stay[];
  counts: readonly number[];
};

export type LandLayers = { held: readonly LandLayer[]; gone: readonly LandLayer[] };

/** The land of the start and land handed over are layers of their own, next to the line. */
const isBase = ({ of }: LandLayer) =>
  of.kind === "cause" && (of.cause === "Start" || of.cause === "HandedOver");

/** A layer that never fills this share of the axis is one of the others. */
const LEAST_SHARE = 0.02;

/** The layers from the line outward. */
export function landLayers(model: LandModel): LandLayers {
  const { days, held, gone } = model;
  const axis = Math.max(...held.counts) + Math.max(...gone.counts);
  const layersOf = (side: "held" | "gone", most: number): LandLayer[] => {
    const groups = new Map<string, { of: LandLayer["of"]; stays: Stay[] }>();
    for (const stay of model[side].stays) {
      const { cause, other } = stay.row;
      const byCause = cause === "Start" || cause === "HandedOver";
      const key = byCause ? cause : (other?.tag ?? "unowned");
      const group = groups.get(key) ?? {
        of: byCause ? { kind: "cause", cause } : { kind: "country", country: other },
        stays: [],
      };
      group.stays.push(stay);
      groups.set(key, group);
    }
    const layers = [...groups].map(([key, { of, stays }]) => ({
      id: `${side} ${key}`,
      side,
      of,
      stays,
      counts: countsOf(stays, days),
    }));
    const peak = (layer: LandLayer) => Math.max(...layer.counts);
    const rest = layers.filter((x) => !isBase(x)).sort((a, b) => peak(b) - peak(a));
    const large = rest.filter((x) => peak(x) >= LEAST_SHARE * axis).slice(0, most);
    // One country alone keeps its name.
    const named = rest.length - large.length === 1 ? rest : large;
    const others = rest.slice(named.length).flatMap((x) => x.stays);
    return [
      ...layers.filter(isBase),
      ...named.sort((a, b) => a.stays[0].from - b.stays[0].from),
      ...(others.length
        ? [
            {
              id: `${side} others`,
              side,
              of: { kind: "others" as const },
              stays: others,
              counts: countsOf(others, days),
            },
          ]
        : []),
    ];
  };
  // The list beside the chart has room for about fourteen lines.
  const below = layersOf("gone", 4);
  return { held: layersOf("held", below.length > 3 ? 5 : 8), gone: below };
}

export const layerName = ({ of }: LandLayer) =>
  of.kind === "cause"
    ? landCauses[of.cause].label
    : of.kind === "country"
      ? (of.country?.name ?? "Unowned")
      : "Others";

/** The IDs of the provinces whose stays go on through a day. */
export const landOn = (stays: readonly Stay[], day: number) =>
  stays.flatMap((x) => (x.from <= day && day < x.to ? [x.province.id] : []));

export type LandSort = { key: "day" | "provinces"; descending: boolean };

/**
 * The rows in order, with a layer only those of the land that was ever in
 * it. A loss sorts by its provinces as a negative number.
 */
export function ledgerRows(model: LandModel, layer: LandLayer | null, sort: LandSort): LandRow[] {
  const land = layer && new Set(layer.stays.map((x) => x.province));
  const rows = model.rows.flatMap((row) => {
    const provinces = land ? row.provinces.filter((x) => land.has(x)) : row.provinces;
    return provinces.length ? [{ ...row, provinces }] : [];
  });
  const change = (row: LandRow) =>
    landCauses[row.cause].side === "held" ? row.provinces.length : -row.provinces.length;
  const value = (row: LandRow) => (sort.key === "day" ? row.day : change(row));
  const direction = sort.descending ? -1 : 1;
  return rows.sort(
    (a, b) =>
      (value(a) - value(b)) * direction || b.day - a.day || b.provinces.length - a.provinces.length,
  );
}

/** The ledger as it is sorted, one line for each province of each row. */
export function landCsv(rows: readonly LandRow[]): string {
  const lines = rows.flatMap((row) =>
    row.provinces.map((x) => [
      formatIsoDate(dateFromDayNumber(row.day)),
      landCauses[row.cause].side === "held" ? "gained" : "lost",
      landCauses[row.cause].label,
      row.other?.name ?? "",
      row.war?.name ?? "",
      x.name,
    ]),
  );
  const head = ["date", "change", "how", "country", "war", "province"];
  return [head, ...lines].map(csvLine).join("");
}
