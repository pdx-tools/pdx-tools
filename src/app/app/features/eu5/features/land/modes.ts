import type { MapMode } from "@/wasm/wasm_eu5";
import type { Column } from "@/components/panel/DataTable";
import type { Total } from "@/components/panel/Panel";
import type { Form } from "@/components/panel/forms";
import type { Axis, Curves } from "@/components/panel/scale";
import { figure } from "@/components/panel/forms";
import { SMALL } from "../../panel";
import { developmentOf, gap, landColumn, lost } from "./measures";
import type { CountryRow, LandFigures, LocationRow } from "./rows";

const share = (part: number, whole: number) => (whole > 0 ? part / whole : null);

const control: Column<CountryRow> = { ...landColumn(1, "control"), floor: SMALL };
const locations: Column<CountryRow> = {
  key: "locations",
  head: "Locations",
  form: "count",
  w: 4,
  value: (c) => c.locations,
  sum: "add",
};
const perLocation: Column<CountryRow> = {
  key: "perLocation",
  head: "Per location",
  form: "amount",
  w: 1,
  value: (c) => c.development / c.locations,
  sum: { of: developmentOf, per: (c) => c.locations },
  floor: SMALL,
};
const perDevelopment: Column<CountryRow> = {
  key: "perDevelopment",
  head: "Per dev.",
  form: "price",
  w: 1,
  value: (c) => share(c.wealth, c.development),
  sum: { of: (c) => c.wealth, per: developmentOf },
  floor: SMALL,
};
const gapShare: Column<CountryRow> = {
  key: "gapShare",
  head: "% of wealth",
  form: "percent",
  w: 1,
  value: (c) => share(gap(c), c.wealth),
  // Its wealth is recorded, and is zero.
  cell: (c) => (c.wealth > 0 ? undefined : ""),
  sum: { of: gap, per: (c) => c.wealth },
  floor: SMALL,
};

/** A size across, a rate up and lines of their product: three figures of the table beside it */
export interface Plane<R> {
  x: Axis<R>;
  /** In the world, smaller countries are left out. */
  from: number;
  y: Axis<R>;
  curves: Curves<R>;
}

/** How a figure lies over the locations */
export interface Spread {
  title: string;
  label: string;
  form: Form;
  log?: true;
  value: (location: LocationRow) => number;
}

/** A map mode that gives each location one figure of its land */
export interface LandMode {
  key: MapMode;
  name: string;
  help?: string;
  /** The key of the first figure, by which both tables start */
  lead: string;
  countries: readonly Column<CountryRow>[];
  locations: readonly Column<LocationRow>[];
  /** Absent where it would have the axes and the countries of another mode's */
  plane?: Plane<CountryRow>;
  spread?: Spread;
  /** `world` is there when a filter makes the panel cover less. */
  totals: (land: LandFigures, world?: LandFigures) => Total[];
}

const developmentAcross = {
  x: { label: "Development", form: "amount", log: true, value: developmentOf },
  from: 500,
} as const satisfies Pick<Plane<CountryRow>, "x" | "from">;

/** An average, and beside a filter's the world's */
function average(
  label: string,
  form: Form,
  of: (land: LandFigures) => number | null,
  land: LandFigures,
  world: LandFigures | undefined,
): Total {
  const all = world && of(world);
  return {
    label: all == null ? label : `${label}, world ${figure(all, form)}`,
    value: of(land),
    form,
  };
}

const averageControl = (land: LandFigures, world?: LandFigures) =>
  average("average control", "percent", (l) => share(l.effective, l.development), land, world);

export const DEVELOPMENT: LandMode = {
  key: "development",
  name: "Development",
  lead: "development",
  countries: [
    landColumn(1, "development"),
    perLocation,
    { ...locations, w: 2 },
    { ...control, w: 3 },
    landColumn(3, "effective"),
    landColumn(4, "lost"),
    landColumn(4, "people"),
  ],
  locations: [
    landColumn(1, "development"),
    landColumn(2, "people"),
    landColumn(3, "control"),
    landColumn(3, "effective"),
    landColumn(3, "lost"),
  ],
  plane: {
    x: { label: "Locations", form: "count", log: true, value: (c) => c.locations },
    from: 10,
    y: {
      label: "Development per location",
      short: "Per location",
      form: "amount",
      value: (c) => c.development / c.locations,
    },
    curves: {
      label: "Development",
      form: "amount",
      value: developmentOf,
      y: (value, x) => value / x,
    },
  },
  spread: {
    title: "Development per location",
    label: "Development",
    form: "amount",
    value: developmentOf,
  },
  totals: (land, world) => [
    { label: "development", value: land.development, form: "amount" },
    average(
      "average per location",
      "amount",
      (l) => share(l.development, l.locations),
      land,
      world,
    ),
  ],
};

