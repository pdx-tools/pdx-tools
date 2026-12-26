import type { MapMode } from "@/wasm/wasm_eu5";
import {
  goodText,
  LocationName,
  marketText,
  median,
  ofSubjects,
  Quiet,
  Scatter,
  Swatch,
  useOpen,
} from "../../panel";
import type { Axis, Column, Curves } from "../../panel";
import { LOCATION_RANKS, marketsByCenter } from "../../tables";
import type { Tables } from "../../tables";
import { isLandKey, landColumn, lost } from "../land/measures";
import type { Figure, LandKey } from "../land/measures";
import type { Land, Place, Province } from "./figures";

/** The figures that a country's own land has besides */
const OWN = {
  levels: { head: "Building levels", form: "count", value: (land) => land.levels, sum: "add" },
  growth: {
    head: "Natural growth/yr",
    form: "rate",
    signed: true,
    value: (land) => (land.people > 0 ? land.natural / land.people : null),
    sum: { of: (land) => land.natural, per: (land) => land.people },
  },
  rgo: { head: "RGO level", form: "count", value: (land) => land.rgo, sum: "add" },
} satisfies Record<string, Omit<Column<Land>, "key" | "w">>;

type FigureKey = LandKey | keyof typeof OWN;
type Key = FigureKey | "material" | "religion" | "market" | "access";
type Width = 1 | 2 | 3 | 4;

interface Layout {
  /** The map's own figure, by which its tables go at first */
  lead: FigureKey | "access";
  /** The chart beside the locations: control against size, or the RGOs */
  chart?: "control" | "rgo";
  /** The columns after the name, and the width from which each shows */
  columns: readonly [Key, Width][];
}

/** The figures of the chart beside them */
const CONTROL_LOST: Layout = {
  lead: "lost",
  chart: "control",
  columns: [
    ["material", 4],
    ["lost", 1],
    ["control", 1],
    ["development", 2],
    ["effective", 3],
    ["people", 3],
    ["taxBase", 3],
  ],
};

/** The tables of a country's land follow the map. */
export const LAYOUTS: Record<MapMode, Layout> = {
  political: CONTROL_LOST,
  development: {
    lead: "development",
    chart: "control",
    columns: [
      ["material", 4],
      ["development", 1],
      ["effective", 1],
      ["control", 2],
      ["people", 3],
      ["taxBase", 3],
      ["gap", 3],
    ],
  },
  stateEfficacy: {
    lead: "effective",
    chart: "control",
    columns: [
      ["material", 4],
      ["effective", 1],
      ["development", 1],
      ["control", 2],
      ["lost", 3],
      ["people", 3],
      ["taxBase", 3],
    ],
  },
  control: CONTROL_LOST,
  wealth: {
    lead: "wealth",
    chart: "control",
    columns: [
      ["material", 4],
      ["wealth", 1],
      ["taxBase", 1],
      ["control", 2],
      ["gap", 3],
      ["development", 3],
      ["people", 3],
    ],
  },
  unrealizedTaxBase: {
    lead: "gap",
    chart: "control",
    columns: [
      ["material", 4],
      ["gap", 1],
      ["taxBase", 1],
      ["control", 2],
      ["wealth", 3],
      ["development", 3],
      ["people", 3],
    ],
  },
  population: {
    lead: "people",
    columns: [
      ["material", 4],
      ["people", 1],
      ["development", 1],
      ["control", 2],
      ["taxBase", 3],
      ["gap", 3],
      ["wealth", 3],
    ],
  },
  populationGrowth: {
    lead: "growth",
    columns: [
      ["material", 4],
      ["growth", 1],
      ["people", 1],
      ["development", 2],
      ["control", 3],
      ["taxBase", 3],
      ["wealth", 3],
    ],
  },
  buildingLevels: {
    lead: "levels",
    columns: [
      ["material", 4],
      ["levels", 1],
      ["people", 1],
      ["taxBase", 2],
      ["development", 3],
      ["control", 3],
      ["gap", 3],
    ],
  },
  rgoLevel: {
    lead: "rgo",
    chart: "rgo",
    columns: [
      ["material", 1],
      ["rgo", 1],
      ["people", 2],
      ["taxBase", 3],
      ["development", 3],
      ["control", 3],
    ],
  },
  religion: {
    lead: "people",
    columns: [
      ["religion", 1],
      ["people", 1],
      ["taxBase", 2],
      ["development", 3],
      ["control", 3],
      ["gap", 3],
    ],
  },
  markets: {
    lead: "access",
    columns: [
      ["market", 1],
      ["access", 1],
      ["people", 2],
      ["taxBase", 3],
      ["development", 3],
      ["control", 3],
    ],
  },
};

const isFigure = (key: Key): key is FigureKey => isLandKey(key) || key in OWN;

/**
 * The figure that a map paints of a country, where the head of its page has not
 * got it. The other maps paint words, or nothing of a country.
 */
export const PAINTED: Partial<Record<MapMode, FigureKey>> = {
  control: "control",
  stateEfficacy: "effective",
  wealth: "wealth",
  unrealizedTaxBase: "gap",
  rgoLevel: "rgo",
  buildingLevels: "levels",
  populationGrowth: "growth",
};

export const figureColumn = (key: FigureKey, w: Width): Figure<Land> =>
  isLandKey(key) ? landColumn(w, key) : { ...OWN[key], key, w };

