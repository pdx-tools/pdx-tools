import { useEffect, useState } from "react";
import { create } from "zustand";
import { GAINED, landPeriods, LOST, shadeAt } from "@/features/map/landShades";
import type { Rgb } from "@/features/map/landShades";
import type { OverlayTable } from "@/wasm/wasm_eu5";
import { dayNumber, yearOf } from "@/lib/gameDate";
import { ownerName } from "../../panel";
import {
  useEu5Context,
  useEu5Engine,
  useEu5MapMode,
  useEu5SaveDate,
  useEu5Timelapse,
  useEu5Timeline,
} from "../../store";
import { GAME_START, NONE } from "../../tables";
import type { Tables } from "../../tables";
import type { LandTones } from "../../workers/game/game-module";
import type { LandHistory, PastLand } from "./figures";
import type { World } from "./parts";

/** Of each table under a picture of the map */
const ROWS = 10;

/** Darker than any land that was gained: the country began with this. */
const AT_START: Rgb = [12, 28, 82];
const packed = ([r, g, b]: Rgb) => ((255 << 24) | (r << 16) | (g << 8) | b) >>> 0;
const css = (rgb: Rgb) => `rgb(${rgb.join(" ")})`;

interface Shade {
  /** The first day of it */
  from: number;
  gained: Rgb;
  lost: Rgb;
}

/** One shade of each kind for each step of round years, over the whole campaign */
function shadesOf(start: number, end: number): Shade[] {
  const periods = landPeriods(start, end);
  const part = (i: number) => (periods.length > 1 ? i / (periods.length - 1) : 0);
  return periods.map(({ from }, i) => ({
    from,
    gained: shadeAt(GAINED, part(i)),
    lost: shadeAt(LOST, part(i)),
  }));
}

/** The color of each location from each day on which it came or went */
function tonesOf(
  land: readonly PastLand[],
  shades: readonly Shade[],
  { location: keys }: Tables["locations"],
) {
  const tones = land.flatMap(({ location, changes }) =>
    changes.map(({ day, gained, isFirst }) => {
      const shade = shades.findLast(({ from }) => from <= day) ?? shades[0];
      const color = gained ? (isFirst ? AT_START : shade.gained) : shade.lost;
      return { key: keys[location], day, color };
    }),
  );
  return {
    locations: Uint32Array.from(tones, ({ key }) => key),
    days: Uint32Array.from(tones, ({ day }) => day),
    colors: Uint32Array.from(tones, ({ color }) => packed(color)),
  };
}

/** Under a picture of the map: who the land came from and went to, up to the save's date */
function captionOf(
  land: readonly PastLand[],
  countries: Tables["countries"],
  country: number,
): LandTones["caption"] {
  const moves = land.flatMap(({ changes }) => changes.filter(({ isFirst }) => !isFirst));
  const tableOf = (title: string, isGain: boolean): OverlayTable => {
    const others = Map.groupBy(
      moves.filter(({ gained }) => gained === isGain),
      ({ other }) => other,
    );
    return {
      title,
      headers: ["Country", "Locations"],
      rows: [...others]
        .sort(([, a], [, b]) => b.length - a.length)
        .slice(0, ROWS)
        .map(([other, same]) => [
          { type: "text", value: other === NONE ? "Unowned" : ownerName(countries, other) },
          { type: "integer", value: same.length },
        ]),
    };
  };
  return {
    title: `${countries.refs[country].country.name}: territorial changes`,
    body: {
      leftTable: tableOf("Acquired from", true),
      rightTable: tableOf("Lost to", false),
      maxRows: ROWS,
    },
  };
}

/** The map of when a country's land came and went, as the key and the pointer read it */
export interface LandMap {
  /** Land that the country had when the record starts */
  atStart: { color: string; label: string };
  /** Oldest first, each from the first day of a round year on */
  steps: { year: number; gained: string; lost: string }[];
  hasLost: boolean;
  /** What happened to a location up to the map's day, by its key on the map */
  textOf: (key: number, day: number) => string | null;
  /** Goes back to the political map */
  leave: () => void;
}
export const useLandMap = create<LandMap | null>()(() => null);

/** "Acquired 1354 from Prussia", and who has it for the country */
function pastText(
  { changes, owners }: PastLand,
  countries: Tables["countries"],
  country: number,
  until: number,
): string | null {
  const last = changes.findLast(({ day }) => day <= until);
  if (!last) return null;
  const year = yearOf(last.day);
  const other = last.other === NONE ? null : ownerName(countries, last.other);
  if (!last.gained) return other ? `Lost ${year} to ${other}` : `Lost ${year}`;
  const holder = owners.findLast(({ day }) => day <= until);
  return [
    last.isFirst
      ? // The record of a campaign from before 1.4 starts later than the campaign.
        `Owned ${year === GAME_START ? "since" : "before"} ${year}`
      : other
        ? `Acquired ${year} from ${other}`
        : `Settled ${year}`,
    ...(holder && holder.owner !== country
      ? [`${ownerName(countries, holder.owner)} since ${yearOf(holder.day)}`]
      : []),
  ].join(" \u00b7 ");
}

/**
 * Shades the political map by when the land of a country came and went, from the
 * reader's press until they leave it, the map mode or the country's page. Null for
 * a save that does not date every change.
 */
export function useLandToggle(
  { countries, locations }: World,
  row: number,
  history: LandHistory | null | undefined,
): { isOn: boolean; isLocked: boolean; toggle: () => void } | null {
  const { commands, trigger } = useEu5Engine();
  const store = useEu5Context();
  const isPolitical = useEu5MapMode() === "political";
  const start = dayNumber(useEu5Timeline().start);
  const end = dayNumber(useEu5SaveDate());
  const [isAsked, setAsked] = useState(false);
  const isOn = isAsked && isPolitical;
  // As the map modes, which a film does not let the reader change
  const isLocked = useEu5Timelapse().status !== "idle";
  const land = history?.land;

  // The political map comes back as itself.
  useEffect(() => (isPolitical ? () => setAsked(false) : undefined), [isPolitical]);

  useEffect(() => {
    if (!isOn || !land) return;
    const shades = shadesOf(start, end);
    void commands.toneLand({
      ...tonesOf(land, shades, locations),
      caption: captionOf(land, countries, row),
    });
    const byKey = new Map(land.map((past) => [locations.location[past.location], past]));
    useLandMap.setState(
      {
        atStart: {
          color: css(AT_START),
          // The next label is the first year of the record.
          label: yearOf(start) === GAME_START ? "At start" : "Before",
        },
        steps: shades.map(({ from, gained, lost }) => ({
          year: yearOf(from),
          gained: css(gained),
          lost: css(lost),
        })),
        hasLost: land.some(({ changes }) => changes.some(({ gained }) => !gained)),
        textOf: (key, day) => {
          const past = byKey.get(key);
          return past ? pastText(past, countries, row, day) : null;
        },
        leave: () => setAsked(false),
      },
      true,
    );
    return () => {
      void commands.toneLand(null);
      useLandMap.setState(null, true);
    };
  }, [isOn, land, commands, countries, locations, row, start, end]);

  if (!land?.length || land.some(({ changes }) => changes.some(({ day }) => day === NONE)))
    return null;
  return {
    isOn,
    isLocked,
    toggle: () => {
      setAsked(!isOn);
      // A phone's full sheet hides the map.
      if (!isOn) store.getState().showPick();
      if (!isPolitical) void trigger.selectMapMode("political");
    },
  };
}