export const EFFECTIVE_DEVELOPMENT: LandMode = {
  key: "stateEfficacy",
  name: "Effective development",
  help: "Development \u00d7 control.",
  lead: "effective",
  countries: [
    landColumn(1, "effective"),
    control,
    landColumn(2, "development"),
    landColumn(3, "lost"),
    landColumn(4, "people"),
    locations,
  ],
  locations: [
    landColumn(1, "effective"),
    landColumn(2, "control"),
    landColumn(2, "development"),
    landColumn(3, "people"),
    landColumn(3, "lost"),
  ],
  totals: (land, world) => [
    {
      label: `of ${figure(land.development, "amount")} development`,
      value: land.effective,
      form: "amount",
    },
    averageControl(land, world),
  ],
};

export const CONTROL: LandMode = {
  key: "control",
  name: "Control",
  lead: "lost",
  countries: [
    landColumn(1, "lost"),
    control,
    landColumn(2, "development"),
    landColumn(3, "effective"),
    landColumn(4, "people"),
    locations,
  ],
  locations: [
    landColumn(1, "lost"),
    landColumn(2, "control"),
    landColumn(2, "people"),
    landColumn(3, "development"),
    landColumn(3, "effective"),
  ],
  plane: {
    ...developmentAcross,
    y: {
      label: "Control",
      form: "percent",
      // A country without the size has no rate, and the size's own axis leaves it out.
      // A null here would count it as not recorded.
      value: (c) => c.control ?? 0,
    },
    curves: {
      label: "Uncontrolled dev.",
      form: "amount",
      value: lost,
      y: (value, x) => 1 - value / x,
    },
  },
  totals: (land, world) => [
    averageControl(land, world),
    {
      label: `of ${figure(land.development, "amount")} development uncontrolled`,
      value: land.lost,
      form: "amount",
    },
  ],
};

export const WEALTH: LandMode = {
  key: "wealth",
  name: "Wealth",
  help: "The tax base at full control.",
  lead: "wealth",
  countries: [
    landColumn(1, "wealth"),
    perDevelopment,
    landColumn(2, "development"),
    landColumn(3, "taxBase"),
    landColumn(3, "gap"),
    landColumn(4, "people"),
    locations,
  ],
  locations: [
    landColumn(1, "wealth"),
    landColumn(2, "development"),
    landColumn(2, "control"),
    landColumn(3, "taxBase"),
    landColumn(3, "people"),
  ],
  plane: {
    ...developmentAcross,
    y: {
      label: "Ducats per development",
      short: "Per development",
      form: "price",
      value: (c) => share(c.wealth, c.development) ?? 0,
    },
    curves: {
      label: "Wealth",
      form: "amount",
      value: (c) => c.wealth,
      y: (value, x) => value / x,
    },
  },
  spread: {
    title: "Wealth per location",
    label: "Ducats a month",
    form: "amount",
    log: true,
    value: (l) => l.wealth,
  },
  totals: (land) => [
    { label: "ducats a month", value: land.wealth, form: "amount" },
    {
      label: "in richest 10% of locations",
      value: land.richest,
      form: "percent",
    },
  ],
};

export const TAX_BASE_GAP: LandMode = {
  key: "unrealizedTaxBase",
  name: "Tax base gap",
  help: "Wealth that low control keeps out of the tax base.",
  lead: "gap",
  countries: [
    landColumn(1, "gap"),
    gapShare,
    landColumn(2, "wealth"),
    landColumn(3, "taxBase"),
    landColumn(4, "people"),
    locations,
  ],
  locations: [
    landColumn(1, "gap"),
    landColumn(2, "control"),
    landColumn(3, "wealth"),
    landColumn(3, "taxBase"),
    landColumn(3, "development"),
    landColumn(4, "people"),
  ],
  plane: {
    x: { label: "Wealth", unit: "ducats", form: "amount", log: true, value: (c) => c.wealth },
    from: 200,
    y: {
      label: "Gap, % of wealth",
      short: "Gap",
      form: "percent",
      value: (c) => share(gap(c), c.wealth) ?? 0,
    },
    curves: {
      label: "Gap",
      form: "amount",
      value: gap,
      y: (value, x) => value / x,
    },
  },
  totals: (land) => [
    { label: "ducats a month", value: land.gap, form: "amount" },
    {
      label: `of ${figure(land.wealth, "amount")} wealth`,
      value: share(land.gap, land.wealth),
      form: "percent",
    },
  ],
};