/** The raw material, religion and market of a location as columns, by what its map paints */
export function placeColumns(
  mode: MapMode,
  { trade, locations }: Pick<Tables, "trade" | "locations">,
  /** The religion with the most people of each location, on the map of religions */
  religionOf: (place: Place) => { name: string; colorHex: string } | undefined,
): Column<Place>[] {
  const { lead, columns } = LAYOUTS[mode];
  const withRank = lead === "people" || lead === "rgo";
  const markets = marketsByCenter({ trade, locations }).map((ref) => ({ ref }));
  const words: Record<Exclude<Key, FigureKey>, (w: Width) => Column<Place>> = {
    material: (w) =>
      goodText(trade, { key: "material", head: "Raw material", w, of: ({ good }) => good }),
    religion: (w) => ({
      key: "religion",
      head: "Religion",
      w,
      form: "text",
      value: (place) => religionOf(place)?.name ?? null,
      cell: (place) => {
        const religion = religionOf(place);
        return (
          religion && (
            <>
              <Swatch color={religion.colorHex} />
              <span className="truncate">{religion.name}</span>
            </>
          )
        );
      },
    }),
    market: (w) =>
      marketText(markets, { key: "market", head: "Market", w, of: ({ market }) => market }),
    access: (w) => ({
      key: "access",
      head: "Market access",
      form: "percent",
      w,
      value: ({ access }) => access,
    }),
  };
  // A text column that always shows takes the room of the bar.
  const noBar = columns[0][1] === 1 && !isFigure(columns[0][0]);
  return [
    {
      key: "name",
      head: "Locations",
      form: "text",
      w: 1,
      value: ({ name }) => name,
      cell: ({ row, name, rank }) => (
        <>
          <LocationName name={name} row={row} />
          {withRank && <Quiet>{LOCATION_RANKS[rank]?.toLowerCase()}</Quiet>}
        </>
      ),
    },
    ...columns.map(([key, w]): Column<Place> => ({
      ...(isFigure(key) ? figureColumn(key, w) : words[key](w)),
      ...(noBar && key === lead && { bar: false }),
    })),
  ];
}

/** The same figures of provinces */
export function provinceColumns(mode: MapMode, count: number | null): Column<Province>[] {
  const locations: Column<Province> = {
    key: "count",
    head: "Locations",
    form: "count",
    w: count === null ? 3 : 1,
    value: (province) => province.count,
    sum: "add",
    bar: false,
  };
  return [
    {
      key: "name",
      head: "Provinces",
      of: ofSubjects("location", count ?? undefined),
      form: "text",
      w: 1,
      value: ({ name }) => name,
    },
    // A narrowed table goes by the count, and any other by the map's figure, with its bar.
    ...(count === null ? [] : [locations]),
    ...LAYOUTS[mode].columns.flatMap(([key, w]): Column<Province> | [] => {
      if (!isFigure(key) || w > 2) return [];
      const column = figureColumn(key, w);
      // The count of what is left takes its room on a phone.
      if (key === "control" && count !== null) return { ...column, w: 2 };
      return key === "rgo" ? { ...column, head: "RGO levels" } : column;
    }),
    ...(count === null ? [locations] : []),
  ];
}

const DEVELOPMENT: Axis<Place> = {
  label: "Development",
  form: "amount",
  value: (place) => place.development,
  log: true,
};
const DEVELOPMENT_FROM_10: Axis<Place> = { ...DEVELOPMENT, min: 10 };
const CONTROL: Axis<Place> = {
  label: "Control",
  form: "percent",
  value: (place) => place.control,
};
const EQUAL_LOSS: Curves<Place> = {
  label: "Uncontrolled dev.",
  form: "amount",
  value: lost,
  y: (value, development) => 1 - value / development,
};

const nameOf = (place: Place) => place.name;

/**
 * Whether a few places under 10 development would take a third of the axis. It
 * then starts at 10, unless one of the places that a pale background sets off is there.
 */
function hasFarPlaces(places: readonly Place[], pale?: (place: Place) => boolean) {
  const tiny = places.filter((place) => place.development < 10);
  return (
    tiny.some((place) => place.development < 5) &&
    tiny.length <= places.length / 20 &&
    !(pale && tiny.some((place) => !pale(place)))
  );
}

/** Where control is lost among a country's locations: size against control */
export function ControlScatter({
  places,
  keys,
  pale,
  label,
  own,
}: {
  places: readonly Place[];
  keys?: readonly { label: string; has: (place: Place) => boolean; mark?: "ring" }[];
  pale?: (place: Place) => boolean;
  /** The locations to name, in this order */
  label: readonly number[];
  own?: number;
}) {
  const open = useOpen();
  return (
    <Scatter
      rows={places}
      subject="location"
      name={nameOf}
      x={hasFarPlaces(places, pale) ? DEVELOPMENT_FROM_10 : DEVELOPMENT}
      y={CONTROL}
      curves={EQUAL_LOSS}
      label={label}
      open={open.location}
      {...(keys && { keys })}
      pale={pale}
      {...(own !== undefined && { own })}
    />
  );
}

/**
 * The rural places with many people and few levels: half the median rural level
 * or under, the most populous first
 */
export function fewLevels(places: readonly Place[]): number[] {
  const rural = places.filter((place) => place.rank === 0);
  if (rural.length === 0) return [];
  const few = median(rural.map((place) => place.rgo)) / 2;
  return rural
    .filter((place) => place.rgo <= few)
    .sort((a, b) => b.people - a.people)
    .map(({ row }) => row);
}
