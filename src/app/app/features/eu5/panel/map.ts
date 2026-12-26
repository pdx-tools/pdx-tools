import { createContext, useContext } from "react";
import type {
  ActiveProfileIdentity,
  CountryRef,
  FilterSubjectData,
  MapSubjectData,
  MarketRef,
  UiCountryId,
} from "@/wasm/wasm_eu5";
import type { SubjectKind } from "./set";

/** A page of the inset's path. `row` is a row in the table of its kind. */
export type Target =
  | { kind: SubjectKind; row: number }
  /** A good in the world, or in one market */
  | { kind: "good"; row: number; market?: number };

/** What the panels ask of the map and of the names, by the rows of the tables. */
export interface PanelMap {
  target: (kind: SubjectKind, row: number) => MapSubjectData;
  /** The LocationIdx that shows a subject when it opens */
  anchor: (kind: SubjectKind, row: number) => number;
  /** The LocationIdx of all land of these rows */
  land: (kind: SubjectKind, rows: ReadonlySet<number>) => Uint32Array<ArrayBuffer>;
  /** Paints only this land, or all of it with null. */
  narrow: (locations: Uint32Array<ArrayBuffer> | null) => void;
  name: (target: Target) => string;
  /** The country in a row, as a part of the filter; undefined for one that is gone */
  countryPart: (row: number) => FilterSubjectData | undefined;
  /** The page of a subject that the map or the search picked; null for land that nobody owns or lives on */
  page: (picked: ActiveProfileIdentity) => Target | null;
}

/** The parts of the tables that name a row and place it on the map */
export interface MapTables {
  countries: { refs: CountryRef[]; id: Uint32Array };
  locations: {
    location: Uint32Array;
    names: string[];
    owner: Uint32Array;
    market: Uint32Array;
  };
  trade: { markets: MarketRef[]; goods: { name: string }[] };
}

export function panelMap(
  { countries, locations, trade }: MapTables,
  narrow: PanelMap["narrow"],
): PanelMap {
  return {
    narrow,
    target(kind, row) {
      switch (kind) {
        case "country":
          return { kind, countryIdx: countries.refs[row].country.key };
        case "location":
          return { kind, locationIdx: locations.location[row] };
        case "market":
          return { kind, marketId: trade.markets[row].market.key };
      }
    },
    anchor(kind, row) {
      switch (kind) {
        case "country":
          return countries.refs[row].anchorLocationIdx;
        case "location":
          return locations.location[row];
        case "market":
          return trade.markets[row].anchorLocationIdx;
      }
    },
    land(kind, rows) {
      if (kind === "location") return Uint32Array.from(rows, (row) => locations.location[row]);
      const by = kind === "country" ? locations.owner : locations.market;
      return locations.location.filter((_, row) => rows.has(by[row])) as Uint32Array<ArrayBuffer>;
    },
    name(target) {
      switch (target.kind) {
        case "country":
          return countries.refs[target.row].country.name;
        case "location":
          return locations.names[target.row];
        case "market":
          return trade.markets[target.row].market.name;
        case "good": {
          const good = trade.goods[target.row].name;
          return target.market === undefined
            ? good
            : `${good}, ${trade.markets[target.market].market.name}`;
        }
      }
    },
    countryPart(row) {
      const id = countries.id.at(row);
      return id === undefined ? undefined : { kind: "country", id: id as UiCountryId };
    },
    page(picked) {
      const { kind } = picked;
      const row =
        kind === "country"
          ? countries.refs.findIndex(({ country }) => country.key === picked.country.key)
          : kind === "market"
            ? trade.markets.findIndex(({ market }) => market.key === picked.market.key)
            : locations.location.indexOf(picked.location.key);
      return row < 0 ? null : { kind, row };
    },
  };
}

export const PanelMapContext = createContext<PanelMap | null>(null);

/** Null until the save's tables are read */
export const usePanelMap = () => useContext(PanelMapContext);
