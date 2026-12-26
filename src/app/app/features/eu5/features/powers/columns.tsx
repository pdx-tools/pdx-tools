import { countryColumn } from "../../panel";
import type { Column } from "../../panel";
import type { Tables } from "../../tables";
import type { Power } from "./figures";

/** Countries after their great power rank */
export const nameColumn = (countries: Tables["countries"]): Column<Power> =>
  countryColumn(countries, { head: "Countries" }, { rank: ({ rank }) => rank });

type Step = Column<Power>["w"];

export const pointsColumn = (w: Step): Column<Power> => ({
  key: "points",
  head: "GP points",
  form: "count",
  w,
  bar: false,
  value: (r) => r.points,
});

export const incomeColumn = (w: Step): Column<Power> => ({
  key: "income",
  head: "Income",
  form: "ducats",
  w,
  value: (r) => r.income,
  sum: "add",
});

export const peopleColumn = (w: Step): Column<Power> => ({
  key: "people",
  head: "Population",
  form: "people",
  w,
  value: (r) => r.people,
  sum: "add",
});

export const effectiveColumn = (w: Step): Column<Power> => ({
  key: "effective",
  head: "Eff. dev.",
  form: "amount",
  w,
  value: (r) => r.effective,
  sum: "add",
});
