import type { MarketRef } from "@/wasm/wasm_eu5";
import type { Tables } from "../tables";
import {
  CountryCell,
  CountryName,
  GoodLink,
  LocationName,
  MarketName,
  ownerName,
  PlayedCountry,
  playedText,
} from "./names";
import type { Column } from "@/components/panel/tableModel";

type Row = { row: number };
type NameHead<R> = Pick<Column<R>, "head" | "unit" | "of" | "help">;

export const PEOPLE_FLOOR = 1e6;
/** A rate of fewer people is that of one capital. */
export const SMALL = {
  under: ({ people }: { people: number | null }) => (people ?? 0) < PEOPLE_FLOOR,
  from: "1M people",
};

/** The name column of countries. A row that is no country of the save is Unknown. */
export const countryColumn = <R extends Row>(
  countries: Tables["countries"],
  head: NameHead<R>,
): Column<R> => ({
  ...head,
  key: "name",
  form: "text",
  w: 1,
  value: ({ row }) => ownerName(countries, row),
  cell: ({ row }) => <CountryCell countries={countries} row={row} />,
});

/** The same for a list of who is in the game: after the rank, and with who plays it, whom a find reads too */
export const powerColumn = <R extends Row>(
  countries: Tables["countries"],
  head: NameHead<R>,
  /** Blank for null */
  rank: (row: R) => number | null,
): Column<R> => ({
  ...countryColumn(countries, head),
  ranked: true,
  value: ({ row }) => playedText(countries, row),
  cell: (country) => (
    <>
      <span className="w-5 shrink-0 text-right font-game-num font-normal text-ink-2 tabular-nums">
        {rank(country)}
      </span>
      <PlayedCountry countries={countries} row={country.row} />
    </>
  ),
});

/** Markets by the names of their centers, as `marketsByCenter` gives them */
type NamedMarkets = readonly { ref: MarketRef }[];

export const marketColumn = <R extends Row>(
  markets: NamedMarkets,
  head: NameHead<R>,
): Column<R> => ({
  ...head,
  key: "name",
  form: "text",
  w: 1,
  value: ({ row }) => markets[row].ref.market.name,
  cell: ({ row }) => <MarketName market={markets[row].ref} row={row} />,
});

/** Goods that open in `market`, or in the world */
export const goodColumn = <R extends Row>(
  { goods }: Tables["trade"],
  { market, ...head }: NameHead<R> & { market?: number },
): Column<R> => ({
  ...head,
  key: "name",
  form: "text",
  w: 1,
  value: ({ row }) => goods[row].name,
  cell: ({ row }) => <GoodLink good={goods[row]} row={row} market={market} />,
});

export const locationColumn = <R extends Row>(
  { names }: Tables["locations"],
  head: NameHead<R>,
): Column<R> => ({
  ...head,
  key: "name",
  form: "text",
  w: 1,
  value: ({ row }) => names[row],
  cell: ({ row }) => <LocationName name={names[row]} row={row} />,
});

type TextColumn<R> = Pick<Column<R>, "key" | "head" | "w"> & { of: (row: R) => number | null };

/** A country in a text column. `of` is its row, or none. */
export const countryText = <R,>(
  { refs }: Tables["countries"],
  { of, ...column }: TextColumn<R>,
): Column<R> => ({
  ...column,
  form: "text",
  value: (row) => refs[of(row) ?? -1]?.country.name ?? null,
  cell: (row) => {
    const country = of(row) ?? -1;
    return refs[country] && <CountryName country={refs[country]} row={country} size="xs" />;
  },
});

/** The owners of locations */
export const ownerColumn = <R extends Row>(
  countries: Tables["countries"],
  { owner }: Tables["locations"],
  w: Column<R>["w"],
): Column<R> =>
  countryText(countries, { key: "owner", head: "Owner", w, of: ({ row }) => owner[row] });

export const goodText = <R,>(
  { goods }: Tables["trade"],
  { of, market, ...column }: TextColumn<R> & { market?: number },
): Column<R> => ({
  ...column,
  form: "text",
  value: (row) => goods[of(row) ?? -1]?.name ?? null,
  cell: (row) => {
    const good = of(row) ?? -1;
    return goods[good] && <GoodLink good={goods[good]} row={good} market={market} />;
  },
});

export const marketText = <R,>(
  markets: NamedMarkets,
  { of, ...column }: TextColumn<R>,
): Column<R> => ({
  ...column,
  form: "text",
  value: (row) => markets[of(row) ?? -1]?.ref.market.name ?? null,
  cell: (row) => {
    const market = of(row) ?? -1;
    return markets[market] && <MarketName market={markets[market].ref} row={market} />;
  },
});
