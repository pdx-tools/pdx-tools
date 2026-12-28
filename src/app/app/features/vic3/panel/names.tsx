import type { ReactNode } from "react";
import { NameLink, Swatch } from "@/components/panel/names";
import { useCamera } from "../camera";
import { useSave } from "../store/vic3Store";
import type { Vic3Save } from "../types";

export const colorOf = ({ countries }: Vic3Save, row: number) =>
  `#${(countries.color[row] & 0xffffff).toString(16).padStart(6, "0")}`;

/** Those who play a country, or null. In a game with one player, the country stands for the player. */
export const playerOf = ({ multiplayer, players }: Vic3Save, row: number): string | null =>
  (multiplayer ? players : [])
    .filter(({ country }) => country === row)
    .map(({ name }) => name)
    .join(", ") || null;

/** The row of the overlord, or null for an independent country */
export const overlordOf = ({ countries }: Vic3Save, row: number): number | null => {
  const overlord = countries.overlord[row];
  return overlord < countries.name.length ? overlord : null;
};

/** A country by its name, which opens its page. `short` is for a narrow column. */
export function CountryLink({ row, short = false }: { row: number; short?: boolean }) {
  const { countries } = useSave();
  const { open } = useCamera();
  return (
    <NameLink land={{ kind: "country", row }} onOpen={() => open({ kind: "country", row })}>
      {(short ? countries.shortName : countries.name)[row]}
    </NameLink>
  );
}

/** A country in a table, and a quiet word about it, which goes under the name where it has no room */
export function CountryCell({ row, more }: { row: number; more?: ReactNode }) {
  const save = useSave();
  return (
    <>
      <Swatch color={colorOf(save, row)} />
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 py-[3px]">
        <CountryLink row={row} short />
        {more && <span className="max-w-full truncate font-normal text-ink-2">{more}</span>}
      </span>
    </>
  );
}

/** The player of a country, or else the name that it had before */
export const aboutCountry = (save: Vic3Save, row: number): string | null =>
  playerOf(save, row) ?? (save.countries.former[row] && `formerly ${save.countries.former[row]}`);
