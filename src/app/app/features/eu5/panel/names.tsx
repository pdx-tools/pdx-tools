import { NameLink, Swatch, vanishing } from "@/components/panel/names";
import type { Head } from "@/components/panel/ShadedGrid";
import type { CountryRef, GoodRef, MarketRef } from "@/wasm/wasm_eu5";
import { useEu5GroupSave } from "../store";
import type { Tables } from "../tables";
import { Eu5Flag } from "../components/flags/Eu5Flag";
import { Eu5Icon } from "../components/icons/Eu5Icon";
import { useOpen } from "./nav";
import type { Open } from "./nav";

type Countries = Tables["countries"];
type NameProps = { row: number };

/** `xs` in a text column and over small plots, `lg` beside a panel's name */
type FlagSize = "xs" | "sm" | "lg";

export function CountryFlag({
  country,
  size = "sm",
}: {
  country: Pick<CountryRef, "flag" | "colorHex">;
  size?: FlagSize;
}) {
  return (
    <Eu5Flag
      flag={country.flag}
      colorHex={country.colorHex}
      size={size}
      className="shrink-0 outline outline-game-rim"
    />
  );
}

export function CountryName({
  country,
  row,
  size,
  onOpen,
}: NameProps & {
  country: CountryRef;
  size?: FlagSize;
  /** In place of the country's page as it was last seen */
  onOpen?: () => void;
}) {
  const open = useOpen();
  return (
    <>
      <CountryFlag country={country} size={size} />
      <NameLink land={{ kind: "country", row }} onOpen={onOpen ?? (() => open.country(row))}>
        {country.country.name}
      </NameLink>
    </>
  );
}

const formerOf = ({ refs, former }: Countries, row: number) => former.at(row - refs.length);

/** The name of a country that has or had land, also of one that is gone */
export const ownerName = (countries: Countries, row: number): string =>
  countries.refs.at(row)?.country.name ?? formerOf(countries, row)?.name ?? "Unknown";

interface CountryCellProps {
  countries: Countries;
  row: number;
  size?: FlagSize;
  /** In place of the country's page as it was last seen */
  onOpen?: () => void;
}

/** A country in a table, also one that is gone and has no page */
export function CountryCell({ countries, row, size, onOpen }: CountryCellProps) {
  const country = countries.refs.at(row);
  if (country) return <CountryName country={country} row={row} size={size} onOpen={onOpen} />;
  const former = formerOf(countries, row);
  if (!former) return "Unknown";
  return (
    <>
      <CountryFlag country={former} size={size} />
      <span className="min-w-0 truncate">{former.name}</span>
    </>
  );
}

/** The flag of a country that has or had land, in place of its name */
export function OwnerFlag({ countries, row }: { countries: Countries; row: number }) {
  const country = countries.refs.at(row) ?? formerOf(countries, row);
  const name = ownerName(countries, row);
  return country ? (
    <span title={name} className="flex">
      <CountryFlag country={country} />
      <span className="sr-only">{name}</span>
    </span>
  ) : (
    name
  );
}

/**
 * The person who plays a country, quiet after its name, in a save of several
 * players. A long one is cut before the country's name is: without it, the
 * country would pass for one that nobody plays.
 */
function Player({ name }: { name: string }) {
  const isGroup = useEu5GroupSave();
  if (!isGroup || name === "") return null;
  return (
    <span className={vanishing}>
      {/* A few letters say nothing. */}
      <span className="inline-block max-w-[calc(100%-1px)] min-w-[6ch] truncate align-top">
        {name}
      </span>
    </span>
  );
}

/** What a find reads of a country and of the person who plays it */
export const playedText = (countries: Countries, row: number) =>
  `${ownerName(countries, row)} ${countries.player.at(row) ?? ""}`.trim();

/** A country in a table, and the person who plays it */
export function PlayedCountry(country: CountryCellProps) {
  return (
    <>
      <CountryCell {...country} />
      <Player name={country.countries.player.at(country.row) ?? ""} />
    </>
  );
}

/** A country as the head of a row in a grid, or over its line among small multiples */
export function countryHead({ row, ref }: { row: number; ref: CountryRef }, open: Open) {
  return {
    row,
    name: ref.country.name,
    emblem: <CountryFlag country={ref} size="xs" />,
    open: () => open.country(row),
  } satisfies Head;
}

export function MarketName({ market, row }: NameProps & { market: MarketRef }) {
  const open = useOpen();
  return (
    <>
      <Swatch color={market.colorHex} />
      <NameLink land={{ kind: "market", row }} onOpen={() => open.market(row)}>
        {market.market.name}
      </NameLink>
    </>
  );
}

export function LocationName({ name, row }: NameProps & { name: string }) {
  const open = useOpen();
  return (
    <NameLink land={{ kind: "location", row }} onOpen={() => open.location(row)}>
      {name}
    </NameLink>
  );
}

/** A good, in the world or in one market */
export function GoodLink({ good, row, market }: NameProps & { good: GoodRef; market?: number }) {
  const open = useOpen();
  return (
    <>
      <Eu5Icon family="goods" id={good.key} alt="" size="sm" className="shrink-0" />
      <NameLink onOpen={() => open.good(row, market)}>{good.name}</NameLink>
    </>
  );
}
