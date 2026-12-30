import { createContext, useContext } from "react";
import type { PanelSelection } from "@/components/panel/host";
import type { Page } from "@/components/panel/nav";
import type { SubjectKind, SubjectRow } from "@/components/panel/set";
import type {
  CountryRef,
  FilterSubjectData,
  MapSubjectData,
  MarketRef,
  UiCountryId,
} from "@/wasm/wasm_eu5";

/** The kinds that have land on the map. A good has none. */
export type LandKind = Extract<SubjectKind, "country" | "location" | "market">;
export type LandRow = { kind: LandKind; row: number };

export const isLandKind = (kind: SubjectKind): kind is LandKind =>
  kind === "country" || kind === "location" || kind === "market";
const hasLand = (subject: SubjectRow): subject is LandRow => isLandKind(subject.kind);

/** What the panels ask of the map and of the names, by the rows of the tables. */
export interface PanelMap {
  target: (subject: SubjectRow) => MapSubjectData | null;
  /** The LocationIdx that shows a subject when it opens */
  anchor: (subject: SubjectRow) => number | undefined;
  /** The LocationIdx of all land of these rows */
  land: (kind: LandKind, rows: ReadonlySet<number>) => Uint32Array<ArrayBuffer>;
  page: (subject: LandRow) => Page;
  goodName: (row: number) => string;
  /** The country in a row, as a part of the filter; undefined for one that is gone */
  countryPart: (row: number) => FilterSubjectData | undefined;
  /** The subject that the map or the search picked; null for land that nobody owns or lives on */
  rowOf: (picked: NonNullable<PanelSelection["picked"]>) => LandRow | null;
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

export function panelMap({ countries, locations, trade }: MapTables): PanelMap {
  const nameOf = ({ kind, row }: LandRow) => {
    switch (kind) {
      case "country":
        return countries.refs[row].country.name;
      case "location":
        return locations.names[row];
      case "market":
        return trade.markets[row].market.name;
    }
  };
  return {
    target(subject) {
      if (!hasLand(subject)) return null;
      const { kind, row } = subject;
      switch (kind) {
        case "country":
          return { kind, countryIdx: countries.refs[row].country.key };
        case "location":
          return { kind, locationIdx: locations.location[row] };
        case "market":
          return { kind, marketId: trade.markets[row].market.key };
      }
    },
    anchor(subject) {
      if (!hasLand(subject)) return undefined;
      const { kind, row } = subject;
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
    page: (subject) => ({ subject, name: nameOf(subject), land: subject }),
    goodName: (row) => trade.goods[row].name,
    countryPart(row) {
      const id = countries.id.at(row);
      return id === undefined ? undefined : { kind: "country", id: id as UiCountryId };
    },
    rowOf({ kind, key }) {
      if (!isLandKind(kind)) return null;
      const row =
        kind === "country"
          ? countries.refs.findIndex(({ country }) => country.key === key)
          : kind === "market"
            ? trade.markets.findIndex(({ market }) => market.key === key)
            : locations.location.indexOf(key);
      return row < 0 ? null : { kind, row };
    },
  };
}

export const PanelMapContext = createContext<PanelMap | null>(null);

/** Null until the save's tables are read */
export const usePanelMap = () => useContext(PanelMapContext);
