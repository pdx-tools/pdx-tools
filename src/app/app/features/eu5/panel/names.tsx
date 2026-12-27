import type { KeyboardEvent, MouseEvent, ReactNode, SyntheticEvent } from "react";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import type { CountryRef, GoodRef, MarketRef } from "@/wasm/wasm_eu5";
import { useEu5GroupSave } from "../store";
import type { Tables } from "../tables";
import { Eu5Flag } from "../components/flags/Eu5Flag";
import { Eu5Icon } from "../components/icons/Eu5Icon";
import { isAdding, useAdd, useOpen } from "./nav";
import type { Open } from "./nav";
import { setActions } from "./set";
import type { Head } from "./ShadedGrid";
import type { SubjectRow } from "./set";

/** The line under a name that opens a page. Nothing else is underlined. */
export const nameLine =
  "underline decoration-rule decoration-1 underline-offset-[3px] hover:decoration-ink group-hover/row:decoration-ink";

/** A name that opens a page. Under the pointer or the focus its land lights on the map. */
export function NameLink({
  children,
  onOpen,
  land,
}: {
  children: ReactNode;
  onOpen: () => void;
  land?: SubjectRow;
}) {
  // Its row lights another subject, and gets the light back when the pointer goes on.
  const light =
    land &&
    ((event: SyntheticEvent) => {
      event.stopPropagation();
      setActions.light(land);
    });
  const off = land && (() => setActions.light(null));
  const add = useAdd();
  const press = (event: MouseEvent | KeyboardEvent) => {
    event.stopPropagation();
    if (!isAdding(event) || !add(land)) onOpen();
  };
  return (
    <button
      type="button"
      data-row-name
      onClick={press}
      onKeyDown={(event) => {
        // Not every browser makes a click of Enter with a modifier.
        if (event.key !== "Enter" || !isAdding(event)) return;
        event.preventDefault();
        press(event);
      }}
      onPointerOver={light}
      onPointerLeave={off}
      onFocus={light}
      onBlur={off}
      className={cx("max-w-full min-w-0 truncate pb-px leading-5", nameLine, focusRing)}
    >
      {children}
    </button>
  );
}

/** For a box of quiet text after a name: what it has no room for goes, and takes none of the name's. */
export const vanishing =
  "h-[1lh] w-0 grow overflow-hidden font-normal whitespace-normal text-ink-2 before:inline-block before:w-px before:content-['']";

/**
 * A quiet word after the name of a row, there as a whole or not at all. `more`
 * follows it, and is the first to go.
 */
export function Quiet({
  children,
  more,
  className,
}: {
  children: ReactNode;
  more?: ReactNode;
  className?: string;
}) {
  return (
    // The room between the two is its own.
    <span data-quiet className={cx(vanishing, "-ml-[9px] pl-2", className)}>
      <span className="inline-block whitespace-nowrap">{children}</span>
      {more && <span className="inline-block whitespace-pre">{more}</span>}
    </span>
  );
}

/** A color of the game with an edge, so that one near the paper's stays visible */
export function Swatch({ color, className = "size-3" }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx("block shrink-0 border border-game-rim", className)}
      style={{ backgroundColor: color }}
    />
  );
}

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

/**
 * The person who plays a country, quiet after its name, in a save of several
 * players. A long one is cut before the country's name is: without it, the
 * country would pass for one that nobody plays.
 */
export function Player({ name, className }: { name: string; className?: string }) {
  const isGroup = useEu5GroupSave();
  if (!isGroup || name === "") return null;
  return (
    <span className={cx(vanishing, className)}>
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

/** A country in a table, and the person who plays it, who can wait until there is room */
export function PlayedCountry({ playerFrom, ...country }: CountryCellProps & { playerFrom?: 680 }) {
  return (
    <>
      <CountryCell {...country} />
      <Player
        name={country.countries.player.at(country.row) ?? ""}
        className={playerFrom && "hidden @min-[680px]/panel:inline"}
      />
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
