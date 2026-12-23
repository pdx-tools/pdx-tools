import { scopeLine } from "../../panel";
import type { Country, View } from "./figures";

export const countryName = (country: Country) => country.ref.country.name;

export const viewLine = (view: View) =>
  scopeLine(view.scope, { countries: view.rows.length, locations: view.locations });
