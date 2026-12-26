import type { Column, Form } from "../../panel";

/** What land has, of a location or of several. Money is ducats a month. */
export interface Land {
  people: number;
  development: number;
  /** Development times control */
  effective: number;
  /** 0 to 1; null for land without development, which nothing weighs */
  control: number | null;
  /** The tax base at full control */
  wealth: number;
  taxBase: number;
}

export const developmentOf = (land: Land) => land.development;
export const lost = (land: Land) => land.development - land.effective;
// Rounding can put the tax base a trace over the wealth.
export const gap = (land: Land) => Math.max(0, land.wealth - land.taxBase);

/** The figures of land in every table of locations, provinces or countries */
const MEASURES = {
  people: { head: "Population", form: "people", value: (land) => land.people, sum: "add" },
  development: {
    head: "Development",
    form: "amount",
    value: developmentOf,
    sum: "add",
  },
  effective: {
    head: "Eff. dev.",
    form: "amount",
    value: (land) => land.effective,
    sum: "add",
    cut: { whole: developmentOf },
  },
  lost: {
    head: "Uncontrolled dev.",
    form: "amount",
    value: lost,
    sum: "add",
    cut: { whole: developmentOf, lost: true },
  },
  control: {
    head: "Control",
    form: "percent",
    value: (land) => land.control,
    sum: { of: (land) => land.effective, per: developmentOf },
  },
  wealth: { head: "Wealth", form: "ducats", value: (land) => land.wealth, sum: "add" },
  taxBase: {
    head: "Tax base",
    form: "ducats",
    value: (land) => land.taxBase,
    sum: "add",
    cut: { whole: (land) => land.wealth },
  },
  gap: {
    head: "Gap",
    form: "ducats",
    value: gap,
    sum: "add",
    cut: { whole: (land) => land.wealth, lost: true },
  },
} satisfies Record<string, Omit<Column<Land>, "key" | "w">>;

export type LandKey = keyof typeof MEASURES;
export const isLandKey = (key: string): key is LandKey => key in MEASURES;

/** A column of numbers */
export interface Figure<R> extends Column<R> {
  form: Form;
  value: (row: R) => number | null;
}

/** A figure of land as a column that shows from the width `w` */
export const landColumn = (w: Column<Land>["w"], key: LandKey): Figure<Land> => ({
  ...MEASURES[key],
  key,
  w,
});
